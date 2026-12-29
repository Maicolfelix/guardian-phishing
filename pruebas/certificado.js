// Fabrica certificados de prueba, porque Node sabe leerlos pero no crearlos. Solo para las pruebas: cada uno se firma a sí mismo.
import { generateKeyPairSync, sign } from 'node:crypto';

const der = (tipo, ...partes) => {
  const dentro = Buffer.concat(partes), n = dentro.length;
  // Los navegadores exigen el largo en su forma más corta. OpenSSL no.
  return Buffer.concat([Buffer.from([tipo, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), dentro]);
};
const lista = (...partes) => der(0x30, ...partes);
const codigo = (hex) => der(0x06, Buffer.from(hex, 'hex'));
const fecha = (f) => der(0x17, Buffer.from(f.toISOString().slice(2).replace(/[-:T]|\.\d+/g, '')));

export function crearCertificado(nombre, { desde = new Date(Date.now() - 86_400_000), dias = 90, conNombre = true } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecdsaSha256 = lista(codigo('2a8648ce3d040302'));
  const quien = lista(der(0x31, lista(codigo('550403'), der(0x0c, Buffer.from(nombre)))));
  const datos = lista(
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), ecdsaSha256, quien,
    lista(fecha(desde), fecha(new Date(+desde + dias * 86_400_000))), quien,
    publicKey.export({ type: 'spki', format: 'der' }),
    ...(conNombre ? [der(0xa3, lista(lista(codigo('551d11'), der(0x04, lista(der(0x82, Buffer.from(nombre)))))))] : []),
  );
  const crudo = lista(datos, ecdsaSha256, der(0x03, Buffer.from([0]), sign('sha256', datos, privateKey)));
  return {
    crudo, cert: `-----BEGIN CERTIFICATE-----\n${crudo.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}
