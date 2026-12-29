import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { crearBuzon } from '../ejemplos/buzon.js';
import { anotar, crearSimulacro, crearTablas, descartarPendientes, enviarPendientes, enviarPrueba, leccion, leerLista, plantillas, resultados, validarCorreo } from '../servidor/simulador.js';

const D = 'miempresa.com';
const lista = (equipo, n) => Array.from({ length: n }, (_, i) => `${equipo.toLowerCase()}${i}@${D}, ${equipo}`).join('\n');
let respuesta = () => null;
const { servidor, mensajes } = crearBuzon({ rechazar: (...a) => respuesta(...a) });
let db, correo, carpeta;

before(async () => {
  await once(servidor.listen(0, '127.0.0.1'), 'listening');
  correo = validarCorreo({ servidor: '127.0.0.1', puerto: servidor.address().port, usuario: 'u', clave: 'c', remitente: `avisos@${D}`, direccion: 'https://guardian.miempresa.com/algo' }, null, D);
});
after(() => servidor.close());
beforeEach(() => { mensajes.length = 0; respuesta = () => null; db = new DatabaseSync(':memory:'); crearTablas(db); });

test('las plantillas están completas y no imitan marcas reales', () => {
  for (const p of plantillas) {
    assert.ok(p.id && p.nombre && p.remitente && p.asunto && p.boton && p.pistas.length === 3, p.id);
    for (const { en } of p.pistas) assert.ok(['remitente', 'boton'].includes(en) || p.cuerpo[en], `${p.id}: ${en}`);
    assert.doesNotMatch(JSON.stringify(p), /microsoft|google|bancolombia|nequi|dian|dhl|servientrega|contraseña/i);
  }
});

test('solo acepta correos de la empresa, para enviar y para recibir', async () => {
  for (const malo of ['ana@gmail.com', 'ana@miempresa.com.malo.com', 'ana@miempresaxcom', 'a b@miempresa.com', 'ana@miempresa.com>\r\nRCPT TO:<x@y.com', '<ana@miempresa.com>']) {
    assert.throws(() => leerLista(`${lista('Ventas', 5)}\n${malo}, Ventas`, D), /Solo se puede escribir a correos/, malo);
    await assert.rejects(enviarPrueba({ plantilla: 'paquete', para: malo }, correo, D), /solo se puede enviar/, malo);
  }
  assert.throws(() => validarCorreo({ ...correo, remitente: 'soporte@otra.com' }, null, D), /remitente/);
  assert.throws(() => validarCorreo({ ...correo, direccion: 'http://guardian.miempresa.com' }, null, D), /https/);
  assert.throws(() => validarCorreo({ ...correo, servidor: 'smtp.otra.com', puerto: 8080 }, null, D), /puerto/);
  assert.equal(validarCorreo({ ...correo, clave: '' }, correo, D).clave, 'c');
  assert.equal(validarCorreo({ ...correo, clave: '', servidor: 'smtp.otra.com', puerto: 587 }, correo, D).clave, '', 'la clave no se manda a otro servidor');
});

test('junta los equipos pequeños para que nadie quede señalado', () => {
  const cuenta = (texto) => leerLista(texto, D).reduce((c, p) => ({ ...c, [p.equipo]: (c[p.equipo] ?? 0) + 1 }), {});
  assert.deepEqual(cuenta(`Correo;Equipo\n${lista('Ventas', 8)}\nx@${D}\tventas\n${lista('TI', 2)}\n${lista('Legal', 4)}`), { Ventas: 9, 'Equipos pequeños': 6 });
  assert.deepEqual(cuenta(`${lista('Ventas', 9)}\n${lista('Bodega', 6)}\n${lista('TI', 2)}`), { Ventas: 9, 'Equipos pequeños': 8 });
  assert.throws(() => cuenta(lista('TI', 4)), /al menos 5/);
});

