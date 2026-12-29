// Lo que comparten las páginas del panel.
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
  if (r.status === 401) {
    location.replace(`/ingresar?a=${encodeURIComponent(location.pathname)}`);
    return new Promise(() => {}); // la página ya se va: no hay nada más que dibujar
  }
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

export const campo = (texto, control, ayuda) => el('label', {}, texto, control, ayuda && el('small', {}, ayuda));
export const entrada = (propiedades) => el('input', { required: true, autocomplete: 'off', spellcheck: false, ...propiedades });
export const opciones = (pares, valor) => el('select', {}, ...pares.map(([value, texto]) => el('option', { value, defaultSelected: value === valor }, texto)));

// Mientras responde el servidor el botón queda apagado, para no enviar dos veces.
export const alEnviar = (tarea) => async (e) => {
  e.preventDefault();
  e.submitter.disabled = true;
  await tarea(e.submitter);
  e.submitter.disabled = false;
};

// Quién entró y a qué páginas puede ir. Sin sesión, pedir() lo lleva a la página de ingreso.
export async function cabecera() {
  const yo = await pedir('/api/yo');
  document.getElementById('empresa').textContent = `Guardián de ${yo.empresa}`;
  const paginas = [yo.ti && ['/', 'Panel'], yo.pagos && ['/pagos', 'Pagos'], yo.ti && ['/simulacros', 'Simulacros'], yo.ti && ['/usuarios', 'Usuarios']].filter(Boolean);
  // Quien no puede ver esta página va a la suya. Pasa, por ejemplo, al abrir la dirección principal sin ser de TI.
  if (paginas.length && !paginas.some(([ruta]) => ruta === location.pathname)) {
    location.replace(paginas[0][0]);
    return new Promise(() => {});
  }
  document.getElementById('menu').replaceChildren(...paginas.map(([href, texto]) => {
    const a = el('a', { href }, texto);
    if (href === location.pathname) a.setAttribute('aria-current', 'page');
    return a;
  }));
  document.querySelector('.barra .ancho').append(el('div', { className: 'yo' }, el('span', { title: yo.correo }, yo.nombre),
    boton('Salir', 'discreto', async () => { await pedir('/api/salir', {}); location.replace('/ingresar'); })));
  return yo;
}

export const verCambios = (cambios) => el('ul', {}, ...cambios.map((c) => el('li', { className: 'pasado' },
  el('p', {}, el('strong', {}, c.quien), ` ${c.accion}`), c.detalle && el('p', {}, c.detalle), el('p', {}, new Date(c.fecha).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' })))));

export function refrescarCada(segundos, actualizar) {
  const refrescar = () => actualizar().catch((e) => avisar(e instanceof TypeError ? `No hay conexión con el servidor. Se reintenta cada ${segundos} segundos.` : e.message, true));
  refrescar();
  setInterval(refrescar, segundos * 1000);
}
