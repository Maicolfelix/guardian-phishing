import { analizar, esDe, limpiarUrl } from './detector.js';

const guardar = (datos) => chrome.storage.local.set(datos);
const leer = async (clave) => (await chrome.storage.local.get(clave))[clave];

// Las páginas web no pueden leer lo guardado aquí, ni siquiera a través de contenido.js.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

// Lo que TI define por política del navegador manda sobre lo escrito a mano.
async function ajustes() {
  const politica = await chrome.storage.managed.get().catch(() => ({}));
  return { ...(await leer('ajustes')), ...politica };
}

async function llamar(ruta, cuerpo) {
  const { servidor, clave } = await ajustes();
  if (!servidor) throw new Error('Falta configurar la dirección del panel');
  return fetch(new URL(ruta, servidor), {
    method: cuerpo ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' },
    body: cuerpo && JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(10_000),
  });
}

// ---------- Sincronización con el panel ----------

async function sincronizar() {
  const r = await llamar('/api/config');
  if (r.status === 401) throw new Error('El panel no aceptó la clave de la extensión');
  if (!r.ok) throw new Error(`El panel respondió con el error ${r.status}`);
  const config = await r.json();
  await guardar({ config, sincronizado: Date.now() });
  // El navegador corta por su cuenta la conexión a los sitios bloqueados. revisar() solo muestra la explicación.
  const requestDomains = config.bloqueados.filter((d) => /^[a-z0-9.-]+$/.test(d));
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1],
    addRules: requestDomains.length ? [{ id: 1, action: { type: 'block' }, condition: { requestDomains, resourceTypes: ['main_frame', 'sub_frame'] } }] : [],
  });
  await enCola(enviarPendientes);
}

// ---------- Eventos: se guardan primero y se envían después, para no perder alertas sin conexión ----------

let turno = Promise.resolve();
const enCola = (tarea) => (turno = turno.then(tarea, tarea));

// Si el navegador tiene una cuenta personal, ese correo no se envía al panel.
async function cuentaDeEmpresa() {
  const { email } = await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' });
  return email.toLowerCase().endsWith(`@${(await leer('config'))?.correo}`) ? email : '';
}

async function enviarPendientes() {
  let cola = (await leer('cola')) ?? [];
  if (!cola.length) return;
  const usuario = (await ajustes()).usuario || (await cuentaDeEmpresa());
  while (cola.length) {
    const r = await llamar('/api/eventos', { ...cola[0], usuario });
    if (!r.ok && r.status !== 400) throw new Error(`El panel respondió con el error ${r.status}`);
    cola = cola.slice(1);
    await guardar({ cola });
  }
}

// Devuelve true si el panel ya lo recibió y false si quedó pendiente de enviar.
async function registrar(tipo, url) {
  const evento = { id: crypto.randomUUID(), tipo, url: limpiarUrl(url) };
  await enCola(async () => guardar({ cola: [...((await leer('cola')) ?? []), evento].slice(-500) }));
  return enCola(enviarPendientes).then(() => true, () => false);
}

// ---------- Aviso al entrar a un sitio ----------

const mostrarAviso = (tabId, tipo, url) =>
  chrome.tabs.update(tabId, { url: `${chrome.runtime.getURL('aviso.html')}?${new URLSearchParams({ tipo, url })}` });

const recientes = new Map();

async function revisar(tabId, url) {
  if (!/^https?:/.test(url)) return;
  const config = await leer('config');
  if (!config) return;
  const { nivel, host } = analizar(url, config);
  if (nivel === 'ok') return;
  const { permitidos = [] } = await chrome.storage.session.get('permitidos');
  if (nivel === 'sospechoso' && permitidos.includes(host)) return;
  await mostrarAviso(tabId, nivel, url);
  // Una misma visita dispara varias señales del navegador; se registra una sola vez.
  if (Date.now() - (recientes.get(host) ?? 0) > 30_000) {
    recientes.set(host, Date.now());
    registrar(nivel === 'bloqueado' ? 'bloqueo' : 'aviso', url);
  }
}

// La primera señal llega antes de cargar. La segunda cubre redirecciones y acortadores.
chrome.webNavigation.onBeforeNavigate.addListener((d) => { if (d.frameId === 0) revisar(d.tabId, d.url); });
chrome.tabs.onUpdated.addListener((tabId, cambio) => { if (cambio.url) revisar(tabId, cambio.url); });

// ---------- Clave corporativa ----------
// Se guarda solo una huella lenta de calcular (PBKDF2), nunca la clave, y nunca sale del equipo.

const aHex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

async function huella(clave, sal) {
  const llave = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveBits']);
  return aHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(sal), iterations: 600_000 }, llave, 256));
}

