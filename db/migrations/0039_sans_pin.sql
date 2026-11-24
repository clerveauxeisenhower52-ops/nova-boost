-- 0039 Retrait du code PIN (demande du propriétaire, novembre 2026).
-- Les achats, transferts et retraits ne demandent plus de PIN. Toutes les fonctions qui déplacent de l'argent
-- (nova_private.wallet_purchase_core, nova_wallet_transfer, nova_withdrawal_request) appellent cette fonction :
-- elle accepte désormais toute demande d'un utilisateur identifié, sans chercher d'autorisation PIN.
-- Les autres contrôles restent en place : session vérifiée (current_auth_user_id), solde, portefeuille bloqué,
-- limites de montant, anti-doublon (request_id) et journal d'audit.
-- Pour remettre le PIN : restaurer la version précédente (UPDATE sur wallet_pin_authorizations, used_at IS NULL, expires_at > now()).

CREATE OR REPLACE FUNCTION nova_private.consume_pin_authorization(p_auth uuid, p_user uuid, p_action text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
BEGIN
  RETURN p_user IS NOT NULL;
END $f$;
