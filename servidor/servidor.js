// Servidor del panel de TI. Sin dependencias: http y sqlite vienen con Node.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analizar, dominioBase, esDe, limpiarUrl } from '../extension/detector.js';
import { crearTablas, vigilar } from './vigilante.js';
import { abrirCorreo } from './correo.js';
import * as simulador from './simulador.js';
import { PRUEBA, crearTablas as crearTablasChat, despachar, enviar, servicioDe } from './chat.js';

const AQUI = import.meta.dirname;
const PUERTO = Number(process.env.PUERTO ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const DATOS = process.env.DATOS ?? join(AQUI, 'datos');
const SIN_CONSULTAS = !!process.env.SIN_CONSULTAS; // no preguntar nada a internet

mkdirSync(DATOS, { recursive: true });
const empresa = JSON.parse(readFileSync(process.env.EMPRESA ?? join(AQUI, 'empresa.json'), 'utf8'));

const rutaSecretos = join(DATOS, 'secretos.json');
// Se escribe aparte y se cambia de nombre: si el equipo se apaga a mitad, no se pierden las claves.
function guardarSecretos(datos) {
  writeFileSync(`${rutaSecretos}.tmp`, JSON.stringify(datos, null, 2), { mode: 0o600 });
  renameSync(`${rutaSecretos}.tmp`, rutaSecretos);
}
if (!existsSync(rutaSecretos)) {
  const nueva = () => randomBytes(24).toString('base64url');
  guardarSecretos({ clavePanel: nueva(), claveExtension: nueva() });
}
const secretos = JSON.parse(readFileSync(rutaSecretos, 'utf8'));

const db = new DatabaseSync(join(DATOS, 'guardian.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS eventos (
    id TEXT PRIMARY KEY,
    fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
    tipo TEXT NOT NULL CHECK (tipo IN ('reporte', 'aviso', 'ignoro', 'bloqueo', 'clave')),
    url TEXT NOT NULL, host TEXT NOT NULL, dominio TEXT NOT NULL, usuario TEXT NOT NULL,
    resuelto INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS eventos_dominio ON eventos (dominio, fecha);
  CREATE TABLE IF NOT EXISTS decisiones (
    dominio TEXT PRIMARY KEY,
    lista TEXT NOT NULL CHECK (lista IN ('bloqueado', 'confiable')),
    fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
  );
  CREATE TABLE IF NOT EXISTS registros (dominio TEXT PRIMARY KEY, creado TEXT);
`);

crearTablas(db);
crearTablasChat(db);
simulador.crearTablas(db);

class ErrorHttp extends Error {
  constructor(estado, mensaje) { super(mensaje); this.estado = estado; }
}

const oficiales = [...empresa.marcas.flatMap((m) => m.dominios), ...empresa.confiables, ...empresa.acceso];
const enLista = (lista) => db.prepare('SELECT dominio FROM decisiones WHERE lista = ?').all(lista).map((f) => f.dominio);

const configExtension = () => ({
  ...empresa,
  confiables: [...empresa.confiables, ...enLista('confiable')],
  bloqueados: enLista('bloqueado'),
});

// Directorio oficial de IANA: qué servidor responde por cada terminación (.com, .org, ...). Algunas, como .co, no publican este dato.
let directorio;
async function servidorRdap(terminacion) {
  directorio ??= fetch('https://data.iana.org/rdap/dns.json', { signal: AbortSignal.timeout(8000) }).then((r) => r.json());
  try {
    return (await directorio).services.find(([t]) => t.includes(terminacion))?.[1].find((u) => u.startsWith('https://'));
  } catch (e) { directorio = undefined; throw e; }
}

// La fecha de registro es de las mejores pistas: casi todo el phishing usa dominios de pocos días.
async function consultarRegistro(dominio) {
  if (SIN_CONSULTAS || esDe(dominio, oficiales) || !/^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/.test(dominio)) return;
  const guardado = db.prepare('SELECT creado FROM registros WHERE dominio = ?').get(dominio);
  if (guardado) return guardado.creado;
  try {
    const base = await servidorRdap(dominio.split('.').at(-1));
    if (!base) return;
    const r = await fetch(new URL(`domain/${dominio}`, base), { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return;
    const creado = (await r.json()).events?.find((e) => e.eventAction === 'registration')?.eventDate;
    if (Number.isNaN(Date.parse(creado))) return;
    db.prepare('INSERT OR IGNORE INTO registros VALUES (?, ?)').run(dominio, creado);
    return creado;
  } catch { /* sin fecha de registro el caso se muestra igual */ }
}

// ---------- Alertas por chat ----------

const chat = { enviando: false, error: '' };

async function avisarChat() {
  if (!secretos.chat || chat.enviando) return;
  chat.enviando = true;
  try {
    await despachar(db, secretos.chat.enlace);
    chat.error = '';
  } catch (e) {
    if (chat.error !== e.message) console.error('Alertas por chat:', e.message);
    chat.error = e.message;
  } finally {
    chat.enviando = false;
  }
}

// Con enlace conecta, con null desconecta y sin nada repite la prueba. Solo se guarda si el mensaje de prueba salió.
async function conectarChat({ enlace = secretos.chat?.enlace }) {
  if (enlace === null) delete secretos.chat;
  else {
    let servicio;
    try { servicio = servicioDe(enlace); } catch (e) { throw new ErrorHttp(400, e.message); }
    try { await enviar(enlace, PRUEBA); } catch (e) { throw new ErrorHttp(502, e.message); }
    secretos.chat = { servicio, enlace: enlace.trim() };
  }
  chat.error = '';
  guardarSecretos(secretos);
  avisarChat();
}

// ---------- Simulacros ----------

const envio = { enviando: false, detener: false, error: '' };

const validar = (tarea) => { try { return tarea(); } catch (e) { throw new ErrorHttp(400, e.message); } };

async function enviarSimulacro() {
  if (!secretos.correo || envio.enviando) return;
  Object.assign(envio, { enviando: true, detener: false, error: '' });
  try {
    await simulador.enviarPendientes(db, secretos.correo, () => !envio.detener);
  } catch (e) {
    envio.error = e.message;
    console.error('Simulacro:', e.message);
  } finally {
    envio.enviando = false;
    if (envio.detener) detenerSimulacro();
  }
}

function detenerSimulacro() {
  if (envio.enviando) envio.detener = true; // termina el correo que va en camino y descarta los demás
  else { simulador.descartarPendientes(db); envio.error = ''; }
}

async function configurarCorreo(datos) {
  const correo = validar(() => simulador.validarCorreo(datos, secretos.correo, empresa.correo));
  try { (await abrirCorreo(correo)).cerrar(); } catch (e) { throw new ErrorHttp(502, e.message); }
  secretos.correo = correo;
  guardarSecretos(secretos);
}

const exigirCorreo = () => { if (!secretos.correo) throw new ErrorHttp(409, 'Primero conecta el servidor de correo.'); return secretos.correo; };

function verSimulacros() {
  const { clave, ...correo } = secretos.correo ?? {};
  return { empresa: empresa.empresa, dominio: empresa.correo, correo: secretos.correo && correo, enviando: envio.enviando, error: envio.error, plantillas: simulador.plantillas, simulacros: simulador.resultados(db) };
}

function verLeccion(ficha) {
  const plantilla = simulador.leccion(db, ficha);
  if (!plantilla) throw new ErrorHttp(404, 'Este enlace ya no funciona');
  return { empresa: empresa.empresa, remitente: secretos.correo?.remitente ?? '', plantilla };
}

// ---------- Vigilante de dominios parecidos ----------

const vigilancia = { revisando: false, error: '' };

async function vigilarTodo(yaMismo = false) {
  if (vigilancia.revisando || SIN_CONSULTAS) return;
  const ayer = new Date(Date.now() - 86_400_000).toISOString();
  const reciente = db.prepare('SELECT 1 FROM revisiones WHERE original = ? AND fecha > ?');
  const dominios = (empresa.vigilar ?? []).filter((d) => yaMismo || !reciente.get(d, ayer));
  if (!dominios.length) return;
  Object.assign(vigilancia, { revisando: true, error: '' });
  try {
    for (const d of dominios) await vigilar(db, d, { oficiales, fechaRegistro: consultarRegistro });
  } catch (e) {
    vigilancia.error = e.message;
    console.error('Vigilante:', e.message);
  } finally {
    vigilancia.revisando = false;
    avisarChat();
  }
}

// Dominios parecidos que todavía no tienen una decisión. Primero los que ya tienen correo y los más recientes.
const parecidos = () => db.prepare(`SELECT v.*, r.creado FROM vigilados v LEFT JOIN registros r USING (dominio)
  WHERE dominio NOT IN (SELECT dominio FROM decisiones) ORDER BY v.correo DESC, r.creado DESC, dominio`).all();

function guardarEvento({ id, tipo, url, usuario }) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new ErrorHttp(400, 'Falta el identificador del evento');
  if (!['reporte', 'aviso', 'ignoro', 'bloqueo', 'clave'].includes(tipo)) throw new ErrorHttp(400, 'Tipo de evento desconocido');
  let limpia;
  try { limpia = limpiarUrl(url); } catch { throw new ErrorHttp(400, 'La dirección no es válida'); }
  // Un correo de práctica reportado suma en su equipo. No crea un caso ni guarda quién lo reportó.
  if (secretos.correo && limpia.startsWith(`${secretos.correo.direccion}/s/`)) return void (tipo === 'reporte' && simulador.anotar(db, limpia.split('/').pop(), 'reporto'));
  const host = new URL(limpia).hostname.replace(/\.$/, '');
  const dominio = dominioBase(host);
  const quien = String(usuario ?? '').trim().slice(0, 120) || 'Sin identificar';
  // OR IGNORE: la extensión reintenta si se cae la red, y el mismo evento puede llegar dos veces.
  db.prepare('INSERT OR IGNORE INTO eventos (id, tipo, url, host, dominio, usuario) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, tipo, limpia.slice(0, 2000), host, dominio, quien);
  consultarRegistro(dominio);
  if (tipo === 'clave') avisarChat();
}

function decidir({ dominio, lista }) {
  let host;
  try {
    const texto = String(dominio).trim();
    host = new URL(texto.includes('://') ? texto : `https://${texto}`).hostname.replace(/\.$/, '').replace(/^www\./, '');
  } catch { throw new ErrorHttp(400, 'Escribe un dominio válido, por ejemplo sitio-falso.com'); }
  if (!host.includes('.')) throw new ErrorHttp(400, 'Escribe un dominio completo, por ejemplo sitio-falso.com');
  if (lista === null) return db.prepare('DELETE FROM decisiones WHERE dominio = ?').run(host);
  if (!['bloqueado', 'confiable'].includes(lista)) throw new ErrorHttp(400, 'Decisión desconocida');
  if (lista === 'bloqueado' && oficiales.some((o) => esDe(host, [o]) || esDe(o, [host]))) {
    throw new ErrorHttp(409, `${host} está en la lista oficial de la empresa. Para bloquearlo, quítalo primero de empresa.json.`);
  }
  db.prepare(`INSERT INTO decisiones (dominio, lista) VALUES (?, ?)
    ON CONFLICT (dominio) DO UPDATE SET lista = excluded.lista, fecha = strftime('%Y-%m-%dT%H:%M:%fZ')`).run(host, lista);
}

function resumen() {
  const base = { ...empresa, bloqueados: [] };
  const casos = db.prepare(`
    SELECT e.dominio, e.host, MAX(e.fecha) AS ultima, d.lista, r.creado,
      COUNT(DISTINCT CASE WHEN e.tipo != 'reporte' THEN e.usuario END) AS abrieron,
      COUNT(DISTINCT CASE WHEN e.tipo = 'reporte' THEN e.usuario END) AS reportaron,
      COUNT(DISTINCT CASE WHEN e.tipo = 'ignoro' THEN e.usuario END) AS siguieron,
      SUM(e.tipo = 'bloqueo') AS detenidos,
      SUM(e.tipo = 'reporte' AND e.fecha > d.fecha) AS nuevos
    FROM eventos e LEFT JOIN decisiones d USING (dominio) LEFT JOIN registros r USING (dominio)
    GROUP BY e.dominio ORDER BY ultima DESC LIMIT 200`).all()
    .map((c) => ({ ...c, ...analizar(`https://${c.host}/`, base), oficial: esDe(c.dominio, oficiales) }));
  const vigilados = parecidos();
  for (const c of casos) c.vigilado = vigilados.find((v) => v.dominio === c.dominio);
  const conEventos = new Set(casos.map((c) => c.dominio));
  const descubiertos = vigilados.filter((v) => v.nuevo && !conEventos.has(v.dominio)).map((v) => ({
    dominio: v.dominio, creado: v.creado, abrieron: 0, reportaron: 0, siguieron: 0, vigilado: v,
    ...analizar(`https://${v.dominio}/`, base), real: v.original,
  }));
  return {
    empresa: empresa.empresa,
    vigilante: {
      ...vigilancia,
      revisiones: (empresa.vigilar ?? []).map((original) => ({ original, ...db.prepare('SELECT fecha, probados FROM revisiones WHERE original = ?').get(original) })),
      existentes: vigilados.filter((v) => !v.nuevo),
    },
    chat: { servicio: secretos.chat?.servicio, error: chat.error, ultima: db.prepare('SELECT MAX(fecha) AS f FROM avisados').get().f },
    claves: db.prepare("SELECT id, usuario, host, fecha FROM eventos WHERE tipo = 'clave' AND NOT resuelto ORDER BY fecha DESC").all(),
    // Quien entró a pesar del aviso generó dos eventos: cuenta como riesgo y no como frenado.
    actividad: db.prepare(`
      WITH RECURSIVE dias (dia) AS (
        SELECT date('now', 'localtime', '-13 days') UNION ALL SELECT date(dia, '+1 day') FROM dias WHERE dia < date('now', 'localtime'))
      SELECT dia, MAX(0, TOTAL(tipo IN ('aviso', 'bloqueo')) - TOTAL(tipo = 'ignoro')) AS frenados, TOTAL(tipo IN ('ignoro', 'clave')) AS riesgos
      FROM dias LEFT JOIN eventos ON date(fecha, 'localtime') = dia AND fecha >= date('now', '-15 days') GROUP BY dia ORDER BY dia`).all(),
    // Un sitio marcado como seguro vuelve a la lista si alguien lo reporta de nuevo: pudieron hackearlo después.
    pendientes: [...casos.filter((c) => !c.lista || (c.lista === 'confiable' && c.nuevos > 0)), ...descubiertos],
    decisiones: db.prepare(`SELECT d.*, (SELECT COUNT(*) FROM eventos e WHERE e.tipo = 'bloqueo'
      AND (e.host = d.dominio OR e.host LIKE '%.' || d.dominio)) AS detenidos FROM decisiones d ORDER BY fecha DESC`).all(),
  };
}

const sha = (t) => createHash('sha256').update(t).digest();
const coincide = (recibida, esperada) => timingSafeEqual(sha(recibida), sha(esperada));

function exigirExtension(req) {
  if (!coincide(req.headers.authorization ?? '', `Bearer ${secretos.claveExtension}`)) throw new ErrorHttp(401, 'Clave de extensión incorrecta');
}
function exigirPanel(req) {
  const [, codigo = ''] = (req.headers.authorization ?? '').split(' ');
  const clave = Buffer.from(codigo, 'base64').toString().split(':').slice(1).join(':');
  if (!coincide(clave, secretos.clavePanel)) throw new ErrorHttp(401, 'Clave del panel incorrecta');
}

async function leerJson(req, maximo = 10_000) {
  // Exigir JSON también frena el CSRF: otro sitio no puede enviarlo sin permiso previo del navegador.
  if (!req.headers['content-type']?.startsWith('application/json')) throw new ErrorHttp(415, 'Se esperaba JSON');
  let texto = '';
  for await (const parte of req) {
    texto += parte;
    if (texto.length > maximo) throw new ErrorHttp(413, 'Mensaje demasiado grande');
  }
  try { return Object(JSON.parse(texto)); } catch { throw new ErrorHttp(400, 'JSON inválido'); }
}

// La lección la abre cualquier empleado desde su correo: no lleva datos de la empresa ni pide nada.
const publico = () => {};
const archivo = (ruta, tipo) => () => ({ tipo, cuerpo: readFileSync(join(AQUI, ruta)) });

// ponytail: sin límite de peticiones. Agregarlo si el servidor se expone fuera de la red o VPN de la empresa.
const rutas = {
  'GET /api/config': [exigirExtension, configExtension],
  'POST /api/eventos': [exigirExtension, async (req) => guardarEvento(await leerJson(req))],
  'GET /': [exigirPanel, archivo('panel.html', 'text/html')],
  'GET /panel.js': [exigirPanel, archivo('panel.js', 'text/javascript')],
  'GET /comun.js': [exigirPanel, archivo('comun.js', 'text/javascript')],
  'GET /simulacros': [exigirPanel, archivo('simulacros.html', 'text/html')],
  'GET /simulacros.js': [exigirPanel, archivo('simulacros.js', 'text/javascript')],
  'GET /s/': [publico, archivo('leccion.html', 'text/html')],
  'GET /leccion.js': [publico, archivo('leccion.js', 'text/javascript')],
  'GET /carta.js': [publico, archivo('carta.js', 'text/javascript')],
  'GET /detector.js': [publico, archivo('../extension/detector.js', 'text/javascript')],
  'GET /icono.png': [publico, archivo('../extension/icono.png', 'image/png')],
  'GET /dom.js': [publico, archivo('../extension/dom.js', 'text/javascript')],
  'GET /estilo.css': [publico, archivo('../extension/estilo.css', 'text/css')],
  'GET /api/resumen': [exigirPanel, resumen],
  'GET /api/caso': [exigirPanel, (_, url) => db.prepare('SELECT tipo, url, usuario, fecha FROM eventos WHERE dominio = ? ORDER BY fecha DESC LIMIT 50').all(url.searchParams.get('dominio') ?? '')],
  'POST /api/decisiones': [exigirPanel, async (req) => { decidir(await leerJson(req)); }],
  'POST /api/vigilar': [exigirPanel, async (req) => { await leerJson(req); vigilarTodo(true); }],
  'POST /api/chat': [exigirPanel, async (req) => conectarChat(await leerJson(req))],
  'GET /api/leccion': [publico, (_, url) => verLeccion(url.searchParams.get('ficha') ?? '')],
  'POST /api/leccion': [publico, async (req) => { const { ficha, paso } = await leerJson(req); if (paso !== 'reporto') simulador.anotar(db, ficha, paso); }],
  'GET /api/simulacros': [exigirPanel, verSimulacros],
  'POST /api/simulacros': [exigirPanel, async (req) => {
    const datos = await leerJson(req, 500_000);
    exigirCorreo();
    validar(() => simulador.crearSimulacro(db, datos, empresa.correo));
    enviarSimulacro();
  }],
  'POST /api/simulacros/correo': [exigirPanel, async (req) => configurarCorreo(await leerJson(req))],
  'POST /api/simulacros/prueba': [exigirPanel, async (req) => {
    const datos = await leerJson(req);
    try { await simulador.enviarPrueba(datos, exigirCorreo(), empresa.correo); } catch (e) { throw new ErrorHttp(e.estado ?? 400, e.message); }
  }],
  'POST /api/simulacros/continuar': [exigirPanel, async (req) => { await leerJson(req); enviarSimulacro(); }],
  'POST /api/simulacros/detener': [exigirPanel, async (req) => { await leerJson(req); detenerSimulacro(); }],
  'POST /api/claves': [exigirPanel, async (req) => { db.prepare("UPDATE eventos SET resuelto = 1 WHERE tipo = 'clave' AND id = ?").run(String((await leerJson(req)).id)); }],
};

const servidor = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(req.url, 'http://servidor');
    const ruta = rutas[`${req.method} ${url.pathname.replace(/^\/s\/[\w-]+$/, '/s/')}`];
    if (!ruta) throw new ErrorHttp(404, 'No existe');
    const [exigir, atender] = ruta;
    exigir(req);
    const r = await atender(req, url);
    if (r?.cuerpo) return res.setHeader('Content-Type', r.tipo.startsWith('image/') ? r.tipo : `${r.tipo}; charset=utf-8`).end(r.cuerpo);
    res.setHeader('Content-Type', 'application/json').end(JSON.stringify(r ?? { ok: true }));
  } catch (e) {
    if (!e.estado) console.error(e);
    if (e.estado === 401 && !req.url.startsWith('/api/')) res.setHeader('WWW-Authenticate', 'Basic realm="Panel de TI", charset="UTF-8"');
    res.writeHead(e.estado ?? 500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.estado ? e.message : 'Error interno' }));
  }
});

servidor.listen(PUERTO, HOST, () => {
  console.log(`Panel de TI: http://${HOST}:${servidor.address().port}  (usuario: ti)`);
  console.log(`Las claves del panel y de la extensión están en ${rutaSecretos}`);
  avisarChat();
  setInterval(avisarChat, 60_000); // reintenta lo que no salió
  vigilarTodo();
  setInterval(() => vigilarTodo(), 3_600_000); // cada hora mira si ya pasó un día desde la última revisión
});
