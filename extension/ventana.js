import { analizar } from './detector.js';
import { direccion, el } from './dom.js';

const [pestana] = await chrome.tabs.query({ active: true, currentWindow: true });
const { config, sincronizado, claveProtegida } = await chrome.runtime.sendMessage({ accion: 'estado' });
const pintar = (...hijos) => document.getElementById('ventana').replaceChildren(...hijos.filter(Boolean));

if (!config) {
  pintar(el('div', { className: 'neutro' },
    el('p', {}, 'Falta conectar la extensión con el panel de tu empresa.'),
    el('button', { className: 'principal', onclick: () => chrome.runtime.openOptionsPage() }, 'Conectar')));
} else {
  const web = /^https?:/.test(pestana?.url ?? '');
  const r = web && analizar(pestana.url, config);
  const respuesta = el('p', { role: 'status', hidden: true });
  const boton = el('button', {
    className: 'principal',
    async onclick() {
      boton.disabled = true;
      const { mensaje, error } = await chrome.runtime.sendMessage({ accion: 'reportar', url: pestana.url });
      respuesta.hidden = false;
      respuesta.textContent = mensaje ?? error;
      boton.textContent = error ? 'No se pudo reportar' : 'Reportado';
    },
  }, 'Reportar este sitio a TI');
  pintar(
    el('div', { className: `intenso ${web ? r.nivel : ''}` },
      web ? direccion(r.host, r.real) : el('p', {}, 'Abre una página web para poder reportarla.'),
      web && el('p', {}, r.nivel === 'ok' ? 'No se parece a ninguna imitación conocida. Si algo te hace dudar, repórtalo.' : r.razon)),
    el('div', { className: 'neutro' },
    web && boton,
    respuesta,
    el('small', {}, 'Para reportar un enlace sin abrirlo, haz clic derecho sobre él.'),
    el('small', {}, claveProtegida
      ? 'Tu clave corporativa está protegida.'
      : 'La protección de tu clave empieza la próxima vez que inicies sesión en tu cuenta de la empresa.'),
    Date.now() - sincronizado > 600_000 && el('small', {}, 'Sin conexión con el panel de TI. Los reportes se enviarán cuando vuelva.')));
}
