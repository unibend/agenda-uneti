# UNETI Tracker V2.0.0

**UNETI Tracker** es un asistente académico diseñado para estudiantes de la UNETI que centraliza en un solo lugar las fechas de entrega, requisitos de proyectos, anuncios de clases y calificaciones dispersos entre grupos de Telegram, aulas virtuales de Moodle, notas de voz y documentos PDF.

En lugar de revisar cientos de mensajes, audios largos y guías sueltas antes de cada evaluación, la plataforma organiza automáticamente tus materias, detecta fechas límite y contradicciones entre profesores o Moodle, transcribe notas de voz, resume PDFs y te permite hacer preguntas directas sobre todo tu material académico usando inteligencia artificial con tu propia clave gratuita o de pago.

### Qué puedes hacer en la plataforma

- **Ver todas tus entregas en un solo cronograma:** Consulta fechas límite, ponderaciones, canales de entrega y marca cada actividad como pendiente, entregada o por aclarar.
- **Importar chats de Telegram fácilmente:** Sube exportaciones oficiales de Telegram Desktop (`result.json`) o descargas hechas con herramientas MTProto/Telethon (`messages.json`), ya sea archivo por archivo o arrastrando carpetas completas con subcarpetas.
- **Conectar tu cuenta de UNETI Moodle:** Sincroniza cursos, eventos próximos y calificaciones directamente desde el campus virtual y detecta cambios recientes automáticamente.
- **Transcribir audios y analizar PDFs:** Convierte notas de voz de clases en texto estructurado y extrae fechas y requisitos desde planes de evaluación o guías en PDF.
- **Consultar tu material con IA:** Pregunta dudas concretas (por ejemplo, reglas de equipos o formato de entrega) y obtén respuestas basadas exclusivamente en tus chats, audios, PDFs y datos de Moodle.
- **Generar un reporte ejecutivo unificado:** Consolida todas las fuentes en un resumen general por materia con alertas de conflictos o archivos faltantes.
- **Usar en web o como app instalable (PWA):** Funciona en computadora y teléfono con modo oscuro por defecto, interruptor de modo claro, caché local offline y sincronización en la nube por usuario.

---

## Instrucciones de uso

### 1. Usar la aplicación desplegada en Render

Si accedes a una instancia ya desplegada en Render (por ejemplo, `https://tu-servicio.onrender.com`):

1. **Despierta o verifica el servidor (si es necesario):** En la pantalla inicial, el botón **Estado del servidor** permite comprobar si el servidor en Render y la base de datos están activos. En el plan gratuito de Render el servidor entra en reposo tras unos minutos sin tráfico y tarda unos 30–50 segundos en despertar al recibir la primera petición.
2. **Inicia sesión o crea tu cuenta:** Puedes entrar con **Google** o con **correo y contraseña**. Si creas primero una cuenta con Google y luego otra con el mismo correo y contraseña (o viceversa), podrás vincular ambos métodos desde **Configuración** para acceder al mismo espacio académico con cualquiera de los dos.
3. **Configura tu clave de IA (paso obligatorio para análisis con IA):**
   - Ve a **Configuración → Conexiones y Datos**.
   - Pega tu clave gratuita de **Google AI Studio (Gemini)**, o configura un proveedor **OpenAI-compatible** (y opcionalmente **Groq** para transcripción de audio).
   - Tus claves se guardan cifradas en el servidor y nunca se exponen completas en pantalla.
4. **Conecta Moodle (opcional):** En **Configuración**, ingresa tus credenciales de UNETI Moodle para sincronizar automáticamente tus materias, calendario y notas.
5. **Carga tus fuentes académicas:**
   - **Analizar Otro Chat:** Arrastra y suelta uno o varios archivos `.json` o carpetas completas exportadas desde Telegram (Desktop o Telethon). Si una carpeta contiene archivos auxiliares que no son chats (como encuestas en `polls/*.json`), la app los marcará para que decidas si deseas omitirlos o volver a subir. Tras el análisis, revisa la cola, confirma a qué materia pertenece cada chat y guarda el lote.
   - **Transcripción de Audios / Documentos PDF:** Sube notas de voz o guías PDF para extraer resúmenes, puntos clave y fechas límite.
6. **Consolida tu panel:** Cuando agregues o reemplaces fuentes, pulsa **Regenerar Reporte** para actualizar el cronograma de **Entregas y Fechas**, **Requisitos por Materia** y el **Reporte Ejecutivo**.
7. **Respalda tus datos:** Desde **Configuración** puedes exportar todo tu espacio académico (chats, audios, PDFs, conversaciones y progreso) en un archivo `.zip` o restaurarlo cuando quieras.

