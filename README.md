# Sistema WebAR Basado en Image Tracking para Paseo Aranjuez (8th Wall)

Implementación funcional del Proyecto de Grado **"Sistema WebAR basado en Image Tracking para la promoción interactiva de los locales comerciales de Paseo Aranjuez"** (Nicolette Chalup, Carrera de Ingeniería de Sistemas, Universidad Católica Boliviana "San Pablo", Cochabamba – Bolivia).

La aplicación usa **React y Vite**, **Hono en Cloudflare Workers**, **Cloudflare D1** y el motor WebAR de **8th Wall**.

## Estructura

- `migrations/` define las tablas e índices de D1 para usuarios, locales, campañas, afiches, contenidos, sesiones y eventos.
- `src/server/d1.js` implementa el acceso a D1 mediante consultas parametrizadas y operaciones atómicas.
- `src/server/assets.mjs` guarda los archivos cargados en Durable Objects con SQLite y sirve rangos de video.
- `scripts/seed.mjs` carga los ejemplos en una base local vacía.
- `src/server/auth.js`: autenticación con scrypt y tokens HMAC; autorización por rol.
- `src/server/validation.js`: reglas y mensajes de validación del servidor para login, locales, campañas, archivos y parámetros.
- `src/server/permissions.js`: matriz única de permisos por rol (RBAC).
- `src/server/core-service.js`: reglas de campañas, validación de archivos, image targets, telemetría y los 7 indicadores operativos (Tabla 2.7).
- `src/server/worker.mjs` define las rutas públicas y administrativas, la API de telemetría y los límites de solicitudes.
- `client/src/validation.js`: validación de formularios en el cliente con avisos por campo.
- `client/src/permissions.js`: utilidades de interfaz que consumen los permisos devueltos por la API.
- `client/src/views/Assets.jsx`: carga de image targets y medios para Producción y Diseño.
- `client/src/views/Health.jsx`: diagnóstico operativo para Tecnología y Operaciones.
- `client/src/webar/capabilities.js`: detección de HTTPS, WebGL, WebAssembly SIMD, versión de iOS y navegador embebido.
- `client/src/webar/loadEngine.js`: carga reintentable del motor y del chunk de Image Tracking.
- `client/src/webar/WebARController.js`: ciclo de vida del motor, cámara trasera, contenido por target, video compatible con iOS y telemetría.
- `client/src/components/WebARModal.jsx`: experiencia AR, errores específicos y consulta alternativa sin cámara.
- `client/src/components/PublicExperience.jsx`: experiencia pública en `/ar/:campaignId` para enlaces y QR.
- `scripts/generate-image-targets.mjs`: genera afiches de alto contraste y los image targets (metadata JSON + luminancia 480×640 + miniatura 263×350).
- `tests/istqb-validation.test.js`: suite ISTQB (Sección 2.11) sobre una base de datos de prueba.

## Requisitos

- Node.js 24 y npm.
- Para probar en un teléfono: **HTTPS** y un navegador compatible.
- **iOS:** Safari 16.4 o superior (WKWebView 14.3+). **Android:** Chrome/Firefox/Samsung Internet/Edge actualizados.
- La cámara no funciona por `http://` en red local. Usa un túnel HTTPS (ngrok, Cloudflare Tunnel) o un certificado válido.

## Puesta en marcha

```bash
npm ci
npm run db:migrate
npm run db:seed
npm run dev
```

