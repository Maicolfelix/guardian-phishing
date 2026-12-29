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
let proceso, base, extension, panel, clavePanel;
const CLAVE = 'una frase de prueba';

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
  clavePanel = s.clavePanel;
  panel = await entrar('/api/ingreso/servidor', { clavePanel, correo: 'ti@miempresa.com', nombre: 'Persona de TI', clave: CLAVE });
});
after(async () => {
  proceso.kill();
  await once(proceso, 'exit');
  falso.close();
  rmSync(datos, { recursive: true, force: true });
});

// Cada petición va con la clave de la extensión o con la sesión de una persona.
const pedir = async (ruta, permiso, cuerpo, tipo = 'application/json') => {
  const r = await fetch(base + ruta, { method: cuerpo ? 'POST' : 'GET', headers: { ...(permiso && { [/^(Bearer|Basic) /.test(permiso) ? 'authorization' : 'cookie']: permiso }), ...(cuerpo && { 'content-type': tipo }) }, body: cuerpo && JSON.stringify(cuerpo) });
  return { estado: r.status, datos: await r.json().catch(() => null), galleta: r.headers.get('set-cookie') };
};
const entrar = async (ruta, cuerpo) => (await pedir(ruta, undefined, cuerpo)).galleta?.split(';')[0];
const evento = (tipo, url, usuario = 'ana', id = crypto.randomUUID()) => pedir('/api/eventos', extension, { id, tipo, url, usuario });

