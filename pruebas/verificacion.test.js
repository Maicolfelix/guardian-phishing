import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { crearBuzon } from '../ejemplos/buzon.js';
import { crearTablas as crearAcceso } from '../servidor/acceso.js';
import { avisar, avisos, crearTablas, decidir, decidirContacto, llamar, proponerContacto, registrar, ver } from '../servidor/verificacion.js';

const empresa = { marcas: [{ nombre: 'bancolombia', dominios: ['bancolombia.com'] }], confiables: [], acceso: [] };
const persona = (nombre, pagos) => ({ correo: `${nombre}@miempresa.com`, nombre, pagos });
const laura = persona('laura', 1), jorge = persona('jorge', 2), elena = persona('elena', 2);
let db;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  crearAcceso(db);
  crearTablas(db);
  for (const u of [laura, jorge, elena]) db.prepare("INSERT INTO usuarios (correo, nombre, pagos, clave) VALUES (?, ?, ?, 'x')").run(u.correo, u.nombre, u.pagos);
  proponerContacto(db, laura, { nombre: 'Papelería Andina', telefono: '+57 601 555 0142', origen: 'Contrato de 2024' });
  decidirContacto(db, jorge, { id: 1, aprobar: true });
});
const falla = (estado, tarea) => assert.throws(tarea, (e) => e.estado === estado);
const pedido = (quien = laura, id = 1) => ver(db, quien, empresa).pedidos.find((p) => p.id === id);
const cuenta = { tipo: 'cuenta', contacto: 1, ultimos: '4821' }, pago = { ...cuenta, tipo: 'pago', beneficiario: 'Carlos Mora', monto: '12500000', moneda: 'COP' };
const confirma = { id: 1, resultado: 'confirma', hablo: 'Marta Díaz' };

test('el recorrido completo queda en el historial', () => {
  registrar(db, laura, cuenta);
  llamar(db, laura, { id: 1, resultado: 'no contesta' });
  falla(409, () => decidir(db, jorge, { id: 1, aprobar: true })); // sin llamada no hay aprobación
  falla(409, () => llamar(db, laura, { ...confirma, dato: '1111' }));
  assert.equal(pedido().estado, 'llamar');
  assert.equal(pedido().ultimos, undefined);
  llamar(db, laura, { ...confirma, dato: '4821' });
  assert.deepEqual(pedido().esperan.sort(), ['elena', 'jorge']);
  falla(403, () => decidir(db, laura, { id: 1, aprobar: true }));
  decidir(db, jorge, { id: 1, aprobar: true });
  falla(409, () => decidir(db, elena, { id: 1, aprobar: false, motivo: 'cambié de idea' }));
  assert.deepEqual(pedido().pasos.map((p) => `${p.quien} ${p.accion}`), ['laura registró el pedido', 'laura llamó y no contestaron', 'laura llamó y el dato no coincidió', 'laura llamó y lo confirmaron', 'jorge aprobó el pedido']);
});

test('ni quien registró ni quien llamó puede aprobar', () => {
  registrar(db, jorge, cuenta);
  llamar(db, elena, { ...confirma, dato: '4821' });
  for (const quien of [jorge, elena]) falla(403, () => decidir(db, quien, { id: 1, aprobar: true }));
  assert.deepEqual(pedido().esperan, []);
  // Aunque el programa fallara, la base de datos tampoco lo permite.
  for (const quien of [jorge, elena]) assert.throws(() => db.prepare("UPDATE pedidos SET estado = 'aprobado', aprobo = ? WHERE id = 1").run(quien.correo), /CHECK/);
  assert.throws(() => db.exec("INSERT INTO pedidos (tipo, contacto, beneficiario, ultimos, remitente, nota, registro, estado) VALUES ('cuenta', 1, 'x', '1234', '', '', 'a', 'aprobado')"), /CHECK/);
});

test('un teléfono nuevo o cambiado también necesita a otra persona', () => {
  proponerContacto(db, jorge, { nombre: 'PAPELERIA  andina', telefono: '300 555 0199', origen: 'Llegó por correo' });
  assert.equal(ver(db, elena, empresa).propuestas[0].antes, '+57 601 555 0142');
  falla(403, () => decidirContacto(db, jorge, { id: 2, aprobar: true }));
  falla(403, () => decidirContacto(db, laura, { id: 2, aprobar: true }));
  falla(400, () => registrar(db, laura, { ...cuenta, contacto: 2 }));
  registrar(db, laura, cuenta);
  decidirContacto(db, elena, { id: 2, aprobar: true });
  assert.deepEqual(ver(db, laura, empresa).contactos.map((c) => c.telefono), ['300 555 0199']);
  assert.equal(pedido().telefono, '+57 601 555 0142', 'un pedido abierto conserva el teléfono anterior');
  const haceDias = (n) => db.prepare('UPDATE contactos SET decidido = ?').run(new Date(Date.now() - n * 86_400_000).toISOString());
  haceDias(10);
  assert.partialDeepStrictEqual(ver(db, laura, empresa).contactos[0], { cambio: true, reciente: true });
  haceDias(31);
  assert.equal(ver(db, laura, empresa).contactos[0].reciente, false);
  assert.throws(() => db.exec("INSERT INTO contactos (nombre, telefono, origen, estado, propuso, decidio) VALUES ('x', '1', 'x', 'vigente', 'a', 'a')"), /CHECK/);
});

