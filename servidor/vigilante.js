// Vigilante: busca dominios ya registrados que se parecen al de la empresa.
import { randomUUID } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { domainToASCII } from 'node:url';
import { dominioBase, esDe } from '../extension/detector.js';

const SIMILARES = {
  a: ['4', 'á', 'e'], b: ['d'], c: ['k'], d: ['b'], e: ['3', 'é', 'a'], g: ['q', '9'], i: ['1', 'l', 'í'], k: ['c'], l: ['1', 'i'],
  m: ['rn', 'n'], n: ['m', 'ñ'], o: ['0', 'ó'], q: ['g'], s: ['5', 'z'], t: ['7'], u: ['ú', 'v'], v: ['u'], w: ['vv'], y: ['i'], z: ['s'],
};
const PALABRAS = [
  'login', 'acceso', 'cuenta', 'clientes', 'pagos', 'factura', 'facturacion', 'soporte', 'seguro', 'seguridad', 'portal',
  'verificacion', 'empleados', 'nomina', 'correo', 'support', 'secure', 'online', 'ayuda', 'premios',
];
const TERMINACIONES = ['com', 'net', 'org', 'co', 'com.co', 'info', 'online', 'site', 'store', 'shop', 'xyz', 'top', 'app', 'live', 'click'];
const TERMINACIONES_COMUNES = ['com', 'net', 'co'];

const DIA = 86_400_000;

// Las direcciones que probaría un estafador. Las letras cambiadas usan pocas terminaciones; el nombre exacto y las palabras de carnada, todas.
export function variantes(original) {
  const dominio = dominioBase(original);
  const nombre = dominio.split('.')[0];
  const propia = dominio.slice(nombre.length + 1);
  const errores = new Set([`${nombre}s`]);
  for (let i = 0; i < nombre.length; i++) {
    const [antes, letra, despues] = [nombre.slice(0, i), nombre[i], nombre.slice(i + 1)];
    errores.add(antes + despues).add(antes + letra + letra + despues);
    if (antes) errores.add(`${antes}-${letra}${despues}`);
    if (despues) errores.add(antes + despues[0] + letra + despues.slice(1));
    for (const otra of SIMILARES[letra] ?? []) errores.add(antes + otra + despues);
  }
  const carnadas = PALABRAS.flatMap((p) => [`${nombre}-${p}`, `${p}-${nombre}`, `${nombre}${p}`]);
  const combinar = (nombres, terminaciones) => [...nombres].flatMap((n) => [...new Set([propia, ...terminaciones])].map((t) => domainToASCII(`${n}.${t}`)));
  const todas = new Set([...combinar([nombre, ...carnadas], TERMINACIONES), ...combinar(errores, TERMINACIONES_COMUNES)]);
  todas.delete(dominio);
  return [...todas].filter((d) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\./.test(d));
}

const noExiste = (e) => e.code === 'ENOTFOUND' || e.code === 'ENODATA';

// Un dominio registrado siempre tiene servidores de nombres (NS), aunque todavía no tenga página.
export async function buscar(original, resolver = new Resolver({ timeout: 3000, tries: 2 })) {
  const existe = (d) => resolver.resolveNs(d).then(() => true, (e) => { if (noExiste(e)) return false; throw e; });
  // Con MX el dominio recibe correo. null significa que no se pudo saber.
  const tieneCorreo = (d) => resolver.resolveMx(d).then((r) => Number(r.some((m) => m.exchange && m.exchange !== '.')), (e) => (noExiste(e) ? 0 : null));

  const inventado = await existe(`${randomUUID()}.com`).catch(() => { throw new Error('El DNS no responde. Revisa la conexión del servidor.'); });
  if (inventado) throw new Error('El DNS de esta red dice que existe cualquier dominio, así que no sirve para vigilar. Usa otro, como 1.1.1.1.');

  const lista = variantes(original);
  const pendientes = lista.values();
  const hallados = [];
  let fallas = 0;
  await Promise.all(Array.from({ length: 25 }, async () => {
    for (const dominio of pendientes) {
      try {
        if (await existe(dominio)) hallados.push({ dominio, correo: await tieneCorreo(dominio) });
      } catch { fallas++; }
    }
  }));
  if (fallas > lista.length / 5) throw new Error('El DNS dejó muchas consultas sin responder. Se intentará más tarde.');
  return { probados: lista.length, hallados };
}

export const crearTablas = (db) => db.exec(`
  CREATE TABLE IF NOT EXISTS vigilados (
    dominio TEXT PRIMARY KEY, original TEXT NOT NULL, correo INTEGER, nuevo INTEGER NOT NULL,
    visto TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
  );
  CREATE TABLE IF NOT EXISTS revisiones (original TEXT PRIMARY KEY, fecha TEXT NOT NULL, probados INTEGER NOT NULL);
`);

// Guarda lo encontrado y marca como nuevo solo lo que merece una alerta.
export async function vigilar(db, original, { oficiales, fechaRegistro, resolver }) {
  const { probados, hallados } = await buscar(original, resolver);
  const primeraVez = !db.prepare('SELECT 1 FROM revisiones WHERE original = ?').get(original);
  const guardar = db.prepare(`
    INSERT INTO vigilados (dominio, original, correo, nuevo) VALUES (?, ?, ?, ?)
    ON CONFLICT (dominio) DO UPDATE SET correo = COALESCE(excluded.correo, correo),
      nuevo = MAX(nuevo, COALESCE(correo = 0 AND excluded.correo = 1, 0)) -- un dominio dormido que activa el correo también es alerta`);
  for (const { dominio, correo } of hallados) {
    if (esDe(dominio, oficiales)) continue;
    const creado = await fechaRegistro(dominio);
    // Sin fecha de registro, es nuevo si no estaba en la primera revisión.
    guardar.run(dominio, original, correo, Number(creado ? Date.now() - Date.parse(creado) < 90 * DIA : !primeraVez));
  }
  db.prepare('INSERT OR REPLACE INTO revisiones VALUES (?, ?, ?)').run(original, new Date().toISOString(), probados);
}