test('envía, cuenta por equipo y no deja rastro de quién es quién', async () => {
  carpeta = mkdtempSync(join(tmpdir(), 'simulador-'));
  db = new DatabaseSync(join(carpeta, 'x.db'));
  db.exec('PRAGMA journal_mode = WAL');
  crearTablas(db);
  assert.throws(() => crearSimulacro(db, { plantilla: 'paquete', personas: lista('Ventas', 6) }, D), /autorizó/);
  crearSimulacro(db, { plantilla: 'paquete', personas: `${lista('Ventas', 6)}\n${lista('Legal', 5)}`, autorizo: 'Gerencia' }, D);
  respuesta = (para) => (para.startsWith('legal4') ? '550 no existe' : null);
  await enviarPendientes(db, correo);

  assert.equal(mensajes.length, 10);
  const m = mensajes.find((x) => x.para === `ventas0@${D}`);
  assert.equal(m.de, `Mensajería Exprés <avisos@${D}>`);
  assert.equal(m.asunto, 'Tu paquete no se pudo entregar');
  assert.ok(m.crudo.split('\r\n').every((l) => l.length <= 998 && !l.startsWith('.') && /^[\x20-\x7e]*$/.test(l)));
  const fichas = mensajes.map((x) => x.texto.match(/https:\/\/guardian\.miempresa\.com\/s\/([\w-]{22})/)[1]);
  assert.equal(new Set(fichas).size, 10);
  assert.ok(m.html.includes(`/s/${fichas[mensajes.indexOf(m)]}"`));

  const deVentas = fichas.filter((_, i) => mensajes[i].para.startsWith('ventas'));
  assert.ok(anotar(db, deVentas[0], 'clic') && anotar(db, deVentas[1], 'leyo') && anotar(db, deVentas[2], 'reporto'));
  assert.ok(!anotar(db, 'inventada', 'clic') && !anotar(db, deVentas[3], 'correo = 1') && !anotar(db, deVentas[3], 'toString'));
  const [s] = resultados(db);
  assert.partialDeepStrictEqual(s, { enviados: 10, rechazados: 1, clic: 2, leyo: 1, reporto: 1 });
  assert.partialDeepStrictEqual(s.equipos.find((e) => e.equipo === 'Ventas'), { enviados: 6, clic: 2 });
  assert.deepEqual({ ...s.equipos.find((e) => e.equipo === 'Legal') }, { equipo: 'Legal', enviados: 4 }, 'con menos de 5 no se muestra');
  assert.equal(leccion(db, fichas[0]).id, 'paquete');
  assert.equal(leccion(db, 'inventada'), undefined);

  db.close();
  for (const f of readdirSync(carpeta)) assert.doesNotMatch(readFileSync(join(carpeta, f), 'latin1'), /ventas\d@|legal\d@/, f);
  rmSync(carpeta, { recursive: true, force: true });
});

test('si el envío se corta, retoma sin repetir a nadie', async () => {
  crearSimulacro(db, { plantilla: 'factura', personas: lista('Ventas', 8), autorizo: 'Gerencia' }, D);
  respuesta = (_, n) => (n === 3 ? '421 ocupado' : null);
  await assert.rejects(enviarPendientes(db, correo), /ocupado/);
  assert.equal(resultados(db)[0].enviados, 3);
  assert.throws(() => crearSimulacro(db, { plantilla: 'factura', personas: lista('Ventas', 8), autorizo: 'Gerencia' }, D), /sin terminar/);
  respuesta = () => null;
  await enviarPendientes(db, correo);
  assert.equal(new Set(mensajes.map((m) => m.para)).size, 8);
  assert.equal(mensajes.length, 8);

  crearSimulacro(db, { plantilla: 'buzon', personas: lista('Ventas', 8), autorizo: 'Gerencia' }, D);
  let n = 0;
  await enviarPendientes(db, correo, () => n++ < 7);
  descartarPendientes(db);
  assert.equal(resultados(db)[0].total, resultados(db)[0].enviados);
});
