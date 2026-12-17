# Puesta en marcha

Tiempo aproximado: **45 minutos**, más lo que tarde informática con el correo (paso 3).

Al terminar, el departamento tendrá una dirección del tipo `https://<tu-usuario>.github.io/gsm-agenda-aerea/`. Para entrar, cada compañero escribe su correo @gsmsa.es y el código que recibe.

---

## 1. Base de datos (Supabase)

1. En [supabase.com](https://supabase.com), crea un proyecto:
   - **Nombre:** `gsm-agenda-aerea`.
   - **Región:** *Central EU (Frankfurt)*, para que los datos se queden en la UE.
   - **Contraseña de la base de datos:** guárdala en un gestor de contraseñas. La app no la usa.
2. Abre **SQL Editor** → *New query*.
3. **Antes de ejecutar nada**, decide quién será el primer administrador. Lo más seguro es fijarlo tú: ejecuta primero la migración y después este `update`, **antes de que nadie entre**:

   ```sql
   update public.app_settings set bootstrap_admin_email = 'tu.correo@gsmsa.es';
   ```

   Si no fijas el correo, el **primer usuario que entre** será admin.
4. Pega el contenido de `supabase/migrations/20261217090000_agenda_aerea.sql` y pulsa **Run**. Tiene que terminar sin errores.
5. Ve a **Database → Security Advisor** y comprueba que no hay avisos de tablas sin RLS.

## 2. Acceso con contraseña (sin enviar correos)

La agenda usa **correo @gsmsa.es + contraseña** y **aprobación del administrador**. No necesita servidor de correo.

1. Aplica también `supabase/migrations/20261217110000_acceso_contrasena.sql` (las cuentas nuevas entran sin acceso hasta que un admin las aprueba).
2. Despliega la función Edge `supabase/functions/cuentas` con **verify_jwt desactivado** (la función comprueba ella misma quién llama):
   ```bash
   supabase functions deploy cuentas --no-verify-jwt --project-ref <ref>
   ```
   Usa la clave secreta que Supabase le da automáticamente (`SUPABASE_SECRET_KEYS`). **No pongas ninguna clave secreta en el repositorio.**
3. Si publicas la web en otra dirección, añádela a `ORIGINS` en la función.
4. La primera cuenta que se crea es la del administrador y entra directamente.

## 3. Opcional: acceso por código de correo

Solo si informática da un servidor SMTP (Microsoft 365 o un proveedor transaccional):
- **Authentication → Emails → SMTP Settings:** los datos del servidor.
- **Templates** «Magic Link» y «Confirm signup» con `{{ .Token }}` (código, no enlace).
- **URL Configuration:** Site URL = la dirección de la agenda.
- En `config.js`, `accessMode: "code"`.

## 4. Configurar la web

1. En Supabase, abre **Project Settings → API Keys** y copia:
   - la **Project URL**, del tipo `https://abcd….supabase.co`;
   - la clave **Publishable**, del tipo `sb_publishable_…`.
2. Ponlas en `config.js`:

   ```js
   supabaseUrl: "https://abcd….supabase.co",
   supabaseKey: "sb_publishable_…",
   ```

   **Nunca pongas** la clave *secret* ni la *service_role*.

## 5. Publicar en GitHub Pages

1. En GitHub, crea un repositorio **público** llamado `gsm-agenda-aerea`, sin README.
2. Sube el contenido de esta carpeta, incluida la carpeta oculta `.github`:

   ```bash
   cd gsm-agenda-aerea
   git init -b main
   git add .
   git commit -m "Agenda aérea GSM"
   git remote add origin https://github.com/<tu-usuario>/gsm-agenda-aerea.git
   git push -u origin main
   ```

   Si no usas `git`, también vale GitHub Desktop.
3. En el repositorio, ve a **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. En **Actions** verás «Probar y publicar la agenda»: primero pasa los tests y luego publica. La dirección aparece en **Settings → Pages**.
5. Vuelve a Supabase y comprueba que **Site URL** (paso 2) es exactamente esa dirección.

Cada vez que cambies algo en `main`, los tests se repiten y la web se vuelve a publicar sola.

## 6. Primer uso

1. Crea tú la primera cuenta («¿Primera vez? Crea tu cuenta»): serás **admin**.
2. Escribe tu nombre si te lo pide.
3. **Carga los datos:** **Tabla → Importar CSV**, con el CSV de la agenda anterior (revisado contra SOLPORT).
   - Columnas admitidas: `expediente;tipo;cia;awb;origen;destino;salida;hora_salida;llegada;hora_llegada;pendiente;vuelos;bultos;kg;estado;cliente;responsable;notas`.
   - Puede faltar cualquiera salvo `expediente` y `salida`.
4. **Equipo → Invitar a un compañero:** copia el enlace (abre directamente «Crea tu cuenta») y compártelo.
   - Cada cuenta nueva aparece arriba en **Equipo** con el botón **Dar acceso**, y en la pestaña sale un aviso rojo con el número de pendientes.
   - Al aprobarlas entran como **operador** (pueden editar), o como **lector** si lo cambias en «Los nuevos registros entran como».
5. **Opcional:** añade la dirección como **pestaña «Sitio web»** en el canal de Teams del departamento.

## 7. Mantenimiento

- **Plan gratuito de Supabase:** el proyecto **se pausa si pasa 7 días sin actividad**. Con uso diario no pasa; si ocurre, se reactiva desde el panel. El plan **Pro** (de pago) evita la pausa e incluye copias descargables.
- **Copia de seguridad:** en el plan gratuito, las copias de Supabase no se pueden descargar. Una vez por semana, **Exportar CSV** y guárdalo en la carpeta de GSM (nunca en el repositorio).
- **Traspasar la administración:** en **Equipo**, nombra admin a otra persona y después cambia tu rol. La base de datos impide quedarse sin ningún admin.
- **Baja de un compañero:** desmarca **Activo** en **Equipo**. Pierde el acceso al momento y su historial se conserva.
