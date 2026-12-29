import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { crearTablas as tablasChat, despachar, enviar, servicioDe } from '../servidor/chat.js';
import { crearTablas as tablasVigilante } from '../servidor/vigilante.js';

const SLACK = 'https://hooks.slack.com/services/T0/B0/ejemplo';
const GOOGLE = 'https://chat.googleapis.com/v1/spaces/AAA/messages?key=k&token=t';
const TEAMS = 'https://default0.00.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/x/triggers/manual/paths/invoke?sig=s';

let db, enviados, estado;
const pedir = async (url, { body }) => { if (estado === 200) enviados.push(JSON.parse(body)); return new Response('', { status: estado }); };
const clave = (id, usuario) => db.prepare("INSERT INTO eventos VALUES (?, '2026-12-28T15:00:00Z', 'clave', 'sitio-falso.com', ?, 0)").run(id, usuario);

beforeEach(() => {
  enviados = []; estado = 200;
  db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE eventos (id, fecha, tipo, host, usuario, resuelto); CREATE TABLE decisiones (dominio); CREATE TABLE registros (dominio, creado)');
  tablasVigilante(db); tablasChat(db);
});

test('avisa una sola vez que el certificado está por vencer', async () => {
  const vence = '2027-01-08T00:00:00.000Z';
  await despachar(db, SLACK, pedir, undefined);
  assert.equal(enviados.length, 0);
  estado = 500;
  await assert.rejects(despachar(db, SLACK, pedir, vence));
  estado = 200;
  await despachar(db, SLACK, pedir, vence);
  await despachar(db, SLACK, pedir, vence);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].text, /certificado de Guardián/);
  await despachar(db, SLACK, pedir, '2027-04-08T00:00:00.000Z');
  assert.equal(enviados.length, 2, 'el certificado siguiente se avisa aparte');
});

test('solo acepta enlaces de los tres servicios', () => {
  assert.deepEqual([SLACK, GOOGLE, TEAMS].map(servicioDe), ['Slack', 'Google Chat', 'Teams']);
  for (const malo of ['', 'hola', 'http://hooks.slack.com/services/a', 'https://hooks.slack.com/otra', 'https://hooks.slack.com:8443/services/a', 'https://hooks.slack.com@127.0.0.1/services/a',
    'https://hooks.slack.com.malo.com/services/a', 'https://chat.googleapis.com/v1/spaces/A/members', 'https://environment.api.powerplatform.com.malo.com/', 'http://127.0.0.1:8787/']) {
    assert.throws(() => servicioDe(malo), malo);
  }
  assert.throws(() => servicioDe('https://prod-1.westus.logic.azure.com:443/workflows/x'), /ya apagó/);
});

test('avisa una sola vez, y reintenta lo que no salió', async () => {
  clave('a', 'ana@miempresa.com');
  estado = 500;
  await assert.rejects(despachar(db, SLACK, pedir), (e) => /error 500/.test(e.message) && !e.message.includes('ejemplo'));
  estado = 404;
  await assert.rejects(despachar(db, SLACK, pedir), /borrado el enlace/);
  estado = 200;
  await despachar(db, SLACK, pedir);
  await despachar(db, SLACK, pedir);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].text, /ana@miempresa\.com la escribió en sitio-falso\[\.\]com/);
});

test('un nombre malicioso no puede mencionar a todos, poner enlaces ni inventar líneas', async () => {
  clave('a', '<!channel> [ver](https://malo.com)\n*Falso*');
  for (const enlace of [SLACK, GOOGLE, TEAMS]) { db.exec('DELETE FROM avisados'); await despachar(db, enlace, pedir); }
  const lineas = [...enviados.slice(0, 2).map((e) => e.text.split('\n')[1]), enviados[2].attachments[0].content.body[1].inlines[0].text];
  for (const l of lineas) { assert.doesNotMatch(l.split(' la escribió')[0], /[<>&*()[\]/:]/); assert.match(l, /Falso/); }
});

test('agrupa los dominios y vuelve a avisar solo si uno activa el correo', async () => {
  const dominio = (d, correo, nuevo = 1) => db.prepare('INSERT OR REPLACE INTO vigilados (dominio, original, correo, nuevo) VALUES (?, ?, ?, ?)').run(d, 'miempresa.com', correo, nuevo);
  for (let i = 0; i < 12; i++) dominio(`miempresa${i}.com`, 0);
  dominio('miempresa.net', 1, 0); // ya existía: no se avisa
  dominio('miempresa-pagos.com', null);
  db.exec("INSERT INTO decisiones VALUES ('miempresa0.com')");
  await despachar(db, GOOGLE, pedir);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].text, /^\*12 dominios nuevos/);
  assert.match(enviados[0].text, /Y 2 más en el panel/);
  dominio('miempresa-pagos.com', 1);
  await despachar(db, GOOGLE, pedir);
  dominio('miempresa-pagos.com', 0);
  await despachar(db, GOOGLE, pedir);
  assert.equal(enviados.length, 2);
  assert.match(enviados[1].text, /miempresa-pagos\[\.\]com, parecido a miempresa\.com, ya tiene el correo activado/);
});

test('un corte de red no revela el enlace', async () => {
  await assert.rejects(enviar(SLACK, { titulo: 't', lineas: [] }, () => { throw new Error(`falló ${SLACK}`); }), { message: 'No se pudo conectar con Slack.' });
});
