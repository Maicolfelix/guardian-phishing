// Usuarios del panel. Cada persona elige su propia clave con una invitación y nadie más la conoce, ni siquiera TI.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { correoDe } from './simulador.js';

export class ErrorHttp extends Error {
  constructor(estado, mensaje) { super(mensaje); this.estado = estado; }
}

const DURA = 12 * 3_600_000, INVITACION = 3 * 86_400_000, BLOQUEO = 15 * 60_000, INTENTOS = 5;
// ponytail: las sesiones viven en memoria. Al reiniciar el servidor hay que entrar de nuevo.
const sesiones = new Map(), intentos = new Map();

export const crearTablas = (db) => db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    correo TEXT PRIMARY KEY, nombre TEXT NOT NULL, clave TEXT,
    ti INTEGER NOT NULL DEFAULT 0 CHECK (ti IN (0, 1)),
    pagos INTEGER NOT NULL DEFAULT 0 CHECK (pagos IN (0, 1, 2)), -- 1 registra pedidos, 2 también aprueba
    activo INTEGER NOT NULL DEFAULT 1, invitacion TEXT, vence INTEGER
  );
  CREATE TABLE IF NOT EXISTS historial (
    id INTEGER PRIMARY KEY, fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
    quien TEXT NOT NULL, accion TEXT NOT NULL, detalle TEXT NOT NULL DEFAULT '', pedido INTEGER
  );
  CREATE TRIGGER IF NOT EXISTS historial_no_cambia BEFORE UPDATE ON historial BEGIN SELECT RAISE(ABORT, 'El historial no se modifica'); END;
  CREATE TRIGGER IF NOT EXISTS historial_no_se_borra BEFORE DELETE ON historial BEGIN SELECT RAISE(ABORT, 'El historial no se borra'); END;
