// Verificación de pagos: nadie cambia una cuenta ni paga con urgencia sin una llamada a un número conocido y la aprobación de otra persona.
// No mueve dinero ni se conecta al banco, y de cada cuenta guarda solo los últimos 4 dígitos.
import { analizar } from '../extension/detector.js';
import { ErrorHttp, anotar, cambios, junto, limpio } from './acceso.js';
import { Rechazo, abrirCorreo, armarMensaje, cartaHtml } from './correo.js';

export const MONEDAS = ['COP', 'USD', 'EUR'];
const DIA = 86_400_000;

// Las reglas de las dos personas también viven en la base de datos: un error en el programa no puede saltárselas.
export const crearTablas = (db) => db.exec(`
  CREATE TABLE IF NOT EXISTS contactos (
    id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, telefono TEXT NOT NULL, origen TEXT NOT NULL,
    estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'vigente', 'anterior', 'descartado')),
    propuso TEXT NOT NULL, decidio TEXT, decidido TEXT,
    CHECK (estado NOT IN ('vigente', 'anterior') OR (decidio IS NOT NULL AND decidio <> propuso))
  );
  CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY, tipo TEXT NOT NULL CHECK (tipo IN ('cuenta', 'pago')),
    contacto INTEGER NOT NULL REFERENCES contactos (id), beneficiario TEXT NOT NULL,
    ultimos TEXT NOT NULL CHECK (ultimos GLOB '[0-9][0-9][0-9][0-9]'), monto REAL, moneda TEXT,
    remitente TEXT NOT NULL, nota TEXT NOT NULL, fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
    estado TEXT NOT NULL DEFAULT 'llamar' CHECK (estado IN ('llamar', 'aprobar', 'aprobado', 'rechazado', 'fraude', 'anulado')),
    registro TEXT NOT NULL, llamo TEXT, aprobo TEXT,
    CHECK (estado <> 'aprobado' OR (llamo IS NOT NULL AND aprobo IS NOT NULL AND aprobo <> registro AND aprobo <> llamo)),
    CHECK (tipo = 'cuenta' OR (monto > 0 AND moneda IS NOT NULL))
  );
  CREATE TABLE IF NOT EXISTS avisos_pago (pedido INTEGER NOT NULL REFERENCES pedidos (id), correo TEXT NOT NULL, enviado INTEGER NOT NULL, PRIMARY KEY (pedido, correo));
`);

const mal = (mensaje, estado = 400) => { throw new ErrorHttp(estado, mensaje); };

// 9 cifras seguidas ya parecen una cuenta o una tarjeta completa. Los puntos no cuentan, para poder escribir 12.500.000.
function texto(valor, maximo) {
  const t = limpio(valor, maximo);
  if (/(?:\d[ -]?){9,}/.test(t)) mal('Quita los números largos: de una cuenta solo se guardan los últimos 4 dígitos.');
  return t;
}

// ---------- Directorio de teléfonos ----------

const mismo = (nombre) => nombre.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const vigentes = (db) => db.prepare("SELECT * FROM contactos WHERE estado = 'vigente'").all();
const vigente = (db, nombre) => vigentes(db).find((c) => mismo(c.nombre) === mismo(nombre));

export function proponerContacto(db, quien, datos) {
  const nombre = texto(datos.nombre), origen = texto(datos.origen, 200), telefono = limpio(datos.telefono, 30);
  if (mismo(nombre).length < 3) mal('Escribe el nombre de la empresa o la persona.');
  if (!/^\+?[\d ()-]+$/.test(telefono) || !/^\d{7,15}$/.test(telefono.replace(/\D/g, ''))) mal('Escribe un teléfono válido, con indicativo. Por ejemplo +57 601 555 0142.');
  if (origen.length < 5) mal('Cuenta de dónde salió el número, para que otra persona pueda comprobarlo.');
  junto(db, () => {
    db.prepare('INSERT INTO contactos (nombre, telefono, origen, propuso) VALUES (?, ?, ?, ?)').run(nombre, telefono, origen, quien.correo);
    anotar(db, quien, 'propuso un teléfono', `${nombre}: ${telefono}. Salió de: ${origen}`);
  });
}

