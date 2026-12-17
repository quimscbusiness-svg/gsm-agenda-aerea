# Protección de datos (RGPD / LOPDGDD) — borrador para el registro de actividades

> Borrador técnico. Lo revisa y aprueba quien lleve la protección de datos en G.S.M., S.A.

| Apartado | Contenido |
|---|---|
| **Responsable** | G.S.M., S.A. — Av. Drassanes 6-8, 7ª planta, 08001 Barcelona |
| **Finalidad** | Planificar y seguir las salidas y llegadas de los expedientes aéreos del departamento |
| **Personas afectadas** | Empleados del departamento aéreo (usuarios de la agenda) |
| **Datos de usuarios** | Correo corporativo, nombre, rol, fecha del último acceso e historial de cambios (quién, qué, cuándo) |
| **Datos operativos** | Expediente, AWB, aerolínea, ruta, vuelos, fechas y horas, bultos, kg, nombre del cliente (empresa), responsable y notas operativas. **No** se guardan importes, tarifas, facturas ni datos de contacto personales de clientes (el campo de notas lo recuerda) |
| **Base jurídica** | Interés legítimo y ejecución de la relación laboral y de los contratos de transporte |
| **Encargados del tratamiento** | **Supabase** (base de datos, acceso y tiempo real; región UE, Frankfurt; DPA en supabase.com/legal/dpa) · **proveedor SMTP** elegido para enviar los códigos (si es Microsoft 365, el mismo que ya usa GSM) · **GitHub** (solo aloja la página; no recibe datos de expedientes ni de usuarios) |
| **Transferencias internacionales** | Los datos se alojan en la UE. Revisar las cláusulas del DPA de cada proveedor sobre subencargados |
| **Conservación** | Propuesta: expedientes *Ultimados* o *Cancelados* con más de 24 meses → exportar y borrar. Historial de cambios: 24 meses |
| **Medidas de seguridad** | Ver `docs/SEGURIDAD.md`: acceso solo @gsmsa.es con código por correo, roles, RLS, historial inmutable, cifrado en tránsito (HTTPS/TLS) y en reposo (Supabase), CSP, sin dependencias externas en el navegador |
| **Derechos** | Ante el responsable. Un admin puede desactivar la cuenta de un usuario. El borrado completo de la cuenta lo hace el propietario del proyecto de Supabase |

**Texto informativo para los usuarios** (para la guía o la intranet):

> La agenda aérea registra tu correo corporativo, tu nombre y los cambios que haces, para que el equipo sepa quién gestiona cada expediente. Los datos se alojan en servidores de la UE y solo los ven los compañeros con acceso. Para cualquier duda o para ejercer tus derechos, contacta con el responsable de protección de datos de G.S.M., S.A.
