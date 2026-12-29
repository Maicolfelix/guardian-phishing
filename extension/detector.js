// Detector de dominios imitadores. Lógica pura: la usan la extensión y el servidor.

// ponytail: lista corta de sufijos. Si falla con otros países u hostings, cambiar por la Public Suffix List.
const SEGUNDO_NIVEL = new Set(['com', 'co', 'gov', 'gob', 'org', 'net', 'edu', 'ac', 'mil', 'nom', 'or', 'ne']);
const HOSTING = [
  'github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com', 'vercel.app', 'netlify.app',
  'herokuapp.com', 'onrender.com', 'blogspot.com', 'wordpress.com', 'weebly.com', 'wixsite.com', 'webflow.io',
  'azurewebsites.net', 'web.core.windows.net', 'blob.core.windows.net', 's3.amazonaws.com', 'ngrok.io', 'ngrok-free.app',
];

// Enlaces que envuelven al destino real: [dominio, inicio de la ruta, parámetro].
const ENVOLTORIOS = [
  ['safelinks.protection.outlook.com', '/', 'url'],
  ['google.com', '/url', 'q'],
  ['google.com', '/url', 'url'],
  ['facebook.com', '/l.php', 'u'],
  ['instagram.com', '/', 'u'],
  ['linkedin.com', '/redir/redirect', 'url'],
];

// Caracteres que se ven casi iguales. i, l y 1 se unifican porque se confunden entre sí.
const PARECIDOS = {
  0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', i: 'l', ı: 'l', ɡ: 'g',
  а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', һ: 'h', н: 'h', і: 'l', ӏ: 'l', ј: 'j', к: 'k', м: 'm', о: 'o', р: 'p', ѕ: 's', т: 't', у: 'y', х: 'x',
  α: 'a', ν: 'v', ο: 'o', ρ: 'p', τ: 't', κ: 'k', ι: 'l',
};

const esqueleto = (texto) => texto.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/./gu, (c) => PARECIDOS[c] ?? c).replaceAll('rn', 'm').replaceAll('vv', 'w');

const CARNADA = [
  'login', 'signin', 'acceso', 'ingreso', 'cuenta', 'account', 'secur', 'segur', 'verif', 'valida', 'soporte', 'support',
  'update', 'actualiz', 'factura', 'invoice', 'pago', 'premio', 'bono', 'clave', 'password', 'portal', 'ayuda', 'help', 'online', 'linea',
  'client', 'empleado', 'nomina', 'correo',
].map(esqueleto);

