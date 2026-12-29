import { el } from './dom.js';

// El correo de práctica como llega al buzón, con las pistas marcadas y numeradas.
export function carta({ remitente, asunto, cuerpo, boton, pistas }, direccion) {
  const marcar = (en, texto) => {
    const i = pistas.findIndex((p) => p.en === en);
    return i < 0 ? texto : el('mark', {}, texto, el('sup', {}, String(i + 1)));
  };
  return el('figure', { className: 'carta' },
    el('figcaption', {}, el('strong', {}, asunto), el('span', {}, marcar('remitente', `${remitente} <${direccion}>`))),
    ...cuerpo.map((t, i) => el('p', {}, marcar(i, t))),
    el('p', { className: 'falso' }, marcar('boton', boton)));
}

export const explicar = ({ pistas }) => el('ol', { className: 'pistas' }, ...pistas.map((p) => el('li', {}, p.texto)));
