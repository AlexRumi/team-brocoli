# Team Brócoli 🥦

App web para registrar los entrenamientos del grupo y competir en asistencia al gimnasio.
La constancia se demuestra. Las excusas se registran.

- **Bienvenida (la del QR):** `bienvenida.html` — normas, cómo instalar la app y acceso.
- **App:** `index.html`
- **Ajustes:** `config.js` (claves de Supabase, jugadores, fechas de la temporada).

Se publica con GitHub Pages desde la rama `main`. Los datos viven en Supabase; el Service Worker (`sw.js`) solo guarda los archivos de la app, nunca los datos.
