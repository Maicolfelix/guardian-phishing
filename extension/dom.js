import { decodificarPunycode, diferencias } from './detector.js';

// Los textos siempre entran como texto, nunca como HTML: las direcciones las escribe el atacante.
export function el(etiqueta, propiedades = {}, ...hijos) {
  const e = Object.assign(document.createElement(etiqueta), propiedades);
  e.append(...hijos.filter((h) => h != null && h !== false));
  return e;
}

// La dirección con las letras falsas resaltadas frente a la real.
export function direccion(host, real) {
  const legible = host.split('.').map(decodificarPunycode).join('.');
  const partes = real ? diferencias(legible, real).map(([t, igual]) => (igual ? t : el('mark', {}, t))) : [legible];
  return el('span', { className: 'direccion', translate: false }, ...partes);
}
