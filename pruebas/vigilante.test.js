import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { analizar } from '../extension/detector.js';
import { buscar, crearTablas, variantes, vigilar } from '../servidor/vigilante.js';

const error = (code) => Object.assign(new Error(code), { code });
// DNS de mentira: { 'dominio.com': tieneCorreo }
const dns = (registrados) => ({
  async resolveNs(d) { if (!(d in registrados)) throw error('ENOTFOUND'); return ['ns1.ejemplo.com']; },
  async resolveMx(d) { if (!registrados[d]) throw error('ENODATA'); return [{ exchange: 'mx.ejemplo.com' }]; },
});
const haceDias = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

test('genera las variantes que usaría un estafador', () => {
  const lista = variantes('miempresa.com');
  for (const d of ['miempresa.co', 'miempresa.com.co', 'rniempresa.com', 'miempresa-pagos.com', 'soporte-miempresa.xyz', 'miemrpesa.com', 'miempres.com', 'm1empresa.net', 'mi-empresa.co', 'miempresas.com']) assert.ok(lista.includes(d), d);
  assert.ok(!lista.includes('miempresa.com'));
  assert.equal(new Set(lista).size, lista.length);
  assert.ok(variantes('www.miempresa.com.co').includes('miempresa-pagos.com.co'));
});

test('el detector de la extensión también avisa en todas las variantes', () => {
  const config = { marcas: [{ nombre: 'miempresa', dominios: ['miempresa.com'] }], confiables: [], acceso: [] };
  assert.deepEqual(variantes('miempresa.com').filter((d) => analizar(`https://${d}/`, config).nivel === 'ok'), []);
});

test('alerta solo por lo nuevo', async () => {
  const db = new DatabaseSync(':memory:');
  crearTablas(db);
  const fechas = { 'miempresa.net': haceDias(3000), 'miempresa-pagos.com': haceDias(5), 'miempres.com': haceDias(2000) };
  const revisar = (registrados) => vigilar(db, 'miempresa.com', { oficiales: ['miempresa.org'], fechaRegistro: async (d) => fechas[d], resolver: dns(registrados) });
  const nuevos = () => db.prepare('SELECT dominio FROM vigilados WHERE nuevo ORDER BY dominio').all().map((f) => f.dominio);

  await revisar({ 'miempresa.net': true, 'miempresa.co': false, 'miempresa-pagos.com': true, 'miempresa.org': true });
  assert.deepEqual(nuevos(), ['miempresa-pagos.com'], 'en la primera revisión solo alerta por el registro reciente');
  assert.equal(db.prepare("SELECT 1 FROM vigilados WHERE dominio = 'miempresa.org'").get(), undefined, 'ignora los dominios propios');

  await revisar({ 'miempresa.net': true, 'miempresa.co': false, 'miempresa-pagos.com': true, 'miempresa.xyz': false, 'miempres.com': false });
  assert.deepEqual(nuevos(), ['miempresa-pagos.com', 'miempresa.xyz'], 'aparece uno sin fecha; el antiguo no alerta');

  await revisar({ 'miempresa.net': true, 'miempresa.co': true });
  assert.deepEqual(nuevos(), ['miempresa-pagos.com', 'miempresa.co', 'miempresa.xyz'], 'alerta si un dominio dormido activa el correo');
});

test('si el DNS falla no da por hecha la revisión', async () => {
  const db = new DatabaseSync(':memory:');
  crearTablas(db);
  const con = (resolver) => vigilar(db, 'miempresa.com', { oficiales: [], fechaRegistro: async () => null, resolver });
  await assert.rejects(con({ resolveNs: async () => { throw error('ETIMEOUT'); } }), /no responde/);
  await assert.rejects(con({ resolveNs: async () => ['x'] }), /cualquier dominio/);
  let n = 0;
  await assert.rejects(con({ resolveNs: async () => { throw error(n++ ? 'ESERVFAIL' : 'ENOTFOUND'); } }), /sin responder/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM revisiones').get().n, 0);
  assert.equal((await buscar('miempresa.com', dns({}))).hallados.length, 0);
});
