// Configuración pública de la agenda. La clave es la «publishable» de Supabase:
// está pensada para ir en el navegador; la seguridad la ponen las reglas (RLS) de la base de datos.
window.GSM_CONFIG = {
  supabaseUrl: "https://edtupnubahclxaokbngz.supabase.co",
  supabaseKey: "sb_publishable_RtyBnNP8KgAoBaA--tBLyQ_7AvpeFfj",
  allowedDomain: "gsmsa.es",
  accessMode: "password", // "password": correo + contraseña con aprobación del admin · "code": código por correo (requiere SMTP)
  microsoftLogin: false,
  pollSeconds: 30
};
