import { alEnviar, campo, entrada, pedir } from './comun.js';
import { el } from './dom.js';

const { empresa, dominio, primera } = await pedir('/api/ingreso');
const invitacion = new URLSearchParams(location.hash.slice(1)).get('invitacion');
history.replaceState(null, '', location.pathname + location.search); // la invitación no se queda en el historial del navegador
addEventListener('hashchange', () => location.reload()); // pegaron una invitación con esta página ya abierta

const estado = el('p', { className: 'error', role: 'status' });
const correo = entrada({ type: 'email', autocomplete: 'username', placeholder: `tu.nombre@${dominio}` });
const clave = entrada({ type: 'password', autocomplete: primera || invitacion ? 'new-password' : 'current-password', maxLength: 200 });
const nueva = () => [
  campo('Elige tu clave', clave, 'Mínimo 12 caracteres. Que sea distinta a la de tu correo, y no se la digas a nadie: TI nunca te la va a pedir.'),
  campo('Escríbela otra vez', repetida),
];
const repetida = entrada({ type: 'password', autocomplete: 'new-password', maxLength: 200 });

async function entrar(ruta, cuerpo, conNueva) {
  estado.textContent = '';
  try {
    if (conNueva && clave.value !== repetida.value) throw new Error('Las dos claves no son iguales. Escríbelas de nuevo.');
    await pedir(ruta, cuerpo);
    const r = await fetch('/api/yo');
    if (!r.ok) throw new Error('Tu navegador no guardó la sesión. Abre el panel con https://');
    const yo = await r.json();
    const permitidas = [...(yo.ti ? ['/', '/simulacros', '/usuarios'] : []), ...(yo.pagos ? ['/pagos'] : [])];
    if (!permitidas.length) throw new Error('Tu cuenta todavía no tiene permisos. Pídeselos a TI.');
    // Solo a páginas propias: un enlace no puede usar el ingreso para llevarte a otro sitio.
    const destino = new URLSearchParams(location.search).get('a');
    location.replace(permitidas.includes(destino) ? destino : permitidas[0]);
  } catch (e) { estado.textContent = e.message; }
}

const formulario = (tarea, texto, ...campos) => el('form', { onsubmit: alEnviar(tarea) }, ...campos, el('button', { className: 'principal' }, texto), estado);

function conServidor() {
  const nombre = entrada({ autocomplete: 'name' });
  const servidor = entrada({ type: 'password' });
  return formulario(() => entrar('/api/ingreso/servidor', { correo: correo.value, nombre: nombre.value, clave: clave.value, clavePanel: servidor.value }, true), 'Crear mi cuenta de TI',
    campo('Clave del servidor', servidor, 'Es clavePanel, en servidor/datos/secretos.json. Demuestra que administras el servidor.'),
    campo('Tu nombre', nombre), campo('Tu correo', correo), ...nueva());
}

const lado = el('section', { className: 'neutro' });
const mostrar = (titulo, ...hijos) => lado.replaceChildren(el('h2', {}, titulo), ...hijos);

if (invitacion) mostrar('Elige tu clave', formulario(() => entrar('/api/ingreso/invitacion', { codigo: invitacion, clave: clave.value }, true), 'Guardar y entrar', ...nueva()));
else if (primera) mostrar('Crea la primera cuenta', conServidor());
else {
  mostrar('Entra con tu usuario',
    formulario(() => entrar('/api/ingreso', { correo: correo.value, clave: clave.value }), 'Entrar', campo('Correo', correo), campo('Clave', clave)),
    el('details', {}, el('summary', {}, 'No puedo entrar'),
      el('p', { className: 'hechos' }, 'Pide a TI una invitación nueva para elegir otra clave.'),
      el('button', { type: 'button', className: 'discreto', onclick: () => { clave.autocomplete = 'new-password'; mostrar('Recupera el acceso de TI', conServidor()); } }, 'Soy de TI y nadie más puede ayudarme')));
}
document.getElementById('contenido').replaceChildren(el('div', { className: 'ajustes' },
  el('section', { className: 'intenso' }, el('h1', {}, `Guardián de ${empresa}`), el('p', {}, 'Cada persona entra con su propio usuario. Así queda claro quién registró, quién llamó y quién aprobó.')), lado));
