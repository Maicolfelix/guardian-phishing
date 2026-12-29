import { direccion, el } from './dom.js';

const $ = (id) => document.getElementById(id);
const TIPOS = {
  reporte: 'Lo reportó', aviso: 'Vio el aviso', ignoro: 'Entró a pesar del aviso',
  bloqueo: 'Intentó entrar y se bloqueó', clave: 'Escribió su clave corporativa',
};
const abiertos = new Set();
let anterior = '';
let borrarMensaje;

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
  clearTimeout(borrarMensaje);
  borrarMensaje = setTimeout(() => { $('mensaje').textContent = ''; }, 7000);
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
  return el('section', { className: 'urgente' }, el('div', { className: 'ancho' },
    el('h2', {}, claves.length === 1 ? 'Una clave corporativa quedó expuesta' : `${claves.length} claves corporativas quedaron expuestas`),
    el('p', {}, 'Pide el cambio de clave y cierra las sesiones abiertas de cada persona.'),
    el('ul', {}, ...claves.map((c) => el('li', {},
      el('span', {}, el('strong', {}, c.usuario), ' la escribió en ', direccion(c.host), `, ${hace(c.fecha)}`),
      boton('Ya la cambió', '', () => hacer('/api/claves', { id: c.id }, `Listo: ${c.usuario} ya cambió su clave.`)))))));
}

// El primer caso va destacado en grande; los demás, en la lista.
function verCaso(c, destacado = false) {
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
  const v = c.vigilado;

  return el(destacado ? 'div' : 'li', { className: destacado ? '' : 'caso' },
    destacado ? direccion(c.host, c.real, true) : el('h3', {}, direccion(c.host, c.real)),
    c.razon && el('p', {}, c.razon),
    c.lista && el('p', { className: 'alerta' }, 'Lo marcaste como seguro, pero alguien lo reportó de nuevo.'),
    c.oficial && el('p', {}, 'Es un sitio oficial y no se puede bloquear completo. Revisa en el detalle qué página reportaron.'),
    dias !== null && el('p', { className: dias < 60 ? 'alerta' : 'hechos' }, `Este dominio se registró ${hace(c.creado)}${dias < 60 ? '. Es muy nuevo.' : '.'}`),
    v?.correo ? el('p', { className: 'alerta' }, 'Ya tiene el correo activado: podrían usarlo para escribirles a tus empleados o clientes.') : null,
    el('p', { className: 'hechos' }, hechos ? `${hechos}. Última vez: ${hace(c.ultima)}.` : `Lo encontró el vigilante ${hace(v.visto)}. Nadie de la empresa lo ha abierto.`),
    el('div', { className: 'acciones' },
      !c.oficial && boton('Bloquear para todos', 'principal', () => bloquear(c.dominio)),
      boton(c.oficial ? 'Cerrar el caso' : 'Marcar como seguro', '', () => hacer('/api/decisiones', { dominio: c.dominio, lista: 'confiable' }, `${c.dominio} quedó marcado como seguro.`)),
      c.dominio !== c.host && !c.oficial && el('small', {}, 'La decisión cubre todo ', direccion(c.dominio))),
    hechos && detalle);
}

function verVigilante({ revisando, error, revisiones, existentes }) {
  if (!revisiones.length) return null;
  return el('section', {},
    el('h2', {}, 'Vigilante de dominios'),
    ...revisiones.map((r) => el('p', {}, r.fecha
      ? `Revisó ${r.probados.toLocaleString('es')} direcciones parecidas a ${r.original} ${hace(r.fecha)}.`
      : `Todavía no ha revisado ${r.original}.`)),
    error && el('p', { className: 'alerta' }, error),
    el('div', { className: 'acciones' }, el('button', {
      type: 'button', disabled: revisando,
      onclick: () => hacer('/api/vigilar', {}, 'El vigilante está revisando. Suele tardar menos de un minuto.'),
    }, revisando ? 'Revisando…' : 'Revisar ahora')),
    existentes.length > 0 && el('details', { open: abiertos.has('vigilante'), ontoggle: (e) => abiertos[e.target.open ? 'add' : 'delete']('vigilante') },
      el('summary', {}, existentes.length === 1 ? 'Ver 1 que ya existía' : `Ver ${existentes.length} que ya existían`),
      el('p', { className: 'hechos' }, 'Llevan tiempo registrados y pueden ser legítimos. Bloquea solo los que reconozcas como un riesgo.'),
      el('ul', {}, ...existentes.map((v) => el('li', { className: 'decidido' },
        direccion(v.dominio, v.original),
        el('p', {}, [v.creado && `Registrado en ${new Date(v.creado).getFullYear()}`, v.correo ? 'con correo activado' : 'sin correo'].filter(Boolean).join(', ')),
        boton('Bloquear', 'discreto', () => bloquear(v.dominio)))))));
}

