# Guardián contra phishing

[![Pruebas](https://github.com/Maicolfelix/guardian-phishing/actions/workflows/pruebas.yml/badge.svg?branch=main)](https://github.com/Maicolfelix/guardian-phishing/actions/workflows/pruebas.yml)

Extensión para Chrome y Edge, con un panel para el equipo de TI. No usa dependencias: solo necesita Node 22.13 o superior.

![Aviso que ve el empleado](docs/aviso.png)

**Al empleado:**
- Le avisa si entra a un sitio que imita a otro (`micros0ft-login.com`) y le marca las letras falsas.
- Le cierra la página si escribe su clave corporativa en un sitio no autorizado.
- Le permite reportar un sitio desde el botón de la extensión, o un enlace con clic derecho, sin abrirlo.

**A TI:**
- Le muestra qué claves hay que cambiar y qué sitios falta revisar. Un clic bloquea un sitio en todos los equipos en cerca de un minuto.
- Le avisa cuando alguien registra un dominio parecido al de la empresa, como `miempresa-pagos.com`, para bloquearlo antes de que alguien haga clic.
- Le escribe a un canal de Teams, Slack o Google Chat en cualquiera de esos dos casos urgentes: una clave expuesta o un dominio parecido nuevo.
- Le permite enviar correos de práctica. Quien hace clic ve una lección de un minuto, y el resultado se cuenta por equipo, nunca por persona.

**A quienes pagan:**
- Antes de cambiar la cuenta de un proveedor o hacer una transferencia urgente, les muestra a qué número llamar: el que la empresa ya tenía, no el del mensaje.
- Exige que otra persona lo apruebe, y guarda quién registró, quién llamó y quién aprobó.
- Le avisa por correo a quien puede aprobar, sin enlaces ni detalles del pago.

![Panel de TI](docs/panel.png)

## Ejemplos

**Demostración completa**, con sitios falsos inofensivos que solo existen en tu equipo:

```
npm run demo
```

Abre http://localhost:9990 y sigue la guía: siete pasos para ver el aviso, el reporte, la alerta de clave, el bloqueo, un simulacro y un cambio de cuenta falso. Los correos de práctica llegan a un buzón de mentira en tu equipo.

**Solo el detector**, desde la consola y sin instalar nada:

```
$ node ejemplos/revisar.js micros0ft-login.com bancolombia.com
sospechoso  micros[0]ft[-login].com              Se parece a microsoft, pero su dirección real es microsoft.com.
ok          bancolombia.com
```

**Vigilante de dominios**, para ver qué direcciones parecidas a la tuya ya están registradas:

```
node ejemplos/vigilar.js tudominio.com
```

**[Cómo funciona por dentro](docs/como-funciona.md)**: qué trucos detecta, cómo protege la clave sin guardarla y cómo usar el detector en otro proyecto.

## Usarlo con los datos de tu empresa

Así funciona en tu propio equipo. Para que lo usen otras personas, sigue la [guía de instalación](docs/instalacion.md).

1. Edita `servidor/empresa.json` (ver abajo).
2. Ejecuta `npm start` y abre http://127.0.0.1:8787. La primera vez pide `clavePanel`, que está en `servidor/datos/secretos.json`, para crear tu cuenta de TI. A los demás los agregas en **Usuarios**.
3. En `edge://extensions` o `chrome://extensions`, activa el modo de desarrollador, elige **Cargar descomprimida** y selecciona la carpeta `extension`.
4. En la página que se abre, escribe `http://127.0.0.1:8787`, la `claveExtension` del mismo archivo y tu correo.

5. En el panel, busca **Alertas por chat** y pega el enlace del webhook de un canal privado de TI. Ahí mismo dice cómo obtenerlo. Es opcional.
6. Para hacer simulacros, abre **Simulacros** y conecta tu servidor de correo. Antes lee [cómo hacerlos bien](docs/como-funciona.md#el-simulador-de-phishing).
7. Para verificar pagos, dales permiso en **Usuarios** al menos a dos personas, llena el directorio de teléfonos y conecta el servidor de correo del paso 6 para que les llegue el aviso. Lee [cómo funciona](docs/como-funciona.md#la-verificación-de-pagos).

La protección de la clave empieza cuando la persona vuelve a iniciar sesión en su cuenta de la empresa: ahí la extensión aprende a reconocerla.

## `servidor/empresa.json`

| Campo | Qué es |
|---|---|
| `empresa`, `correo` | Nombre y dominio de correo de la empresa. |
| `vigilar` | Dominios propios que revisa el vigilante, una vez al día. Agrégalos también en `marcas`. |
| `acceso` | Únicos sitios donde se puede escribir la clave corporativa. |
| `cambiarClave` | Página oficial para cambiarla. |
| `marcas` | Nombres que suelen imitar, con sus dominios reales. Agrega bancos y proveedores. |
| `confiables` | Servicios que usan el nombre de la empresa en su dirección, como `miempresa.slack.com`. |

Reinicia el servidor después de cambiarlo.

## Llevarlo a una empresa

**[Guía de instalación](docs/instalacion.md)**, para Windows o Linux: el nombre, el certificado, dejarlo siempre encendido, comprobarlo desde otro equipo y mantenerlo.

- Desde otro equipo solo se puede entrar con HTTPS, y la extensión tampoco acepta `http://`.
- Úsalo dentro de la red o VPN de la empresa, no en internet.
- Avísales a los empleados qué registra la herramienta antes de instalarla.

## Privacidad

- No guarda el historial. Al panel solo llegan los reportes y los sitios que dispararon una alerta, sin los parámetros de la dirección.
- La clave nunca sale del equipo ni se guarda. Queda una huella PBKDF2 que solo sirve para compararla.
- El servidor pregunta al DNS qué dominios parecidos existen y consulta su antigüedad, y la de los reportados, en los registros públicos (RDAP). Envía solo el dominio. Se apaga con `SIN_CONSULTAS=1`.
- Solo si conectas un chat, ese servicio recibe el nombre del empleado y el sitio donde escribió su clave. Nunca recibe la clave ni la dirección completa.
- El simulador borra el correo de cada persona apenas le envía la práctica. Solo guarda el equipo, y junta los de menos de 5 personas para que nadie quede señalado.
- De cada cuenta bancaria se guardan los últimos 4 dígitos. Si alguien escribe el número completo en una nota, el servidor lo rechaza.

## Límites conocidos

- No cubre celulares ni programas distintos al navegador. Ahí hacen falta un filtro DNS y passkeys.
- Detecta imitaciones de las marcas de la lista. Un sitio falso con un nombre cualquiera solo se detiene si alguien lo reporta o si alguien escribe la clave corporativa en él.
- La alerta de clave llega cuando ya se escribió, y un sitio malicioso pudo capturarla. Por eso siempre pide cambiarla.
- Las terminaciones `.co`, `.mx` y `.es` no publican la fecha de registro.
- El vigilante prueba cerca de 1.000 variantes por dominio. No encuentra nombres que no estén entre ellas.
- Las alertas por chat van a un solo canal. Teams confirma que recibió el mensaje, no que lo publicó: revisa que la prueba llegue.
- El simulador envía por SMTP con usuario y clave, o por dirección IP. No usa OAuth, y Microsoft 365 empezará a apagar el usuario y clave por defecto a finales de enero de 2027.
- La lección solo abre donde se pueda llegar al servidor. Desde un celular fuera de la red o VPN, el enlace no carga.
- La verificación de pagos no mueve dinero ni bloquea el banco. Sirve si la empresa decide que nada se paga sin una aprobación aquí.
- El aviso de pagos por aprobar sale una sola vez por pedido y solo por correo. Para aprobar un teléfono del directorio no sale ninguno.
- Se entra con correo y clave, sin segundo factor. TI puede crear cuentas e invitaciones, y cada una queda en el historial que ven quienes usan los pagos.
- Al reiniciar el servidor, todos tienen que entrar de nuevo.

## Pruebas

`npm test`

GitHub también las corre en cada PR y en cada cambio a `main`, en Windows y Linux, con Node 22.13 y con la versión LTS más reciente. No cubren la demo ni las pantallas: esas se revisan a mano.

## Licencia

[MIT](LICENSE). Puedes usarlo, modificarlo y compartirlo si conservas el aviso de autoría.
