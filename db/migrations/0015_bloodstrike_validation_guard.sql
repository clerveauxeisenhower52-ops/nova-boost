-- Fail closed: a Blood Strike purchase requires an explicitly valid player check.
-- "not_recognized" and "unavailable" must never authorize a wallet debit.
CREATE OR REPLACE FUNCTION public.nova_wallet_purchase_pack(
  p_user uuid,
  p_request_id uuid,
  p_service_code text,
  p_pack_code text,
  p_target jsonb,
  p_pin_authorization uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_pack public.service_packs%ROWTYPE;
  v_res jsonb;
  v_order uuid;
  v_pid text;
  v_chk text;
  v_target jsonb := p_target;
BEGIN
  IF p_user IS NULL OR public.current_auth_user_id() IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('ok', false, 'status', 'unauthenticated');
  END IF;
  IF p_request_id IS NULL OR p_service_code IS NULL OR p_pack_code IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
  END IF;

  SELECT * INTO v_pack
  FROM public.service_packs
  WHERE service_code = p_service_code AND code = p_pack_code AND active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 'pack_unavailable');
  END IF;

  IF p_service_code = 'blood_strike' THEN
    v_pid := regexp_replace(COALESCE(p_target->>'player_id', ''), '\s', '', 'g');
    IF v_pid !~ '^[0-9]{5,20}$' THEN
      RETURN jsonb_build_object('ok', false, 'status', 'invalid_input');
    END IF;

    SELECT status INTO v_chk
    FROM public.bloodstrike_player_checks
    WHERE user_id = p_user
      AND player_id = v_pid
      AND created_at > now() - interval '30 minutes'
    ORDER BY created_at DESC, id DESC
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified');
    END IF;

    IF v_chk <> 'valid' THEN
      IF v_chk = 'invalid' THEN
        RETURN jsonb_build_object('ok', false, 'status', 'player_not_found');
      END IF;
      RETURN jsonb_build_object('ok', false, 'status', 'id_not_verified');
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.bloodstrike_pack_costs
      WHERE pack_code = v_pack.code
    ) THEN
      RETURN jsonb_build_object('ok', false, 'status', 'service_unavailable');
    END IF;

    v_target := jsonb_build_object('player_id', v_pid);
  END IF;

  PERFORM set_config('nova.pack_purchase', '1', true);
  v_res := public.nova_wallet_purchase(
    p_user, p_request_id, p_service_code, v_pack.price_htg,
    v_target, p_pin_authorization
  );
  PERFORM set_config('nova.pack_purchase', '', true);

  IF COALESCE((v_res->>'ok')::boolean, false)
     AND NOT COALESCE((v_res->>'duplicate')::boolean, false) THEN
    v_order := (v_res->>'order_id')::uuid;
    UPDATE public.orders
    SET metadata = metadata || jsonb_build_object(
      'pack', jsonb_build_object(
        'code', v_pack.code,
        'label', v_pack.label,
        'kind', v_pack.kind,
        'quantity', v_pack.quantity,
        'price_htg', v_pack.price_htg
      )
    ),
    updated_at = now()
    WHERE id = v_order AND user_id = p_user;
  END IF;

  RETURN v_res;
END;
$function$;
