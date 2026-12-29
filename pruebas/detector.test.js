import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { domainToASCII } from 'node:url';
import { analizar, decodificarPunycode, diferencias, dominioBase, limpiarUrl } from '../extension/detector.js';

const config = { ...JSON.parse(readFileSync(new URL('../servidor/empresa.json', import.meta.url))), bloqueados: ['malo.com'] };
const nivel = (url) => analizar(url.includes('://') ? url : `https://${url}/`, config).nivel;

test('detecta imitaciones', () => {
  for (const url of [
    'micros0ft.com', 'rnicrosoft.com', 'micros0ft-login.com', 'g00gle.com', 'gogole.com', 'paypa1.com', 'bancolombia.xyz',
    'bancolombiaseguro.com', 'bancolomba.com', 'bancolombia.com.verificar.xyz', 'accounts.google.com.sesion.io',
    'bancolombia.web.app', 'nequi-premios.com', 'dian-facturas.com', 'dian.gov.co.pagos.top', 'miempresa-acceso.com',
    'lnstagram.com', 'pаypal.com' /* а cirílica */, 'bancolombía.com', 'http://203.0.113.9/', 'https://google.com@g00gle.com/',
    'https://g00gle.com./',
  ]) assert.equal(nivel(url), 'sospechoso', url);
});

test('deja pasar sitios legítimos', () => {
  for (const url of [
    'www.google.com', 'mail.google.com', 'login.microsoftonline.com', 'miempresa.sharepoint.com', 'miempresa.slack.com',
    'www.miempresa.com', 'fonts.googleapis.com', 'lh3.googleusercontent.com', 'www.bancolombia.com', 'muisca.dian.gov.co',
    'github.com', 'stackoverflow.com', 'eltiempo.com', 'semana.com', 'mercadolibre.com.co', 'rappi.com.co', 'falabella.com.co',
    'wikipedia.org', 'youtube.com', 'x.com', 'notion.so', 'figma.com', 'canva.com', 'dropbox.com', 'medium.com', 'reddit.com',
    'siigo.com', 'alegra.com', 'bbva.com.co', 'avianca.com', 'openai.com', 'claude.ai', 'cloudflare.com', 'amazon.com',
    'españa.es', 'diana.com', 'facturas.com', 'intranet', 'localhost:3000', 'http://192.168.1.1/', 'http://10.0.0.5/', 'chrome://settings/',
  ]) assert.equal(nivel(url), 'ok', url);
});

test('respeta los bloqueos de TI y sus subdominios', () => {
  assert.equal(nivel('malo.com'), 'bloqueado');
  assert.equal(nivel('www.malo.com'), 'bloqueado');
  assert.equal(nivel('nomalo.com'), 'ok');
});

test('punycode coincide con la implementación de Node', () => {
  for (const t of ['españa', 'pаypal', 'bücher', '例え', 'münchen-ost', 'ñandú']) assert.equal(decodificarPunycode(domainToASCII(t)), t);
});

test('dominio base', () => {
  assert.equal(dominioBase('a.b.tienda.com.co'), 'tienda.com.co');
  assert.equal(dominioBase('login.falso.xyz'), 'falso.xyz');
  assert.equal(dominioBase('x.falso.web.app'), 'falso.web.app');
  assert.equal(dominioBase('203.0.113.9'), '203.0.113.9');
});

test('limpia enlaces envueltos y datos personales', () => {
  assert.equal(limpiarUrl('https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fmalo.com%2Fa%3Fcorreo%3Dana&data=1'), 'https://malo.com/a');
  assert.equal(limpiarUrl('https://www.google.com/url?q=https://malo.com/x&sa=D'), 'https://malo.com/x');
  assert.equal(limpiarUrl('https://google.com@malo.com/p?token=1#z'), 'https://malo.com/p');
  assert.equal(limpiarUrl('https://google.malo.com/url?q=https://bancolombia.com/'), 'https://google.malo.com/url');
  assert.throws(() => limpiarUrl('javascript:alert(1)'));
});

test('marca las letras que cambian', () => {
  const marcar = (host, real) => diferencias(host, real).map(([t, igual]) => (igual ? t : `[${t}]`)).join('');
  assert.equal(marcar('micros0ft-login.com', 'microsoft.com'), 'micros[0]ft[-login].com');
  assert.equal(marcar('bancolombia.com.verificar.xyz', 'bancolombia.com'), 'bancolombia.com[.verificar.xyz]');
  assert.equal(marcar('bancolomba.com', 'bancolombia.com'), 'bancolomba.com');
  assert.equal(marcar('bancolombia.org', 'bancolombia.com'), 'bancolombia.[org]');
  assert.equal(marcar('bancolombia.com.co', 'bancolombia.com'), 'bancolombia.com[.co]');
  assert.equal(marcar('miempresaonline.online', 'miempresa.com'), 'miempresa[online].[online]');
  assert.equal(marcar('accounts.google.com.sesion.io', 'google.com'), '[accounts.]google.com[.sesion.io]');
  assert.equal(marcar('nequi-premios.com', 'nequi.com.co'), 'nequi[-premios].com');
});
