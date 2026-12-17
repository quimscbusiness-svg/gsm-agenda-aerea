# GSM · Agenda aérea

Agenda compartida del **departamento aéreo de G.S.M., S.A.** Cada salida y cada llegada, con su expediente, en una sola dirección web que el equipo usa a la vez y ve **actualizada en directo**.

![Panel de operaciones](docs/img/panel.png)

## Qué hace

- **Panel** con lo que sale y llega hoy, lo que está en vuelo, los próximos 14 días, *mis expedientes*, los últimos cambios del equipo y lo que está por revisar.
- **Agenda** (día, 7 días, 30 días o todo), **calendario** mensual y **tabla** ordenable, con filtros por tipo, aerolínea, destino, situación y responsable.
- **Ficha de cada expediente** con:
  - ruta, vuelos, horas locales, bultos, kg, cliente, responsable y notas;
  - **historial** de quién cambió qué (valor anterior → nuevo);
  - enlace al **tracker oficial** de la aerolínea (según el prefijo del MAWB);
  - **borrador del correo de estado** al cliente.
- **Tiempo real.** Si un compañero cambia algo, todos lo ven al instante, sin recargar. En la cabecera se ve **quién está conectado** y quién está **editando** cada expediente.
- **Sin pisarse.** Si dos personas editan el mismo expediente, la agenda avisa a la segunda y le enseña qué cambió la primera.
- **Validaciones:**
  - MAWB con **dígito de control** y aerolínea por prefijo;
  - AWB repetido;
  - llegada sin confirmar;
  - horas y fechas.
- **Importar y exportar:**
  - CSV compatible con Excel en español;
  - **exportación a Outlook** (.ics);
  - **impresión** de la agenda.
- **Acceso solo con correo @gsmsa.es.**
  - Cada compañero **crea su cuenta** con su correo @gsmsa.es y una contraseña. No hace falta enviar correos.
  - Las cuentas nuevas **esperan la aprobación** de un administrador en «Equipo»; hasta entonces no ven nada.
  - Roles: **admin**, **operador** y **lector**.
  - Siempre queda al menos un admin; un admin puede traspasar el rol a otro.

| Acceso | Agenda | Ficha y móvil |
|---|---|---|
| ![](docs/img/acceso.png) | ![](docs/img/agenda.png) | ![](docs/img/ficha.png) |

> Las capturas usan **datos ficticios** del modo demostración (`?demo`).

## Cómo está hecho

| Pieza | Qué es |
|---|---|
| Web | `index.html` + `assets/` (React 18 sin compilación y CSS de Tailwind ya compilado), publicada gratis en **GitHub Pages** |
| Datos, acceso y tiempo real | **Supabase** (PostgreSQL en la UE, Auth con contraseña, una función Edge para crear cuentas y Realtime) |
| Seguridad | **RLS** en todas las tablas; las escrituras solo pasan por funciones que comprueban el rol; historial que no se puede modificar |
| Esquema | `supabase/migrations/` (se aplican en orden) |
| Altas y contraseñas | `supabase/functions/cuentas` (función Edge con la clave secreta, que nunca sale de Supabase) |

**El repositorio puede ser público** porque no contiene datos ni secretos. Los expedientes viven en Supabase, protegidos por las políticas de la base de datos. La clave de `config.js` es la *publishable*, pensada para ir en el navegador. Ver [docs/SEGURIDAD.md](docs/SEGURIDAD.md).

## Puesta en marcha

Sigue **[docs/PUESTA_EN_MARCHA.md](docs/PUESTA_EN_MARCHA.md)**:

1. Crear el proyecto de Supabase.
2. Ejecutar el SQL.
3. Desplegar la función Edge `cuentas`.
4. Rellenar `config.js`.
5. Activar GitHub Pages.

Guía para los compañeros: **[docs/GUIA_USUARIO.md](docs/GUIA_USUARIO.md)**.

## Desarrollo

```bash
npm install          # herramientas (Tailwind, PGlite para tests)
npm test             # 20 tests: seguridad de la base de datos (Postgres real con PGlite) y lógica
npm run build:css    # recompila assets/app.css si cambias clases en assets/app.js
npm run vendor       # vuelve a copiar React, supabase-js y fuentes a assets/
npm run dev          # http://localhost:8080/?demo  (demostración sin base de datos)
```

**Prueba de extremo a extremo (dos usuarios en dos navegadores contra la misma migración SQL):**

```bash
npm run test:e2e:server &
pip install playwright && python -m playwright install chromium
npm run test:e2e
```

## Normas del repositorio

- **Nunca subas datos reales**: ni CSV de expedientes, ni capturas con clientes o compañeros. `.gitignore` bloquea los `.csv`.
- **Nunca subas la clave secreta** de Supabase (`sb_secret_…` / `service_role`).
- Los cambios de base de datos van en una **migración nueva** en `supabase/migrations/`, con su test en `tests/db.test.mjs`.