// Se crea una sola vez: así, cuando el panel se redibuja, no se borra lo que alguien está pegando.
const enlaceChat = el('input', { type: 'url', required: true, autocomplete: 'off', spellcheck: false, placeholder: 'https://' });
const conectarChat = el('form', {
  onsubmit: async (e) => {
    e.preventDefault();
    e.submitter.disabled = true;
    if (await hacer('/api/chat', { enlace: enlaceChat.value }, 'Quedó conectado. Confirma que el mensaje de prueba llegó al canal.')) enlaceChat.value = '';
    e.submitter.disabled = false;
  },
}, el('p', {}, 'Recibe un mensaje cuando una clave quede expuesta o aparezca un dominio parecido al tuyo.'),
el('p', { className: 'hechos' }, 'Usa un canal privado de TI, porque la alerta lleva el nombre del empleado.'),
el('label', {}, 'Enlace del webhook', enlaceChat),
el('button', {}, 'Conectar'),
el('details', {}, el('summary', {}, 'Cómo obtener el enlace'), el('ul', { className: 'pasos' },
  el('li', {}, el('strong', {}, 'Slack: '), 'crea una app en api.slack.com/apps, activa «Incoming Webhooks» y agrega uno al canal.'),
  el('li', {}, el('strong', {}, 'Teams: '), 'en la app Workflows, usa la plantilla «Send webhook alerts to a channel» y copia el enlace al guardarla.'),
  el('li', {}, el('strong', {}, 'Google Chat: '), 'desde un computador, abre el menú del espacio, entra a «Apps e integraciones» y agrega un webhook.'))));

const verChat = ({ servicio, error, ultima }) => el('section', {},
  el('h2', {}, 'Alertas por chat'),
  ...(servicio ? [
    el('p', {}, `Conectado a ${servicio}. ${ultima ? `Última alerta: ${hace(ultima)}.` : 'Todavía no ha enviado alertas.'}`),
    error && el('p', { className: 'alerta' }, `${error} Se reintenta cada minuto.`),
    el('div', { className: 'acciones' },
      boton('Enviar prueba', '', () => hacer('/api/chat', {}, 'Prueba enviada. Confirma que llegó al canal.')),
      boton('Desconectar', 'discreto', () => hacer('/api/chat', { enlace: null }, `${servicio} ya no recibirá alertas.`))),
  ] : [conectarChat]));

const verDecision = (d) => el('li', { className: 'decidido' },
  direccion(d.dominio),
  el('p', {}, el('strong', { className: d.lista }, d.lista === 'bloqueado' ? 'Bloqueado' : 'Seguro'),
    d.detenidos ? `, ${d.detenidos} ${d.detenidos === 1 ? 'intento detenido' : 'intentos detenidos'}` : ''),
  boton('Deshacer', 'discreto', () => hacer('/api/decisiones', { dominio: d.dominio, lista: null }, `Quitaste la decisión sobre ${d.dominio}.`)));

