# Sistema WebAR Basado en Image Tracking para Paseo Aranjuez (8th Wall)

Implementación funcional del Proyecto de Grado **"Sistema WebAR basado en Image Tracking para la promoción interactiva de los locales comerciales de Paseo Aranjuez"** (Nicolette Chalup, Carrera de Ingeniería de Sistemas, Universidad Católica Boliviana "San Pablo", Cochabamba – Bolivia).

Stack: **React + Vite** (frontend), **Express** (backend REST), **Prisma + SQLite con migraciones** (persistencia) y **8th Wall** (motor WebAR open-source de Image Tracking).

## Estructura

- `prisma/schema.prisma`: modelo de datos (7 entidades de la Tabla 2.5) con usuarios administrativos autenticados, locales, campañas versionadas, imágenes objetivo versionadas, contenidos, sesiones y eventos deduplicados.
- `prisma/migrations/`: migraciones SQL generadas por Prisma Migrate.
- `prisma/seed.js`: datos iniciales (usuarios con contraseña, locales, campañas versionadas, objetivos y contenidos).
- `src/server/auth.js`: autenticación con scrypt y tokens HMAC; autorización por rol.
- `src/server/validation.js`: reglas y mensajes de validación del servidor para login, locales, campañas, archivos y parámetros.
- `src/server/permissions.js`: matriz única de permisos por rol (RBAC).
- `src/server/core-service.js`: reglas de campañas, validación de archivos, image targets, telemetría y los 7 indicadores operativos (Tabla 2.7).
- `src/server/app.js`: API REST (pública, autenticación, administración y telemetría), QR público, rate limiting y cabeceras de seguridad.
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

- Node.js ≥ 18 (probado con Node 22).
- Para probar en un teléfono: **HTTPS** y un navegador compatible.
- **iOS:** Safari 16.4 o superior (WKWebView 14.3+). **Android:** Chrome/Firefox/Samsung Internet/Edge actualizados.
- La cámara no funciona por `http://` en red local. Usa un túnel HTTPS (ngrok, Cloudflare Tunnel) o un certificado válido.

## Puesta en marcha

```bash
npm install
npm run db:migrate
npm run db:seed
npm run prepare-targets
npm run dev
```

Abre http://localhost:5173. El frontend de desarrollo proxifica `/api`, `/image-targets` y `/media` al backend en `:3000`.

Si esos puertos ya están ocupados por otro proceso, `npm run dev` elige automáticamente el siguiente puerto libre para la API y para Vite; la URL exacta se muestra en la consola. Puedes fijarlos con `API_PORT` y `WEB_PORT`.

### Credenciales de demostración

| Usuario | Contraseña | Rol |
|---|---|---|
| `marketing` | `marketing123` | Dirección de Marketing |
| `gerencia` | `gerencia123` | Gerencia |
| `produccion` | `produccion123` | Producción y Diseño |
| `tecnologia` | `tecnologia123` | Tecnología y Operaciones |
| `community` | `community123` | Community Manager |

Cambia estas contraseñas y `AUTH_SECRET` antes de cualquier uso real. Para una demostración sin login, define `AUTH_DISABLED=true` en el servidor (usa el rol Gerencia, con acceso a todas las funcionalidades).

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

La cámara exige un contexto seguro. Opciones recomendadas:

1. Túnel HTTPS: `ngrok http 5173` o `cloudflared tunnel --url http://localhost:5173`. Abre la URL HTTPS del túnel.
2. Producción local: `npm run build` y `npm start`, detrás de un proxy HTTPS.

No uses `http://<IP-LAN>:5173` para la experiencia AR: el navegador bloqueará la cámara.

## Experiencia pública y QR

- Cada campaña tiene una URL pública: `/ar/<campaignId>` (también se acepta `/?campaign=<campaignId>`).
- El QR se genera en `GET /api/v1/public/campaigns/<campaignId>/qr?size=512` y se puede descargar desde el modal del afiche.
- Los reportes aceptan fechas inicial y final inclusivas (`from` y `to`) en la zona horaria de Cochabamba; la pantalla también permite filtrar y exportar ese período.
- Configura `PUBLIC_BASE_URL` con la URL HTTPS pública para que los QR impresos apunten al dominio correcto.

## Producción

```bash
npm run build
NODE_ENV=production npm start
```

Define al menos:

```dotenv
DATABASE_URL="file:./dev.db"
PORT=3000
NODE_ENV=production
PUBLIC_BASE_URL="https://tu-dominio.example"
AUTH_SECRET="un-secreto-largo-y-aleatorio"
CORS_ORIGINS="https://tu-dominio.example"
```

En producción, `AUTH_SECRET` debe tener al menos 32 caracteres y `AUTH_DISABLED` debe permanecer en `false`; el servidor se negará a arrancar si no se cumplen esas condiciones. Si `CORS_ORIGINS` queda vacío, las solicitudes de mismo origen siguen funcionando y no se habilita acceso CORS desde otros sitios.

Express sirve la API, los estáticos y la SPA. Para HTTPS se recomienda un proxy inverso (Caddy, Nginx o un túnel) delante del puerto 3000.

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

La suite `tests/istqb-validation.test.js` usa una base SQLite de prueba con migraciones y sus 33 casos cubren reglas de publicación, RBAC, fechas inclusivas de Bolivia, asociación de QR, varios afiches y contenidos, validación de archivos, deduplicación, intervalos de seguimiento, versionado, compatibilidad con Android 10+, configuración HTTPS y reportes por período.

## Limitaciones documentadas

- La compatibilidad se verifica en dispositivos concretos; no se garantiza un funcionamiento idéntico en todos los equipos.
- Los reportes describen actividad registrada; no miden atención, visitas al local ni ventas.
- Las pruebas de aceptación se realizan con campañas ficticias y un grupo reducido de usuarios.
- Si el afiche impreso cambia de diseño, se debe generar y probar un nuevo image target.
