import { alEnviar, boton, cabecera, campo, entrada, hace, hacerCon, opciones, pedir, refrescarCada, verCambios } from './comun.js';
import { direccion, el } from './dom.js';

const yo = await cabecera();
const hacer = hacerCon(() => actualizar());
const contenido = document.getElementById('contenido');
let datos, anterior = '', formularios = new Map(), registro, telefono;

const dia = (fecha) => new Date(fecha).toLocaleDateString('es', { dateStyle: 'medium' });
const dinero = (monto, moneda) => `${new Intl.NumberFormat('es', { maximumFractionDigits: 2, useGrouping: 'always' }).format(monto)} ${moneda}`;
const lista = (nombres) => new Intl.ListFormat('es', { type: 'disjunction' }).format(nombres);
const ESTADOS = { aprobado: 'Aprobado', rechazado: 'Rechazado', fraude: 'Fraude detenido', anulado: 'Anulado' };

function gigante(texto, propiedades = {}) {
  const e = el(propiedades.href ? 'a' : 'span', { className: 'direccion gigante dato', translate: false, ...propiedades }, texto);
  e.style.setProperty('--largo', Math.max(texto.length, 14));
  return e;
}

const titulo = (p) => (p.tipo === 'cuenta' ? `${p.contacto} pide cambiar su cuenta bancaria` : `${p.contacto} pide pagarle a ${p.beneficiario}`);

const verSospecha = ({ remitente, sospecha }) => sospecha && el('p', { className: 'alerta' }, 'Llegó desde ', direccion(remitente.split('@')[1], sospecha.real), `. ${sospecha.razon}`);
const verReciente = (p) => p.reciente && el('p', { className: 'alerta' }, `Ojo: ${p.estado === 'llamar' ? 'este teléfono' : 'el teléfono al que llamaron'} se ${p.cambio ? 'cambió' : 'agregó'} ${hace(p.desde)}. Cambiar primero el teléfono puede ser parte del engaño: confirma también por otro medio.`);

// Cada formulario se crea una sola vez por pedido: al redibujar la página no se pierde lo escrito.
const unaVez = (clave, crear) => { if (!formularios.has(clave)) formularios.set(clave, crear()); return formularios.get(clave); };

const cerrar = (p) => unaVez(`cerrar-${p.id}`, () => {
  const motivo = entrada({ minLength: 5, maxLength: 300 });
  const texto = p.propio ? 'Anular' : 'Rechazar';
  return el('details', {}, el('summary', {}, `${texto} este pedido`), el('form', {
    className: 'tramite', onsubmit: alEnviar(() => hacer('/api/pagos/decision', { id: p.id, aprobar: false, motivo: motivo.value }, `${p.propio ? 'Anulaste' : 'Rechazaste'} el pedido.`)),
  }, campo('Motivo', motivo, 'Queda en el historial.'), el('button', {}, texto)));
});

const formLlamada = (p) => unaVez(`llamar-${p.id}`, () => {
  const hablo = entrada({ maxLength: 80 });
  const dato = p.tipo === 'cuenta' ? entrada({ inputMode: 'numeric', pattern: '\\d{4}', maxLength: 4 }) : entrada({ type: 'number', min: 0.01, step: 0.01 });
  const enviar = (resultado, exito) => hacer('/api/pagos/llamada', { id: p.id, resultado, hablo: hablo.value, dato: dato.value }, exito);
  return el('form', { className: 'tramite', onsubmit: alEnviar(() => enviar('confirma', 'Llamada registrada. Ahora tiene que aprobarlo otra persona.')) },
    campo('Con quién hablaste', hablo),
    campo(p.tipo === 'cuenta' ? 'Últimos 4 dígitos que te dictó' : `Monto que te dictó, en ${p.moneda}`, dato, 'Pídele que te lo diga. No se lo leas tú.'),
    el('div', { className: 'acciones' }, el('button', { className: 'principal' }, 'Lo confirmó'),
      boton('No lo pidió: es fraude', '', () => (hablo.reportValidity() && confirm('El pedido se cierra como fraude y ya no se podrá aprobar.')) && enviar('fraude', 'Fraude detenido. No pagues ni respondas el mensaje, y avísale a TI.')),
      boton('No contestó', 'discreto', () => enviar('no contesta', 'Quedó anotado. Vuelve a llamar más tarde y no pagues todavía.'))));
});

