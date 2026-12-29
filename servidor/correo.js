// Cliente SMTP mínimo: entrega correos al servidor de la empresa, siempre con conexión cifrada.
import net from 'node:net';
import tls from 'node:tls';

export const esLocal = (host) => ['localhost', '127.0.0.1'].includes(host);

// La dirección no existe o no recibe. No es motivo para detener a los demás.
export class Rechazo extends Error {}

const EXPLICACION = {
  421: 'está ocupado o cortó la conexión',
  454: 'no pudo iniciar la conexión cifrada',
  530: 'exige usuario y clave',
  534: 'no permite entrar con usuario y clave',
  535: 'no aceptó el usuario o la clave',
  550: 'no permite enviar desde esa dirección',
  554: 'rechazó el mensaje',
};

export async function abrirCorreo({ servidor, puerto, usuario, clave, remitente }) {
  let socket, falla;
  let recibido = '';
  let despertar = () => {};
  const usar = (s) => {
    socket = s;
    s.setTimeout(20_000, () => s.destroy(new Error('no respondió a tiempo')));
    s.on('data', (d) => { recibido += d; despertar(); });
    s.on('error', (e) => { falla ??= e; despertar(); });
    s.on('close', () => { falla ??= new Error('cerró la conexión'); despertar(); });
  };
  const error = (texto, codigo) => Object.assign(new Error(`El servidor de correo ${texto}.`), { codigo });

  async function respuesta() {
    for (;;) {
      const m = recibido.match(/^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\r?\n/); // la última línea lleva un espacio en vez de guion
      if (m) { recibido = recibido.slice(m[0].length); return { codigo: m[1], texto: m[0] }; }
      if (falla) {
        const cifrado = /CERT|SSL|TLS|SELF_SIGNED|ALTNAME/.test(falla.code ?? '');
        throw error(cifrado ? 'tiene un certificado que no es de confianza' : falla.code ? 'no responde. Revisa la dirección y el puerto' : falla.message);
      }
      await new Promise((r) => { despertar = r; });
    }
  }
  async function decir(linea, esperado = '2') {
    if (linea) socket.write(`${linea}\r\n`);
    const r = await respuesta();
    if (r.codigo[0] !== esperado) throw error(EXPLICACION[r.codigo] ?? `respondió con el error ${r.codigo}`, r.codigo);
    return r;
  }

  const seguro = { host: servidor, servername: net.isIP(servidor) ? '' : servidor };
  const saludo = `EHLO ${remitente.split('@')[1]}`;
  try {
    usar(puerto === 465 ? tls.connect({ ...seguro, port: puerto }) : net.connect(puerto, servidor));
    await decir();
    let { texto } = await decir(saludo);
    if (puerto !== 465 && !esLocal(servidor)) {
      if (!/STARTTLS/i.test(texto)) throw error('no ofrece conexión cifrada');
      await decir('STARTTLS');
      if (recibido) throw error('envió datos sin cifrar a mitad del saludo'); // alguien en la red podría haberlos metido
      socket.removeAllListeners('data');
      socket.setTimeout(0);
      usar(tls.connect({ ...seguro, socket }));
      ({ texto } = await decir(saludo));
    }
    const b64 = (t) => Buffer.from(t).toString('base64');
    if (usuario && /^250[- ]AUTH\b.*\bPLAIN\b/im.test(texto)) await decir(`AUTH PLAIN ${b64(`\0${usuario}\0${clave}`)}`);
    else if (usuario) { await decir('AUTH LOGIN', '3'); await decir(b64(usuario), '3'); await decir(b64(clave)); }
  } catch (e) { socket?.destroy(); throw e; }

  return {
    async enviar(para, contenido) {
      await decir(`MAIL FROM:<${remitente}>`);
      try { await decir(`RCPT TO:<${para}>`); } catch (e) {
        if (!e.codigo?.startsWith('5')) throw e;
        await decir('RSET');
        throw new Rechazo(e.message);
      }
      await decir('DATA', '3');
      await decir(`${contenido}\r\n.`);
    },
    cerrar: () => { socket.end('QUIT\r\n'); socket.setTimeout(2000, () => socket.destroy()); },
  };
}

// Los textos con tildes viajan en trozos de hasta 45 bytes, que en base64 caben en los 75 caracteres permitidos.
function titulo(t) {
  const trozos = [''];
  for (const letra of t) {
    if (Buffer.byteLength(trozos.at(-1) + letra) > 45) trozos.push('');
    trozos[trozos.length - 1] += letra;
  }
  return trozos.map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n ');
}
// En base64 ninguna línea empieza por punto, que en SMTP significa «fin del mensaje».
const parte = (tipo, t) => `Content-Type: ${tipo}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(t).toString('base64').match(/.{1,76}/g).join('\r\n')}`;

const escapar = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// El diseño de todos los correos que salen del panel. Solo los de práctica llevan botón.
export const cartaHtml = (titulo, parrafos, boton) => `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f3f4f6;font:16px/1.5 Arial,sans-serif;color:#1f2937">
<table role="presentation" align="center" width="100%" style="max-width:560px;background:#fff;border-radius:8px"><tr><td style="padding:28px">
<p style="margin:0 0 20px;font-size:18px;font-weight:bold">${escapar(titulo)}</p>
${parrafos.map((t) => `<p style="margin:0 0 16px">${escapar(t)}</p>`).join('\n')}
${boton ? `<p style="margin:24px 0 0"><a href="${escapar(boton.enlace)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">${escapar(boton.texto)}</a></p>` : ''}
</td></tr></table></body></html>`;

export function armarMensaje({ nombre, remitente, para, asunto, texto, html, cabeceras = {} }) {
  const corte = `=_${crypto.randomUUID()}`;
  return [
    `From: ${titulo(nombre)} <${remitente}>`, `To: <${para}>`, `Subject: ${titulo(asunto)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${crypto.randomUUID()}@${remitente.split('@')[1]}>`,
    ...Object.entries(cabeceras).map(([k, v]) => `${k}: ${v}`),
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${corte}"`, '',
    `--${corte}`, parte('text/plain', texto), `--${corte}`, parte('text/html', html), `--${corte}--`,
  ].join('\r\n');
}