test('un pago se confirma con el monto dictado y un fraude no se puede aprobar', () => {
  registrar(db, laura, { ...pago, remitente: 'gerencia@bancol0mbia.com' });
  assert.equal(pedido().monto, undefined);
  assert.equal(pedido().sospecha.real, 'bancolombia.com');
  falla(409, () => llamar(db, laura, { ...confirma, dato: '1250000' }));
  llamar(db, laura, { id: 1, resultado: 'fraude', hablo: 'Marta Díaz' });
  falla(409, () => decidir(db, jorge, { id: 1, aprobar: true }));
  registrar(db, laura, pago);
  llamar(db, laura, { ...confirma, id: 2, dato: '12500000' });
  falla(400, () => decidir(db, jorge, { id: 2, aprobar: false, motivo: '' }));
  decidir(db, laura, { id: 2, aprobar: false, motivo: 'Estaba repetido' });
  assert.equal(pedido(laura, 2).estado, 'anulado');
});

test('nunca guarda una cuenta completa ni acepta datos a medias', () => {
  for (const malo of [{ ultimos: '48210' }, { ultimos: '12345678901' }, { ultimos: 'abcd' }, { contacto: 9 }, { tipo: 'otro' }, { nota: 'cuenta 123-456789-01' }, { nota: 'es la 4532 1234 5678 9010' }, { remitente: 'sin arroba' }]) falla(400, () => registrar(db, laura, { ...cuenta, ...malo }));
  for (const malo of [{ monto: 0 }, { monto: -5 }, { monto: 'x' }, { monto: 1.005 }, { moneda: 'XYZ' }, { beneficiario: '' }]) falla(400, () => registrar(db, laura, { ...pago, ...malo }));
  registrar(db, laura, { ...pago, nota: 'Son 12.500.000 y vence el 2026-12-30' });
  assert.equal(ver(db, laura, empresa).pedidos.length, 1);
});

test('el historial no se puede cambiar ni borrar', () => {
  assert.throws(() => db.exec("UPDATE historial SET quien = 'otro'"), /no se modifica/);
  assert.throws(() => db.exec('DELETE FROM historial'), /no se borra/);
});

const abrirBuzon = async (t, opciones) => {
  const { servidor, mensajes } = crearBuzon(opciones);
  t.after(() => servidor.close());
  await once(servidor.listen(0, '127.0.0.1'), 'listening');
  return { mensajes, correo: { servidor: '127.0.0.1', puerto: servidor.address().port, usuario: '', clave: '', remitente: 'avisos@miempresa.com' } };
};

test('avisa una vez a cada quien que puede aprobar, sin enlaces ni detalles', async (t) => {
  const { mensajes, correo } = await abrirBuzon(t);
  const enviar = async () => { mensajes.length = 0; await avisar(db, correo, 'Mi Empresa'); return mensajes.map((m) => m.para); };
  registrar(db, laura, cuenta);
  assert.deepEqual(await enviar(), [], 'antes de la llamada no hay nada que aprobar');
  llamar(db, elena, { ...confirma, dato: '4821' });
  assert.deepEqual(await enviar(), ['jorge@miempresa.com'], 'ni a quien registró ni a quien llamó');
  assert.deepEqual(pedido().avisados, ['jorge']);

  const [{ asunto, texto, html, crudo, de }] = mensajes;
  assert.match(de, /Guardián de Mi Empresa <avisos@miempresa\.com>/);
  assert.match(crudo, /^Auto-Submitted: auto-generated/m);
  for (const parte of [asunto, texto, html]) assert.doesNotMatch(parte, /https?:|www\.|href|<a |miempresa\.com|4821|Papeler|Marta|laura|elena|555/i);
  assert.match(texto, /Un pedido de pago/);
  assert.deepEqual(await enviar(), [], 'no se repite');

  for (const id of [2, 3]) { registrar(db, laura, pago); llamar(db, laura, { ...confirma, id, dato: '12500000' }); }
  db.prepare("UPDATE usuarios SET clave = NULL WHERE correo = 'elena@miempresa.com'").run();
  assert.deepEqual(await enviar(), ['jorge@miempresa.com'], 'elena no puede entrar todavía');
  assert.match(mensajes[0].texto, /^2 pedidos de pago/);
  assert.doesNotMatch(mensajes[0].texto, /12|COP|Carlos/);
  db.exec("UPDATE usuarios SET clave = 'x'");
  decidir(db, jorge, { id: 2, aprobar: true });
  assert.deepEqual(await enviar(), ['elena@miempresa.com']);
  assert.match(mensajes[0].texto, /^Un pedido/, 'el que ya se aprobó no cuenta');
  db.exec("UPDATE usuarios SET activo = 0; DELETE FROM avisos_pago");
  assert.deepEqual(await enviar(), [], 'nunca a una cuenta desactivada');
});

test('si el correo falla se reintenta, y una dirección que no existe no detiene a las demás', async (t) => {
  const { mensajes, correo } = await abrirBuzon(t, { rechazar: (para) => (para.startsWith('elena') ? '550 no existe' : null) });
  registrar(db, laura, cuenta);
  llamar(db, laura, { ...confirma, dato: '4821' });
  await assert.rejects(avisar(db, { ...correo, puerto: 1 }, 'Mi Empresa'), /no responde/);
  assert.equal(avisos(db).faltan.length, 2);
  await avisar(db, correo, 'Mi Empresa');
  assert.deepEqual(mensajes.map((m) => m.para), ['jorge@miempresa.com']);
  assert.deepEqual(avisos(db), { faltan: [], rechazados: ['elena@miempresa.com'] });
  assert.deepEqual(pedido().avisados, ['jorge']);
  decidir(db, jorge, { id: 1, aprobar: true });
  assert.deepEqual(avisos(db), { faltan: [], rechazados: [] }, 'una vez aprobado ya no es un problema');
});
