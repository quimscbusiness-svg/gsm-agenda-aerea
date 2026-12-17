-- Endurecimiento tras el asesor de seguridad de Supabase:
-- · Las funciones de trigger no se pueden llamar como RPC (los triggers siguen funcionando).
-- · search_path fijo también en audit_immutable.
revoke execute on function
  public.handle_new_user(), public.guard_user_email(), public.guard_last_admin(),
  public.ops_before_write(), public.ops_after_write(), public.audit_immutable()
from public, anon, authenticated;
alter function public.audit_immutable() set search_path = '';
