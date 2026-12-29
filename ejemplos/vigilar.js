// Ejemplo 3: buscar dominios ya registrados que se parecen al tuyo, sin servidor ni panel.
//   node ejemplos/vigilar.js tudominio.com
// Aparecer en la lista no significa que sea un fraude: muchos son de otras empresas o de la misma dueña.
import { buscar } from '../servidor/vigilante.js';

const dominio = process.argv[2];
if (!dominio) {
  console.error('Escribe el dominio que quieres vigilar: node ejemplos/vigilar.js tudominio.com');
  process.exit(1);
}
const { probados, hallados } = await buscar(dominio);
for (const h of hallados.sort((a, b) => (b.correo ?? 0) - (a.correo ?? 0) || a.dominio.localeCompare(b.dominio))) {
  console.log(h.dominio.padEnd(36), h.correo ? 'con correo' : '');
}
console.log(`\n${hallados.length} registrados de ${probados} variantes de ${dominio}.`);
