import { analizar } from './detector.js';
import { direccion, el } from './dom.js';

const parametros = new URLSearchParams(location.search);
const url = parametros.get('url');
const { config } = await chrome.runtime.sendMessage({ accion: 'estado' });
const { host, razon, real } = analizar(url, { ...config, bloqueados: [] });

async function salir() {
  const pestana = await chrome.tabs.getCurrent();
  await chrome.tabs.create({});
  chrome.tabs.remove(pestana.id);
}
const boton = (texto, clase, onclick) => el('button', { type: 'button', className: clase, onclick }, texto);
const comparar = (etiqueta) => {
  const falsa = direccion(host, real, true);
  const largo = Math.max(falsa.textContent.length, 12);
  falsa.style.setProperty('--largo', largo);
  return el('dl', {},
    el('dt', {}, etiqueta), el('dd', {}, falsa),
    ...(real ? [el('dt', {}, 'La dirección real es'), el('dd', {}, direccion(real, undefined, largo))] : []));
};

const vistas = {
  sospechoso: () => [
    el('h1', {}, 'Mira bien la dirección antes de entrar'),
    comparar('Ibas a entrar a'),
    el('p', {}, real ? 'Este sitio se parece a uno conocido, pero no es el mismo. Es un truco común para robar claves.' : razon),
    el('div', { className: 'acciones' },
      boton('Salir de aquí', 'principal', salir),
      boton('Entrar de todas formas', 'discreto', () => chrome.runtime.sendMessage({ accion: 'continuar', url }))),
    el('small', {}, 'Si entras, TI lo verá en su panel para revisar el sitio.'),
  ],
  bloqueado: () => [
    el('h1', {}, 'TI bloqueó este sitio'),
    comparar('Ibas a entrar a'),
    el('p', {}, 'Lo revisaron y es peligroso o no está permitido. Si lo necesitas para trabajar, habla con TI.'),
    el('div', { className: 'acciones' }, boton('Salir de aquí', 'principal', salir)),
  ],
  clave: () => [
    el('h1', {}, 'Cambia tu clave corporativa ahora'),
    comparar('La escribiste en'),
    el('p', {}, 'Ese sitio no está autorizado para usar tu clave de la empresa. Cerramos la página y TI recibirá una alerta.'),
    el('ol', {},
      el('li', {}, 'Cambia la clave desde la página oficial.'),
      el('li', {}, 'Si usas la misma clave en otros sitios, cámbiala también allí.'),
      el('li', {}, 'Cuéntale a TI si escribiste algo más, como un código o los datos de una tarjeta.')),
    el('div', { className: 'acciones' },
      /^https:\/\//.test(config.cambiarClave) && el('a', { className: 'boton principal', href: config.cambiarClave }, 'Cambiar mi clave'),
      boton('Cerrar esta página', '', salir)),
  ],
};

const tipo = parametros.get('tipo');
const vista = vistas[tipo]?.() ?? [];
document.body.classList.add(tipo);
document.getElementById('aviso').replaceChildren(...vista);
document.title = vista[0]?.textContent ?? document.title;
