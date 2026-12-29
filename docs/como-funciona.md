# Cómo funciona

Guardián parte de una idea: siempre habrá alguien que haga clic. Por eso no intenta que nadie se equivoque, sino que **un clic no termine en un robo**. Actúa en tres momentos: antes de entrar a un sitio falso, cuando alguien escribe su clave donde no debe y cuando alguien sospecha y avisa.

- [Las piezas](#las-piezas)
- [Qué pasa cuando alguien abre un enlace](#qué-pasa-cuando-alguien-abre-un-enlace)
- [Cómo reconoce una imitación](#cómo-reconoce-una-imitación)
- [Cómo protege la clave sin guardarla](#cómo-protege-la-clave-sin-guardarla)
- [Reportes y bloqueo para todos](#reportes-y-bloqueo-para-todos)
- [El vigilante de dominios parecidos](#el-vigilante-de-dominios-parecidos)
- [Las alertas por chat](#las-alertas-por-chat)
- [El simulador de phishing](#el-simulador-de-phishing)
- [La verificación de pagos](#la-verificación-de-pagos)
- [Qué datos salen del equipo](#qué-datos-salen-del-equipo)
- [Úsalo en tu proyecto](#úsalo-en-tu-proyecto)
- [Dónde está cada cosa](#dónde-está-cada-cosa)

## Las piezas

```mermaid
flowchart LR
  subgraph Equipo del empleado
    C[contenido.js<br>observa los campos de clave] --> F[fondo.js<br>decide y registra]
    F --> A[aviso.html<br>explica el riesgo]
  end
  F -- reportes y alertas --> S[(Servidor)]
  S -- marcas y bloqueos, cada minuto --> F
  T[Panel de TI] -- decide --> S
```

- **La extensión** corre en el navegador de cada persona. Decide en el propio equipo, sin preguntarle a nadie, y por eso responde al instante y funciona sin conexión.
- **El servidor** reúne los reportes y reparte la lista de sitios bloqueados. Es un solo archivo de Node con una base SQLite.
- **El panel** es la página donde TI ve qué pasa y toma decisiones.

## Qué pasa cuando alguien abre un enlace

```mermaid
flowchart TD
  U[Se abre una dirección] --> B{¿TI la bloqueó?}
  B -- sí --> X[Pantalla azul, sin opción de entrar]
  B -- no --> O{¿Es un sitio oficial<br>o de confianza?}
  O -- sí --> P[Entra normal]
  O -- no --> I{¿Es un número IP público<br>o imita a una marca?}
  I -- no --> P
  I -- sí --> W[Aviso amarillo con las letras falsas]
  W --> S[Sale]
  W --> E[Entra de todas formas<br>y TI lo ve en el panel]
```

La extensión revisa dos veces: antes de cargar la página y cuando cambia la dirección. La segunda revisión cubre los acortadores y las redirecciones, donde el enlace parece inocente y el destino no lo es.

## Cómo reconoce una imitación

Todo está en [`extension/detector.js`](../extension/detector.js). Recibe una dirección y una lista de marcas con sus dominios reales, y busca estos trucos:

| Truco | Ejemplo | Cómo lo descubre |
|---|---|---|
| Caracteres que se ven iguales | `micros0ft.com`, `rnicrosoft.com` | Convierte cada palabra a un «esqueleto»: `0` pasa a `o`, `1` e `i` pasan a `l`, y `rn` pasa a `m`. Si dos palabras tienen el mismo esqueleto, se confunden a la vista. |
| Letras de otros alfabetos | `pаypal.com`, con una `а` cirílica | Descifra el formato `xn--` que usa el navegador y aplica el mismo esqueleto. |
| Letras cambiadas de lugar, sobrantes o faltantes | `gogole.com`, `bancolomba.com` | Cuenta cuántos cambios separan las dos palabras. Tolera 1 en marcas de 6 letras o más, y 2 en las de 10 o más. |
| La marca más una palabra de carnada | `bancolombiaseguro.com` | Busca la marca junto a palabras como *login*, *cuenta*, *factura* o *premio*. |
| La marca en el lugar equivocado | `bancolombia.com.verificar.xyz` | Revisa todas las partes de la dirección. El dueño real es siempre el final: aquí, `verificar.xyz`. |
| La marca en un hosting gratuito | `bancolombia.web.app` | Es el mismo control, y sabe que en esos servicios cada subdominio tiene un dueño distinto. |
| Un número en lugar de un nombre | `http://203.0.113.9/` | Avisa con las direcciones IP públicas. Las de la red interna pasan. |

Para resaltar las letras falsas compara la dirección con la real, letra por letra, y marca lo que no coincide: `micros[0]ft[-login].com`.

**Por qué avisa en vez de bloquear.** Una regla así puede equivocarse con un sitio legítimo. Por eso la persona puede continuar, y TI puede marcarlo como seguro para que nadie vuelva a ver ese aviso. Solo lo que TI bloquea queda cerrado del todo.

## Cómo protege la clave sin guardarla

El peor caso es que alguien escriba su clave de la empresa en un sitio falso con un nombre que no imita a nadie. Ningún detector de nombres lo vería, así que la extensión vigila la clave y no el sitio.

1. **Aprende.** Cuando la persona inicia sesión en un sitio de la lista `acceso` y en la página aparece un correo de la empresa, la extensión calcula una **huella** de la clave. Si es una cuenta personal, no hace nada.
2. **Compara.** Cuando alguien escribe una clave en cualquier otro sitio, calcula su huella y la compara.
3. **Actúa.** Si coinciden, cierra la página, pide cambiar la clave y le avisa a TI.

Una huella permite comprobar una clave, pero no leerla. Se calcula con PBKDF2 y 600.000 repeticiones para que adivinarla por fuerza bruta sea muy lento, y con un valor aleatorio propio de cada equipo. Nunca se envía al servidor.

Tres detalles que importan:

- **Una página no puede usar la extensión para adivinar la clave.** Solo cuentan las teclas reales, no las simuladas por código (`event.isTrusted`).
- **Las páginas web no pueden leer lo que guarda la extensión.** El almacenamiento está cerrado para ellas.
- **También vigila campos disfrazados**, como un campo de texto que solo muestra puntos.

El límite: la alerta llega cuando la clave ya se escribió, y una página maliciosa pudo capturarla. Por eso siempre pide cambiarla, y por eso conviene usar además **passkeys**, que no se pueden escribir en un sitio falso.

## Reportes y bloqueo para todos

```mermaid
sequenceDiagram
  participant E as Empleado
  participant X as Extensión
  participant S as Servidor
  participant T as TI
  E->>X: Clic derecho, «Reportar enlace»
  X->>X: Saca el destino real y quita parámetros
  X->>S: Envía el reporte (o lo guarda si no hay red)
  T->>S: Ve el caso y lo bloquea
  S->>X: Entrega la lista nueva, cada minuto
  X->>E: El sitio queda cerrado para todos
```

- **Enlaces envueltos.** Outlook, Google y otros servicios cambian los enlaces por uno propio. La extensión saca el destino real antes de reportar.
- **Sin conexión.** Cada evento se guarda primero y se envía después. Lleva un identificador único, así que un reintento no lo duplica.
- **Bloqueo.** Lo aplica el propio navegador (`declarativeNetRequest`), también dentro de otras páginas.
- **Errores de TI.** El panel no deja bloquear un sitio oficial de la empresa. Y si alguien vuelve a reportar un sitio marcado como seguro, el caso se reabre: pudieron hackearlo después.

## El vigilante de dominios parecidos

Un ataque suele empezar días antes del primer correo, cuando el estafador registra una dirección parecida a la de la empresa. El vigilante la busca en ese momento.

![Dominios encontrados por el vigilante, con datos ficticios](vigilante.png)

1. **Imagina.** Genera cerca de 1.000 variantes del dominio: letras cambiadas (`rniempresa.com`), otras terminaciones (`miempresa.co`) y palabras de carnada (`miempresa-pagos.com`).
2. **Pregunta.** Consulta al DNS cuáles están registradas. Un dominio registrado tiene servidores de nombres aunque todavía no tenga página, así que lo ve antes de que el sitio falso exista.
3. **Compara.** Una vez al día repite la búsqueda y lleva al panel solo lo que merece atención.

Un nombre común puede tener decenas de parecidos legítimos, y alertar por todos haría que nadie mirara las alertas. Por eso solo avisa cuando:

- el dominio se registró hace menos de 90 días;
- apareció después de la primera revisión y no se conoce su fecha de registro;
- llevaba tiempo dormido y **activó el correo**, señal de que podrían usarlo para escribir.

Los demás quedan en una lista aparte, para revisarlos con calma.

Al bloquearlo, los empleados quedan protegidos, pero los clientes no. Si el dominio ya se usa para engañar, busca su registrador en [lookup.icann.org](https://lookup.icann.org) y escribe a su contacto de abuso para pedir que lo den de baja.

**Si el DNS falla**, la revisión no cuenta y se intenta de nuevo más tarde. De lo contrario, todo lo que no respondió parecería nuevo al día siguiente. También se niega a trabajar con redes cuyo DNS dice que existe cualquier dominio.

## Las alertas por chat

Una clave robada se usa en minutos, y nadie mira un panel un viernes por la noche. Por eso los dos casos urgentes también llegan al canal de TI:

> **Una clave corporativa quedó expuesta**
> ana@miempresa.com la escribió en sitio-falso[.]com el 29 dic 2026, 13:05
> Cambia la clave y cierra las sesiones abiertas de cada persona. Después márcalo en el panel.

Los avisos y reportes comunes se quedan en el panel. Un canal que suena por todo se termina silenciando.

- **Nada se pierde.** Si el chat falla, la alerta sigue pendiente y se reintenta cada minuto. El panel muestra el error.
- **Nada se repite.** Cada caso se avisa una vez. Un dominio solo vuelve a sonar si después activa el correo. Lo que TI ya resolvió en el panel no se envía.
- **Nada se puede tocar por error.** Los sitios peligrosos van como `sitio-falso[.]com`, para que el chat no los convierta en enlaces.
- **Nadie puede colar mensajes.** El nombre del empleado llega de su equipo, así que se le quita todo lo que un chat interpretaría como mención, formato o salto de línea.

**El enlace del webhook es secreto:** quien lo tenga puede escribir en el canal. Se guarda en `servidor/datos/secretos.json`, que Git ignora, y no vuelve a mostrarse en el panel ni en los registros. El servidor solo acepta enlaces de Slack, Teams y Google Chat, para que nadie lo use para llamar a otras direcciones.

## El simulador de phishing

TI envía un correo falso inofensivo. Quien hace clic no pierde nada: ve qué pistas lo delataban y cómo actuar con uno real.

![Lección que ve quien hace clic](leccion.png)

El resultado no es una lista de culpables. Muestra qué equipos necesitan más práctica y si mejoran con el tiempo:

![Resultados por equipo, con datos ficticios](simulacros.png)

**El número que más importa es cuántos lo reportan.** Siempre habrá alguien que haga clic, pero basta un reporte a tiempo para bloquear el sitio para todos. Quien reporta la práctica con la extensión recibe un «Bien visto».

### Límites a propósito

- **Nunca pide claves.** La lección no tiene ningún campo para escribir.
- **Solo escribe a correos de la empresa**, y el remitente también tiene que serlo. No sirve para engañar a otros.
- **No imita marcas reales.** Las plantillas usan nombres genéricos.
- **No guarda quién hizo clic.** El correo de cada persona se borra apenas se le envía la práctica; queda una ficha al azar y su equipo. Los equipos de menos de 5 personas se cuentan juntos.
- **Los robots no cuentan.** Los filtros de correo abren los enlaces para revisarlos, así que el clic solo vale cuando alguien mueve el mouse, toca la pantalla o usa el teclado. Quien abre y cierra sin tocar nada tampoco se cuenta.

Queda un cruce posible: quien administre los buzones y también la base de datos podría abrir el correo de cada persona y comparar las fichas. Deja por escrito que no se hará.

### Cómo hacerlos bien

1. Consigue la autorización por escrito. El panel guarda el nombre de quien autorizó.
2. Avisa a los empleados que habrá simulacros, sin decir cuándo.
3. No uses como anzuelo sueldos, despidos, bonos ni salud. Enseñan lo mismo que un paquete y rompen la confianza.
4. No sanciones a nadie por hacer clic. Si reportar da miedo, dejarán de reportar los correos reales.
5. Compara con cuidado: un correo más difícil sube los clics aunque el equipo haya mejorado.

### Para que los correos lleguen

El servidor de correo necesita una conexión cifrada; sin ella, el simulador se niega a enviar.

- **Google Workspace:** usa `smtp-relay.gmail.com`, puerto 587, y registra la IP del servidor en el [servicio de retransmisión](https://knowledge.workspace.google.com/admin/gmail/advanced/route-outgoing-smtp-relay-messages-through-google).
- **Microsoft 365:** el envío con usuario y clave [se apagará por defecto desde finales de enero de 2027](https://techcommunity.microsoft.com/blog/exchange/reminder-smtp-auth-basic-authentication-will-be-disabled-by-default-soon/4583078). Si no lo tienes activo, usa otro servidor de correo de la empresa. Si Defender retiene las prácticas, revisa la [política de entrega avanzada](https://learn.microsoft.com/en-us/defender-office-365/advanced-delivery-policy-configure).

Envíate siempre una prueba antes. Cada mensaje lleva la cabecera `X-Guardian-Simulacro`, para reconocerlo si alguien lo escala.

### Cambiar o agregar correos

Están en `servidor/plantillas.json`. Cada pista señala una parte con `en`: `"remitente"`, `"boton"` o el número del párrafo, contando desde 0. Reinicia el servidor después de cambiarlos y ejecuta `npm test`, que revisa que estén completos.

## La verificación de pagos

Hay un fraude que ningún filtro ve: un correo sin enlaces ni archivos donde un «proveedor» avisa que cambió de banco, o un «gerente» pide una transferencia urgente. A veces sale de la cuenta real del proveedor, porque se la robaron. Lo que lo detiene es una llamada y una segunda persona.

![La página pide llamar al número guardado, con datos ficticios](pagos.png)

```mermaid
flowchart LR
  A[Laura registra<br>el pedido] --> B[Llama al número<br>del directorio]
  B -- No contestan --> B
  B -- No lo pidieron --> F[Fraude detenido]
  B -- Dictan el mismo dato --> C[Jorge revisa<br>y aprueba]
  C --> D[Ya se puede pagar<br>en el banco]
  C -- Algo no cuadra --> E[Rechazado]
```

### Por qué cada paso es así

- **El teléfono sale del directorio.** El número que trae el mensaje lo contesta el estafador. Si el teléfono cambió hace poco, la página lo advierte, porque cambiarlo primero suele ser parte del plan.
- **Agregar o cambiar un teléfono también necesita a otra persona.** Si no, bastaría con engañar a una para meter el número falso. Un pedido abierto conserva el teléfono que había cuando se registró.
- **El otro lado dicta el dato.** La página no muestra los dígitos ni el monto durante la llamada, y compara lo que la persona escribe. Así nadie se los lee por error a quien contesta.
- **Aprueba alguien que no registró ni llamó.** La regla está en el programa y también en la base de datos, que rechaza el cambio aunque el programa falle.
- **Aprobar pide la clave otra vez.** Una sesión abierta en un equipo sin nadie no alcanza.
- **Un pedido no se edita.** Si hay un error, se anula con un motivo y se registra otro. El programa no tiene forma de cambiar ni borrar el historial.
- **El remitente se compara con las marcas conocidas**, con el mismo detector de la extensión. Agrega a tus proveedores en `marcas` para que también los reconozca.

### El aviso a quien aprueba

Apenas alguien confirma la llamada, sale un correo para cada persona que puede aprobar ese pedido. No le llega a quien lo registró ni a quien llamó.

> **Tienes algo por aprobar en Guardián**
>
> Un pedido de pago ya se confirmó por teléfono y espera tu aprobación.
>
> Entra a Guardián como lo haces siempre: desde tus favoritos o escribiendo la dirección.
>
> Este correo no trae enlaces ni pide tu clave. Si te llega uno parecido que sí lo haga, es falso: repórtalo a TI.

- **No trae enlaces.** Un botón de «aprueba aquí» acostumbraría a la gente a aprobar pagos desde un correo, y es justo lo que un estafador copiaría.
- **No dice de quién es ni cuánto vale.** Esos datos en un buzón ajeno servirían para preparar un engaño más creíble.
- **Uno por persona.** Si la esperan varios pedidos a la vez, llega un solo correo con la cantidad.
- **Se nota si falla.** Quien registró el pedido ve si el aviso salió o si le toca avisar en persona. TI ve la causa en su panel, sin detalles del pago.
- **Los reintentos se espacian**, hasta uno por hora. Insistir cada minuto con una clave equivocada podría bloquear la cuenta de correo de la empresa.

Usa el servidor de correo y el remitente que TI conecta en **Simulacros**. Si alguien cree que el aviso es un simulacro no pasa nada, porque no hay nada que abrir: basta entrar al panel.

### Usuarios y permisos

| Permiso | Puede |
|---|---|
| Registra pedidos | Registrar, llamar y proponer teléfonos |
| Registra y aprueba | Lo anterior, y aprobar lo que registraron y llamaron otros |
| Administra el panel de TI | Sitios, simulacros y usuarios. No ve los pagos, salvo que también tenga uno de los permisos anteriores |

TI crea la cuenta y envía una invitación que sirve una vez y vence en 3 días. La persona elige su clave, y TI nunca la conoce. La clave se guarda cifrada con scrypt, y cinco intentos fallidos bloquean la cuenta 15 minutos.

Si TI pierde el acceso, puede recuperarlo con `clavePanel`, en «No puedo entrar». Eso no da permiso sobre los pagos.

### Lo que no resuelve

- **No bloquea el banco.** Funciona si la empresa decide que nada se paga sin una aprobación aquí.
- **Dos personas de acuerdo pueden saltárselo**, igual que con cualquier doble firma.
- **TI podría crear una cuenta falsa y aprobar con ella.** Quedaría en «Cuentas y teléfonos», a la vista de todos los que usan los pagos. Que alguien de Gerencia lo revise cada mes.
- **Quien controle el servidor puede alterar la base de datos.** Haz copias de `servidor/datos/` en otro lugar.

## Qué datos salen del equipo

| Dato | ¿Sale? |
|---|---|
| Clave o su huella | Nunca |
| Historial de navegación | Nunca |
| Sitio reportado o que disparó una alerta | Sí, al servidor de la empresa, sin parámetros |
| Correo del empleado | Sí, junto a cada evento, para que TI pueda ayudarle |
| Nombre de un dominio reportado | Sí, a los registros públicos de dominios, para saber cuándo se creó |
| Variantes del dominio de la empresa | Sí, desde el servidor, al DNS y a esos mismos registros |
| Nombre del empleado y sitio donde expuso su clave | Solo si conectas un chat, a ese servicio |
| Quién hizo clic en un simulacro | Nunca: no se guarda, solo su equipo |
| Pedidos de pago, teléfonos y últimos 4 dígitos | No, se quedan en el servidor de la empresa |
| Que alguien tiene un pago por aprobar | Sí, por correo a esa persona, sin montos, cuentas ni nombres |

## Úsalo en tu proyecto

El detector no depende del resto. Sirve en un bot, un filtro de correo o un formulario:

```js
import { analizar } from './extension/detector.js';

const config = {
  marcas: [{ nombre: 'mitienda', dominios: ['mitienda.com'] }],
  confiables: [], // sitios que nunca deben dar aviso
  acceso: [],     // sitios donde se permite la clave corporativa
};

analizar('https://mit1enda-pagos.com', config);
// { nivel: 'sospechoso', real: 'mitienda.com', host: 'mit1enda-pagos.com', razon: 'Se parece a mitienda, pero …' }
```

Para ajustarlo:

- **Más marcas:** agrégalas en `empresa.json`. Las de menos de 5 letras solo se detectan como palabra completa, para no dar avisos falsos.
- **Más palabras de carnada:** lista `CARNADA`.
- **Más caracteres parecidos:** tabla `PARECIDOS`.
- **Más servicios de hosting:** lista `HOSTING`.

Después de cualquier cambio ejecuta `npm test`: la prueba incluye imitaciones que debe detectar y sitios legítimos que debe dejar pasar.

## Dónde está cada cosa

| Archivo | Qué hace |
|---|---|
| `extension/detector.js` | Reconoce imitaciones y limpia enlaces. Lo usan la extensión y el servidor. |
| `extension/fondo.js` | Cerebro de la extensión: avisos, clave, reportes y sincronización. |
| `extension/contenido.js` | Observa los campos de clave en cada página. |
| `extension/aviso.*`, `ventana.*`, `ajustes.*` | Pantallas de aviso, botón y conexión. |
| `extension/politica.json` | Campos que TI puede configurar a distancia. |
| `servidor/servidor.js` | Interfaz de datos, base de datos y permisos. |
| `servidor/vigilante.js` | Genera las variantes y busca cuáles están registradas. |
| `servidor/chat.js` | Arma y envía las alertas a Slack, Teams o Google Chat. |
| `servidor/simulador.js`, `correo.js` | Crea los simulacros y envía los correos. |
| `servidor/plantillas.json` | Los correos de práctica y sus pistas. |
| `servidor/simulacros.js`, `leccion.js`, `carta.js` | Página de TI para los simulacros y lección del empleado. |
| `servidor/certificado.js` | Lee y revisa el certificado de HTTPS. |
| `servidor/acceso.js` | Usuarios, claves, sesiones, invitaciones e historial. |
| `servidor/verificacion.js` | Reglas de la verificación de pagos y del directorio. |
| `servidor/pagos.js`, `usuarios.js`, `ingresar.js` | Páginas de pagos, usuarios e ingreso. |
| `servidor/panel.*`, `comun.js` | Panel de TI, y lo que comparten todas las páginas. |
| `servidor/empresa.json` | Marcas, sitios de confianza y sitios de acceso. |
| `ejemplos/` | Demostración completa, y uso del detector y del vigilante por separado. |
