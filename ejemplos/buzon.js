// Servidor de correo de mentira para la demostración y las pruebas: recibe todo y no entrega nada.
import { createServer } from 'node:net';

const decodificar = (t) => t.replace(/=\?UTF-8\?B\?(.*?)\?=(\r\n )?/g, (_, b) => Buffer.from(b, 'base64'));

export function crearBuzon({ rechazar = () => null } = {}) {
  const mensajes = [];
  const servidor = createServer((s) => {
    let texto = '', para = '', datos = false;
    const di = (t) => s.write(`${t}\r\n`);
    di('220 buzon');
    s.on('error', () => {});
    s.on('data', (d) => {
      texto += d;
      for (let fin; (fin = texto.indexOf(datos ? '\r\n.\r\n' : '\r\n')) >= 0;) {
        const parte = texto.slice(0, fin);
        texto = texto.slice(fin + (datos ? 5 : 2));
        if (datos) {
          datos = false;
          const cuerpo = (tipo) => Buffer.from(parte.split(`Content-Type: ${tipo}`)[1].split('\r\n\r\n')[1].split('\r\n--')[0], 'base64').toString();
          const cabecera = (n) => decodificar(parte.match(new RegExp(`^${n}: ((?:.*\r\n )*.*)`, 'm'))?.[1] ?? '');
          mensajes.push({ para, de: cabecera('From'), asunto: cabecera('Subject'), simulacro: cabecera('X-Guardian-Simulacro'), texto: cuerpo('text/plain'), html: cuerpo('text/html'), crudo: parte });
          di('250 ok');
        } else if (/^EHLO/i.test(parte)) di('250-buzon\r\n250 AUTH PLAIN LOGIN');
        else if (/^RCPT/i.test(parte)) { para = parte.match(/<(.*)>/)[1]; di(rechazar(para, mensajes.length) ?? '250 ok'); }
        else if (/^DATA/i.test(parte)) { datos = true; di('354 adelante'); }
        else if (/^QUIT/i.test(parte)) s.end('221 adios\r\n');
        else di(/^AUTH/i.test(parte) ? '235 ok' : '250 ok');
      }
    });
  });
  return { servidor, mensajes };
}
