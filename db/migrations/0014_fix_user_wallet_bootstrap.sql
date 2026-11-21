-- Fix new-user wallet bootstrap: use HTG and a hardened SECURITY DEFINER search_path.
CREATE OR REPLACE FUNCTION public.bootstrap_nova_user_profile(p_user_id uuid, p_email text, p_display_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_email IS NULL OR btrim(p_email) = '' THEN
    RAISE EXCEPTION 'Invalid user profile data';
  END IF;

  INSERT INTO public.profiles (id, email, display_name)
  VALUES (p_user_id, lower(btrim(p_email)), nullif(btrim(p_display_name), ''))
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = COALESCE(EXCLUDED.display_name, public.profiles.display_name),
        updated_at = now();

  INSERT INTO public.wallets (user_id, balance_usd, currency)
  VALUES (p_user_id, 0, 'HTG')
  ON CONFLICT (user_id) DO NOTHING;
END;
$function$;
