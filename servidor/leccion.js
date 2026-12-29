import { carta, explicar } from './carta.js';
import { el } from './dom.js';

const ficha = location.pathname.split('/').pop();
const anotar = (paso) => fetch('/api/leccion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ficha, paso }), keepalive: true });

const r = await fetch(`/api/leccion?ficha=${encodeURIComponent(ficha)}`);
if (!r.ok) {
  document.getElementById('contenido').append(el('section', { className: 'destacado intenso' }, el('div', { className: 'ancho' },
    el('h1', {}, 'Este enlace ya no funciona'), el('p', {}, 'Era de un correo de práctica. No tienes que hacer nada.'))));
} else {
  const { empresa, remitente, plantilla } = await r.json();

  // Los filtros de correo abren los enlaces solos para revisarlos. Solo cuenta cuando hay una persona: mueve el mouse, toca o usa el teclado.
  const control = new AbortController();
  for (const gesto of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) {
    addEventListener(gesto, (e) => { if (e.isTrusted) { control.abort(); anotar('clic'); } }, { signal: control.signal, passive: true });
  }

  const cierre = el('div', { className: 'acciones', role: 'status' }, el('button', {
    type: 'button', className: 'principal',
    onclick: async () => {
      await anotar('leyo').catch(() => {});
      cierre.replaceChildren(el('strong', {}, 'Gracias. Ya puedes cerrar esta página.'));
    },
  }, 'Entendido'));

  document.getElementById('contenido').append(
    el('section', { className: 'destacado intenso' }, el('div', { className: 'ancho' },
      el('h1', { className: 'cifra' }, 'Era una práctica. No pasó nada.'),
      el('p', {}, `${empresa} envió este correo para que todos aprendamos a reconocer uno falso. Tu nombre no queda guardado: los resultados se cuentan por equipo.`))),
    el('section', { className: 'ancho leccion' },
      el('h2', {}, 'Tres pistas que lo delataban'),
      el('div', {}, carta(plantilla, remitente), explicar(plantilla))),
    el('section', { className: 'ancho leccion' },
      el('h2', {}, 'Cuando llegue uno real'),
      el('ul', { className: 'pasos' },
        el('li', {}, el('strong', {}, 'Detente si te apura. '), 'Un aviso legítimo puede esperar cinco minutos.'),
        el('li', {}, el('strong', {}, 'Entra por tu cuenta. '), 'Escribe la dirección del sitio en vez de usar el enlace.'),
        el('li', {}, el('strong', {}, 'Repórtalo. '), 'Haz clic derecho sobre el enlace y elige «Reportar enlace sospechoso a TI». Desde el celular, avísales. Así proteges también a los demás.')),
      cierre));
}
