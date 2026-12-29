// HTTPS: lee el certificado y su llave, y comprueba que sirvan antes de usarlos.
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';

const DIA = 86_400_000;

function leer(ruta, que) {
  try { return readFileSync(ruta); } catch (e) { throw new Error(`No se pudo leer ${que} en ${ruta} (${e.code}).`); }
}

export function leerCertificado(rutaCertificado, rutaLlave) {
  const cert = leer(rutaCertificado, 'el certificado'), key = leer(rutaLlave, 'la llave');
  if (!cert.includes('-----BEGIN CERTIFICATE-----')) throw new Error(`${rutaCertificado} no es un certificado en formato PEM.`);
  const x = new X509Certificate(cert);
  let llave;
  try { llave = createPrivateKey(key); } catch { throw new Error(`${rutaLlave} no es una llave en formato PEM sin contraseña.`); }
  if (!x.checkPrivateKey(llave)) throw new Error('La llave no es la de ese certificado. Si el archivo trae varios certificados, el del servidor va primero.');
  if (!x.subjectAltName) throw new Error('El certificado no trae el nombre del servidor en «Subject Alternative Name», y los navegadores lo rechazan.');
  const vence = Date.parse(x.validTo);
  // Los programas que renuevan lo hacen con un tercio de la vida por delante. Si queda menos de un quinto, algo falló.
  const margen = Math.min(15 * DIA, (vence - Date.parse(x.validFrom)) / 5);
  return {
    cert, key, vence: new Date(vence).toISOString(),
    nombres: [...x.subjectAltName.matchAll(/DNS:([^,\s]+)/g)].map(([, n]) => n),
    porVencer: () => Date.now() > vence - margen,
  };
}
