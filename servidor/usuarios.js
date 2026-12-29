import { alEnviar, avisar, boton, cabecera, campo, entrada, hacerCon, opciones, pedir, verCambios } from './comun.js';
import { el } from './dom.js';

const PAGOS = [['0', 'No los usa'], ['1', 'Registra pedidos'], ['2', 'Registra y aprueba']];
const TI = [['0', 'Sin acceso'], ['1', 'Lo administra']];
const yo = await cabecera();
const hacer = hacerCon(() => actualizar());
const contenido = document.getElementById('contenido');
let invitacion = null;

async function invitar(correo, nombre) {
  try {
    const { codigo } = await pedir('/api/usuarios/invitacion', { correo });
    invitacion = { nombre, enlace: `${location.origin}/ingresar#invitacion=${codigo}` };
    await actualizar();
    scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) { avisar(e.message, true); }
}

function verInvitacion({ nombre, enlace }) {
  const texto = entrada({ value: enlace, readOnly: true, ariaLabel: `Invitación de ${nombre}`, onfocus: (e) => e.target.select() });
  return el('div', { className: 'invitacion' }, el('p', {}, `Envíale este enlace solo a ${nombre}. Sirve una vez, vence en 3 días y no se volverá a mostrar.`),
    el('div', { className: 'acciones' }, texto, boton('Copiar', 'principal', async () => {
      try { await navigator.clipboard.writeText(enlace); avisar('Enlace copiado.'); } catch { texto.focus(); avisar('Cópialo con Ctrl + C.'); }
    })));
}

function verUsuario(u) {
  const pagos = opciones(PAGOS, String(u.pagos)), ti = opciones(TI, String(u.ti));
  const guardar = (cambio, exito) => hacer('/api/usuarios', { correo: u.correo, nombre: u.nombre, pagos: pagos.value, ti: Number(ti.value), activo: u.activo, ...cambio }, exito);
  return el('li', { className: 'caso' },
    el('h3', {}, el('strong', {}, u.nombre)),
    el('p', { className: 'hechos' }, `${u.correo}${u.correo === yo.correo ? ', eres tú' : ''}. ${!u.activo ? 'Cuenta desactivada.' : u.lista ? 'Ya eligió su clave.' : u.invitada ? 'Todavía no usa su invitación.' : 'No tiene clave ni invitación vigente.'}`),
    u.activo ? el('form', { className: 'permisos', onsubmit: alEnviar(() => guardar({}, `Guardaste los permisos de ${u.nombre}.`)) },
      campo('Pagos', pagos), campo('Panel de TI', ti),
      el('div', { className: 'acciones' }, el('button', {}, 'Guardar permisos'), boton('Nueva invitación', 'discreto', () => invitar(u.correo, u.nombre)),
        u.correo !== yo.correo && boton('Desactivar', 'discreto', () => confirm(`${u.nombre} no podrá entrar desde ahora. Su historial se conserva.`) && guardar({ activo: 0 }, `${u.nombre} ya no puede entrar.`))))
      : el('div', { className: 'acciones' }, boton('Activar de nuevo', '', () => guardar({ activo: 1 }, `${u.nombre} puede entrar otra vez.`))));
}

const nombre = entrada({}), correo = entrada({ type: 'email', placeholder: `nombre@${yo.dominio}` }), pagos = opciones(PAGOS, '1'), ti = opciones(TI, '0');
const formulario = el('form', {
  onsubmit: alEnviar(async () => {
    const datos = { nuevo: true, nombre: nombre.value, correo: correo.value, pagos: pagos.value, ti: Number(ti.value) };
    if (!await hacer('/api/usuarios', datos, `Creaste la cuenta de ${datos.nombre}. Envíale su invitación.`)) return;
    formulario.reset(); // también los permisos: la siguiente persona no hereda los de esta
    await invitar(datos.correo, datos.nombre);
  }),
}, campo('Nombre completo', nombre), campo('Correo', correo), campo('Pagos', pagos), campo('Panel de TI', ti), el('button', { className: 'principal' }, 'Crear cuenta'));

async function actualizar() {
  const { usuarios, cambios } = await pedir('/api/usuarios');
  const activos = usuarios.filter((u) => u.activo), aprueban = activos.filter((u) => u.pagos === 2);
  const falta = !aprueban.length ? 'Todavía nadie puede aprobar pagos.' : activos.filter((u) => u.pagos).length < 2 && `Solo ${aprueban[0].nombre} usa los pagos, y nadie aprueba su propio pedido. Agrega al menos a otra persona.`;
  contenido.replaceChildren(
    el('section', { className: 'destacado intenso' }, el('div', { className: 'ancho' },
      el('h1', {}, 'Un usuario por persona'),
      el('p', {}, 'Cada quien elige su clave y nadie más la conoce, ni siquiera TI. Los cambios de permisos quedan a la vista de todos los que usan los pagos.'),
      falta && el('p', { className: 'alerta' }, falta), invitacion && verInvitacion(invitacion))),
    el('div', { className: 'ancho columnas' },
      el('div', {}, el('h2', {}, 'Personas'), el('ul', {}, ...usuarios.map(verUsuario))),
      el('div', {}, el('section', {}, el('h2', {}, 'Agregar a alguien'), formulario),
        el('section', {}, el('h2', {}, 'Cambios'), verCambios(cambios)))));
}

actualizar().catch((e) => avisar(e.message, true));