Abre [http://localhost:8787](http://localhost:8787). Wrangler sirve la interfaz compilada y la API con almacenamiento local. Al editar la interfaz, ejecuta `npm run build` para regenerar los archivos. Los afiches de ejemplo ya están en el repositorio. `npm run prepare-targets` permite regenerarlos.

Las variables de Vite se configuran en `.env`. Para el Worker local, usa `.dev.vars`. Ambos archivos tienen ejemplos en el repositorio.

### Credenciales de demostración

| Usuario | Contraseña | Rol |
|---|---|---|
| `marketing` | `marketing123` | Dirección de Marketing |
| `gerencia` | `gerencia123` | Gerencia |
| `produccion` | `produccion123` | Producción y Diseño |
| `tecnologia` | `tecnologia123` | Tecnología y Operaciones |
| `community` | `community123` | Community Manager |

Usa estas cuentas en local después de ejecutar el seed. `VITE_SHOW_DEMO_CREDENTIALS=true` habilita los botones de acceso rápido. `AUTH_DISABLED=true` en `.dev.vars` habilita el acceso con rol Gerencia desde el host local.

### Funcionalidades por rol

| Rol | Funcionalidades principales |
|---|---|
| Dirección de Marketing | Crear y editar campañas y locales; editar contenido y textos de las campañas; ver campañas, reportes y afiches. |
| Gerencia | Acceso completo: crear y editar campañas, locales y contenidos; generar afiches e image targets, subir medios, ver todas las versiones, reportes y estado del sistema; aprobar, publicar y archivar. |
| Producción y Diseño | Generar image targets y subir medios AR; ver campañas, afiches y reportes. |
| Community Manager | Solo lectura de campañas, locales y reportes; probar la experiencia AR. |
| Tecnología y Operaciones | Programar tarjetas NFC; ver reportes, todas las versiones y el estado del sistema; probar la experiencia AR. |

Los botones y formularios se ocultan según el rol, pero la autoridad real se verifica en cada endpoint del servidor. Todas las campañas nuevas deben tener `fecha_inicio` igual o posterior a hoy en la zona horaria de Cochabamba (`America/La_Paz`). La fecha final se considera vigente durante todo ese día. El servidor y el cliente muestran avisos explícitos para fechas pasadas, fin anterior al inicio, campos obligatorios, URLs CTA, WhatsApp y archivos inválidos. Una campaña puede asociar varios afiches; el portal permite asignar un contenido distinto a cada afiche o compartir el mismo contenido.

### Programar una tarjeta NFC

Tecnología y Operaciones o Gerencia pueden abrir **Programar tarjeta NFC**, elegir la campaña y grabar su enlace `/ar/{campaignId}` en una etiqueta NFC NDEF regrabable. La escritura se realiza desde Chrome en Android con NFC activado y requiere HTTPS público; en el lector del visitante, basta acercar un teléfono compatible para abrir la experiencia AR. Una campaña en preparación puede programarse, pero solo abrirá la experiencia cuando esté publicada y vigente.

### Probar desde el celular

Usa la URL HTTPS de producción o prueba con un túnel HTTPS hacia `http://localhost:8787`. Configura una URL pública apropiada en el entorno de compilación y en el Worker cuando necesites generar enlaces imprimibles desde otro dominio.

## Experiencia pública y QR

- Cada campaña tiene una URL pública: `/ar/<campaignId>` (también se acepta `/?campaign=<campaignId>`).
- El QR se genera en `GET /api/v1/public/campaigns/<campaignId>/qr?size=512` y se puede descargar desde el modal del afiche.
- Los reportes aceptan fechas inicial y final inclusivas (`from` y `to`) en la zona horaria de Cochabamba; la pantalla también permite filtrar y exportar ese período.
- Configura `PUBLIC_BASE_URL` con la URL HTTPS pública para que los QR impresos apunten al dominio correcto.

## Producción en Cloudflare

El Worker `armodels-production` sirve [armodels.dsmerch.com](https://armodels.dsmerch.com). `wrangler.jsonc` asocia el Worker a todas las rutas del subdominio. El registro DNS proxificado usa una dirección reservada para servir el sitio desde Cloudflare y una regla del subdominio redirige HTTP a HTTPS.

D1 conserva los datos relacionales. Workers Static Assets entrega la interfaz y los Durable Objects con SQLite almacenan los afiches y medios. Las cargas nuevas generan el QR, la miniatura, el recorte y la luminancia en el navegador, con la geometría de 8th Wall. Los archivos migrados conservan sus bytes y URLs.

GitHub Actions ejecuta las pruebas y compila cada pull request. En `main`, aplica las migraciones pendientes de D1, despliega y comprueba el endpoint de salud. Usa el secreto de repositorio `CLOUDFLARE_API_TOKEN` y el secreto `AUTH_SECRET` del Worker. Conserva el valor de `AUTH_SECRET` durante los despliegues para mantener la validez de las sesiones emitidas.

```bash
npm ci
npm test
npm run build
npm run db:deploy
npm run deploy
```

El plan Free aplica cuotas diarias a Workers, D1 y Durable Objects. [Workers](https://developers.cloudflare.com/workers/platform/limits/), [D1](https://developers.cloudflare.com/d1/platform/limits/), [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/).

### Copia de la instalación anterior

La base de NarcServ está en `/var/lib/armodels/production.db`. Crea una copia consistente con la API de backup de SQLite y transfiere también los directorios `/var/lib/armodels/media` y `/var/lib/armodels/image-targets`. Conserva el respaldo fuera de Git.

1. Aplica las migraciones a la base D1 de destino.
2. Genera el SQL de datos con `python scripts/export-legacy-d1.py <respaldo.db> <datos.sql>` y cárgalo con `npx wrangler d1 execute DB --remote --file <datos.sql>`. El modo `--verify` compara el respaldo con una exportación D1 de las siete tablas de aplicación.
3. Activa temporalmente `IMPORT_SECRET` en el Worker de destino. Define el mismo valor en el entorno de `node scripts/import-legacy-assets.mjs <directorio-del-respaldo> <URL-del-Worker>`. El script comprueba los bytes después de cada carga. Retira el secreto del Worker al terminar.
4. Comprueba las rutas públicas, los rangos de video y los recursos de las campañas antes de asociar el dominio al Worker.

## 8th Wall

- Sin `VITE_8THWALL_APP_KEY`, se usa el motor open-source `@8thwall/engine@0.1.0` desde CDN o desde `VITE_XR_ENGINE_SRC`.
- La versión open-source es **pre-release**: fija la versión y repite las pruebas al actualizarla.
- Para mayor estabilidad en el mall, puedes self-hostear los artefactos del motor y apuntar `VITE_XR_ENGINE_SRC` a tu propia URL.
- La ruta antigua `apps.8thwall.com/xrweb?appKey=...` es legacy; verifica la licencia y disponibilidad antes de usarla.
- Image Targets no requiere SLAM. No se cargan modelos 3D ni reconocimiento facial.

## Pruebas

```bash
npm test
npm run build
```

La suite `tests/istqb-validation.test.js` usa D1 local mediante Miniflare con las migraciones de producción y sus 33 casos cubren reglas de publicación, RBAC, fechas inclusivas de Bolivia, asociación de QR, varios afiches y contenidos, validación de archivos, deduplicación, intervalos de seguimiento, versionado, compatibilidad con Android 10+, configuración HTTPS y reportes por período.

## Limitaciones documentadas

- La compatibilidad se verifica en dispositivos concretos; no se garantiza un funcionamiento idéntico en todos los equipos.
- Los reportes describen actividad registrada; no miden atención, visitas al local ni ventas.
- Las pruebas de aceptación se realizan con campañas ficticias y un grupo reducido de usuarios.
- Si el afiche impreso cambia de diseño, se debe generar y probar un nuevo image target.