export function decidirContacto(db, quien, { id, aprobar }) {
  const c = db.prepare("SELECT * FROM contactos WHERE id = ? AND estado = 'pendiente'").get(Number(id)) ?? mal('Ese teléfono ya se decidió.', 409);
  const propio = c.propuso === quien.correo;
  if (aprobar && propio) mal('Lo propusiste tú. Tiene que aprobarlo otra persona.', 403);
  if (quien.pagos < 2 && (aprobar || !propio)) mal('Tu cuenta no puede aprobar.', 403);
  junto(db, () => {
    const antes = aprobar && vigente(db, c.nombre);
    if (antes) db.prepare("UPDATE contactos SET estado = 'anterior' WHERE id = ?").run(antes.id);
    db.prepare("UPDATE contactos SET estado = ?, decidio = ?, decidido = strftime('%Y-%m-%dT%H:%M:%fZ') WHERE id = ?").run(aprobar ? 'vigente' : 'descartado', quien.correo, c.id);
    anotar(db, quien, aprobar ? 'aprobó un teléfono' : 'descartó un teléfono', `${c.nombre}: ${c.telefono}${antes ? `. Antes: ${antes.telefono}` : ''}`);
  });
}

// ---------- Pedidos ----------

const abierto = (db, id, estado) => {
  const p = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(Number(id)) ?? mal('Ese pedido no existe.', 404);
  if (!estado.includes(p.estado)) mal('Otra persona ya cambió este pedido. Revisa cómo quedó.', 409);
  return p;
};

