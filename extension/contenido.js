// Observa los campos de clave y le pregunta a fondo.js si es la clave corporativa. No guarda ni envía nada a internet.
(() => {
  let pendiente = '';
  let espera;

  // Cubre type="password", los campos de texto disfrazados con puntos y los que tienen activado "mostrar clave".
  const esClave = (e) => e instanceof HTMLInputElement
    && (getComputedStyle(e).webkitTextSecurity !== 'none' || /pass|pwd|clave|contrase/i.test(`${e.name} ${e.id} ${e.autocomplete}`));

  function enviar(enviada) {
    clearTimeout(espera);
    if (pendiente.length < 8) return;
    const texto = `${document.body?.innerText ?? ''} ${Array.from(document.querySelectorAll('input:not([type=password])'), (i) => i.value).join(' ')}`;
    const correos = [...new Set(texto.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g))].slice(0, 20);
    const mensaje = { accion: 'clave', valor: pendiente, correos, enviada };
    pendiente = '';
    try { chrome.runtime.sendMessage(mensaje).catch(() => {}); } catch { /* la extensión se actualizó y esta pestaña quedó vieja */ }
  }

  function alEscribir(evento) {
    // isTrusted: una página maliciosa no puede simular teclas para adivinar la clave usando la extensión.
    if (!evento.isTrusted) return;
    const campo = evento.composedPath()[0];
    if (!esClave(campo)) return;
    if (evento.type === 'keydown' && evento.key !== 'Enter') return;
    pendiente = campo.value;
    if (evento.type !== 'input') return enviar(true);
    clearTimeout(espera);
    espera = setTimeout(enviar, 300, false);
  }

  for (const tipo of ['input', 'change', 'keydown']) window.addEventListener(tipo, alEscribir, true);
  window.addEventListener('pagehide', () => enviar(false), true);
})();