---

### 2. Desplegar tu propia instancia en Render

#### Requisitos previos
- Una cuenta en **GitHub** con este repositorio.
- Un clúster en **MongoDB Atlas** (el nivel gratuito M0 es suficiente).
- Un proyecto en **Firebase** con **Authentication** habilitado.
- Una cuenta en **Render**.

#### Paso A: Configurar MongoDB Atlas
1. Crea un clúster gratuito M0 en [MongoDB Atlas](https://www.mongodb.com/atlas).
2. En **Database Access**, crea un usuario con permisos de lectura y escritura (`readWriteAnyDatabase` o sobre la base `uneti_tracker_v2`).
3. En **Network Access**, agrega la regla `0.0.0.0/0` (o las IPs salientes de Render) para permitir la conexión desde la nube.
4. Copia tu cadena de conexión SRV (`MONGODB_URI`), por ejemplo:
   `mongodb+srv://usuario:clave@cluster.mongodb.net/?retryWrites=true&w=majority`

#### Paso B: Configurar Firebase Authentication
1. Crea un proyecto en [Firebase Console](https://console.firebase.google.com/).
2. Ve a **Authentication → Sign-in method** y habilita **Google** y **Correo electrónico/contraseña**.
3. Ve a **Authentication → Settings → Authorized domains** y agrega tu dominio de Render (por ejemplo, `tu-app.onrender.com`) además de `localhost`.
4. Registra una aplicación web en Firebase y guarda las credenciales (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`).

#### Paso C: Desplegar en Render
El repositorio incluye un archivo `render.yaml` listo para usarse:

1. En el panel de Render, selecciona **New → Blueprint** y conecta tu repositorio de GitHub (o crea un **Web Service** manual).
2. Verifica los comandos de compilación y arranque:
   - **Build Command:** `npm ci && npm run build`
   - **Start Command:** `npm run start:prod`
   - **Health Check Path:** `/api/health`
3. Configura las variables de entorno en Render:
   - `MONGODB_URI`: Tu cadena de conexión de MongoDB Atlas.
   - `MONGODB_DB_NAME`: `uneti_tracker_v2` (o el nombre que prefieras).
   - `APP_URL`: La URL pública de tu servicio (ejemplo: `https://uneti-tracker-v2.onrender.com`).
   - `ENCRYPTION_SECRET`: Clave de 32 bytes para cifrado AES-256-GCM (`render.yaml` la genera automáticamente; si creas el servicio manual, genera una con `openssl rand -hex 32`).
   - `FIREBASE_PROJECT_ID` y las variables `FIREBASE_*` / `VITE_FIREBASE_*` de tu proyecto Firebase.
   - *(Opcional)* `ALLOW_HOST_GEMINI_FALLBACK=false` (mantener en `false` para que cada usuario use su propia clave).

---

### 3. Autoalojamiento local (Self-Hosting)

#### Requisitos previos
- **Node.js 22+** y `npm`
- **MongoDB** (MongoDB Community local, contenedor Docker `mongo:7`, o MongoDB Atlas)
- Un proyecto de **Firebase** con Google y Correo/Contraseña activos (`localhost` autorizado)

#### Instalación y ejecución paso a paso

1. **Clona el repositorio e instala dependencias:**
   ```bash
   npm install
   ```

2. **Crea el archivo de variables de entorno:**
   ```bash
   cp .env.example .env
   ```

3. **Genera una clave secreta de cifrado de 32 bytes:**
   ```bash
   openssl rand -hex 32
   ```

4. **Edita `.env`** completando al menos `MONGODB_URI`, `ENCRYPTION_SECRET`, `FIREBASE_PROJECT_ID` y las credenciales web de Firebase (`FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID` y sus equivalentes `VITE_FIREBASE_*`).

5. **Inicia el servidor:**
   - **Modo desarrollo** (Express + Vite en el puerto `3000`):
     ```bash
     npm run dev
     ```
   - **Modo producción:**
     ```bash
     npm run build
     npm run start:prod
     ```

6. Abre `http://localhost:3000` en tu navegador.

*(Nota opcional con Docker para levantar MongoDB local rápidamente)*:
```bash
docker run -d --name uneti-mongo -p 27017:27017 -v uneti_mongo_data:/data/db mongo:7
```
Y usa `MONGODB_URI=mongodb://127.0.0.1:27017` en tu `.env`.

---

## Documentación técnica

### Arquitectura general

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4 (tema oscuro por defecto con `@custom-variant dark` y selector a tema claro) y soporte PWA instalable mediante `vite-plugin-pwa` (Workbox). Mantiene caché local por usuario en IndexedDB/localStorage para lectura offline.
- **Backend:** Express sobre Node.js + TypeScript (`server.ts`, compilado con `esbuild` a `dist-server/server.mjs` en producción). Sirve tanto la API REST bajo `/api/*` como los estáticos generados por Vite desde `dist/`.
- **Autenticación:** Firebase Authentication en cliente con verificación criptográfica de ID Tokens en servidor usando `jose` contra las claves públicas JWKS de Google (`requireFirebaseAuth`). Soporta vinculación de cuentas entre Google y Email/Contraseña sobre el mismo `uid`.
- **Seguridad de secretos:** Todas las claves de IA (`gemini`, `openAi`, `groq`) y el token de Moodle se cifran en servidor con **AES-256-GCM** (`ENCRYPTION_SECRET`) antes de persistirse en MongoDB y solo se devuelven enmascaradas al cliente. Las URLs de proveedores OpenAI-compatible pasan por validación anti-SSRF (`assertSafeOutboundUrl`) antes de emitir peticiones salientes.
- **Normalización de chats Telegram:** Módulo compartido cliente/servidor que detecta automáticamente exportaciones de Telegram Desktop (`{ name, messages }`) y arreglos MTProto/Telethon (`[ { _: "Message" | "MessageService" } ]`), reordena cronológicamente (`fecha` + `id`), limpia caracteres invisibles en títulos de temas/foros y preserva encuestas (`MessageMediaPoll`), adjuntos (`attachment_path`), notas de voz y eventos de servicio.

---

### Base de datos MongoDB y GridFS

La conexión se gestiona mediante el driver oficial `mongodb` con creación automática de índices al arrancar el servidor (`ensureIndexes` en `src/server/db/mongo.ts`). Por defecto utiliza la base de datos `uneti_tracker_v2` (configurable con `MONGODB_DB_NAME`).

Todos los datos están **aislados por usuario** mediante el campo `userId` (correspondiente al `uid` verificado de Firebase):

| Colección / Bucket | Índices únicos / principales | Propósito |
| :--- | :--- | :--- |
| `user_configs` | `{ userId: 1 }` (único) | Proveedor de IA/STT elegido, modelos, claves cifradas con AES-256-GCM, configuración Moodle y preferencias de interfaz. |
| `chats` | `{ userId: 1, id: 1 }` (único) | Historiales de Telegram normalizados (`formattedCorpus`), metadatos (`dateRange`, `messageCount`, `voiceRefsCount`) y análisis estructurado por materia. |
| `audios` | `{ userId: 1, id: 1 }` (único) | Metadatos de notas de voz, transcripción literal, resumen verificado, puntos clave y referencia `gridFsFileId`. |
| `pdfs` | `{ userId: 1, id: 1 }` (único) | Metadatos de documentos PDF, texto extraído, resumen, fechas/requisitos detectados y referencia `gridFsFileId`. |
| `threads` | `{ userId: 1, id: 1 }` (único), `{ userId: 1, updatedAt: -1 }` | Hilos de conversación de la vista *Preguntar al Corpus* con citas a mensajes fuente. |
| `reports` | `{ userId: 1 }` (único) | Último `AcademicReportState` consolidado y bandera `pendingRegeneration`. |
| `completion_maps` | `{ userId: 1 }` (único) | Mapa de estado por entrega (`pending`, `submitted`, `clarification`). |
| `moodle_snapshots` | `{ userId: 1 }` (único) | Última instantánea sincronizada desde UNETI Moodle (cursos, calificaciones, eventos próximos y volcados de API). |
| `moodle_changes` | `{ userId: 1, detectedAt: -1 }` | Registro histórico de cambios detectados entre sincronizaciones de Moodle. |
| `media.files` / `media.chunks` | `{ "metadata.userId": 1 }` | Bucket **GridFS** (`media`) para almacenar archivos binarios reales de PDFs y audios. Se sirven mediante tokens HMAC temporales firmados para reproducción/descarga segura (`GET /api/media/:fileId` con soporte `Range`). |

> **Nota de disponibilidad:** Si `MONGODB_URI` no está configurado o MongoDB pierde conexión temporalmente, `GET /api/health` reporta `dbConnected: false` y los endpoints de escritura devuelven HTTP `503`, mientras el frontend conserva la lectura desde caché local.

---

### Variables de entorno

Definidas en `.env.example`:

| Variable | Requerida | Descripción |
| :--- | :--- | :--- |
| `PORT` | Opcional | Puerto HTTP del servidor (`3000` en local; Render asigna `PORT` automáticamente). |
| `APP_URL` | Recomendada | URL pública del despliegue en producción (usada para CORS). |
| `MONGODB_URI` | Sí (para persistencia) | URI de MongoDB Atlas o servidor local (`mongodb://127.0.0.1:27017`). |
| `MONGODB_DB_NAME` | Opcional | Nombre de la base de datos (por defecto: `uneti_tracker_v2`). |
| `ENCRYPTION_SECRET` | Sí (en producción) | Secreto de 32 bytes (hex o base64) para cifrado AES-256-GCM. |
| `FIREBASE_PROJECT_ID` | Sí | ID del proyecto Firebase para validar tokens JWT de usuario en el backend. |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`, `FIREBASE_MEASUREMENT_ID` | Sí (respaldo en ejecución) | Configuración pública del SDK Web de Firebase servida por `/api/public-config` si no se inyectaron variables `VITE_*` en tiempo de build. |
| `VITE_FIREBASE_*` | Opcional | Equivalentes en tiempo de compilación de Vite para el cliente. |
| `ALLOW_HOST_GEMINI_FALLBACK` | Opcional | Si es `true` junto con `GEMINI_API_KEY`, permite usar una clave compartida del servidor cuando el usuario no ha guardado la suya (por defecto `false`). |
| `GEMINI_API_KEY` | Opcional | Clave de respaldo del servidor si `ALLOW_HOST_GEMINI_FALLBACK=true`. |

---

### Endpoints principales de la API

Todos los endpoints privados requieren cabecera `Authorization: Bearer <Firebase_ID_Token>`.

- **Sistema y configuración pública:**
  - `GET /api/health` — Estado del servidor, conexión a MongoDB, Firebase, cifrado y fallback de IA.
  - `GET /api/public-config` — Configuración pública del SDK Web de Firebase.
- **Espacio de usuario y ajustes:**
  - `GET /api/workspace` — Hidratación completa del espacio del usuario autenticado.
  - `PUT /api/settings/preferences` — Actualiza preferencias de interfaz.
  - `PUT /api/settings/ai` — Guarda o elimina claves de Gemini, OpenAI-compatible y Groq (cifradas).
  - `DELETE /api/account/data` — Elimina todos los documentos y archivos GridFS del usuario.
- **Moodle UNETI:**
  - `GET /api/moodle/status` · `POST /api/moodle/connect` · `POST /api/moodle/sync` · `DELETE /api/moodle/disconnect`
- **Datos académicos y medios:**
  - `POST /api/data/chats` · `DELETE /api/data/chats/:id`
  - `POST /api/data/audios` · `DELETE /api/data/audios/:id`
  - `POST /api/data/pdfs` · `DELETE /api/data/pdfs/:id`
  - `PUT /api/data/completion`
  - `PUT /api/data/threads` · `DELETE /api/data/threads/:id`
  - `GET /api/media/:fileId` — Streaming autenticado de PDF/audio desde GridFS.
- **Respaldos ZIP:**
  - `GET /api/backup/export` · `POST /api/backup/import` (`replace` o `merge`).
- **Procesamiento e inteligencia con IA:**
  - `POST /api/analyze-export` — Normaliza y analiza una exportación de chat de Telegram.
  - `POST /api/transcribe` — Transcribe y resume un audio.
  - `POST /api/analyze-pdf` — Analiza texto o binario PDF y extrae fechas y requisitos.
  - `POST /api/ask-corpus` — Responde preguntas fundamentadas sobre todas las fuentes del usuario.
  - `POST /api/regenerate-report` — Regenera el reporte consolidado cruzando chats, audios, PDFs y Moodle.

---

### Scripts disponibles (`package.json`)

| Comando | Descripción |
| :--- | :--- |
| `npm run dev` | Inicia el servidor de desarrollo Express + Vite en el puerto `3000`. |
| `npm run build` | Compila el frontend con Vite (`dist/`) y empaqueta `server.ts` (`dist-server/server.mjs`). |
| `npm run start:prod` | Ejecuta la aplicación compilada en modo producción (`NODE_ENV=production`). |
| `npm run lint` | Ejecuta verificación de tipos TypeScript (`tsc --noEmit`). |
| `npm run clean` | Elimina los artefactos compilados (`dist/`, `dist-server/`). |