async function revisarClave({ valor, correos, enviada }, remitente) {
  const config = await leer('config');
  if (!config) return;
  const url = /^https?:/.test(remitente.url) ? remitente.url : remitente.tab.url;
  const { sal = crypto.randomUUID(), huellas = [] } = (await leer('clave')) ?? {};

  if (esDe(new URL(url).hostname, config.acceso)) {
    // Solo aprende la clave si en la página se ve un correo de la empresa: no toca las cuentas personales.
    if (!enviada || !correos.some((c) => c.toLowerCase().endsWith(`@${config.correo}`))) return;
    const nueva = await huella(valor, sal);
    // Guarda las 3 últimas porque la persona pudo equivocarse al escribirla.
    return guardar({ clave: { sal, huellas: [nueva, ...huellas.filter((h) => h !== nueva)].slice(0, 3) } });
  }
  if (!huellas.length || !huellas.includes(await huella(valor, sal))) return;
  await mostrarAviso(remitente.tab.id, 'clave', url);
  await registrar('clave', url);
}

// ---------- Reportes ----------

async function reportar(url) {
  let mensaje;
  try {
    const enviado = await registrar('reporte', url);
    const { servidor } = await ajustes();
    if (servidor && limpiarUrl(url).startsWith(new URL('/s/', servidor).href)) return { mensaje: 'Bien visto: era un correo de práctica de tu empresa. Haz lo mismo cuando llegue uno real.' };
    mensaje = enviado
      ? 'TI ya lo recibió. No escribas datos en ese sitio mientras lo revisan.'
      : 'Quedó guardado y se enviará a TI cuando vuelva la conexión. No escribas datos en ese sitio.';
  } catch {
    return { error: 'Solo se pueden reportar enlaces a páginas web.' };
  }
  return { mensaje };
}

chrome.contextMenus.onClicked.addListener(async (info) => {
  const { mensaje, error } = await reportar(info.linkUrl ?? info.pageUrl);
  chrome.notifications.create({ type: 'basic', iconUrl: 'icono.png', title: error ? 'No se pudo reportar' : 'Gracias por reportar', message: mensaje ?? error });
});

// ---------- Mensajes ----------

const acciones = {
  reportar: ({ url }) => reportar(url),
  async continuar({ url }, remitente) {
    const { host } = analizar(url, await leer('config'));
    const { permitidos = [] } = await chrome.storage.session.get('permitidos');
    await chrome.storage.session.set({ permitidos: [...permitidos, host] });
    registrar('ignoro', url);
    await chrome.tabs.update(remitente.tab.id, { url });
  },
  async configurar({ ajustes: nuevos }) {
    await guardar({ ajustes: nuevos });
    try { await sincronizar(); return {}; } catch (e) { return { error: ['TypeError', 'TimeoutError'].includes(e.name) ? 'No hay respuesta en esa dirección. Ábrela en otra pestaña: si el navegador dice que la conexión no es segura, el certificado no sirve. Si no carga, el panel está apagado o fuera de tu red.' : e.message }; }
  },
  async estado() {
    const config = await leer('config');
    const politica = await chrome.storage.managed.get().catch(() => ({}));
    return { config, sincronizado: await leer('sincronizado'), claveProtegida: !!(await leer('clave')), ajustes: await leer('ajustes'), administrada: !!politica.servidor };
  },
};

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  if (mensaje.accion === 'clave' && remitente.tab) return void revisarClave(mensaje, remitente);
  // El resto solo lo pueden pedir las páginas de la propia extensión.
  if (!remitente.url?.startsWith(chrome.runtime.getURL('')) || !Object.hasOwn(acciones, mensaje.accion)) return;
  Promise.resolve(acciones[mensaje.accion](mensaje, remitente)).then((r) => responder(r ?? {}));
  return true;
});

// ---------- Arranque ----------

const intentarSincronizar = () => sincronizar().catch((e) => console.warn('Sin sincronizar:', e.message));

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.create({ id: 'enlace', title: 'Reportar enlace sospechoso a TI', contexts: ['link'] });
  chrome.contextMenus.create({ id: 'pagina', title: 'Reportar esta página a TI', contexts: ['page'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
  chrome.alarms.create('sincronizar', { periodInMinutes: 1 });
  intentarSincronizar();
  if (reason === 'install') ajustes().then(({ servidor }) => servidor || chrome.runtime.openOptionsPage());
});
chrome.runtime.onStartup.addListener(async () => {
  if (!(await chrome.alarms.get('sincronizar'))) chrome.alarms.create('sincronizar', { periodInMinutes: 1 });
  intentarSincronizar();
});
chrome.alarms.onAlarm.addListener(intentarSincronizar);
