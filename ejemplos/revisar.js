// Ejemplo 1: usar solo el detector, sin extensión ni servidor.
//   node ejemplos/revisar.js micros0ft-login.com bancolombia.com
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analizar, decodificarPunycode, diferencias } from '../extension/detector.js';

const config = JSON.parse(readFileSync(join(import.meta.dirname, 'empresa.json'), 'utf8'));
const pedidas = process.argv.slice(2);
const direcciones = pedidas.length ? pedidas : [
  'microsoft.com', 'micros0ft-login.com', 'rnicrosoft.com', 'gogole.com', 'pаypal.com', // la primera "а" de este último es cirílica
  'bancolombia.com.verificar.xyz', 'bancolombiaseguro.com', 'nequi-premios.com', 'http://203.0.113.9/', 'wikipedia.org',
];

for (const direccion of direcciones) {
  const { nivel, razon, host, real } = analizar(direccion.includes('://') ? direccion : `https://${direccion}`, config);
  const legible = host.split('.').map(decodificarPunycode).join('.');
  // Las letras que no coinciden con la dirección real van entre corchetes.
  const marcada = real ? diferencias(legible, real).map(([texto, igual]) => (igual ? texto : `[${texto}]`)).join('') : legible;
  console.log(`${nivel.padEnd(11)} ${marcada.padEnd(36)} ${razon}`);
}
