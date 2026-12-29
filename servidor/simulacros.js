import { carta, explicar } from './carta.js';
import { avisar, boton, hace, hacerCon, pedir } from './comun.js';
import { el } from './dom.js';

const hacer = hacerCon(() => actualizar());
const por = (n, de) => (de ? Math.round((n / de) * 100) : 0);
const personas = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`;
let datos, anterior = '', formulario, ajustes;

const campo = (texto, control, ayuda) => el('label', {}, texto, control, ayuda && el('small', {}, ayuda));
const entrada = (propiedades) => el('input', { required: true, autocomplete: 'off', spellcheck: false, ...propiedades });

// Mientras responde el servidor el botón queda apagado, para no enviar dos veces.
const alEnviar = (tarea) => async (e) => {
  e.preventDefault();
  e.submitter.disabled = true;
  await tarea();
  e.submitter.disabled = false;
};

// Los formularios se crean una sola vez: cuando la página se redibuja no se pierde lo escrito.
function crearFormulario() {
  const plantilla = el('select', {}, ...datos.plantillas.map((p) => el('option', { value: p.id }, p.nombre)));
  const lista = el('textarea', { required: true, rows: 7, spellcheck: false, placeholder: `ana@${datos.dominio}, Ventas\nluis@${datos.dominio}, Contabilidad` });
  const autorizo = entrada({ placeholder: 'Nombre y cargo' });
  const para = entrada({ type: 'email', placeholder: `tu.correo@${datos.dominio}` });
  const vista = el('div', { className: 'vista' });
  const ver = () => {
    const p = datos.plantillas.find((x) => x.id === plantilla.value);
    vista.replaceChildren(carta(p, datos.correo?.remitente ?? `avisos@${datos.dominio}`), explicar(p));
    return p;
  };
  plantilla.onchange = ver;
  ver();
  const cuantas = () => new Set(lista.value.toLowerCase().match(/[^\s,;]+@[^\s,;]+/g)).size;
  return el('section', {},
    el('h2', {}, 'Nuevo simulacro'),
    campo('Correo de práctica', plantilla), vista,
    el('form', {
      className: 'enlinea',
      onsubmit: alEnviar(() => hacer('/api/simulacros/prueba', { plantilla: plantilla.value, para: para.value }, 'Prueba enviada. Revisa tu correo: no cuenta en los resultados.')),
    }, campo('Envíate una prueba primero', para), el('button', {}, 'Enviar prueba')),
    el('form', {
      onsubmit: alEnviar(async () => {
        if (!confirm(`Vas a enviar «${ver().nombre}» a ${personas(cuantas())}. Los correos que salgan no se pueden recuperar.`)) return;
        if (await hacer('/api/simulacros', { plantilla: plantilla.value, personas: lista.value, autorizo: autorizo.value }, 'Empezó el envío. Puedes detenerlo desde aquí.')) lista.value = '';
        scrollTo({ top: 0, behavior: 'smooth' });
      }),
    },
    campo('Quién lo recibe', lista, 'Una persona por línea: correo y equipo. Puedes pegar dos columnas de Excel. Los correos se borran apenas se envían.'),
    campo('Quién lo autorizó', autorizo, 'Ten la autorización por escrito y avisa antes a los empleados que habrá simulacros.'),
    el('button', { className: 'principal' }, 'Enviar simulacro')));
}

function crearAjustes() {
  const c = datos.correo ?? {};
  const campos = {
    servidor: entrada({ value: c.servidor ?? '', placeholder: `smtp.${datos.dominio}` }),
    puerto: entrada({ value: c.puerto ?? 587, type: 'number' }),
    usuario: entrada({ value: c.usuario ?? '', required: false }),
    clave: entrada({ type: 'password', required: false, autocomplete: 'new-password' }),
    remitente: entrada({ value: c.remitente ?? '', type: 'email', placeholder: `avisos@${datos.dominio}` }),
    direccion: entrada({ value: c.direccion ?? location.origin, type: 'url' }),
  };
  return el('form', {
    onsubmit: alEnviar(async () => {
      const valores = Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, v.value]));
      if (await hacer('/api/simulacros/correo', valores, 'El servidor de correo respondió bien y quedó guardado.')) campos.clave.value = '';
    }),
  },
  campo('Servidor de correo', campos.servidor), campo('Puerto', campos.puerto),
  campo('Usuario', campos.usuario, 'Vacío si el servidor te reconoce por la dirección IP.'),
  campo('Clave', campos.clave, c.usuario ? 'Vacía para conservar la que ya está guardada.' : 'Usa una cuenta creada solo para esto.'),
  campo('Remitente', campos.remitente, `Tiene que ser de ${datos.dominio}.`),
  campo('Dirección de este servidor', campos.direccion, 'La que abren los empleados. A ella llevan los enlaces.'),
  el('button', { className: 'principal' }, 'Guardar y comprobar'));
}

function verUltimo(s, previo) {
  const nombre = datos.plantillas.find((p) => p.id === s.plantilla)?.nombre ?? s.plantilla;
  const enCurso = s.enviados < s.total;
  const cambio = previo && por(s.clic, s.enviados) - por(previo.clic, previo.enviados);
  return [
    el('h1', {}, enCurso ? `${datos.enviando ? 'Enviando' : 'Envío detenido:'} «${nombre}»` : `«${nombre}», ${hace(s.fecha)}`),
    el('p', { className: 'cifra' }, enCurso ? `${s.enviados} de ${s.total} enviados` : s.clic ? `${s.clic} de ${s.enviados} hicieron clic` : `Nadie de ${s.enviados} hizo clic`),
    !enCurso && el('p', {}, `${s.reporto ? `${personas(s.reporto)} lo ${s.reporto === 1 ? 'reportó' : 'reportaron'} a TI` : 'Nadie lo reportó a TI todavía'}${s.clic ? `, y ${s.leyo} de quienes hicieron clic ${s.leyo === 1 ? 'terminó' : 'terminaron'} la lección` : ''}.`),
    !enCurso && previo && el('p', {}, cambio === 0 ? 'El porcentaje de clics es igual al del simulacro anterior.' : `Los clics ${cambio < 0 ? 'bajaron' : 'subieron'} del ${por(previo.clic, previo.enviados)} % al ${por(s.clic, s.enviados)} % desde el simulacro anterior.`),
    s.rechazados > 0 && el('p', { className: 'hechos' }, `${s.rechazados} ${s.rechazados === 1 ? 'dirección no existe' : 'direcciones no existen'} y no se ${s.rechazados === 1 ? 'cuenta' : 'cuentan'}.`),
    datos.error && el('p', { className: 'alerta' }, datos.error),
    enCurso && el('div', { className: 'acciones' },
      !datos.enviando && boton('Continuar el envío', 'principal', () => hacer('/api/simulacros/continuar', {}, 'El envío continúa.')),
      boton('Detener y descartar los que faltan', '', () => hacer('/api/simulacros/detener', {}, 'El envío se detuvo. Los que faltaban no se enviarán.'))),
  ];
}

function verEquipo(e, previo) {
  if (e.clic === undefined) return el('li', { className: 'equipo' }, el('h3', {}, e.equipo), el('p', { className: 'hechos' }, 'Recibieron el correo menos de 5 personas, así que no se muestra.'));
  const medida = (texto, n, clase) => {
    const i = el('i', { className: clase });
    i.style.width = `${por(n, e.enviados)}%`;
    return el('div', { className: 'medida' }, el('span', {}, texto), el('span', {}, `${n} de ${e.enviados} (${por(n, e.enviados)} %)`), el('div', {}, i));
  };
  return el('li', { className: 'equipo' }, el('h3', {}, e.equipo), medida('Hizo clic', e.clic, 'riesgo'), medida('Lo reportó', e.reporto, ''),
    previo?.clic !== undefined && el('p', { className: 'hechos' }, `En el simulacro anterior hizo clic el ${por(previo.clic, previo.enviados)} %.`));
}

async function actualizar() {
  datos = await pedir('/api/simulacros');
  const texto = JSON.stringify(datos);
  if (texto === anterior) return;
  anterior = texto;
  document.getElementById('empresa').textContent = `Guardián de ${datos.empresa}`;
  ajustes ??= crearAjustes();
  formulario ??= crearFormulario();
  const [ultimo, previo] = datos.simulacros;
  const enCurso = ultimo?.enviados < ultimo?.total;
  const foco = document.activeElement;
  const abierto = document.getElementById('ajustes')?.open ?? false;
  document.getElementById('contenido').replaceChildren(
    el('section', { className: 'destacado intenso' }, el('div', { className: 'ancho' }, ...(ultimo ? verUltimo(ultimo, previo) : [
      el('h1', { className: 'cifra' }, 'Practica antes de que llegue uno real'),
      el('p', {}, 'Envía un correo falso inofensivo. Quien haga clic ve una lección de un minuto, y tú ves el resultado por equipo, nunca por persona.')]))),
    el('div', { className: 'ancho columnas' },
      el('div', {},
        enCurso && el('p', { className: 'vacio' }, 'Los resultados por equipo aparecen cuando termine el envío.'),
        ultimo && !enCurso && el('section', {}, el('h2', {}, 'Resultado por equipo'),
          el('ul', {}, ...ultimo.equipos.toSorted((a, b) => por(b.clic ?? 0, b.enviados) - por(a.clic ?? 0, a.enviados)).map((e) => verEquipo(e, previo?.equipos.find((x) => x.equipo === e.equipo))))),
        enCurso ? null : datos.correo ? formulario : el('section', {}, el('h2', {}, 'Primero, conecta tu servidor de correo'), ajustes)),
      el('div', {},
        el('section', {}, el('h2', {}, 'Historial'),
          datos.simulacros.length ? el('ul', {}, ...datos.simulacros.map((s) => el('li', { className: 'pasado' },
            el('strong', {}, datos.plantillas.find((p) => p.id === s.plantilla)?.nombre ?? s.plantilla),
            el('p', {}, `${por(s.clic, s.enviados)} % hizo clic y ${por(s.reporto, s.enviados)} % lo reportó, entre ${personas(s.enviados)}`),
            el('p', {}, `${new Date(s.fecha).toLocaleDateString('es', { dateStyle: 'medium' })}, autorizó ${s.autorizo}`)))) : el('p', { className: 'vacio' }, 'Aquí verás si los clics bajan con cada simulacro.')),
        datos.correo && el('section', {}, el('h2', {}, 'Correo de envío'),
          el('p', {}, `Sale de ${datos.correo.remitente} por ${datos.correo.servidor}.`),
          el('details', { id: 'ajustes', open: abierto }, el('summary', {}, 'Cambiar'), ajustes)))));
  if (foco && foco !== document.body && foco.isConnected) foco.focus();
}

const refrescar = () => actualizar().catch(() => avisar('No hay conexión con el servidor. Se reintenta cada 5 segundos.', true));
refrescar();
setInterval(refrescar, 5000);