function verActividad(dias) {
  const suma = (campo) => dias.reduce((t, d) => t + d[campo], 0);
  const maximo = Math.max(...dias.map((d) => d.frenados + d.riesgos));
  const fecha = (dia) => new Date(`${dia}T12:00`).toLocaleDateString('es', { day: 'numeric', month: 'short' });
  const tramo = (valor, clase) => {
    if (!valor) return null;
    const i = el('i', { className: clase });
    i.style.height = `${(valor / maximo) * 84}%`;
    return i;
  };
  const cima = dias.findLastIndex((d) => d.frenados + d.riesgos === maximo);
  return el('section', {},
    el('h2', {}, 'Últimos 14 días'),
    maximo === 0 ? el('p', { className: 'vacio' }, 'Todavía no hay alertas.') : null,
    maximo > 0 && el('ul', { className: 'leyenda' },
      el('li', {}, `${suma('frenados')} ${suma('frenados') === 1 ? 'visita frenada' : 'visitas frenadas'} a tiempo`),
      el('li', { className: 'riesgo' }, `${suma('riesgos')} con riesgo: entraron o escribieron su clave`)),
    maximo > 0 && el('div', { className: 'grafica' }, ...dias.map((d, i) => {
      const texto = `${fecha(d.dia)}: ${d.frenados} a tiempo, ${d.riesgos} con riesgo`;
      return el('div', { className: 'dia', tabIndex: 0, role: 'img', ariaLabel: texto },
        i === cima && el('b', {}, String(maximo)), tramo(d.riesgos, 'riesgo'), tramo(d.frenados, ''), el('span', {}, texto));
    })),
    maximo > 0 && el('div', { className: 'eje' }, el('span', {}, fecha(dias[0].dia)), el('span', {}, 'hoy')),
    maximo > 0 && el('details', {}, el('summary', {}, 'Ver en tabla'), el('table', {},
      el('thead', {}, el('tr', {}, ...['Día', 'A tiempo', 'Con riesgo'].map((t) => el('th', {}, t)))),
      el('tbody', {}, ...dias.map((d) => el('tr', {}, el('td', {}, fecha(d.dia)), el('td', {}, String(d.frenados)), el('td', {}, String(d.riesgos))))))));
}

async function actualizar() {
  const datos = await pedir('/api/resumen');
  // Solo se redibuja si algo cambió, para no quitarle el foco a quien está trabajando.
  const texto = JSON.stringify(datos);
  if (texto === anterior) return;
  anterior = texto;
  $('empresa').textContent = `Guardián de ${datos.empresa}`;
  // Primero lo más riesgoso: donde alguien ya entró, y después las imitaciones.
  const [primero, ...resto] = datos.pendientes.sort((a, b) => b.siguieron - a.siguieron || !!b.real - !!a.real);
  const total = datos.pendientes.length;
  document.title = total ? `(${total}) Panel de phishing` : 'Panel de phishing';
  const foco = document.activeElement;
  $('contenido').replaceChildren(...[
    verClaves(datos.claves),
    el('section', { className: 'destacado intenso' }, el('div', { className: 'ancho' },
      el('h1', {}, !total ? 'Todo al día, no hay sitios por decidir' : total === 1 ? 'Un sitio espera tu decisión' : `${total} sitios esperan tu decisión`),
      primero ? verCaso(primero, true) : el('p', {}, 'Cuando alguien reporte un enlace o abra un sitio sospechoso, aparecerá aquí.'))),
    el('div', { className: 'ancho columnas' },
      el('div', {},
        el('h2', {}, 'También por decidir'),
        resto.length ? el('ul', {}, ...resto.map((c) => verCaso(c))) : el('p', { className: 'vacio' }, 'Nada más por ahora.')),
      el('div', {},
        verActividad(datos.actividad),
        verVigilante(datos.vigilante),
        verChat(datos.chat),
        el('section', {}, el('h2', {}, 'Decididos'),
          datos.decisiones.length ? el('ul', {}, ...datos.decisiones.map(verDecision)) : el('p', { className: 'vacio' }, 'Aquí verás los sitios que bloquees o marques como seguros.')))),
  ].filter(Boolean));
  if (foco === enlaceChat) foco.focus();
}

$('manual').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await bloquear($('dominio').value.trim())) $('dominio').value = '';
});

const refrescar = () => actualizar().catch(() => avisar('No hay conexión con el servidor. Se reintenta cada 15 segundos.', true));
refrescar();
setInterval(refrescar, 15000);
