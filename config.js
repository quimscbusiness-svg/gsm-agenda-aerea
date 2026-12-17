/* Configuración pública de la agenda. Estos dos valores NO son secretos: la clave
   «publishable» (o la antigua «anon») está pensada para ir en el navegador. La seguridad
   la ponen las políticas RLS de la base de datos (supabase/migrations). NUNCA pongas aquí
   la clave secreta (sb_secret_… / service_role). */
window.GSM_CONFIG = {
  supabaseUrl: "https://edtupnubahclxaokbngz.supabase.co",
  supabaseKey: "sb_publishable_RtyBnNP8KgAoBaA--tBLyQ_7AvpeFfj",
  allowedDomain: "gsmsa.es",  // dominio de correo permitido (debe coincidir con app_settings.allowed_domain)
  microsoftLogin: false,      // true si se activa «Entrar con Microsoft 365» (proveedor Azure en Supabase)
  pollSeconds: 30             // recarga de seguridad si el tiempo real se corta
};
