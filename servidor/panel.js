import { direccion, el } from './dom.js';

const $ = (id) => document.getElementById(id);
const TIPOS = {
  reporte: 'Lo reportó', aviso: 'Vio el aviso', ignoro: 'Entró a pesar del aviso',
  bloqueo: 'Intentó entrar y se bloqueó', clave: 'Escribió su clave corporativa',
};
const abiertos = new Set();
let anterior = '';

const personas = (n, uno, varios) => (n ? `${n} ${n === 1 ? `persona ${uno}` : `personas ${varios}`}` : null);
const relativo = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
function hace(fecha) {
  const min = Math.round((Date.parse(fecha) - Date.now()) / 60000);
  if (min > -1) return 'hace un momento';
  if (min > -60) return relativo.format(min, 'minute');
  if (min > -1440) return relativo.format(Math.round(min / 60), 'hour');
  if (min > -1440 * 60) return relativo.format(Math.round(min / 1440), 'day');
  return new Date(fecha).toLocaleDateString('es', { dateStyle: 'medium' });
}

async function pedir(ruta, cuerpo) {
  const r = await fetch(ruta, cuerpo && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  const datos = await r.json();
  if (!r.ok) throw new Error(datos.error);
  return datos;
}

function avisar(texto, error = false) {
  $('mensaje').textContent = texto;
  $('mensaje').classList.toggle('error', error);
}

async function hacer(ruta, cuerpo, exito) {
  try {
    await pedir(ruta, cuerpo);
    avisar(exito);
    await actualizar();
    return true;
  } catch (e) {
    avisar(e.message, true);
  }
}

const boton = (texto, clase, onclick) => el('button', { type: 'button', className: clase, onclick }, texto);
const bloquear = (dominio) => hacer('/api/decisiones', { dominio, lista: 'bloqueado' }, `Bloqueaste ${dominio}. Los equipos conectados lo aplican en cerca de un minuto.`);

function verClaves(claves) {
  if (!claves.length) return null;
  return el('section', { className: 'urgente' },
    el('h2', {}, claves.length === 1 ? 'Una clave corporativa quedó expuesta' : `${claves.length} claves corporativas quedaron expuestas`),
    el('p', {}, 'Pide el cambio de clave y cierra las sesiones abiertas de cada persona.'),
    el('ul', {}, ...claves.map((c) => el('li', {},
      el('span', {}, el('strong', {}, c.usuario), ' la escribió en ', direccion(c.host), `, ${hace(c.fecha)}`),
      boton('Ya la cambió', '', () => hacer('/api/claves', { id: c.id }, `Listo: ${c.usuario} ya cambió su clave.`))))));
}

function verCaso(c) {
  const dias = c.creado ? (Date.now() - Date.parse(c.creado)) / 86400000 : null;
  const hechos = [
    personas(c.abrieron, 'lo abrió', 'lo abrieron'),
    personas(c.siguieron, 'entró a pesar del aviso', 'entraron a pesar del aviso'),
    personas(c.reportaron, 'lo reportó', 'lo reportaron'),
  ].filter(Boolean).join(', ');
  const detalle = el('details', {
    open: abiertos.has(c.dominio),
    ontoggle: async () => {
      if (!detalle.open) return abiertos.delete(c.dominio);
      abiertos.add(c.dominio);
      const eventos = await pedir(`/api/caso?dominio=${encodeURIComponent(c.dominio)}`);
      detalle.querySelector('.tabla').replaceChildren(el('table', {},
        el('thead', {}, el('tr', {}, ...['Cuándo', 'Quién', 'Qué pasó', 'Dirección'].map((t) => el('th', {}, t)))),
        el('tbody', {}, ...eventos.map((e) => el('tr', {},
          el('td', {}, hace(e.fecha)), el('td', {}, e.usuario), el('td', {}, TIPOS[e.tipo]), el('td', { className: 'direccion' }, e.url))))));
    },
  }, el('summary', {}, 'Ver quién y cuándo'), el('div', { className: 'tabla' }));

  return el('li', { className: 'caso' },
    el('h3', {}, direccion(c.host, c.real)),
    c.razon && el('p', {}, c.razon),
    c.lista && el('p', { className: 'alerta' }, 'Lo marcaste como seguro, pero alguien lo reportó de nuevo.'),
    c.oficial && el('p', {}, 'Es un sitio oficial y no se puede bloquear completo. Revisa en el detalle qué página reportaron.'),
    dias !== null && el('p', { className: dias < 60 ? 'alerta' : 'hechos' }, `Este dominio se registró ${hace(c.creado)}${dias < 60 ? '. Es muy nuevo.' : '.'}`),
    el('p', { className: 'hechos' }, `${hechos}. Última vez: ${hace(c.ultima)}.`),
    el('div', { className: 'acciones' },
      !c.oficial && boton('Bloquear para todos', 'principal', () => bloquear(c.dominio)),
      boton(c.oficial ? 'Cerrar el caso' : 'Marcar como seguro', '', () => hacer('/api/decisiones', { dominio: c.dominio, lista: 'confiable' }, `${c.dominio} quedó marcado como seguro.`)),
      c.dominio !== c.host && !c.oficial && el('small', {}, 'La decisión cubre todo ', direccion(c.dominio))),
    detalle);
}

const verDecision = (d) => el('li', { className: 'decidido' },
  el('strong', { className: d.lista }, d.lista === 'bloqueado' ? 'Bloqueado' : 'Seguro'),
  direccion(d.dominio),
  el('span', {}, d.detenidos ? `${d.detenidos} ${d.detenidos === 1 ? 'intento detenido' : 'intentos detenidos'}` : ''),
  boton('Deshacer', 'discreto', () => hacer('/api/decisiones', { dominio: d.dominio, lista: null }, `Quitaste la decisión sobre ${d.dominio}.`)));

async function actualizar() {
  const datos = await pedir('/api/resumen');
  // Solo se redibuja si algo cambió, para no quitarle el foco a quien está trabajando.
  const texto = JSON.stringify(datos);
  if (texto === anterior) return;
  anterior = texto;
  $('titulo').textContent = `Phishing en ${datos.empresa}`;
  $('contenido').replaceChildren(...[
    verClaves(datos.claves),
    el('h2', {}, datos.pendientes.length ? `Por decidir (${datos.pendientes.length})` : 'Por decidir'),
    datos.pendientes.length
      ? el('ul', {}, ...datos.pendientes.map(verCaso))
      : el('p', { className: 'vacio' }, 'No hay sitios por decidir. Cuando alguien reporte un enlace o abra un sitio sospechoso, aparecerá aquí.'),
    datos.decisiones.length && el('h2', {}, 'Decididos'),
    datos.decisiones.length && el('ul', {}, ...datos.decisiones.map(verDecision)),
  ].filter(Boolean));
}

$('manual').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await bloquear($('dominio').value.trim())) $('dominio').value = '';
});

const refrescar = () => actualizar().catch(() => avisar('No hay conexión con el servidor. Se reintenta cada 15 segundos.', true));
refrescar();
setInterval(refrescar, 15000);
