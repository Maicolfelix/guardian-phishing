// Ejemplo 2: demostración completa en tu equipo, con sitios falsos inofensivos.
//   npm run demo
// Las direcciones terminadas en .localhost siempre apuntan a tu propio equipo, así que nada de esto sale a internet.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { crearBuzon } from './buzon.js';

const AQUI = import.meta.dirname;
const DATOS = join(AQUI, 'datos');
const PUERTO = Number(process.env.PUERTO ?? 8787);
const PUERTO_SITIOS = Number(process.env.PUERTO_SITIOS ?? 9990);
const PUERTO_CORREO = Number(process.env.PUERTO_CORREO ?? 2525);
const PANEL = `http://127.0.0.1:${PUERTO}`;
const sitio = (nombre, ruta = '/') => `http://${nombre}.localhost:${PUERTO_SITIOS}${ruta}`;

// Cada demostración empieza sin casos. Las claves se conservan para no tener que conectar la extensión de nuevo.
for (const f of ['guardian.db', 'guardian.db-wal', 'guardian.db-shm']) rmSync(join(DATOS, f), { force: true });

const panel = spawn(process.execPath, [join(AQUI, '../servidor/servidor.js')], {
  env: { ...process.env, PUERTO: String(PUERTO), DATOS, EMPRESA: join(AQUI, 'empresa.json'), SIN_CONSULTAS: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
panel.once('exit', () => { console.error(`El panel se detuvo. Revisa que el puerto ${PUERTO} esté libre.`); process.exit(1); });
await once(panel.stdout, 'data');
const { clavePanel, claveExtension } = JSON.parse(readFileSync(join(DATOS, 'secretos.json'), 'utf8'));

// Tres personas de mentira, para probar los permisos. En una empresa real cada quien elige su clave con una invitación.
const CLAVE = 'solo-para-la-demo';
const enviar = async (ruta, cuerpo, sesion = '') => {
  const r = await fetch(PANEL + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: sesion }, body: JSON.stringify(cuerpo) });
  const datos = await r.json();
  if (!r.ok) throw new Error(`${ruta}: ${datos.error}`);
  return { ...datos, sesion: r.headers.get('set-cookie')?.split(';')[0] };
};
const ti = (await enviar('/api/ingreso/servidor', { clavePanel, correo: 'ti@miempresa.com', nombre: 'Tomás, de TI', clave: CLAVE })).sesion;
const crear = async (correo, nombre, pagos) => {
  await enviar('/api/usuarios', { nuevo: true, correo, nombre, pagos }, ti);
  return (await enviar('/api/ingreso/invitacion', { ...await enviar('/api/usuarios/invitacion', { correo }, ti), clave: CLAVE })).sesion;
};
const laura = await crear('laura@miempresa.com', 'Laura, de Tesorería', 1);
const jorge = await crear('jorge@miempresa.com', 'Jorge, de Gerencia', 2);
await enviar('/api/pagos/telefono', { nombre: 'Papelería Andina', telefono: '+57 601 555 0142', origen: 'Contrato firmado en 2024' }, laura);
await enviar('/api/pagos/telefono/decision', { id: 1, aprobar: true, clave: CLAVE }, jorge);

// Un servidor de correo de mentira recibe los simulacros. Ningún correo sale de tu equipo.
const buzon = crearBuzon();
await once(buzon.servidor.listen(PUERTO_CORREO, '127.0.0.1'), 'listening');
await enviar('/api/simulacros/correo', { servidor: '127.0.0.1', puerto: PUERTO_CORREO, remitente: 'avisos@miempresa.com', direccion: PANEL }, ti);
const equipo = (nombre, personas) => personas.map((p) => `${p}@miempresa.com, ${nombre}`).join('\n');
const LISTA = [equipo('Ventas', ['ana', 'luis', 'marta', 'pedro', 'sofia', 'diego']), equipo('Contabilidad', ['carla', 'jorge', 'elena', 'raul', 'ines'])].join('\n');

const pagina = (titulo, cuerpo) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo}</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/estilo.css"></head><body>${cuerpo}</body></html>`;

