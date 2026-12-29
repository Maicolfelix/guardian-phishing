// Lo que comparten las páginas de TI.
import { el } from './dom.js';

const relativo = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
export function hace(fecha) {
  const min = Math.round((Date.parse(fecha) - Date.now()) / 60000);
  if (min > -1) return 'hace un momento';
  if (min > -60) return relativo.format(min, 'minute');
  if (min > -1440) return relativo.format(Math.round(min / 60), 'hour');
  if (min > -1440 * 60) return relativo.format(Math.round(min / 1440), 'day');
  return new Date(fecha).toLocaleDateString('es', { dateStyle: 'medium' });
}

export async function pedir(ruta, cuerpo) {
  const r = await fetch(ruta, cuerpo && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  const datos = await r.json();
  if (!r.ok) throw new Error(datos.error);
  return datos;
}

let borrarMensaje;
export function avisar(texto, error = false) {
  const m = document.getElementById('mensaje');
  m.textContent = texto;
  m.classList.toggle('error', error);
  clearTimeout(borrarMensaje);
  borrarMensaje = setTimeout(() => { m.textContent = ''; }, 7000);
}

// Hace un cambio, cuenta cómo salió y vuelve a dibujar la página.
export const hacerCon = (actualizar) => async (ruta, cuerpo, exito) => {
  try {
    await pedir(ruta, cuerpo);
    avisar(exito);
    await actualizar();
    return true;
  } catch (e) {
    avisar(e.message, true);
  }
};

export const boton = (texto, clase, onclick) => el('button', { type: 'button', className: clase, onclick }, texto);
