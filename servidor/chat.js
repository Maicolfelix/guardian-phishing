// Alertas por chat: avisa en un canal de Slack, Teams o Google Chat cuando hay algo urgente en el panel.

const SERVICIOS = {
  Slack: (u) => u.hostname === 'hooks.slack.com' && u.pathname.startsWith('/services/'),
  'Google Chat': (u) => u.hostname === 'chat.googleapis.com' && /^\/v1\/spaces\/[^/]+\/messages$/.test(u.pathname),
  Teams: (u) => u.hostname.endsWith('.environment.api.powerplatform.com'),
};

// Solo se aceptan estos tres destinos: así nadie puede usar el servidor para llamar a otras direcciones.
export function servicioDe(enlace) {
  let u;
  try { u = new URL(String(enlace).trim()); } catch { throw new Error('Pega el enlace completo que te dio el chat. Empieza por https://'); }
  if (/\.(logic\.azure|webhook\.office)\.com$/.test(u.hostname)) throw new Error('Ese enlace de Teams es del formato que Microsoft ya apagó. Crea uno nuevo con la app Workflows.');
  const servicio = u.protocol === 'https:' && !u.port && Object.keys(SERVICIOS).find((s) => SERVICIOS[s](u));
  if (!servicio) throw new Error('Ese enlace no es de Slack, Teams ni Google Chat. Revisa que sea el del webhook y no el del canal.');
  return servicio;
}

const cuerpo = {
  Slack: ({ titulo, lineas }) => ({ text: [`*${titulo}*`, ...lineas].join('\n').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]) }),
  'Google Chat': ({ titulo, lineas }) => ({ text: [`*${titulo}*`, ...lineas].join('\n') }),
  // RichTextBlock y no TextBlock: así un nombre como ana_maria_ruiz no se interpreta como formato.
  Teams: ({ titulo, lineas }) => ({
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null,
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.2',
        body: [
          { type: 'TextBlock', text: titulo, weight: 'Bolder', size: 'Medium', wrap: true },
          ...lineas.map((text) => ({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text }] })),
        ],
      },
    }],
  }),
};

// Los errores nunca incluyen el enlace: quien lo tenga puede escribir en el canal.
export async function enviar(enlace, mensaje, pedir = fetch) {
  const servicio = servicioDe(enlace);
  let r;
  try {
    r = await pedir(String(enlace).trim(), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(cuerpo[servicio](mensaje)),
    });
  } catch { throw new Error(`No se pudo conectar con ${servicio}.`); }
  await r.body?.cancel();
  if (r.status === 429) throw new Error(`${servicio} está recibiendo demasiados mensajes.`);
  if (r.status >= 500) throw new Error(`${servicio} está fallando (error ${r.status}).`);
  if (!r.ok) throw new Error(`${servicio} rechazó el mensaje (error ${r.status}). Puede que hayan borrado el enlace: crea uno nuevo y conéctalo otra vez.`);
}

export const PRUEBA = { titulo: 'Guardián quedó conectado', lineas: ['En este canal llegarán las claves corporativas expuestas y los dominios nuevos que se parezcan al de la empresa.'] };

// sitio-falso[.]com: así el chat no lo convierte en un enlace que alguien pueda tocar por error.
const inerte = (host) => host.replaceAll('.', '[.]');
// El nombre lo escribe cada empleado en la extensión: se quita todo lo que un chat pueda leer como formato, mención o enlace.
const nombre = (usuario) => usuario.replace(/[^\p{L}\p{N}@._+' -]/gu, ' ').trim() || 'Sin identificar';
const cuando = (fecha, opciones) => new Date(fecha).toLocaleString('es', opciones);

const listar = (filas, linea) => [...filas.slice(0, 10).map(linea), ...(filas.length > 10 ? [`Y ${filas.length - 10} más en el panel.`] : [])];

const mensajeClaves = (filas) => ({
  titulo: filas.length === 1 ? 'Una clave corporativa quedó expuesta' : `${filas.length} claves corporativas quedaron expuestas`,
  lineas: [
    ...listar(filas, (c) => `${nombre(c.usuario)} la escribió en ${inerte(c.host)} el ${cuando(c.fecha, { dateStyle: 'medium', timeStyle: 'short' })}`),
    'Cambia la clave y cierra las sesiones abiertas de cada persona. Después márcalo en el panel.',
  ],
});

const mensajeDominios = (filas) => ({
  titulo: filas.length === 1 ? 'Un dominio nuevo se parece al de la empresa' : `${filas.length} dominios nuevos se parecen al de la empresa`,
  lineas: [
    ...listar(filas, (d) => `${inerte(d.dominio)}, parecido a ${d.original}${d.creado ? `, registrado el ${cuando(d.creado, { dateStyle: 'medium' })}` : ''}${d.correo ? ', ya tiene el correo activado' : ''}`),
    'Revísalos en el panel y bloquea los que no reconozcas.',
  ],
});

const mensajeCertificado = (vence) => ({
  titulo: Date.parse(vence) < Date.now() ? 'El certificado de Guardián venció' : `El certificado de Guardián vence el ${cuando(vence, { dateStyle: 'medium' })}`,
  lineas: ['Con el certificado vencido nadie puede entrar al panel, y la extensión deja de recibir bloqueos y de enviar alertas. Renuévalo en el servidor.'],
});

export const crearTablas = (db) => db.exec("CREATE TABLE IF NOT EXISTS avisados (clave TEXT PRIMARY KEY, fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')))");

// Envía lo que sigue pendiente en el panel y todavía no se avisó. Si el envío falla no se marca, y sale en el siguiente intento.
// certificadoPorVencer: la fecha, solo si ya hay que avisar.
export async function despachar(db, enlace, pedir, certificadoPorVencer) {
  const claves = db.prepare(`SELECT id AS clave, usuario, host, fecha FROM eventos
    WHERE tipo = 'clave' AND NOT resuelto AND id NOT IN (SELECT clave FROM avisados) ORDER BY fecha`);
  // Un dominio ya avisado se avisa otra vez solo si después activa el correo.
  const dominios = db.prepare(`SELECT v.dominio || ':' || COALESCE(v.correo, 0) AS clave, v.dominio, v.original, v.correo, r.creado
    FROM vigilados v LEFT JOIN registros r USING (dominio)
    WHERE v.nuevo AND v.dominio NOT IN (SELECT dominio FROM decisiones)
      AND NOT EXISTS (SELECT 1 FROM avisados WHERE clave IN (v.dominio || ':1', v.dominio || ':' || COALESCE(v.correo, 0)))
    ORDER BY v.correo DESC, r.creado DESC`);
  const marcar = db.prepare('INSERT OR IGNORE INTO avisados (clave) VALUES (?)');
  for (const [consulta, mensaje] of [[claves, mensajeClaves], [dominios, mensajeDominios]]) {
    // Se repite por si llegó algo nuevo mientras se enviaba.
    for (let filas; (filas = consulta.all()).length;) {
      await enviar(enlace, mensaje(filas), pedir);
      for (const f of filas) marcar.run(f.clave);
    }
  }
  const aviso = `certificado:${certificadoPorVencer}`;
  if (certificadoPorVencer && !db.prepare('SELECT 1 FROM avisados WHERE clave = ?').get(aviso)) {
    await enviar(enlace, mensajeCertificado(certificadoPorVencer), pedir);
    marcar.run(aviso);
  }
}