`);

export const anotar = (db, quien, accion, detalle = '', pedido = null) =>
  db.prepare('INSERT INTO historial (quien, accion, detalle, pedido) VALUES (?, ?, ?, ?)').run(quien.correo, accion, detalle, pedido);

// El cambio y su línea en el historial se guardan juntos, o no se guarda ninguno.
export function junto(db, tarea) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = tarea(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const limpio = (texto, maximo = 80) => String(texto ?? '').replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, maximo);

// ---------- Claves ----------

const huella = (t) => createHash('sha256').update(String(t)).digest('hex');
export const iguales = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

const derivar = promisify(scrypt);
async function cifrar(clave, sal = randomBytes(16).toString('base64url')) {
  const bytes = await derivar(String(clave).normalize('NFKC'), sal, 32, { N: 2 ** 15, r: 8, p: 3, maxmem: 2 ** 26 });
  return `${sal}.${bytes.toString('base64url')}`;
}

function claveValida(clave, correo) {
  if (typeof clave !== 'string' || clave.length < 12) throw new ErrorHttp(400, 'La clave debe tener al menos 12 caracteres. Una frase corta funciona bien.');
  if (clave.length > 200) throw new ErrorHttp(400, 'La clave es demasiado larga.');
  const nombre = correo.split('@')[0];
  if ((nombre.length > 3 && clave.toLowerCase().includes(nombre)) || new Set(clave).size < 5) throw new ErrorHttp(400, 'Esa clave es fácil de adivinar. Usa una frase que no tenga tu nombre.');
  return clave;
}

const buscar = (db, correo) => db.prepare('SELECT * FROM usuarios WHERE correo = ?').get(correo);

// ponytail: el bloqueo es por cuenta. Quien esté en la red puede bloquear a otro 15 minutos, pero no adivinar su clave.
export async function comprobarClave(db, texto, clave) {
  const correo = limpio(texto, 200).toLowerCase(), ahora = Date.now();
  for (const [c, i] of intentos) if (i.hasta < ahora) intentos.delete(c);
  const n = (intentos.get(correo)?.n ?? 0) + 1;
  if (n > INTENTOS) throw new ErrorHttp(429, 'Demasiados intentos con esta cuenta. Espera 15 minutos.');
  intentos.set(correo, { n, hasta: ahora + BLOQUEO }); // se cuenta antes de calcular: así no sirve probar muchas a la vez
  const u = buscar(db, correo);
  // Con una cuenta que no existe se hace el mismo trabajo, para no revelar cuáles existen por el tiempo de respuesta.
  const guardada = u?.clave ?? 'nadie.nada';
  const bien = iguales(await cifrar(clave ?? '', guardada.split('.')[0]), guardada);
  if (!bien || !u.activo) throw new ErrorHttp(403, 'El correo o la clave no coinciden.');
  intentos.delete(correo);
  return u;
}

// ---------- Sesiones ----------

const GALLETA = '__Host-sesion';
const galleta = (valor, segundos) => `${GALLETA}=${valor}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${segundos}`;
const idDe = (req) => req.headers.cookie?.match(/(?:^|;\s*)__Host-sesion=([\w-]{43})(?:;|$)/)?.[1];

export function abrirSesion(res, correo) {
  for (const [id, s] of sesiones) if (s.vence < Date.now()) sesiones.delete(id);
  const id = randomBytes(32).toString('base64url');
  sesiones.set(id, { correo, vence: Date.now() + DURA });
  res.setHeader('Set-Cookie', galleta(id, DURA / 1000));
}

export function cerrarSesion(req, res) {
  sesiones.delete(idDe(req));
  res.setHeader('Set-Cookie', galleta('', 0));
}

// Los permisos se leen en cada petición: si TI los cambia o desactiva la cuenta, vale de inmediato.
export function quienEs(db, req) {
  const s = sesiones.get(idDe(req));
  const u = s && s.vence > Date.now() && buscar(db, s.correo);
  if (!u?.activo) throw new ErrorHttp(401, 'Entra con tu usuario.');
  return u;
}

// ---------- Cuentas ----------

const PAGOS = ['no usa pagos', 'registra pagos', 'registra y aprueba pagos'];
const permisos = (u) => (u.activo ? [u.ti ? 'administra el panel de TI' : 'sin panel de TI', PAGOS[u.pagos]].join(', ') : 'cuenta desactivada');

function identidad({ correo, nombre }, dominio) {
  const bueno = correoDe(dominio)(correo);
  if (!bueno) throw new ErrorHttp(400, `Usa un correo de ${dominio}.`);
  const como = limpio(nombre);
  if (como.length < 3) throw new ErrorHttp(400, 'Escribe el nombre completo de la persona.');
  return { correo: bueno, nombre: como };
}

export const hayUsuarios = (db) => !!db.prepare('SELECT 1 FROM usuarios').get();

// La primera cuenta, o recuperar el acceso de TI. Solo puede quien lee los archivos del servidor, y no da permiso sobre los pagos.
export async function entrarConServidor(db, datos, dominio) {
  const { correo, nombre } = identidad(datos, dominio);
  const clave = await cifrar(claveValida(datos.clave, correo));
  junto(db, () => {
    db.prepare(`INSERT INTO usuarios (correo, nombre, clave, ti) VALUES (?, ?, ?, 1)
      ON CONFLICT (correo) DO UPDATE SET nombre = excluded.nombre, clave = excluded.clave, ti = 1, pagos = 0, activo = 1, invitacion = NULL`).run(correo, nombre, clave);
    anotar(db, { correo }, 'entró con la clave del servidor', `${nombre} administra el panel de TI`);
  });
  olvidar(correo);
  return correo;
}

function olvidar(correo) {
  for (const [id, s] of sesiones) if (s.correo === correo) sesiones.delete(id);
  intentos.delete(correo);
}

export function guardarUsuario(db, quien, datos, dominio) {
  const { correo, nombre } = identidad(datos, dominio);
  const nuevo = { ti: Number(!!datos.ti), pagos: Number(datos.pagos), activo: Number(datos.activo ?? 1) };
  if (![0, 1, 2].includes(nuevo.pagos) || ![0, 1].includes(nuevo.activo)) throw new ErrorHttp(400, 'Permiso desconocido');
  const antes = buscar(db, correo);
  if (antes && datos.nuevo) throw new ErrorHttp(409, `${correo} ya tiene una cuenta.`);
  if (!antes && !datos.nuevo) throw new ErrorHttp(404, 'Esa cuenta no existe.');
  if (correo === quien.correo && !(nuevo.ti && nuevo.activo)) throw new ErrorHttp(409, 'No puedes quitarte tu propio acceso. Pídeselo a otra persona de TI.');
  junto(db, () => {
    db.prepare(`INSERT INTO usuarios (correo, nombre, ti, pagos, activo) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (correo) DO UPDATE SET nombre = excluded.nombre, ti = excluded.ti, pagos = excluded.pagos, activo = excluded.activo`)
      .run(correo, nombre, nuevo.ti, nuevo.pagos, nuevo.activo);
    if (!antes) anotar(db, quien, 'creó una cuenta', `${nombre} (${correo}): ${permisos(nuevo)}`);
    else if (permisos(antes) !== permisos(nuevo) || antes.nombre !== nombre) anotar(db, quien, 'cambió una cuenta', `${antes.nombre === nombre ? nombre : `${antes.nombre}, ahora ${nombre}`} (${correo}): ${permisos(nuevo)}. Antes: ${permisos(antes)}`);
  });
}

// La clave anterior sigue sirviendo hasta que la persona use la invitación.
export function invitar(db, quien, texto) {
  const u = buscar(db, limpio(texto, 200).toLowerCase());
  if (!u?.activo) throw new ErrorHttp(404, 'Esa cuenta no existe o está desactivada.');
  const codigo = randomBytes(32).toString('base64url');
  junto(db, () => {
    db.prepare('UPDATE usuarios SET invitacion = ?, vence = ? WHERE correo = ?').run(huella(codigo), Date.now() + INVITACION, u.correo);
    anotar(db, quien, 'creó una invitación', `Para que ${u.nombre} (${u.correo}) elija su clave`);
  });
  return { codigo };
}

export async function aceptarInvitacion(db, { codigo, clave }) {
  const sello = huella(codigo);
  const u = db.prepare('SELECT * FROM usuarios WHERE invitacion = ? AND vence > ? AND activo').get(sello, Date.now());
  if (!u) throw new ErrorHttp(410, 'Esta invitación ya se usó o venció. Pide otra a TI.');
  const cifrada = await cifrar(claveValida(clave, u.correo));
  junto(db, () => {
    const { changes } = db.prepare('UPDATE usuarios SET clave = ?, invitacion = NULL WHERE correo = ? AND invitacion = ?').run(cifrada, u.correo, sello);
    if (!changes) throw new ErrorHttp(410, 'Esta invitación ya se usó o venció. Pide otra a TI.');
    anotar(db, u, 'eligió su clave');
  });
  olvidar(u.correo);
  return u.correo;
}

export const cambios = (db) => db.prepare(`SELECT h.fecha, COALESCE(u.nombre, h.quien) AS quien, h.accion, h.detalle
  FROM historial h LEFT JOIN usuarios u ON u.correo = h.quien WHERE h.pedido IS NULL ORDER BY h.id DESC LIMIT 100`).all();

export const verUsuarios = (db) => ({
  usuarios: db.prepare('SELECT correo, nombre, ti, pagos, activo, clave IS NOT NULL AS lista, invitacion IS NOT NULL AND vence > ? AS invitada FROM usuarios ORDER BY activo DESC, nombre').all(Date.now()),
  cambios: cambios(db),
});