const guia = pagina('Guía de la demostración', `
<header class="destacado intenso"><div class="ancho"><h1>Prueba el guardián en siete pasos</h1>
<p>Los sitios falsos de esta guía solo existen en tu equipo. Inventa una clave para las pruebas, por ejemplo <strong>Prueba-2026</strong>, y no uses ninguna real.</p></div></header>
<main class="ancho guia">
<h2>Antes de empezar</h2>
<p>Carga la carpeta <code>extension</code> en <code>edge://extensions</code> o <code>chrome://extensions</code>, con el modo de desarrollador activo. En la página que se abre, copia estos datos:</p>
<table><tbody>
<tr><th>Dirección del panel</th><td class="direccion" id="servidor">${PANEL}</td></tr>
<tr><th>Clave de la extensión</th><td class="direccion" id="clave">${claveExtension}</td></tr>
<tr><th>Tu correo de la empresa</th><td class="direccion" id="usuario">ana@miempresa.com</td></tr></tbody></table>
<p>Abre también el <a href="${PANEL}" target="_blank">panel</a> y entra como <code>ti@miempresa.com</code>. Todas las personas de esta demostración usan la clave <code id="claveDemo">${CLAVE}</code>.</p>
<h2>1. Entra a un sitio que imita a otro</h2>
<p>Abre <a href="${sitio('micros0ft-login')}" target="_blank">micros0ft-login</a>. Sale el aviso amarillo y el caso aparece en el panel.</p>
<h2>2. Reporta un enlace sin abrirlo</h2>
<p>Haz clic derecho sobre <a href="${sitio('nequi-premios', '/bono')}">este enlace de un premio</a> y elige «Reportar enlace sospechoso a TI».</p>
<h2>3. Escribe la clave de la empresa donde no debes</h2>
<p>Primero <a href="${sitio('acceso.miempresa')}" target="_blank">inicia sesión en la empresa</a> con tu clave inventada, para que la extensión aprenda a reconocerla. Luego escribe la misma en <a href="${sitio('tienda-ejemplo')}" target="_blank">esta tienda</a>. Sale la alerta roja.</p>
<h2>4. Decide como si fueras TI</h2>
<p>Bloquea <code>micros0ft-login.localhost</code> en el panel, espera un minuto y repite el paso 1. Ahora no hay forma de entrar.</p>
<h2>5. Haz un simulacro de phishing</h2>
<p>En el panel, entra a <strong>Simulacros</strong>, elige un correo y pega esta lista de personas inventadas:</p>
<pre>${LISTA}</pre>
<p>Los correos llegan a <a href="/buzon" target="_blank">este buzón de mentira</a>. Haz clic en unos y reporta otros con clic derecho. Luego mira el resultado por equipo.</p>
<h2>6. Frena un cambio de cuenta falso</h2>
<p>Un correo dice que Papelería Andina cambió de banco. Abre una <strong>ventana privada</strong>, entra al <a href="${PANEL}/pagos">panel</a> como <code>laura@miempresa.com</code> y registra el pedido con la cuenta terminada en <code>4821</code>. En «Correo desde el que llegó» escribe <code>pagos@bancol0mbia.com</code>.</p>
<p>Haz de cuenta que llamaste. Escribe otros 4 dígitos y mira qué pasa. Luego escribe los correctos. Laura no puede aprobarlo, así que a Jorge le llega un aviso: míralo en el <a href="/buzon" target="_blank">buzón</a>. No trae enlaces ni detalles del pago. Sal y entra como <code>jorge@miempresa.com</code>.</p>
<h2>7. Navega normal</h2>
<p>Visita los sitios que usas a diario. La extensión no debe molestarte.</p>
<h2>Al terminar</h2>
<p>Quita la extensión del navegador, detén este programa con Ctrl + C y borra la carpeta <code>ejemplos/datos</code>.</p></main>`);

const formulario = (titulo, texto) => pagina(titulo, `<main class="ancho guia"><h1>${titulo}</h1><p>${texto}</p>
<form action="/listo"><label>Clave<input type="password" name="clave" autocomplete="off"></label><button class="principal">Entrar</button></form></main>`);

const sitios = createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  if (req.url === '/estilo.css') return res.setHeader('Content-Type', 'text/css').end(readFileSync(join(AQUI, '../extension/estilo.css')));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // La guía muestra claves, por eso solo responde en localhost y nunca con otro nombre.
  if (host === 'localhost' && req.url === '/buzon') return res.end(pagina(`Buzón (${buzon.mensajes.length})`, `<main class="ancho guia"><h1>Buzón de mentira</h1>
<p>${buzon.mensajes.length ? 'Todos los correos que envió el panel, del más nuevo al más viejo.' : 'Todavía no ha llegado nada. Haz el paso 5 o el 6 y recarga esta página.'}</p>
${buzon.mensajes.toReversed().map((m) => `<h2>${m.asunto}</h2><p>Para ${m.para}, de ${m.de.replace('<', '&lt;')}</p>${m.html.match(/<table.*<\/table>/s)[0].replaceAll('<a ', '<a target="_blank" ')}`).join('')}</main>`));
  if (host === 'localhost') return res.end(guia);
  if (req.url.startsWith('/listo')) return res.end(pagina('Listo', '<main class="ancho guia"><h1>Listo</h1><p>Es una página de prueba. Vuelve a la guía para seguir.</p></main>'));
  if (host === 'acceso.miempresa.localhost') return res.end(formulario('Acceso de la empresa', 'Página de prueba. Estás entrando como <strong>ana@miempresa.com</strong>.'));
  res.end(formulario('Sitio de prueba', 'Simula una página externa. Lo que escribas no sale de tu equipo.'));
});
sitios.listen(PUERTO_SITIOS, '127.0.0.1', () => console.log(`Abre la guía: http://localhost:${PUERTO_SITIOS}\nPara terminar, presiona Ctrl + C.`));
