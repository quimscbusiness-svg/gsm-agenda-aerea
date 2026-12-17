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

## 2. Acceso por código

**Authentication → Sign In / Providers → Email:**
- **Enable Email provider:** activado.
- **Confirm email:** activado.
- **Email OTP Expiration:** `900` (15 minutos).
- **Email OTP Length:** `6`.

**Authentication → URL Configuration:**
- **Site URL:** la dirección de GitHub Pages, por ejemplo `https://<tu-usuario>.github.io/gsm-agenda-aerea/`.

**Authentication → Emails → Templates.** Cambia **«Magic Link»** y **«Confirm signup»** para que envíen el **código** y no un enlace. Los filtros de correo corporativos a veces «abren» los enlaces y los invalidan.

- **Asunto:** `Tu código de acceso a la agenda aérea`
- **Cuerpo:**

  ```html
  <p>Tu código de acceso a la agenda aérea de GSM es:</p>
  <p style="font-size:28px;font-weight:700;letter-spacing:6px">{{ .Token }}</p>
  <p>Caduca en 15 minutos. Si no lo has pedido tú, ignora este correo.</p>
  ```

**Authentication → Hooks** (opcional, recomendado):
- Añade **Before User Created** → tipo *Postgres* → función `public.hook_before_user_created`.
- Así, quien intente registrarse con otro dominio verá un mensaje claro.
- Sin el hook, el registro también se bloquea: lo hace el *trigger* de la base de datos.

**Realtime → Settings:**
- Desactiva **«Allow public access»**.
- Así solo funcionan los canales privados, y el de la agenda (`agenda:equipo`) solo admite miembros.

## 3. Correo para enviar los códigos (SMTP): imprescindible para los compañeros

El correo integrado de Supabase **solo envía a los miembros de tu equipo de Supabase**. A los demás les sale «Email address not authorized». Para que cualquier compañero @gsmsa.es reciba su código, configura un SMTP en **Authentication → Emails → SMTP Settings**. Pide a informática una de estas dos opciones:

| Opción | Qué necesita informática | Datos para Supabase |
|---|---|---|
| **A. Microsoft 365** (si GSM lo usa) | Un buzón, p. ej. `agenda@gsmsa.es`, con **SMTP AUTH** activado | Host `smtp.office365.com` · puerto `587` · usuario y contraseña de ese buzón · remitente `agenda@gsmsa.es` |
| **B. Proveedor transaccional** (Brevo, Resend, Postmark…) | Verificar el dominio `gsmsa.es` en DNS (SPF/DKIM) | Host, puerto, usuario y clave que da el proveedor · remitente `agenda@gsmsa.es` |

Después, en **Authentication → Rate Limits**, sube el límite de correos por hora (por ejemplo, a 60).

> **Alternativa sin SMTP: «Entrar con Microsoft 365».**
> - Informática registra una aplicación en **Microsoft Entra ID** con *redirect URI* `https://<proyecto>.supabase.co/auth/v1/callback`.
> - Actívala en **Authentication → Providers → Azure** con el *Tenant URL* de GSM.
> - Pon `microsoftLogin: true` en `config.js`.
> - El dominio @gsmsa.es se sigue comprobando en la base de datos.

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

1. Entra tú primero con tu correo: serás **admin**.
2. Escribe tu nombre cuando te lo pida.
3. **Carga los datos:** **Tabla → Importar CSV**, con el CSV de la agenda anterior (revisado contra SOLPORT).
   - Columnas admitidas: `expediente;tipo;cia;awb;origen;destino;salida;hora_salida;llegada;hora_llegada;pendiente;vuelos;bultos;kg;estado;cliente;responsable;notas`.
   - Puede faltar cualquiera salvo `expediente` y `salida`.
4. **Equipo → Invitar a un compañero:** copia el enlace y compártelo.
   - Por defecto, los nuevos entran como **operador** (pueden editar).
   - Si prefieres aprobarlos tú, cambia «Los nuevos registros entran como» a **lector** y súbeles el rol a mano.
5. **Opcional:** añade la dirección como **pestaña «Sitio web»** en el canal de Teams del departamento.

## 7. Mantenimiento

- **Plan gratuito de Supabase:** el proyecto **se pausa si pasa 7 días sin actividad**. Con uso diario no pasa; si ocurre, se reactiva desde el panel. El plan **Pro** (de pago) evita la pausa e incluye copias descargables.
- **Copia de seguridad:** en el plan gratuito, las copias de Supabase no se pueden descargar. Una vez por semana, **Exportar CSV** y guárdalo en la carpeta de GSM (nunca en el repositorio).
- **Traspasar la administración:** en **Equipo**, nombra admin a otra persona y después cambia tu rol. La base de datos impide quedarse sin ningún admin.
- **Baja de un compañero:** desmarca **Activo** en **Equipo**. Pierde el acceso al momento y su historial se conserva.
