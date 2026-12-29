import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { connect } from 'node:tls';
import { leerCertificado } from '../servidor/certificado.js';
import { crearCertificado } from './certificado.js';

const NOMBRE = 'guardian.prueba.test';
const datos = mkdtempSync(join(tmpdir(), 'guardian-tls-'));
after(() => rmSync(datos, { recursive: true, force: true }));
const rutas = [join(datos, 'cert.pem'), join(datos, 'llave.pem')];
const poner = ({ cert, key }) => { writeFileSync(rutas[1], key); writeFileSync(rutas[0], cert); };
const leer = () => leerCertificado(...rutas);

test('rechaza certificados que los navegadores no aceptarían, y dice por qué', () => {
  const bueno = crearCertificado(NOMBRE), otro = crearCertificado(NOMBRE);
  poner(bueno);
  assert.deepEqual(leer().nombres, [NOMBRE]);
  poner({ cert: bueno.cert + otro.cert, key: bueno.key });
  assert.deepEqual(leer().nombres, [NOMBRE], 'con intermedios después');
  poner({ cert: otro.cert + bueno.cert, key: bueno.key });
  assert.throws(leer, /el del servidor va primero/);
  poner({ cert: bueno.crudo, key: bueno.key });
  assert.throws(leer, /no es un certificado en formato PEM/);
  poner({ cert: bueno.cert, key: 'nada' });
  assert.throws(leer, /llave en formato PEM sin contraseña/);
  poner(crearCertificado(NOMBRE, { conNombre: false }));
  assert.throws(leer, /Subject Alternative Name/);
  assert.throws(() => leerCertificado(join(datos, 'no-existe.pem'), rutas[1]), /No se pudo leer el certificado.*ENOENT/);
});

test('avisa con tiempo, según lo que dure cada certificado', () => {
  const quedan = (dias, total) => { poner(crearCertificado(NOMBRE, { desde: new Date(Date.now() - (total - dias) * 86_400_000), dias: total })); return leer().porVencer(); };
  assert.deepEqual([quedan(30, 90), quedan(14, 90), quedan(16, 398), quedan(14, 398), quedan(10, 45), quedan(8, 45), quedan(-1, 90)], [false, true, false, true, false, true, true]);
});

test('atiende con HTTPS y toma el certificado renovado sin sacar a nadie', async (t) => {
  const primero = crearCertificado(NOMBRE), segundo = crearCertificado(NOMBRE, { dias: 6 });
  poner(primero);
  // Con la marca invisible que a veces deja el Bloc de notas.
  writeFileSync(join(datos, 'guardian.env'), `\uFEFFCERTIFICADO=${rutas[0].replaceAll('\\', '/')}\r\nLLAVE=${rutas[1].replaceAll('\\', '/')}\r\nPUERTO=1\r\n`);
  const deprisa = 'const real = setInterval; globalThis.setInterval = (f, ms) => real(f, Math.min(ms, 100));';
  const proceso = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(deprisa)}`, join(import.meta.dirname, '../servidor/servidor.js')],
    { env: { ...process.env, PUERTO: '0', DATOS: datos, SIN_CONSULTAS: '1' } });
  t.after(async () => { proceso.kill(); await once(proceso, 'exit'); });
  let errores = '';
  proceso.stderr.on('data', (d) => { errores += d; });
  const linea = String((await once(proceso.stdout, 'data'))[0]);
  const puerto = Number(linea.match(/https:\/\/guardian\.prueba\.test:(\d+)/)[1]);

  const pedir = (ruta, { ca, galleta, cuerpo } = {}) => new Promise((listo, fallo) => {
    const r = request({ host: '127.0.0.1', port: puerto, servername: NOMBRE, ca, agent: false, path: ruta, method: cuerpo ? 'POST' : 'GET', headers: { host: NOMBRE, ...(galleta && { cookie: galleta }), ...(cuerpo && { 'content-type': 'application/json' }) } }, async (res) => {
      let texto = '';
      for await (const parte of res) texto += parte;
      listo({ estado: res.statusCode, cabeceras: res.headers, datos: JSON.parse(texto) });
    });
    r.on('error', fallo).end(cuerpo && JSON.stringify(cuerpo));
  });

  const { clavePanel } = JSON.parse(readFileSync(join(datos, 'secretos.json')));
  const entrada = await pedir('/api/ingreso/servidor', { ca: primero.cert, cuerpo: { clavePanel, correo: 'ti@miempresa.com', nombre: 'Persona de TI', clave: 'una frase de prueba' } });
  assert.equal(entrada.estado, 200);
  assert.match(entrada.cabeceras['strict-transport-security'], /max-age=\d{8}/);
  const [galleta] = entrada.cabeceras['set-cookie'][0].split(';');

  await assert.rejects(pedir('/api/yo', { galleta }), /self.signed/i, 'sin confiar en el certificado no hay conexión');
  await assert.rejects(fetch(`http://127.0.0.1:${puerto}/`), 'sin cifrar no responde');
  const viejo = connect({ host: '127.0.0.1', port: puerto, servername: NOMBRE, ca: primero.cert, minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0' });
  await assert.rejects(once(viejo, 'secureConnect'), 'no acepta versiones viejas del cifrado');

  // A mitad de una copia, la llave no corresponde: sigue con el anterior.
  writeFileSync(rutas[1], segundo.key);
  const ver = async (ca) => (await pedir('/api/resumen', { ca, galleta })).datos.certificado;
  const hasta = async (condicion) => { for (let i = 0; i < 100; i++) { if (await condicion().catch(() => false)) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail('no llegó a tiempo'); };
  await hasta(async () => /no es la de ese certificado/.test((await ver(primero.cert)).error));
  assert.equal(errores.split('no es la de ese certificado').length, 2, 'el error se anota una sola vez');

  writeFileSync(rutas[0], segundo.cert);
  await hasta(() => ver(segundo.cert));
  assert.deepEqual({ ...(await ver(segundo.cert)), vence: 0 }, { vence: 0, porVencer: false, error: '' }, 'la misma sesión sigue abierta');
  await assert.rejects(ver(primero.cert), 'el certificado anterior ya no se usa');
});

test('si algo falta, no arranca y dice qué es', async () => {
  const arrancar = async (env) => {
    const p = spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, '../servidor/servidor.js')], { env: { ...process.env, DATOS: mkdtempSync(join(datos, 'x-')), SIN_CONSULTAS: '1', PUERTO: '0', ...env } });
    let texto = '';
    p.stderr.on('data', (d) => { texto += d; });
    const [codigo] = await once(p, 'close');
    return `${codigo} ${texto}`;
  };
  const [solo, sin, direccion] = await Promise.all([arrancar({ CERTIFICADO: 'a.pem' }), arrancar({ CERTIFICADO: 'a.pem', LLAVE: 'b.pem' }), arrancar({ HOST: '192.0.2.1' })]);
  assert.match(solo, /^1 .*CERTIFICADO y LLAVE/);
  assert.match(sin, /^1 No se pudo leer el certificado/);
  assert.match(direccion, /^1 Este equipo no tiene la dirección/);
});
