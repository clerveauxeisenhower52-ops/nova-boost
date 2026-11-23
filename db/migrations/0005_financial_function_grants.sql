-- Nova Boost staging only. Run after migrations/20261120_harden_financial_functions.sql.
-- Only the dedicated backend role nova_boost_api may execute financial functions.
-- nova_boost_app (read-only, RLS) and nova_boost_webhook cannot call them.
REVOKE ALL ON FUNCTION
  public.nova_pin_status(uuid), public.nova_pin_set(uuid,text),
  public.nova_pin_verify(uuid,text,text), public.nova_pin_change(uuid,text,text),
  public.nova_wallet_purchase(uuid,uuid,text,numeric,jsonb,uuid),
  public.nova_payment_request_approve(uuid,uuid), public.nova_order_refund(uuid,text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  public.nova_pin_status(uuid), public.nova_pin_set(uuid,text),
  public.nova_pin_verify(uuid,text,text), public.nova_pin_change(uuid,text,text),
  public.nova_wallet_purchase(uuid,uuid,text,numeric,jsonb,uuid),
  public.nova_payment_request_approve(uuid,uuid), public.nova_order_refund(uuid,text)
  TO nova_boost_api;
