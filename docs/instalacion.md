# Instalarlo en una empresa

Al terminar, el panel abre en una dirección propia, como `https://guardian.miempresa.com`, desde cualquier equipo de la red o la VPN. Calcula una mañana, más lo que tarden el nombre y el certificado si los pide otra persona.

1. [Lo que necesitas](#1-lo-que-necesitas)
2. [El nombre](#2-el-nombre)
3. [El certificado](#3-el-certificado)
4. [El servidor](#4-el-servidor): [Windows](#windows) o [Linux](#linux)
5. [Comprobarlo desde otro equipo](#5-comprobarlo-desde-otro-equipo)
6. [La extensión](#6-la-extensión)
7. [Mantenerlo](#7-mantenerlo)
8. [Si algo falla](#8-si-algo-falla)

En los ejemplos, cambia `guardian.miempresa.com` por tu nombre.

> **No lo publiques en internet.** Está pensado para la red de la empresa o su VPN. Quien trabaja desde casa entra por la VPN. Mientras la extensión no llega al panel, sigue avisando con la última lista que recibió y guarda las alertas para enviarlas después.

## 1. Lo que necesitas

| Qué | Para qué | Quién suele tenerlo |
|---|---|---|
| Un equipo siempre encendido, con Windows o Linux | Es el servidor. No necesita ser potente | TI |
| [Node 22.13](https://nodejs.org) o superior | Lo único que hay que instalar | TI |
| Un nombre, como `guardian.miempresa.com` | La dirección del panel | Quien maneja el DNS |
| Un certificado para ese nombre | Que el navegador confíe y la conexión vaya cifrada | Quien maneja los certificados o el dominio |

Sin certificado nadie puede entrar desde otro equipo: el navegador no guarda la sesión y la extensión no acepta `http://`. Es a propósito, porque por ahí viajan claves.

## 2. El nombre

En el DNS interno de la empresa, crea un registro `A` que apunte `guardian.miempresa.com` a la IP del servidor, por ejemplo `10.0.0.20`. Esa IP debe ser fija.

Compruébalo desde otro equipo:

```
nslookup guardian.miempresa.com
```

## 3. El certificado

El servidor necesita dos archivos en formato PEM: el certificado, con sus intermedios después, y su llave sin contraseña. Elige el camino que ya exista en tu empresa:

| Camino | Cuándo conviene |
|---|---|
| **El que ya tienen** | La empresa ya tiene un certificado `*.miempresa.com` o uno para ese nombre |
| **La autoridad interna** | La empresa emite sus certificados y todos los equipos ya confían en ella |
| **Let's Encrypt** | No hay ninguno de los anteriores. Es gratis y se renueva solo |

**Un certificado público deja el nombre a la vista.** Los de Let's Encrypt y los comprados quedan en [registros que cualquiera puede consultar](https://letsencrypt.org/docs/ct-logs/). Elige un nombre que no revele nada. Con la autoridad interna no pasa.

### Si te dieron un archivo `.pfx`

Conviértelo con OpenSSL, que en Windows viene con [Git](https://git-scm.com):

```
openssl pkcs12 -in guardian.pfx -clcerts -nokeys -out certificado.pem
openssl pkcs12 -in guardian.pfx -cacerts -nokeys -out intermedios.pem
openssl pkcs12 -in guardian.pfx -nocerts -nodes -out llave.pem
```

Si `intermedios.pem` no está vacío, pega su contenido al final de `certificado.pem`. Después borra las copias que no uses.

### Si usas Let's Encrypt

Como el panel no está en internet, se demuestra que el dominio es tuyo con un registro DNS ([validación DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)). Funciona solo si tu proveedor de DNS tiene API. Si no la tiene, usa otro camino.

Haz que la renovación sea automática desde el primer día. Estos certificados duran 90 días, y [durarán cada vez menos](https://letsencrypt.org/2025/12/02/from-90-to-45): 64 desde febrero de 2027 y 45 desde febrero de 2028.

**En Windows**, con [simple-acme](https://simple-acme.com). Termina antes el [paso 4](#windows) hasta los permisos, porque guarda los archivos en esa carpeta. Cambia `PROVEEDOR` por el [complemento de tu DNS](https://simple-acme.com/reference/plugins/validation/dns/), que pide sus propios datos:

```powershell
.\wacs.exe --source manual --host guardian.miempresa.com --validation PROVEEDOR --store pemfiles --pemfilespath C:\Guardian\servidor\datos
```

Deja `guardian.miempresa.com-chain.pem`, que es el certificado con sus intermedios, y `guardian.miempresa.com-key.pem`, que es la llave. También crea la tarea que lo renueva.

**En Linux**, con [Certbot](https://certbot.eff.org) y el complemento de tu proveedor de DNS. La llave la puede leer solo `root`, así que un programa le entrega una copia al servidor en cada renovación. Guárdalo en `/etc/letsencrypt/renewal-hooks/deploy/guardian.sh`:

```sh
#!/bin/sh
[ "${RENEWED_LINEAGE##*/}" = guardian.miempresa.com ] || exit 0
install -o guardian -g guardian -m 600 "$RENEWED_LINEAGE/privkey.pem" "$RENEWED_LINEAGE/fullchain.pem" /opt/guardian/servidor/datos/
```

Dale permiso de ejecución y córrelo a mano la primera vez, después del [paso 4](#linux):

```sh
sudo chmod 755 /etc/letsencrypt/renewal-hooks/deploy/guardian.sh
sudo RENEWED_LINEAGE=/etc/letsencrypt/live/guardian.miempresa.com /etc/letsencrypt/renewal-hooks/deploy/guardian.sh
```

## 4. El servidor

Todo lo propio de tu empresa va en `servidor/datos/`: usuarios, claves, historial, certificado y configuración. Git ignora esa carpeta y las actualizaciones no la tocan.

### Windows

Abre PowerShell **como administrador**.

1. Descarga el [ZIP del proyecto](https://github.com/Maicolfelix/guardian-phishing/archive/refs/heads/main.zip) y descomprímelo de modo que exista `C:\Guardian\package.json`.

2. Crea la carpeta de datos y ciérrala. Solo quedan los administradores, el sistema y la cuenta que usará el servidor:

   ```powershell
   New-Item -ItemType Directory -Force C:\Guardian\servidor\datos
   icacls C:\Guardian\servidor\datos /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M'
   Copy-Item C:\Guardian\servidor\empresa.json C:\Guardian\servidor\datos\empresa.json
   ```

3. Copia ahí el certificado y su llave. Edita `datos\empresa.json` con los [datos de tu empresa](../README.md#servidorempresajson) y crea `datos\guardian.env` con la [configuración](#configuración). Abre el editor también como administrador:

   ```powershell
   notepad C:\Guardian\servidor\datos\guardian.env
   ```

4. Pruébalo a mano. Debe decir `Panel: https://guardian.miempresa.com`, o `https://*.miempresa.com` si el certificado es comodín. Ciérralo con Ctrl + C:

   ```powershell
   Set-Location C:\Guardian
   node servidor\servidor.js
   ```

5. Déjalo encendido siempre. Esta tarea arranca con el equipo, usa una cuenta sin privilegios y se reintenta cada minuto si falla:

   ```powershell
   $accion = New-ScheduledTaskAction -Execute (Get-Command node).Source -Argument 'servidor\servidor.js' -WorkingDirectory 'C:\Guardian'
   $cuenta = New-ScheduledTaskPrincipal -UserId 'LOCALSERVICE' -LogonType ServiceAccount
   $ajustes = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
   Register-ScheduledTask -TaskName 'Guardian' -Action $accion -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $cuenta -Settings $ajustes
   Start-ScheduledTask -TaskName 'Guardian'
   ```

6. Abre el puerto solo en la red de la empresa:

   ```powershell
   New-NetFirewallRule -DisplayName 'Guardian' -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow -Profile Domain,Private
   ```

### Linux

La versión de Node de tu distribución puede ser vieja. Compruébala con `node --version` y, si es menor a 22.13, instálala desde [nodejs.org](https://nodejs.org/en/download).

1. Crea la cuenta y descarga el proyecto:

   ```sh
   sudo useradd --system --home-dir /opt/guardian --shell /usr/sbin/nologin guardian
   sudo git clone https://github.com/Maicolfelix/guardian-phishing.git /opt/guardian
   sudo install -d -o guardian -g guardian -m 700 /opt/guardian/servidor/datos
   sudo install -o guardian -g guardian -m 600 /opt/guardian/servidor/empresa.json /opt/guardian/servidor/datos/empresa.json
   ```

2. Copia el certificado y su llave a `/opt/guardian/servidor/datos/`, a nombre de `guardian`. Edita ahí `empresa.json` con los [datos de tu empresa](../README.md#servidorempresajson) y crea `guardian.env` con la [configuración](#configuración).

3. Crea `/etc/systemd/system/guardian.service`. Si `command -v node` muestra otra ruta, cámbiala en `ExecStart`:

   ```ini
   [Unit]
   Description=Guardian contra phishing
   Wants=network-online.target
   After=network-online.target

   [Service]
   User=guardian
   WorkingDirectory=/opt/guardian
   ExecStart=/usr/bin/node servidor/servidor.js
   Restart=always
   RestartSec=5
   AmbientCapabilities=CAP_NET_BIND_SERVICE
   NoNewPrivileges=yes
   ProtectSystem=strict
   ProtectHome=yes
   PrivateTmp=yes
   ReadWritePaths=/opt/guardian/servidor/datos

   [Install]
   WantedBy=multi-user.target
   ```

4. Enciéndelo y mira que diga `Panel: https://guardian.miempresa.com`:

   ```sh
   sudo systemctl enable --now guardian
   sudo journalctl -u guardian -n 20
   ```

5. Abre el puerto solo para la red de la empresa. Con `ufw`, cambiando el rango por el tuyo:

   ```sh
   sudo ufw allow from 10.0.0.0/8 to any port 443 proto tcp
   ```

### Configuración

`servidor/datos/guardian.env`. Las rutas se cuentan desde la carpeta del proyecto y van con `/`, también en Windows:

```ini
# Dirección y puerto donde atiende
HOST=0.0.0.0
PUERTO=443
# Certificado y llave: usa los nombres de tus archivos
CERTIFICADO=servidor/datos/certificado.pem
LLAVE=servidor/datos/llave.pem
# Datos de tu empresa
EMPRESA=servidor/datos/empresa.json
```

| Variable | Si falta |
|---|---|
| `HOST` | `127.0.0.1`: solo se puede entrar desde el mismo equipo |
| `PUERTO` | `8787` |
| `CERTIFICADO`, `LLAVE` | Atiende con `http://`. Van siempre juntas |
| `EMPRESA` | `servidor/empresa.json` |
| `SIN_CONSULTAS=1` | Consulta en internet los dominios parecidos y su antigüedad |
| `DATOS` | `servidor/datos`. Esta no va en el archivo: ponla en el entorno |

**Si ya tienes un proxy con HTTPS**, como IIS, nginx o Caddy, úsalo adelante. Deja `HOST=127.0.0.1`, no pongas certificado aquí y dirige el proxy a `http://127.0.0.1:8787`.

## 5. Comprobarlo desde otro equipo

Hazlo desde un equipo distinto al servidor. Desde el mismo servidor no se nota si falta abrir el puerto.

| Prueba | Debe pasar |
|---|---|
| Abre `https://guardian.miempresa.com` | Sale «Crea la primera cuenta», sin ninguna advertencia del navegador |
| Crea tu cuenta con `clavePanel`, que está en `servidor/datos/secretos.json` | Entras al panel y sigues adentro al recargar |
| En **Usuarios**, invita a alguien y abre el enlace en otro equipo | Puede elegir su clave y entrar |
| Conecta la extensión, como dice el paso 6 | Dice «Conectado» |
| Abre la dirección desde un celular con datos móviles, sin VPN | **No** debe cargar |

Crea la primera cuenta apenas lo enciendas. Si algo no sale así, mira [Si algo falla](#8-si-algo-falla).

## 6. La extensión

**Para un piloto de 5 a 10 personas**, a mano en cada equipo:

1. Copia la carpeta `extension` al equipo, en un lugar donde no la borren.
2. En `edge://extensions` o `chrome://extensions`, activa el modo de desarrollador, elige **Cargar descomprimida** y selecciónala.
3. En la página que se abre, escribe `https://guardian.miempresa.com`, la `claveExtension` de `secretos.json` y el correo de la persona.

Antes de instalarla, cuéntales qué registra. Está en [Privacidad](../README.md#privacidad).

**Para toda la empresa**, publícala en la tienda e instálala por política (`ExtensionInstallForcelist`). Desde un servidor propio solo funciona en equipos Windows unidos a un dominio de Active Directory, tanto en [Edge](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-manage-extensions-webstore) como en [Chrome](https://support.google.com/chrome/a/answer/7532015?hl=en). La configuración también va por política, con los campos de `extension/politica.json`, y así nadie tiene que escribir nada.

## 7. Mantenerlo

**Certificado.** El servidor mira los archivos cada minuto y toma el nuevo sin reiniciarse, así que nadie pierde la sesión. Solo hay que reemplazarlos con el mismo nombre. Si la fecha se acerca y nadie lo renovó, avisa en el panel y en el chat, si conectaste uno. Tómalo en serio: con el certificado vencido, la extensión deja de recibir bloqueos y de enviar alertas.

**Copia de seguridad.** Apaga el servidor, copia `servidor/datos/` a otro equipo y vuelve a encenderlo. La copia lleva secretos: guárdala cifrada.

**Actualizar.** Haz una copia, apaga el servidor, reemplaza los archivos del proyecto sin tocar `servidor/datos/` y enciéndelo. En Linux basta `sudo git -C /opt/guardian pull`. Después copia la carpeta `extension` nueva a los equipos del piloto. Todos tendrán que entrar otra vez.

| | Windows | Linux |
|---|---|---|
| Apagar | `Stop-ScheduledTask -TaskName Guardian` | `sudo systemctl stop guardian` |
| Encender | `Start-ScheduledTask -TaskName Guardian` | `sudo systemctl start guardian` |

**Si ya lo usabas en un equipo**, copia su carpeta `servidor/datos/` antes de encender el servidor nuevo y se conserva todo. Luego, en **Simulacros**, cambia la dirección del servidor por la nueva, y en cada extensión la dirección del panel.

## 8. Si algo falla

En Windows, apaga la tarea y enciéndelo a mano como en el paso 4 para leer el mensaje. En Linux está en `sudo journalctl -u guardian`.

| Qué ves | Qué hacer |
|---|---|
| «La conexión no es privada» en el navegador | El equipo no confía en el certificado, está vencido o es para otro nombre. Si es de la autoridad interna, ese equipo debe confiar en ella |
| Funciona en unos equipos y en otros no | Suelen faltar los intermedios: agrégalos al final del archivo del certificado |
| La página no carga desde otro equipo, pero sí desde el servidor | Falta abrir el puerto, o `HOST` no es `0.0.0.0` |
| «Tu navegador no guardó la sesión» | Entraste con `http://`. Usa `https://` |
| «Otro programa ya usa el puerto 443» o «El sistema no deja usar el puerto 443» | Suele ser IIS u otro servidor web. Apágalo, pon Guardián detrás de él como proxy o usa otro `PUERTO`, por ejemplo `8443`, y agrégalo a la dirección |
| «La llave no es la de ese certificado» | Los archivos son de certificados distintos, o los intermedios van antes que el del servidor |
| «No es una llave en formato PEM sin contraseña» | Conviértela con `openssl pkcs12 … -nodes`, como en el paso 3 |
| «No se pudo leer el certificado» o «la llave» | Si termina en `ENOENT`, la ruta de `guardian.env` está mal. Si termina en `EACCES` o `EPERM`, a la cuenta del servidor le falta permiso: copia el archivo a `servidor/datos/`, sin moverlo |
| «ExperimentalWarning: SQLite is an experimental feature» | No es un error. Es un aviso de Node 22 y el panel funciona igual |
| La extensión dice «El panel no aceptó la clave» | Copia otra vez `claveExtension`, no `clavePanel` |

## Qué está probado

El HTTPS, la sesión, las invitaciones, la extensión y el cambio de certificado se probaron con Edge en un equipo Windows, entrando por nombre y con un certificado de prueba. En Linux pasan las pruebas automáticas, pero la guía no se ha seguido completa ahí. Tampoco en un servidor de empresa ni con un certificado de Let's Encrypt. Si la haces y algo no coincide, [cuéntalo aquí](https://github.com/Maicolfelix/guardian-phishing/issues).
