# Seguridad

## Por qué el repositorio puede ser público

- **No hay datos en el repositorio.**
  - Los expedientes, usuarios e historial están en la base de datos de Supabase.
  - Las capturas y los datos de demostración son ficticios.
  - `.gitignore` bloquea los archivos `.csv`.
- **No hay secretos.**
  - `config.js` lleva la URL del proyecto y la clave **publishable**, que Supabase diseña para ir en el navegador.
  - Esa clave solo identifica el proyecto. Lo que se puede leer o escribir lo deciden las políticas de la base de datos.
- **Quien abra la URL sin cuenta solo ve la pantalla de acceso.** La página lleva `noindex` y `robots.txt` para que no salga en buscadores.

## Capas de protección

| Capa | Qué impide | Dónde está | Probado en |
|---|---|---|---|
| Navegador | Escribir un correo que no sea @gsmsa.es | `assets/app.js` (`emailOk`) | E2E |
| **Aprobación del admin** | Que alguien que se registre con un correo @gsmsa.es inventado o ajeno vea nada: entra sin acceso hasta que un admin lo aprueba | `handle_new_user` (`require_approval`) + RLS | `db.test` 2 · E2E |
| **Contraseña** | Mínimo 10 caracteres con letras y números; Supabase la guarda cifrada (bcrypt) y limita los intentos | función `cuentas` + Supabase Auth | E2E |
| **Función `cuentas`** | Crear cuentas de otro dominio, saturar el registro (máx. 25 pendientes) o restablecer contraseñas sin ser admin | `supabase/functions/cuentas` | E2E (copia) · prueba en vivo |
| **Trigger de alta** | Crear una cuenta de otro dominio aunque se salten la web | `handle_new_user` | `db.test` 1 · E2E |
| Hook *Before User Created* | Lo mismo, con un mensaje claro | `hook_before_user_created` | `db.test` 2 |
| Cambio de correo | Cambiar el email de una cuenta a otro dominio | `guard_user_email` | `db.test` 8 |
| **RLS en todas las tablas** | Que un anónimo, un usuario desactivado o un token con email de otro dominio lea nada | políticas `*_read` + `member_role()` | `db.test` 3, 7, 8 |
| **Escrituras solo por RPC** | Escribir directamente en las tablas. Las funciones comprueban el rol (lector = solo lectura) | `save_op`, `delete_op`, `import_ops`, `admin_*` | `db.test` 5, 7 · E2E |
| Versión (`rev`) | Que una edición pise sin querer la de otro compañero | `save_op`, `delete_op` | `db.test` 5, 11 · E2E |
| Último admin | Quedarse sin administradores | `guard_last_admin` | `db.test` 9 · E2E |
| **Historial inmutable** | Borrar o maquillar cambios (ni siquiera el propietario de la tabla puede) | `audit_log` + `audit_immutable` | `db.test` 12 |
| Tiempo real privado | Que alguien de fuera vea quién está conectado o editando | canal privado `agenda:equipo` + políticas en `realtime.messages` | `db.test` 14 |
| Validación de datos | Datos imposibles (fechas al revés, MAWB mal formado, horas 25:00…) | `CHECK` en `ops` + `check()` en la web | `db.test` 6 · `logic.test` |
| CSP | Ejecutar scripts de terceros o enviar datos a otros dominios | `<meta http-equiv="Content-Security-Policy">` en `index.html` | — |
| Sin CDN ni Google Fonts | Dependencias externas en tiempo de ejecución y envío de la IP a terceros | `assets/vendor`, `assets/fonts` | — |

## Qué no cubre (y cómo se gestiona)

- **El registro no comprueba que el buzón sea tuyo** (no se envían correos). Por eso cada cuenta nueva necesita la aprobación de un admin: **da acceso solo a quien reconozcas**.
  - Para cortar el acceso a alguien, desmárcalo en la columna «Acceso».
  - Si alguien registra el correo de un compañero antes que él, restablece la contraseña de esa cuenta y dásela al compañero de verdad.
- **Más adelante, con SMTP:** si informática da un servidor de correo, se puede volver al acceso por código (`accessMode: "code"` en `config.js`), que sí comprueba el buzón.
- **La cuenta de Supabase y la de GitHub son la llave maestra.** Actívales la verificación en dos pasos (2FA/MFA). Valora añadir un segundo propietario en la organización de Supabase.
- **El repositorio público expone el código, no los datos.** Que alguien lea el SQL no le da acceso: las políticas se aplican en el servidor.

## Si se filtra algo

- **Clave *secret* o *service_role* expuesta:**
  1. Rótala en **Project Settings → API Keys**.
  2. Revisa el historial (Equipo → Historial completo).
- **Cuenta comprometida:** desactívala en **Equipo** y revisa su historial de cambios.
