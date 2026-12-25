-- Déjà appliqué en production.
create or replace function public.nova_ff_update_cost(p_code text, p_cost numeric) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old numeric;
begin
  if p_cost is null or p_cost <= 0 or p_cost > 1000 then return jsonb_build_object('status','invalid'); end if;
  select cost_usd into v_old from public.freefire_pack_costs where pack_code = p_code for update;
  if not found then return jsonb_build_object('status','unknown'); end if;
  if v_old = p_cost then return jsonb_build_object('status','same'); end if;
  if v_old > 0 and p_cost > v_old * 1.15 then return jsonb_build_object('status','blocked','old',v_old); end if;
  update public.freefire_pack_costs set cost_usd = p_cost, updated_at = now() where pack_code = p_code;
  return jsonb_build_object('status','updated','old',v_old);
end $$;
revoke all on function public.nova_ff_update_cost(text, numeric) from public;
grant execute on function public.nova_ff_update_cost(text, numeric) to nova_boost_backend;