// Pide la clave de nuevo: una sesión abierta en un equipo sin nadie no alcanza para aprobar.
const formAprobar = (clave, ruta, id, texto, exito) => unaVez(clave, () => {
  const control = entrada({ type: 'password', autocomplete: 'current-password' });
  return el('form', { className: 'tramite', onsubmit: alEnviar(async () => { if (!await hacer(ruta, { id, aprobar: true, clave: control.value }, exito)) control.value = ''; }) },
    campo('Tu clave, para aprobar', control), el('button', { className: 'principal' }, texto));
});

const verPasos = (p) => el('ol', { className: 'recorrido' }, ...p.pasos.map((h) => el('li', {}, el('strong', {}, h.quien), ` ${h.accion}`,
  el('small', {}, `${new Date(h.fecha).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' })}${h.detalle ? `. ${h.detalle}` : ''}`))));

// Quien espera tiene que saber si el aviso salió: si no, le toca avisar en persona.
function verEspera({ esperan, avisados }) {
  if (!esperan.length) return 'Nadie más puede aprobarlo. Pide a TI que le dé permiso a otra persona.';
  const y = new Intl.ListFormat('es').format(avisados);
  return `Falta que lo apruebe ${lista(esperan)}. ${avisados.length ? `Ya ${avisados.length === 1 ? 'le' : 'les'} enviamos un correo a ${y}.` : datos.avisando ? 'El correo de aviso está saliendo.' : `El correo de aviso no ha salido: ${esperan.length === 1 ? 'avísale' : 'avísales'} tú.`}`;
}

const toca = (p) => (p.estado === 'llamar' ? 1 : p.puedo ? 2 : 0);

function verPedido(p, principal = false) {
  const enLlamada = p.estado === 'llamar';
  return el(principal ? 'div' : 'li', { className: principal ? 'tarea' : 'caso' },
    el(principal ? 'h1' : 'h3', {}, principal ? (enLlamada ? 'Llama antes de hacer nada' : 'Un pedido espera tu aprobación') : el('strong', {}, titulo(p))),
    principal && el('p', { className: 'asunto' }, titulo(p)),
    enLlamada && gigante(p.telefono, { href: `tel:${p.telefono.replace(/[^\d+]/g, '')}` }),
    enLlamada && el('p', {}, `Es el teléfono guardado desde el ${dia(p.desde)}. No llames al número que venga en el mensaje: contestaría el estafador.`),
    !enLlamada && gigante(p.tipo === 'pago' ? dinero(p.monto, p.moneda) : `•••• ${p.ultimos}`),
    !enLlamada && el('p', {}, p.tipo === 'pago' ? `Va a la cuenta terminada en ${p.ultimos}, a nombre de ${p.beneficiario}.` : 'Así termina la cuenta nueva.'),
    verReciente(p), verSospecha(p),
    p.nota && el('p', { className: 'hechos' }, `Nota: ${p.nota}`),
    enLlamada ? formLlamada(p)
      : p.puedo ? formAprobar(`aprobar-${p.id}`, '/api/pagos/decision', p.id, 'Aprobar', 'Aprobado. Ya se puede hacer en el banco.')
        : el('p', { className: p.avisados.length ? 'espera' : 'alerta' }, verEspera(p)),
    el('details', { open: principal && !enLlamada }, el('summary', {}, 'Qué ha pasado'), verPasos(p)),
    (p.propio || yo.pagos === 2) && cerrar(p));
}

