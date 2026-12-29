import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { crearBuzon } from '../ejemplos/buzon.js';

const datos = mkdtempSync(join(tmpdir(), 'guardian-'));
let proceso, base, extension, panel;

// Slack de mentira: el servidor de prueba manda aquí lo que iría a hooks.slack.com.
const slack = { recibidos: [], estado: 200 };
const falso = createServer(async (req, res) => {
  let texto = '';
  for await (const parte of req) texto += parte;
  if (slack.estado === 200) slack.recibidos.push(JSON.parse(texto).text);
  res.writeHead(slack.estado).end();
});
const desviar = "const real = fetch; globalThis.fetch = (u, o) => real(String(u).startsWith('https://hooks.slack.com/') ? process.env.SLACK_FALSO : u, o);";

before(async () => {
  await once(falso.listen(0, '127.0.0.1'), 'listening');
  proceso = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(desviar)}`, join(import.meta.dirname, '../servidor/servidor.js')],
    { env: { ...process.env, PUERTO: '0', DATOS: datos, SIN_CONSULTAS: '1', SLACK_FALSO: `http://127.0.0.1:${falso.address().port}/` } });
  const [linea] = await once(proceso.stdout, 'data');
  base = String(linea).match(/http:\/\/[\d.:]+/)[0];
  const s = JSON.parse(readFileSync(join(datos, 'secretos.json')));
  extension = `Bearer ${s.claveExtension}`;
  panel = `Basic ${Buffer.from(`ti:${s.clavePanel}`).toString('base64')}`;
});
after(async () => {
  proceso.kill();
  await once(proceso, 'exit');
  falso.close();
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

test('conecta el chat, avisa las claves expuestas y nunca muestra el enlace', async () => {
  const enlace = 'https://hooks.slack.com/services/T0/B0/secreto';
  const esperar = async (n) => { for (let i = 0; slack.recibidos.length < n && i < 40; i++) await new Promise((r) => setTimeout(r, 50)); };
  assert.equal((await pedir('/api/chat', extension, { enlace })).estado, 401);
  assert.equal((await pedir('/api/chat', panel, { enlace: 'http://127.0.0.1/' })).estado, 400);
  assert.equal((await pedir('/api/chat', panel, {})).estado, 400);
  slack.estado = 404;
  assert.equal((await pedir('/api/chat', panel, { enlace })).estado, 502);
  assert.equal((await pedir('/api/resumen', panel)).datos.chat.servicio, undefined);

  slack.estado = 200;
  assert.equal((await pedir('/api/chat', panel, { enlace })).estado, 200);
  await esperar(1); // el mensaje de prueba
  slack.recibidos.length = 0;
  const id = crypto.randomUUID();
  await evento('clave', 'https://tienda-falsa.com/entrar?token=privado', 'luis', id);
  await evento('clave', 'https://tienda-falsa.com/entrar', 'luis', id);
  await evento('aviso', 'https://tienda-falsa.com/', 'luis');
  await esperar(1);
  assert.equal(slack.recibidos.length, 1);
  assert.match(slack.recibidos[0], /luis la escribió en tienda-falsa\[\.\]com/);
  assert.doesNotMatch(slack.recibidos[0], /privado|entrar/);

  const r = (await pedir('/api/resumen', panel)).datos;
  assert.equal(r.chat.servicio, 'Slack');
  assert.ok(!JSON.stringify(r).includes('hooks.slack.com'));
  assert.ok(JSON.parse(readFileSync(join(datos, 'secretos.json'))).clavePanel);
  assert.equal((await pedir('/api/chat', panel, { enlace: null })).estado, 200);
  assert.ok(!readFileSync(join(datos, 'secretos.json'), 'utf8').includes('hooks.slack.com'));
  await evento('clave', 'https://tienda-falsa.com/entrar', 'maria');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(slack.recibidos.length, 1);
});

test('simulacro completo: envía, enseña y cuenta sin guardar quién fue', async (t) => {
  const { servidor: smtp, mensajes } = crearBuzon();
  t.after(() => smtp.close());
  await once(smtp.listen(0, '127.0.0.1'), 'listening');
  const correo = { servidor: '127.0.0.1', puerto: smtp.address().port, usuario: 'envios', clave: 'clave-smtp', remitente: 'avisos@miempresa.com', direccion: base };
  const personas = [0, 1, 2, 3, 4, 5].map((n) => `persona${n}@miempresa.com, Ventas`).join('\n');
  const nuevo = { plantilla: 'paquete', personas, autorizo: 'Gerencia' };
  for (const ruta of ['/api/simulacros', '/api/simulacros/correo', '/api/simulacros/prueba', '/api/simulacros/continuar', '/api/simulacros/detener']) assert.equal((await pedir(ruta, extension, {})).estado, 401, ruta);
  assert.equal((await pedir('/api/simulacros', panel, nuevo)).estado, 409);
  assert.equal((await pedir('/api/simulacros/correo', panel, { ...correo, puerto: 1 })).estado, 502);
  assert.equal((await pedir('/api/simulacros/correo', panel, { ...correo, remitente: 'a@otra.com' })).estado, 400);
  assert.equal((await pedir('/api/simulacros/correo', panel, correo)).estado, 200);
  assert.equal((await pedir('/api/simulacros/prueba', panel, { plantilla: 'paquete', para: 'ana@gmail.com' })).estado, 400);
  assert.equal((await pedir('/api/simulacros', panel, { ...nuevo, personas: `${personas}\nana@gmail.com, Ventas` })).estado, 400);
  assert.equal((await pedir('/api/simulacros', panel, nuevo)).estado, 200);
  for (let i = 0; mensajes.length < 6 && i < 60; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(mensajes.length, 6);

  const enlaces = mensajes.map((m) => m.texto.match(/http\S+/)[0]), ficha = enlaces[0].split('/').pop();
  const pagina = await fetch(enlaces[0]);
  assert.equal(pagina.status, 200);
  assert.doesNotMatch(await pagina.text(), /<input|<form/);
  const ver = async () => (await pedir('/api/simulacros', panel)).datos;
  assert.equal((await ver()).simulacros[0].clic, 0, 'abrir el enlace sin una persona no cuenta');
  assert.equal((await pedir(`/api/leccion?ficha=${ficha}`)).datos.plantilla.id, 'paquete');
  assert.equal((await pedir('/api/leccion?ficha=otra')).estado, 404);
  await pedir('/api/leccion', undefined, { ficha, paso: 'leyo' });
  await pedir('/api/leccion', undefined, { ficha: enlaces[2].split('/').pop(), paso: 'reporto' });
  const casos = (await pedir('/api/resumen', panel)).datos.pendientes.length;
  assert.equal((await evento('reporte', enlaces[1], 'persona1@miempresa.com')).estado, 200);

  const datos = await ver();
  assert.partialDeepStrictEqual(datos.simulacros[0], { enviados: 6, clic: 1, leyo: 1, reporto: 1 });
  assert.ok(!JSON.stringify(datos).includes('clave-smtp') && !/persona\d/.test(JSON.stringify(datos)));
  const resumen = (await pedir('/api/resumen', panel)).datos;
  assert.equal(resumen.pendientes.length, casos, 'el simulacro reportado no crea un caso');
  assert.ok(!JSON.stringify(resumen).includes('persona1@'));
});