export function registrar(db, quien, datos) {
  const { tipo } = datos;
  if (!['cuenta', 'pago'].includes(tipo)) mal('Elige qué pide el mensaje.');
  const contacto = vigentes(db).find((c) => c.id === Number(datos.contacto)) ?? mal('Elige a quién llamar del directorio.');
  const ultimos = limpio(datos.ultimos), monto = Number(datos.monto), remitente = limpio(datos.remitente, 200).toLowerCase();
  if (!/^\d{4}$/.test(ultimos)) mal('Escribe solo los últimos 4 dígitos de la cuenta.');
  const beneficiario = tipo === 'cuenta' ? contacto.nombre : texto(datos.beneficiario);
  if (beneficiario.length < 3) mal('Escribe a nombre de quién está la cuenta que recibe el dinero.');
  if (tipo === 'pago' && !(monto > 0 && monto < 1e13 && Number(monto.toFixed(2)) === monto)) mal('Escribe el monto del pago.');
  if (tipo === 'pago' && !MONEDAS.includes(datos.moneda)) mal('Elige la moneda.');
  if (remitente && !/^[^\s@<>]+@[^\s@<>/]+\.[^\s@<>/]+$/.test(remitente)) mal('Escribe el correo completo desde el que llegó, o deja el campo vacío.');
  const nota = texto(datos.nota, 300);
  junto(db, () => {
    const { lastInsertRowid } = db.prepare('INSERT INTO pedidos (tipo, contacto, beneficiario, ultimos, monto, moneda, remitente, nota, registro) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(tipo, contacto.id, beneficiario, ultimos, tipo === 'pago' ? monto : null, tipo === 'pago' ? datos.moneda : null, remitente, nota, quien.correo);
    anotar(db, quien, 'registró el pedido', '', Number(lastInsertRowid));
  });
}

// Quien contesta dicta el dato y aquí se compara. La pantalla no lo muestra, para que nadie se lo lea por error al otro lado.
export function llamar(db, quien, { id, resultado, hablo, dato }) {
  const p = abierto(db, id, ['llamar']);
  const { telefono } = db.prepare('SELECT telefono FROM contactos WHERE id = ?').get(p.contacto);
  if (resultado === 'no contesta') return void anotar(db, quien, 'llamó y no contestaron', `Al ${telefono}`, p.id);
  const persona = texto(hablo);
  if (persona.length < 3) mal('Escribe con quién hablaste.');
  if (resultado === 'fraude') {
    return junto(db, () => {
      db.prepare("UPDATE pedidos SET estado = 'fraude', llamo = ? WHERE id = ?").run(quien.correo, p.id);
      anotar(db, quien, 'llamó y descubrió el fraude', `Habló con ${persona} al ${telefono}: no hizo este pedido`, p.id);
    });
  }
  if (resultado !== 'confirma') mal('Elige cómo terminó la llamada.');
  const igual = p.tipo === 'cuenta' ? limpio(dato) === p.ultimos : Number(dato) === p.monto;
  if (!igual) {
    anotar(db, quien, 'llamó y el dato no coincidió', `Habló con ${persona} al ${telefono}`, p.id);
    mal(`${p.tipo === 'cuenta' ? 'Esos dígitos no son los' : 'Ese monto no es el'} del pedido. Pídele que lo repita. Si sigue distinto, no fue quien envió el mensaje: márcalo como fraude.`, 409);
  }
  junto(db, () => {
    db.prepare("UPDATE pedidos SET estado = 'aprobar', llamo = ? WHERE id = ?").run(quien.correo, p.id);
    anotar(db, quien, 'llamó y lo confirmaron', `Habló con ${persona} al ${telefono}, que dictó ${p.tipo === 'cuenta' ? 'los mismos dígitos' : 'el mismo monto'}`, p.id);
  });
}

const puedeAprobar = (p, u) => u.pagos === 2 && u.correo !== p.registro && u.correo !== p.llamo;

export function decidir(db, quien, { id, aprobar, motivo }) {
  const p = abierto(db, id, aprobar ? ['aprobar'] : ['llamar', 'aprobar']);
  if (aprobar) {
    if (quien.pagos < 2) mal('Tu cuenta no puede aprobar.', 403);
    if (!puedeAprobar(p, quien)) mal('Tú registraste este pedido o hiciste la llamada. Tiene que aprobarlo otra persona.', 403);
    return junto(db, () => {
      db.prepare("UPDATE pedidos SET estado = 'aprobado', aprobo = ? WHERE id = ?").run(quien.correo, p.id);
      anotar(db, quien, 'aprobó el pedido', '', p.id);
    });
  }
  const propio = p.registro === quien.correo;
  if (!propio && quien.pagos < 2) mal('Solo puede cerrarlo quien lo registró o alguien que apruebe.', 403);
  const razon = texto(motivo, 300);
  if (razon.length < 5) mal('Escribe el motivo, para que quede en el historial.');
  junto(db, () => {
    db.prepare('UPDATE pedidos SET estado = ? WHERE id = ?').run(propio ? 'anulado' : 'rechazado', p.id);
    anotar(db, quien, propio ? 'anuló el pedido' : 'rechazó el pedido', razon, p.id);
  });
}

// ---------- Aviso por correo a quien puede aprobar ----------

// Quien todavía no eligió su clave no puede entrar: se le avisa cuando la elija.
export function avisos(db) {
  const personas = db.prepare('SELECT correo, pagos FROM usuarios WHERE activo AND clave IS NOT NULL').all();
  const hecho = db.prepare('SELECT enviado FROM avisos_pago WHERE pedido = ? AND correo = ?');
  const todos = db.prepare("SELECT * FROM pedidos WHERE estado = 'aprobar' ORDER BY id").all()
    .flatMap((p) => personas.filter((u) => puedeAprobar(p, u)).map((u) => ({ pedido: p.id, correo: u.correo, enviado: hecho.get(p.id, u.correo)?.enviado })));
  return { faltan: todos.filter((a) => a.enviado === undefined), rechazados: [...new Set(todos.filter((a) => a.enviado === 0).map((a) => a.correo))] };
}

// Sin enlaces, para que nadie aprenda a aprobar pagos desde un correo. Sin montos ni nombres, por si alguien más lee ese buzón.
function cartaAviso(cuantos, para, correo, empresa) {
  const nombre = `Guardián de ${empresa}`, parrafos = [
    cuantos === 1 ? 'Un pedido de pago ya se confirmó por teléfono y espera tu aprobación.' : `${cuantos} pedidos de pago ya se confirmaron por teléfono y esperan tu aprobación.`,
    'Entra a Guardián como lo haces siempre: desde tus favoritos o escribiendo la dirección.',
    'Este correo no trae enlaces ni pide tu clave. Si te llega uno parecido que sí lo haga, es falso: repórtalo a TI.',
  ];
  return armarMensaje({
    nombre, remitente: correo.remitente, para, asunto: 'Tienes algo por aprobar en Guardián',
    cabeceras: { 'Auto-Submitted': 'auto-generated' }, // para que no lo contesten las respuestas de vacaciones
    texto: `${parrafos.join('\n\n')}\n`, html: cartaHtml(nombre, parrafos),
  });
}

// Un solo correo por persona, aunque la esperen varios pedidos. Si el envío falla no se marca, y sale en el siguiente intento.
export async function avisar(db, correo, empresa) {
  const marcar = db.prepare('INSERT INTO avisos_pago (pedido, correo, enviado) VALUES (?, ?, ?)');
  let conexion;
  try {
    // Se consulta otra vez antes de cada correo: mientras sale uno, un pedido puede aprobarse y otro llegar.
    for (let faltan; (faltan = avisos(db).faltan).length;) {
      if (!conexion) { conexion = await abrirCorreo(correo); continue; }
      const para = faltan[0].correo, suyos = faltan.filter((a) => a.correo === para);
      let enviado = 1;
      try { await conexion.enviar(para, cartaAviso(suyos.length, para, correo, empresa)); } catch (e) {
        if (!(e instanceof Rechazo)) throw e;
        enviado = 0;
      }
      for (const a of suyos) marcar.run(a.pedido, para, enviado);
    }
  } finally { conexion?.cerrar(); }
}

// ---------- Lo que ve cada persona ----------

export function ver(db, quien, empresa) {
  const usuarios = db.prepare('SELECT correo, nombre, pagos FROM usuarios WHERE activo').all();
  const nombres = new Map(db.prepare('SELECT correo, nombre FROM usuarios').all().map((u) => [u.correo, u.nombre]));
  const como = (correo) => correo && (nombres.get(correo) ?? correo);
  // Un teléfono que reemplazó a otro se señala 30 días. Uno nuevo, solo 7: al estrenar el directorio todos lo son, y un aviso que sale siempre se deja de leer.
  const anteriores = db.prepare("SELECT nombre FROM contactos WHERE estado = 'anterior'").all().map((c) => mismo(c.nombre));
  const antiguedad = (nombre, decidido) => {
    const cambio = anteriores.includes(mismo(nombre));
    return { cambio, reciente: Date.now() - Date.parse(decidido) < (cambio ? 30 : 7) * DIA };
  };
  const avisado = db.prepare('SELECT 1 FROM avisos_pago WHERE pedido = ? AND correo = ? AND enviado');
  const pasos = db.prepare('SELECT fecha, quien, accion, detalle FROM historial WHERE pedido = ? ORDER BY id');
  const contactos = vigentes(db);
  // ponytail: muestra los 100 cerrados más nuevos. Los demás siguen en la base de datos.
  const pedidos = db.prepare(`SELECT p.*, c.nombre AS contacto, c.telefono, c.decidido FROM pedidos p JOIN contactos c ON c.id = p.contacto
    WHERE p.estado IN ('llamar', 'aprobar') OR p.id IN (SELECT id FROM pedidos WHERE estado NOT IN ('llamar', 'aprobar') ORDER BY id DESC LIMIT 100) ORDER BY p.id DESC`).all();
  return {
    monedas: MONEDAS,
    contactos: contactos.map((c) => ({ id: c.id, nombre: c.nombre, telefono: c.telefono, desde: c.decidido, ...antiguedad(c.nombre, c.decidido) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    propuestas: db.prepare("SELECT * FROM contactos WHERE estado = 'pendiente' ORDER BY id").all().map((c) => ({
      id: c.id, nombre: c.nombre, telefono: c.telefono, origen: c.origen, propuso: como(c.propuso), propio: c.propuso === quien.correo,
      antes: contactos.find((v) => mismo(v.nombre) === mismo(c.nombre))?.telefono, puedo: quien.pagos === 2 && c.propuso !== quien.correo,
    })),
    pedidos: pedidos.map((p) => {
      const esperan = usuarios.filter((u) => puedeAprobar(p, u));
      const enLlamada = p.estado === 'llamar', analisis = p.remitente && analizar(`https://${p.remitente.split('@')[1]}/`, empresa);
      return {
        id: p.id, tipo: p.tipo, estado: p.estado, contacto: p.contacto, telefono: p.telefono, desde: p.decidido, ...antiguedad(p.contacto, p.decidido),
        beneficiario: p.beneficiario, moneda: p.moneda, nota: p.nota, remitente: p.remitente, sospecha: analisis?.razon ? analisis : undefined,
        ultimos: enLlamada && p.tipo === 'cuenta' ? undefined : p.ultimos, monto: enLlamada ? undefined : p.monto,
        fecha: p.fecha, registro: como(p.registro), propio: p.registro === quien.correo, puedo: puedeAprobar(p, quien),
        esperan: esperan.map((u) => u.nombre), avisados: esperan.filter((u) => avisado.get(p.id, u.correo)).map((u) => u.nombre),
        pasos: pasos.all(p.id).map((h) => ({ ...h, quien: como(h.quien) })),
      };
    }),
    cambios: cambios(db),
  };
}