const verPropuesta = (c) => el('li', { className: 'caso' },
  el('h3', {}, el('strong', {}, c.nombre)),
  el('p', { className: 'direccion' }, c.telefono),
  c.antes && el('p', { className: 'alerta' }, `Reemplaza al ${c.antes}. Llama primero a ese número, o confirma el cambio en persona.`),
  el('p', { className: 'hechos' }, `Lo propuso ${c.propio ? 'tu cuenta' : c.propuso}. Salió de: ${c.origen}`),
  c.puedo ? formAprobar(`telefono-${c.id}`, '/api/pagos/telefono/decision', c.id, 'Ya lo comprobé, aprobar', `${c.nombre} quedó en el directorio.`) : el('p', { className: 'hechos' }, 'Falta que lo apruebe otra persona. Avísale tú: para los teléfonos no sale un correo.'),
  (c.propio || c.puedo) && el('div', { className: 'acciones' }, boton('Descartar', 'discreto', () => hacer('/api/pagos/telefono/decision', { id: c.id, aprobar: false }, `Descartaste el teléfono de ${c.nombre}.`))));

function crearRegistro() {
  const tipo = opciones([['cuenta', 'Cambiar la cuenta bancaria de un proveedor'], ['pago', 'Hacer un pago o una transferencia']]);
  const contacto = el('select', { required: true }), ultimos = entrada({ inputMode: 'numeric', pattern: '\\d{4}', maxLength: 4, placeholder: '0000' });
  const beneficiario = entrada({ maxLength: 80 }), monto = entrada({ type: 'number', min: 0.01, step: 0.01 }), moneda = opciones(datos.monedas.map((m) => [m, m]));
  const remitente = entrada({ type: 'email', required: false, placeholder: 'quien@envio.com' }), nota = el('textarea', { rows: 2, maxLength: 300 });
  const dePago = [campo('A nombre de quién está la cuenta', beneficiario), el('div', { className: 'par' }, campo('Monto', monto), campo('Moneda', moneda))];
  const ver = () => { for (const c of dePago) c.hidden = tipo.value !== 'pago'; beneficiario.required = monto.required = tipo.value === 'pago'; };
  tipo.onchange = ver;
  ver();
  const formulario = el('form', {
    onsubmit: alEnviar(async () => {
      const pedido = { tipo: tipo.value, contacto: contacto.value, ultimos: ultimos.value, beneficiario: beneficiario.value, monto: monto.value, moneda: moneda.value, remitente: remitente.value, nota: nota.value };
      if (!await hacer('/api/pagos', pedido, 'Registrado. Ahora llama al número que aparece arriba.')) return;
      formulario.reset();
      ver();
      scrollTo({ top: 0, behavior: 'smooth' });
    }),
  }, campo('Qué pide el mensaje', tipo), campo('Quién lo pide', contacto, 'Si no aparece, agrega primero su teléfono al directorio.'), ...dePago,
  campo('Últimos 4 dígitos de la cuenta que recibe', ultimos, 'Solo 4. El número completo no se guarda.'),
  campo('Correo desde el que llegó (opcional)', remitente, 'Se revisa si imita a alguien conocido.'), campo('Nota (opcional)', nota),
  el('button', { className: 'principal' }, 'Registrar pedido'));
  return {
    formulario,
    actualizarContactos() {
      const elegido = contacto.value;
      contacto.replaceChildren(el('option', { value: '' }, 'Elige del directorio'), ...datos.contactos.map((c) => el('option', { value: c.id }, c.nombre)));
      contacto.value = datos.contactos.some((c) => String(c.id) === elegido) ? elegido : '';
    },
  };
}

function crearTelefono() {
  const nombre = entrada({ maxLength: 80 }), numero = entrada({ type: 'tel', maxLength: 30, placeholder: '+57 601 555 0142' }), origen = entrada({ minLength: 5, maxLength: 200, placeholder: 'Contrato firmado en 2024' });
  const formulario = el('form', {
    onsubmit: alEnviar(async () => {
      if (await hacer('/api/pagos/telefono', { nombre: nombre.value, telefono: numero.value, origen: origen.value }, 'Propuesto. Se podrá usar cuando lo apruebe otra persona.')) formulario.reset();
    }),
  }, campo('Empresa o persona', nombre), campo('Teléfono', numero), campo('De dónde salió', origen, 'De un contrato o una factura vieja. Nunca del mensaje que quieres verificar.'), el('button', {}, 'Proponer teléfono'));
  return formulario;
}

