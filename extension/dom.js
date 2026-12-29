import { decodificarPunycode, diferencias } from './detector.js';

// Los textos siempre entran como texto, nunca como HTML: las direcciones las escribe el atacante.
export function el(etiqueta, propiedades = {}, ...hijos) {
  const e = Object.assign(document.createElement(etiqueta), propiedades);
  e.append(...hijos.filter((h) => h != null && h !== false));
  return e;
}

// La dirección con las letras falsas resaltadas frente a la real.
export function direccion(host, real, gigante = false) {
  const legible = host.split('.').map(decodificarPunycode).join('.');
  const www = legible.startsWith('www.') ? 'www.' : ''; // no es parte del engaño
  const partes = real ? [www, ...diferencias(legible.slice(www.length), real).map(([t, igual]) => (igual ? t : el('mark', {}, t)))] : [legible];
  const span = el('span', { className: gigante ? 'direccion gigante' : 'direccion', translate: false }, ...partes);
  // El tamaño gigante se ajusta para que la dirección quepa en una línea. La real usa el mismo largo y así quedan alineadas.
  if (gigante) span.style.setProperty('--largo', gigante === true ? legible.length : gigante);
  return span;
}
