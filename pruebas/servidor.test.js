import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';

const datos = mkdtempSync(join(tmpdir(), 'guardian-'));
let proceso, base, extension, panel;

before(async () => {
  proceso = spawn(process.execPath, [join(import.meta.dirname, '../servidor/servidor.js')], { env: { ...process.env, PUERTO: '0', DATOS: datos, SIN_CONSULTAS: '1' } });
  const [linea] = await once(proceso.stdout, 'data');
  base = String(linea).match(/http:\/\/[\d.:]+/)[0];
  const s = JSON.parse(readFileSync(join(datos, 'secretos.json')));
  extension = `Bearer ${s.claveExtension}`;
  panel = `Basic ${Buffer.from(`ti:${s.clavePanel}`).toString('base64')}`;
});
after(async () => {
  proceso.kill();
  await once(proceso, 'exit');
  rmSync(datos, { recursive: true, force: true });
});

const pedir = async (ruta, authorization, cuerpo, tipo = 'application/json') => {
  const r = await fetch(base + ruta, { method: cuerpo ? 'POST' : 'GET', headers: { ...(authorization && { authorization }), ...(cuerpo && { 'content-type': tipo }) }, body: cuerpo && JSON.stringify(cuerpo) });
  return { estado: r.status, datos: await r.json().catch(() => null) };
};
const evento = (tipo, url, usuario = 'ana', id = crypto.randomUUID()) => pedir('/api/eventos', extension, { id, tipo, url, usuario });

test('cada clave abre solo su parte', async () => {
  assert.equal((await pedir('/api/resumen')).estado, 401);
  assert.equal((await pedir('/api/resumen', extension)).estado, 401);
  assert.equal((await pedir('/api/config', panel)).estado, 401);
  assert.equal((await pedir('/api/eventos', undefined, { tipo: 'reporte' })).estado, 401);
  assert.equal((await pedir('/api/config', extension)).estado, 200);
});

test('rechaza entradas inválidas y formularios de otros sitios', async () => {
  assert.equal((await evento('reporte', 'javascript:alert(1)')).estado, 400);
  assert.equal((await evento('otro', 'https://a.com')).estado, 400);
  assert.equal((await pedir('/api/eventos', extension, { url: 'x'.repeat(20000) })).estado, 413);
  assert.equal((await pedir('/api/decisiones', panel, { dominio: 'a.com', lista: 'bloqueado' }, 'text/plain')).estado, 415);
});

test('del reporte al bloqueo para todos', async () => {
  const id = crypto.randomUUID();
  await evento('reporte', 'https://www.micros0ft-login.com/entrar?correo=ana@miempresa.com', 'ana', id);
  await evento('reporte', 'https://www.micros0ft-login.com/entrar', 'ana', id); // reintento: no se duplica
  await evento('ignoro', 'https://www.micros0ft-login.com/', 'luis');
  let r = (await pedir('/api/resumen', panel)).datos;
  assert.equal(r.pendientes.length, 1);
  assert.partialDeepStrictEqual(r.pendientes[0], { dominio: 'micros0ft-login.com', reportaron: 1, siguieron: 1, real: 'microsoft.com' });
  const detalle = (await pedir('/api/caso?dominio=micros0ft-login.com', panel)).datos;
  assert.equal(detalle.length, 2);
  assert.ok(!JSON.stringify(detalle).includes('ana@miempresa.com'), 'no guarda parámetros');

  await pedir('/api/decisiones', panel, { dominio: 'micros0ft-login.com', lista: 'bloqueado' });
  assert.deepEqual((await pedir('/api/config', extension)).datos.bloqueados, ['micros0ft-login.com']);
  await evento('bloqueo', 'https://www.micros0ft-login.com/');
  r = (await pedir('/api/resumen', panel)).datos;
  assert.equal(r.pendientes.length, 0);
  assert.equal(r.decisiones[0].detenidos, 1);
  assert.equal(r.actividad.length, 14);
  assert.partialDeepStrictEqual(r.actividad.at(-1), { frenados: 0, riesgos: 1 }); // 1 ignoro y 1 bloqueo: el bloqueo compensa el aviso previo
});

test('no deja bloquear por error un sitio oficial', async () => {
  for (const dominio of ['google.com', 'mail.google.com', 'https://miempresa.com/x']) {
    assert.equal((await pedir('/api/decisiones', panel, { dominio, lista: 'bloqueado' })).estado, 409, dominio);
  }
});

test('un sitio seguro vuelve a la lista si lo reportan de nuevo', async () => {
  await evento('reporte', 'https://proveedor.com/');
  await pedir('/api/decisiones', panel, { dominio: 'proveedor.com', lista: 'confiable' });
  assert.equal((await pedir('/api/resumen', panel)).datos.pendientes.length, 0);
  await new Promise((r) => setTimeout(r, 5));
  await evento('reporte', 'https://proveedor.com/factura');
  assert.equal((await pedir('/api/resumen', panel)).datos.pendientes[0].dominio, 'proveedor.com');
});

test('una clave expuesta queda abierta hasta que TI la resuelve', async () => {
  const id = crypto.randomUUID();
  await evento('clave', 'https://falso.xyz/', 'ana', id);
  assert.equal((await pedir('/api/resumen', panel)).datos.claves.length, 1);
  await pedir('/api/claves', panel, { id });
  assert.equal((await pedir('/api/resumen', panel)).datos.claves.length, 0);
});

test('lo que encuentra el vigilante llega al panel y se puede bloquear', async () => {
  const db = new DatabaseSync(join(datos, 'guardian.db'));
  db.exec("INSERT INTO vigilados (dominio, original, correo, nuevo) VALUES ('miempresa-pagos.com', 'miempresa.com', 1, 1), ('miempresa.net', 'miempresa.com', 0, 0)");
  db.close();
  let r = (await pedir('/api/resumen', panel)).datos;
  assert.partialDeepStrictEqual(r.pendientes.find((c) => c.dominio === 'miempresa-pagos.com'), { host: 'miempresa-pagos.com', real: 'miempresa.com', abrieron: 0, vigilado: { correo: 1 } });
  assert.deepEqual(r.vigilante.existentes.map((v) => v.dominio), ['miempresa.net']);
  for (const dominio of ['miempresa-pagos.com', 'miempresa.net']) await pedir('/api/decisiones', panel, { dominio, lista: 'bloqueado' });
  r = (await pedir('/api/resumen', panel)).datos;
  assert.ok(!r.pendientes.some((c) => c.dominio === 'miempresa-pagos.com'));
  assert.equal(r.vigilante.existentes.length, 0);
  assert.ok((await pedir('/api/config', extension)).datos.bloqueados.includes('miempresa-pagos.com'));
  assert.equal((await pedir('/api/vigilar', extension, {})).estado, 401);
});