async function actualizar() {
  datos = await pedir('/api/pagos');
  const texto = JSON.stringify(datos);
  if (texto === anterior) return;
  anterior = texto;
  registro ??= crearRegistro();
  telefono ??= crearTelefono();
  registro.actualizarContactos();
  const abiertos = datos.pedidos.filter((p) => ['llamar', 'aprobar'].includes(p.estado)).sort((a, b) => toca(b) - toca(a) || a.id - b.id);
  const cerrados = datos.pedidos.filter((p) => ESTADOS[p.estado]);
  const [primero, ...resto] = toca(abiertos[0] ?? {}) ? abiertos : [null, ...abiertos];
  const pendientes = abiertos.filter(toca).length + datos.propuestas.filter((c) => c.puedo).length;
  document.title = pendientes ? `(${pendientes}) Verificación de pagos` : 'Verificación de pagos';
  const foco = document.activeElement;
  contenido.replaceChildren(
    el('section', { className: 'destacado intenso' }, el('div', { className: 'ancho' }, primero ? verPedido(primero, true) : el('div', { className: 'tarea' },
      el('h1', {}, 'Nada espera por ti'),
      el('p', {}, 'Si un mensaje avisa que un proveedor cambió de cuenta, o pide una transferencia urgente, regístralo aquí antes de pagar. Una llamada a un número conocido lo aclara en dos minutos.')))),
    el('div', { className: 'ancho columnas' },
      el('div', {},
        datos.propuestas.length > 0 && el('section', {}, el('h2', {}, 'Teléfonos por aprobar'), el('ul', {}, ...datos.propuestas.map(verPropuesta))),
        resto.length > 0 && el('section', {}, el('h2', {}, 'En curso'), el('ul', {}, ...resto.map((p) => verPedido(p)))),
        el('section', {}, el('h2', {}, 'Registrar un pedido'), datos.contactos.length ? registro.formulario : el('p', { className: 'vacio' }, 'Primero agrega al directorio los teléfonos de tus proveedores y de quienes autorizan pagos.'))),
      el('div', {},
        el('section', {}, el('h2', {}, 'Directorio'),
          el('ul', {}, ...datos.contactos.map((c) => el('li', { className: 'pasado' }, el('strong', {}, c.nombre), el('p', { className: 'direccion' }, c.telefono), c.reciente && el('p', {}, `${c.cambio ? 'Cambió' : 'Agregado'} ${hace(c.desde)}`)))),
          el('details', { open: !datos.contactos.length }, el('summary', {}, 'Agregar o cambiar un teléfono'), telefono)),
        el('section', {}, el('h2', {}, 'Historial'),
          cerrados.length ? el('ul', {}, ...cerrados.map((p) => el('li', { className: 'pasado' }, el('strong', {}, titulo(p)),
            el('p', {}, el('strong', { className: `estado ${p.estado}` }, ESTADOS[p.estado]), `, ${p.tipo === 'pago' && p.monto ? `${dinero(p.monto, p.moneda)}, ` : ''}cuenta terminada en ${p.ultimos}`),
            el('details', {}, el('summary', {}, 'Ver el recorrido'), verPasos(p))))) : el('p', { className: 'vacio' }, 'Aquí queda quién registró, quién llamó y quién aprobó cada pedido.')),
        el('section', {}, el('h2', {}, 'Cuentas y teléfonos'), el('details', {}, el('summary', {}, 'Ver los cambios'), verCambios(datos.cambios))))));
  if (foco && foco !== document.body && foco.isConnected) foco.focus();
}

refrescarCada(10, actualizar);
