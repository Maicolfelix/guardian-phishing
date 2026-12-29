// Simulador de phishing: envía correos de práctica, muestra una lección y cuenta los resultados por equipo.
// Nunca pide claves, solo escribe a correos de la empresa y no guarda quién hizo clic.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Rechazo, abrirCorreo, armarMensaje, esLocal } from './correo.js';

export const plantillas = JSON.parse(readFileSync(join(import.meta.dirname, 'plantillas.json'), 'utf8'));
const MINIMO = 5; // con menos personas, el resultado de un equipo señalaría a alguien
const PASOS = { clic: 'clic = 1', leyo: 'clic = 1, leyo = 1', reporto: 'reporto = 1' };

export const crearTablas = (db) => db.exec(`
  PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS simulacros (
    id INTEGER PRIMARY KEY, plantilla TEXT NOT NULL, autorizo TEXT NOT NULL, rechazados INTEGER NOT NULL DEFAULT 0,
    fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
  );
  -- El correo se borra apenas se envía: después solo queda el equipo.
  -- WITHOUT ROWID ordena por la ficha, que es al azar. Con el orden de la lista se podría deducir quién es quién.
  CREATE TABLE IF NOT EXISTS practicas (
    ficha TEXT PRIMARY KEY, simulacro INTEGER NOT NULL, equipo TEXT NOT NULL, correo TEXT,
    clic INTEGER NOT NULL DEFAULT 0, leyo INTEGER NOT NULL DEFAULT 0, reporto INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID;
`);

export const correoDe = (dominio) => {
  const forma = new RegExp(`^[a-z0-9._%+-]{1,64}@${dominio.replaceAll('.', '\\.')}$`);
  return (texto) => { const c = String(texto ?? '').trim().toLowerCase(); return forma.test(c) ? c : null; };
};

// Una persona por línea: correo y equipo, separados por coma, punto y coma o tabulación (así se pega desde Excel).
export function leerLista(texto, dominio) {
  const valido = correoDe(dominio), personas = new Map(), nombres = new Map(), malas = [];
  String(texto ?? '').split(/\r?\n/).forEach((linea, i) => {
    if (!linea.trim() || (i === 0 && !linea.includes('@'))) return; // vacía o encabezado
    const [direccion, equipo = ''] = linea.split(/[,;\t]/);
    const correo = valido(direccion);
    if (!correo) return malas.push(i + 1);
    const nombre = equipo.trim().slice(0, 60) || 'Sin equipo';
    if (!nombres.has(nombre.toLowerCase())) nombres.set(nombre.toLowerCase(), nombre); // «ventas» y «Ventas» son el mismo
    personas.set(correo, nombres.get(nombre.toLowerCase()));
  });
  if (malas.length) throw new Error(`Revisa ${malas.length === 1 ? 'la línea' : 'las líneas'} ${malas.slice(0, 5).join(', ')}${malas.length > 5 ? ' y otras' : ''}. Solo se puede escribir a correos de ${dominio}.`);
  if (personas.size < MINIMO) throw new Error(`Agrega al menos ${MINIMO} personas. Con menos, el resultado señalaría a alguien.`);
  return juntarEquipos([...personas]);
}

// Los equipos de menos de 5 se cuentan juntos. Si entre todos no llegan a 5, se les suma el siguiente más pequeño.
function juntarEquipos(personas) {
  const conteo = new Map(), pequenos = new Set();
  for (const [, equipo] of personas) conteo.set(equipo, (conteo.get(equipo) ?? 0) + 1);
  let suma = 0;
  for (const [equipo, n] of [...conteo].sort((a, b) => a[1] - b[1])) {
    if (n < MINIMO || (suma && suma < MINIMO)) { pequenos.add(equipo); suma += n; }
  }
  return personas.map(([correo, equipo]) => ({ correo, equipo: pequenos.has(equipo) ? 'Equipos pequeños' : equipo }));
}

export function validarCorreo(datos, anterior, dominio) {
  const servidor = String(datos.servidor ?? '').trim().toLowerCase(), puerto = Number(datos.puerto), usuario = String(datos.usuario ?? '').trim();
  if (!/^[a-z0-9.-]+$/.test(servidor)) throw new Error('Escribe la dirección del servidor de correo, por ejemplo smtp.miempresa.com');
  if (![25, 465, 587, 2525].includes(puerto) && !(esLocal(servidor) && puerto > 0 && puerto < 65536)) throw new Error('El puerto debe ser 587, 465, 25 o 2525.');
  const remitente = correoDe(dominio)(datos.remitente);
  if (!remitente) throw new Error(`El remitente debe ser un correo de ${dominio}.`);
  let u;
  try { u = new URL(String(datos.direccion).trim()); } catch { throw new Error('Escribe la dirección completa de este servidor, con https://'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && esLocal(u.hostname))) throw new Error('La dirección de este servidor debe empezar por https://');
  // La clave guardada no vuelve al navegador. Si llega vacía y todo lo demás es igual, sigue siendo la misma.
  const misma = anterior?.usuario === usuario && anterior?.servidor === servidor;
  return { servidor, puerto, usuario, clave: String(datos.clave || (misma ? anterior.clave : '')), remitente, direccion: u.origin };
}

