// GSM · Agenda aérea — función Edge «cuentas»
// ---------------------------------------------------------------------
// · registro:     crea una cuenta @gsmsa.es con contraseña, ya confirmada,
//                 sin enviar correos. La base de datos la deja SIN ACCESO
//                 hasta que un administrador la aprueba (salvo la primera).
// · restablecer:  un administrador pone una contraseña temporal a un compañero.
// La clave secreta solo existe aquí, en el entorno de Supabase. Desplegar con
// verify_jwt = false: la función comprueba ella misma quién llama.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";

const DOMAIN = "gsmsa.es";
const ORIGINS = new Set(["https://quimscbusiness-svg.github.io"]);
const MAX_PENDING = 25;

const url = Deno.env.get("SUPABASE_URL")!;
const secret = (() => {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default as string; } catch (_) { /* clave antigua */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

const cors = (req: Request): Record<string, string> => {
  const o = req.headers.get("origin") ?? "";
  const ok = ORIGINS.has(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
  return {
    "Access-Control-Allow-Origin": ok ? o : "https://quimscbusiness-svg.github.io",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
};
const reply = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8" } });
const fail = (req: Request, status: number, code: string, message: string) => reply(req, status, { error: code, message });

const emailOk = (e: string) => new RegExp(`^[a-z0-9._%+-]+@${DOMAIN.replace(/\./g, "\\.")}$`).test(e);
const pwProblem = (p: string) =>
  typeof p !== "string" || p.length < 10 ? "La contraseña debe tener al menos 10 caracteres."
  : new TextEncoder().encode(p).length > 72 ? "La contraseña es demasiado larga (máximo 72 caracteres)."
  : !/[A-Za-zÀ-ÿ]/.test(p) || !/[0-9]/.test(p) ? "La contraseña debe tener letras y números."
  : "";
const tempPassword = () => {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint32Array(14));
  const s = Array.from(r, (x) => abc[x % abc.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${(r[12] % 10)}${(r[13] % 10)}`;
};

async function registro(req: Request, b: Record<string, unknown>) {
  const email = String(b.email ?? "").trim().toLowerCase();
  const password = String(b.password ?? "");
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!emailOk(email)) return fail(req, 400, "domain", `Usa tu correo corporativo @${DOMAIN}.`);
  const pw = pwProblem(password);
  if (pw) return fail(req, 400, "weak_password", pw);
  if (name.length < 2) return fail(req, 400, "name", "Escribe tu nombre y apellido.");
  const { data: pending, error: pe } = await admin.rpc("pending_signups");
  if (pe) return fail(req, 500, "db", "No se ha podido comprobar el registro. Inténtalo de nuevo.");
  if ((pending ?? 0) >= MAX_PENDING) return fail(req, 429, "too_many_pending", "Hay demasiadas cuentas esperando aprobación. Avisa a un administrador del departamento.");
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
  if (error) {
    const c = (error as { code?: string }).code ?? "";
    if (c === "email_exists" || /already (been )?registered|exists/i.test(error.message)) return fail(req, 409, "email_exists", "Ya hay una cuenta con ese correo. Entra con tu contraseña o pide a un administrador que te la restablezca.");
    if (c === "weak_password") return fail(req, 400, "weak_password", "La contraseña es demasiado débil.");
    if (/Database error/i.test(error.message)) return fail(req, 400, "domain", `Solo pueden registrarse cuentas @${DOMAIN}.`);
    return fail(req, 500, "auth", "No se ha podido crear la cuenta. Inténtalo de nuevo en un momento.");
  }
  const { data: p } = await admin.from("profiles").select("active, role").eq("id", data.user.id).maybeSingle();
  return reply(req, 201, { ok: true, active: !!p?.active, role: p?.role ?? null });
}

async function restablecer(req: Request, b: Record<string, unknown>) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || token.startsWith("sb_")) return fail(req, 401, "auth", "Tienes que entrar en la agenda.");
  const { data: u, error: ue } = await admin.auth.getUser(token);
  if (ue || !u?.user) return fail(req, 401, "auth", "Tu sesión ha caducado. Vuelve a entrar.");
  const { data: me } = await admin.from("profiles").select("id, email, role, active").eq("id", u.user.id).maybeSingle();
  if (!me || me.role !== "admin" || !me.active || !emailOk(String(u.user.email ?? "").toLowerCase())) return fail(req, 403, "forbidden", "Solo un administrador puede restablecer contraseñas.");
  const id = String(b.user_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(req, 400, "user", "Usuario no válido.");
  if (id === me.id) return fail(req, 400, "self", "Tu propia contraseña la cambias en «Mi cuenta».");
  const { data: t } = await admin.from("profiles").select("id, email").eq("id", id).maybeSingle();
  if (!t) return fail(req, 404, "user", "Ese usuario no existe.");
  const password = tempPassword();
  const { error } = await admin.auth.admin.updateUserById(id, { password });
  if (error) return fail(req, 500, "auth", "No se ha podido restablecer la contraseña.");
  await admin.from("audit_log").insert({ user_id: me.id, user_email: me.email, action: "user.password_reset", entity: "user", key: t.email });
  return reply(req, 200, { ok: true, password });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return fail(req, 405, "method", "Método no permitido.");
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch (_) { return fail(req, 400, "json", "Petición no válida."); }
  try {
    if (b.action === "registro") return await registro(req, b);
    if (b.action === "restablecer") return await restablecer(req, b);
    return fail(req, 400, "action", "Acción desconocida.");
  } catch (_) {
    return fail(req, 500, "internal", "Error inesperado. Inténtalo de nuevo.");
  }
});