test('cada clave abre solo su parte', async () => {
  assert.equal((await pedir('/api/resumen')).estado, 401);
  assert.equal((await pedir('/api/resumen', extension)).estado, 401);
  assert.equal((await pedir('/api/config', panel)).estado, 401);
  assert.equal((await pedir('/api/eventos', undefined, { tipo: 'reporte' })).estado, 401);
  assert.equal((await pedir('/api/config', extension)).estado, 200);
  assert.equal((await pedir('/api/resumen', `Basic ${btoa(`ti:${clavePanel}`)}`)).estado, 401, 'la clave compartida ya no abre el panel');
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

test('usuarios: cada quien elige su clave, y los permisos y bloqueos valen de inmediato', async () => {
  assert.match((await pedir('/api/ingreso', undefined, { correo: 'ti@miempresa.com', clave: CLAVE })).galleta, /^__Host-sesion=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await pedir('/api/ingreso/servidor', undefined, { clavePanel: 'x', correo: 'intruso@miempresa.com', nombre: 'Intruso', clave: CLAVE })).estado, 403);
  const crear = (datos, quien = panel) => pedir('/api/usuarios', quien, { nuevo: true, nombre: 'Laura Ruiz', correo: 'laura@miempresa.com', pagos: 1, ...datos });
  assert.equal((await crear({ correo: 'laura@gmail.com' })).estado, 400);
  assert.equal((await crear({ pagos: 7 })).estado, 400);
  assert.equal((await crear({})).estado, 200);
  assert.equal((await crear({ pagos: 2 })).estado, 409, 'crear no cambia una cuenta que ya existe');
  assert.equal((await pedir('/api/ingreso', undefined, { correo: 'laura@miempresa.com', clave: '' })).estado, 403, 'sin clave elegida no se entra');

  const { codigo } = (await pedir('/api/usuarios/invitacion', panel, { correo: 'laura@miempresa.com' })).datos;
  assert.equal((await pedir('/api/ingreso/invitacion', undefined, { codigo, clave: 'corta' })).estado, 400);
  assert.equal((await pedir('/api/ingreso/invitacion', undefined, { codigo, clave: 'laura-laura-laura' })).estado, 400);
  // Dos personas usan la misma invitación a la vez: entra una sola.
  const usos = await Promise.all([1, 2].map((n) => pedir('/api/ingreso/invitacion', undefined, { codigo, clave: `${CLAVE} ${n}` })));
  assert.deepEqual(usos.map((u) => u.estado).sort(), [200, 410]);
  const laura = usos.find((u) => u.estado === 200).galleta.split(';')[0];

  assert.equal((await pedir('/api/yo', laura)).datos.nombre, 'Laura Ruiz');
  assert.equal((await pedir('/api/pagos', laura)).estado, 200);
  for (const ruta of ['/api/resumen', '/api/usuarios', '/api/simulacros']) assert.equal((await pedir(ruta, laura)).estado, 403, ruta);
  assert.equal((await crear({ correo: 'otra@miempresa.com' }, laura)).estado, 403);
  assert.equal((await pedir('/api/pagos', panel)).estado, 403, 'TI no ve los pagos si nadie le dio permiso');
  assert.equal((await pedir('/api/usuarios', panel, { correo: 'ti@miempresa.com', nombre: 'Persona de TI', ti: 0, pagos: 0 })).estado, 409);

  // Seis intentos a la vez: el sexto ni se calcula. Después tampoco sirve la clave correcta.
  const malos = await Promise.all(Array.from({ length: 6 }, () => pedir('/api/ingreso', undefined, { correo: 'laura@miempresa.com', clave: 'no es esta clave' })));
  assert.deepEqual(malos.map((m) => m.estado).sort(), [403, 403, 403, 403, 403, 429]);
  assert.equal((await pedir('/api/ingreso', undefined, { correo: 'laura@miempresa.com', clave: CLAVE })).estado, 429);

  const visto = JSON.stringify((await pedir('/api/usuarios', panel)).datos);
  assert.ok(visto.includes('eligió su clave') && !visto.includes(codigo) && !/"clave"|"invitacion"/.test(visto));
  await pedir('/api/usuarios', panel, { correo: 'laura@miempresa.com', nombre: 'Laura Ruiz', pagos: 1, activo: 0 });
  assert.equal((await pedir('/api/pagos', laura)).estado, 401, 'desactivar saca a la persona de inmediato');
});

test('pagos: aprobar exige otra persona y su clave, y le llega un aviso', async (t) => {
  const alta = async (correo, nombre, pagos) => {
    await pedir('/api/usuarios', panel, { nuevo: true, correo, nombre, pagos });
    return entrar('/api/ingreso/invitacion', { codigo: (await pedir('/api/usuarios/invitacion', panel, { correo })).datos.codigo, clave: CLAVE });
  };
  const [elena, jorge] = [await alta('elena@miempresa.com', 'Elena Gil', 2), await alta('jorge@miempresa.com', 'Jorge Paz', 2)];
  assert.equal((await pedir('/api/pagos/telefono', elena, { nombre: 'Papelería Andina', telefono: '+57 601 555 0142', origen: 'Contrato de 2024' })).estado, 200);
  assert.equal((await pedir('/api/pagos/telefono/decision', elena, { id: 1, aprobar: true, clave: CLAVE })).estado, 403);
  assert.equal((await pedir('/api/pagos/telefono/decision', jorge, { id: 1, aprobar: true, clave: CLAVE })).estado, 200);
  assert.equal((await pedir('/api/pagos', elena, { tipo: 'cuenta', contacto: 1, ultimos: '4821' })).estado, 200);
  assert.ok(!JSON.stringify((await pedir('/api/pagos', jorge)).datos).includes('4821'), 'antes de la llamada no se muestran los dígitos');
  assert.equal((await pedir('/api/pagos/llamada', elena, { id: 1, resultado: 'confirma', hablo: 'Marta Díaz', dato: '4821' })).estado, 200);
  // El correo que dejó conectado la prueba del simulador ya está apagado: TI lo ve, y al conectarlo de nuevo el aviso sale.
  const hasta = async (condicion) => { for (let i = 0; i < 80; i++) { if (await condicion()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail('no llegó a tiempo'); };
  const problema = async () => (await pedir('/api/resumen', panel)).datos.avisosPago;
  await hasta(async () => /no responde/.test(await problema()));
  assert.deepEqual((await pedir('/api/pagos', elena)).datos.pedidos[0].avisados, []);
  const { servidor: smtp, mensajes } = crearBuzon();
  t.after(() => smtp.close());
  await once(smtp.listen(0, '127.0.0.1'), 'listening');
  assert.equal((await pedir('/api/simulacros/correo', panel, { servidor: '127.0.0.1', puerto: smtp.address().port, remitente: 'avisos@miempresa.com', direccion: base })).estado, 200);
  await hasta(async () => (await pedir('/api/pagos', elena)).datos.pedidos[0].avisados[0] === 'Jorge Paz');
  assert.deepEqual(mensajes.map((m) => m.para), ['jorge@miempresa.com']);
  assert.equal(await problema(), '');
  assert.equal((await pedir('/api/pagos/decision', elena, { id: 1, aprobar: true, clave: CLAVE })).estado, 403);
  assert.equal((await pedir('/api/pagos/decision', jorge, { id: 1, aprobar: true, clave: 'no es esta clave' })).estado, 403);
  assert.equal((await pedir('/api/pagos/decision', jorge, { id: 1, aprobar: true })).estado, 403);
  assert.equal((await pedir('/api/pagos', jorge)).datos.pedidos[0].estado, 'aprobar');
  assert.equal((await pedir('/api/pagos/decision', jorge, { id: 1, aprobar: true, clave: CLAVE })).estado, 200);
  assert.equal((await pedir('/api/pagos', jorge)).datos.pedidos[0].estado, 'aprobado');
  assert.equal((await pedir('/api/salir', jorge, {})).estado, 200);
  assert.equal((await pedir('/api/pagos', jorge)).estado, 401);
});
