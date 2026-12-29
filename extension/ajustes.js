const formulario = document.getElementById('formulario');
const mensaje = document.getElementById('mensaje');

function mostrar(texto, error) {
  mensaje.textContent = texto;
  mensaje.classList.toggle('error', error);
}

// Se registra antes de cualquier espera: un clic rápido no debe recargar la página y perder lo escrito.
formulario.addEventListener('submit', async (e) => {
  e.preventDefault();
  const nuevos = Object.fromEntries([...new FormData(formulario)].map(([k, v]) => [k, v.trim()]));
  const { protocol, hostname } = new URL(nuevos.servidor);
  if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) return mostrar('La dirección debe empezar por https:// para que las alertas viajen cifradas.', true);
  mostrar('Conectando…', false);
  const { error } = await chrome.runtime.sendMessage({ accion: 'configurar', ajustes: nuevos });
  mostrar(error ?? 'Conectado. Ya puedes cerrar esta página.', !!error);
});

const { ajustes, administrada } = await chrome.runtime.sendMessage({ accion: 'estado' });
if (administrada) {
  document.getElementById('intro').textContent = 'Tu empresa administra esta configuración. No tienes que hacer nada.';
  formulario.hidden = true;
}
for (const campo of ['servidor', 'clave', 'usuario']) formulario.elements[campo].value ||= ajustes?.[campo] ?? '';