const IP = /^(\d+\.){3}\d+$|^\[/;
const IP_PRIVADA = /^(10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\.|^\[(::1|f[cde])/;

export const esDe = (host, dominios) => dominios.some((d) => host === d || host.endsWith('.' + d));

// El dominio que alguien registró: "a.b.tienda.com.co" -> "tienda.com.co", "x.falso.web.app" -> "falso.web.app".
export function dominioBase(host) {
  if (IP.test(host)) return host;
  const partes = host.split('.');
  const hosting = HOSTING.find((h) => host.endsWith('.' + h));
  if (hosting) return partes.slice(-hosting.split('.').length - 1).join('.');
  return partes.slice(partes.at(-1).length === 2 && SEGUNDO_NIVEL.has(partes.at(-2)) ? -3 : -2).join('.');
}

// RFC 3492. El navegador entrega los dominios con tildes o alfabetos mezclados como "xn--...".
export function decodificarPunycode(etiqueta) {
  if (!etiqueta.startsWith('xn--')) return etiqueta;
  const texto = etiqueta.slice(4);
  const corte = texto.lastIndexOf('-');
  const salida = corte > 0 ? [...texto.slice(0, corte)] : [];
  let n = 128, i = 0, sesgo = 72;
  for (let p = corte > 0 ? corte + 1 : 0; p < texto.length;) {
    const previo = i;
    for (let peso = 1, k = 36; ; k += 36) {
      const c = texto.charCodeAt(p++);
      const digito = c >= 97 ? c - 97 : c - 22;
      if (!(digito >= 0 && digito < 36)) return etiqueta;
      i += digito * peso;
      const umbral = Math.min(Math.max(k - sesgo, 1), 26);
      if (digito < umbral) break;
      peso *= 36 - umbral;
    }
    const largo = salida.length + 1;
    let delta = Math.floor((i - previo) / (previo === 0 ? 700 : 2));
    delta += Math.floor(delta / largo);
    let k = 0;
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
    sesgo = k + Math.floor((36 * delta) / (delta + 38));
    n += Math.floor(i / largo);
    i %= largo;
    if (n > 0x10ffff) return etiqueta;
    salida.splice(i++, 0, String.fromCodePoint(n));
  }
  return salida.join('');
}

// Letras cambiadas, sobrantes, faltantes o intercambiadas entre dos palabras.
function distancia(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

function imita(palabra, marca) {
  if (palabra === marca) return true;
  if (marca.length >= 5 && palabra.includes(marca)) {
    const resto = palabra.replace(marca, ' ');
    if (CARNADA.some((c) => resto.includes(c))) return true;
  }
  const tolerancia = marca.length >= 10 ? 2 : marca.length >= 6 ? 1 : 0;
  return Math.abs(palabra.length - marca.length) <= tolerancia && distancia(palabra, marca) <= tolerancia;
}

// Devuelve { nivel: 'ok' | 'sospechoso' | 'bloqueado', razon, host, real? }.
export function analizar(url, config) {
  const { protocol, hostname } = new URL(url);
  const host = hostname.replace(/\.$/, '');
  const ok = { nivel: 'ok', razon: '', host };
  if (!/^https?:$/.test(protocol)) return ok;
  if (esDe(host, config.bloqueados ?? [])) return { nivel: 'bloqueado', razon: 'El equipo de TI bloqueó este sitio.', host };
  if (esDe(host, [...config.marcas.flatMap((m) => m.dominios), ...config.confiables, ...config.acceso])) return ok;
  if (IP.test(host)) {
    return IP_PRIVADA.test(host) ? ok : { nivel: 'sospechoso', razon: 'La dirección es un número, no un nombre. Las empresas serias no publican así sus páginas.', host };
  }
  const palabras = host.split('.').slice(0, -1).flatMap((e) => {
    const legible = esqueleto(decodificarPunycode(e));
    return [legible, ...legible.split('-')];
  });
  for (const { nombre, dominios } of config.marcas) {
    if (palabras.some((p) => imita(p, esqueleto(nombre)))) {
      return { nivel: 'sospechoso', razon: `Se parece a ${nombre}, pero su dirección real es ${dominios[0]}.`, host, real: dominios[0] };
    }
  }
  return ok;
}

// Saca el destino real de los enlaces envueltos y quita parámetros, que pueden traer datos personales.
export function limpiarUrl(url) {
  let u = new URL(url);
  for (let vuelta = 0; vuelta < 3; vuelta++) {
    const destino = ENVOLTORIOS
      .filter(([dominio, ruta]) => esDe(u.hostname, [dominio]) && u.pathname.startsWith(ruta))
      .map(([, , parametro]) => u.searchParams.get(parametro))
      .find((d) => d && /^https?:\/\//i.test(d) && URL.canParse(d));
    if (!destino) break;
    u = new URL(destino);
  }
  if (!/^https?:$/.test(u.protocol)) throw new TypeError('Solo se aceptan direcciones http o https');
  return u.origin + u.pathname;
}

// Compara la dirección con la real, letra por letra: [['micros', true], ['0', false], ['ft', true], ...].
export function diferencias(host, real) {
  const terminacion = host.split('.').at(-1);
  if (host.includes(real) || real.split('.').includes(terminacion)) return comparar(host, real);
  // Una terminación distinta se marca completa, no por letras sueltas.
  const tramos = comparar(host.slice(0, -terminacion.length - 1), real.slice(0, real.lastIndexOf('.')));
  if (tramos.at(-1)?.[1]) tramos.at(-1)[0] += '.';
  else tramos.push(['.', true]);
  return [...tramos, [terminacion, false]];
}

function comparar(host, real) {
  const comun = Array.from({ length: host.length + 1 }, () => new Array(real.length + 1).fill(0));
  for (let i = host.length - 1; i >= 0; i--) {
    for (let j = real.length - 1; j >= 0; j--) {
      comun[i][j] = host[i] === real[j] ? comun[i + 1][j + 1] + 1 : Math.max(comun[i + 1][j], comun[i][j + 1]);
    }
  }
  const tramos = [];
  for (let i = 0, j = 0; i < host.length;) {
    const igual = host[i] === real[j];
    if (!igual && j < real.length && comun[i][j + 1] > comun[i + 1][j]) { j++; continue; }
    if (tramos.at(-1)?.[1] === igual) tramos.at(-1)[0] += host[i];
    else tramos.push([host[i], igual]);
    i++;
    if (igual) j++;
  }
  return tramos;
}