const html = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function carta(plantilla, para, ficha, simulacro, correo) {
  const p = plantillas.find((x) => x.id === plantilla), enlace = `${correo.direccion}/s/${ficha}`;
  return armarMensaje({
    nombre: p.remitente, remitente: correo.remitente, para, asunto: p.asunto,
    cabeceras: { 'X-Guardian-Simulacro': simulacro }, // para que TI lo reconozca si alguien lo escala
    texto: `${p.cuerpo.join('\n\n')}\n\n${p.boton}: ${enlace}\n`,
    html: `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f3f4f6;font:16px/1.5 Arial,sans-serif;color:#1f2937">
<table role="presentation" align="center" width="100%" style="max-width:560px;background:#fff;border-radius:8px"><tr><td style="padding:28px">
<p style="margin:0 0 20px;font-size:18px;font-weight:bold">${html(p.remitente)}</p>
${p.cuerpo.map((t) => `<p style="margin:0 0 16px">${html(t)}</p>`).join('\n')}
<p style="margin:24px 0 0"><a href="${html(enlace)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">${html(p.boton)}</a></p>
</td></tr></table></body></html>`,
  });
}

const existePlantilla = (id) => { if (!plantillas.some((p) => p.id === id)) throw new Error('Elige un correo de la lista.'); return id; };

export async function enviarPrueba({ plantilla, para }, correo, dominio) {
  const destino = correoDe(dominio)(para);
  if (!destino) throw new Error(`La prueba solo se puede enviar a un correo de ${dominio}.`);
  existePlantilla(plantilla);
  const conexion = await abrirCorreo(correo);
  try { await conexion.enviar(destino, carta(plantilla, destino, `prueba-${plantilla}`, 'prueba', correo)); } finally { conexion.cerrar(); }
}

export function crearSimulacro(db, { plantilla, personas, autorizo }, dominio) {
  existePlantilla(plantilla);
  const quien = String(autorizo ?? '').trim().slice(0, 120);
  if (!quien) throw new Error('Escribe quién autorizó el simulacro.');
  if (faltan(db)) throw new Error('Todavía hay un simulacro sin terminar de enviar.');
  const lista = leerLista(personas, dominio);
  const poner = db.prepare('INSERT INTO practicas (ficha, simulacro, equipo, correo) VALUES (?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    const { lastInsertRowid: id } = db.prepare('INSERT INTO simulacros (plantilla, autorizo) VALUES (?, ?)').run(plantilla, quien);
    for (const p of lista) poner.run(randomBytes(16).toString('base64url'), id, p.equipo, p.correo);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const faltan = (db) => db.prepare('SELECT COUNT(*) AS n FROM practicas WHERE correo IS NOT NULL').get().n;

// Si algo falla, lo que no salió queda pendiente y se puede reintentar. Quien ya lo recibió no lo recibe dos veces.
export async function enviarPendientes(db, correo, seguir = () => true) {
  const siguiente = db.prepare('SELECT p.*, s.plantilla FROM practicas p JOIN simulacros s ON s.id = p.simulacro WHERE p.correo IS NOT NULL LIMIT 1');
  while (seguir() && siguiente.get()) {
    const conexion = await abrirCorreo(correo);
    try {
      // Muchos servidores cortan las conexiones largas: se abre una nueva cada 50 correos.
      for (let i = 0, p; i < 50 && seguir() && (p = siguiente.get()); i++) {
        try {
          await conexion.enviar(p.correo, carta(p.plantilla, p.correo, p.ficha, p.simulacro, correo));
          db.prepare('UPDATE practicas SET correo = NULL WHERE ficha = ?').run(p.ficha);
        } catch (e) {
          if (!(e instanceof Rechazo)) throw e;
          db.prepare('DELETE FROM practicas WHERE ficha = ?').run(p.ficha);
          db.prepare('UPDATE simulacros SET rechazados = rechazados + 1 WHERE id = ?').run(p.simulacro);
        }
      }
    } finally { conexion.cerrar(); }
  }
  limpiarRastro(db);
}

export function descartarPendientes(db) {
  db.exec('DELETE FROM practicas WHERE correo IS NOT NULL');
  limpiarRastro(db);
}

// El diario de SQLite conserva copias de lo borrado hasta que se vacía.
const limpiarRastro = (db) => db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

export const anotar = (db, ficha, paso) => Object.hasOwn(PASOS, paso) && db.prepare(`UPDATE practicas SET ${PASOS[paso]} WHERE ficha = ?`).run(String(ficha)).changes > 0;

export function leccion(db, ficha) {
  const id = ficha?.startsWith('prueba-') ? ficha.slice(7) : db.prepare('SELECT s.plantilla FROM practicas p JOIN simulacros s ON s.id = p.simulacro WHERE p.ficha = ?').get(String(ficha))?.plantilla;
  return plantillas.find((p) => p.id === id);
}

export const resultados = (db) => db.prepare('SELECT * FROM simulacros ORDER BY id DESC LIMIT 50').all().map((s) => {
  const equipos = db.prepare(`SELECT equipo, COUNT(*) AS total, SUM(correo IS NULL) AS enviados, SUM(clic) AS clic, SUM(leyo) AS leyo, SUM(reporto) AS reporto
    FROM practicas WHERE simulacro = ? GROUP BY equipo`).all(s.id);
  const suma = (campo) => equipos.reduce((t, e) => t + e[campo], 0);
  return {
    ...s, total: suma('total'), enviados: suma('enviados'), clic: suma('clic'), leyo: suma('leyo'), reporto: suma('reporto'),
    equipos: equipos.map((e) => (e.enviados < MINIMO ? { equipo: e.equipo, enviados: e.enviados } : e)),
  };
});
