-- Tests fonctionnels de la migration 0017. À exécuter UNIQUEMENT sur une branche Neon jetable
-- (ex. audit-0017-test), en tant que nova_boost_owner. Utilisateurs 100 % fictifs, aucun argent réel.
\set ON_ERROR_STOP 1
\set A '''aaaaaaaa-0000-4000-8000-00000000000a'''
\set B '''bbbbbbbb-0000-4000-8000-00000000000b'''
\set ADM '''048659ff-2e98-4938-9bb0-61c9afd1e4d9'''
INSERT INTO neon_auth."user"(id, name, email, "emailVerified") VALUES (:A::uuid, 'Parrain Test', 'parrain.test@example.invalid', true), (:B::uuid, 'Filleul Exemple', 'filleul.test@example.invalid', true) ON CONFLICT DO NOTHING;
SELECT public.bootstrap_nova_user_profile(:A::uuid, 'parrain.test@example.invalid', 'Parrain Test');
SELECT public.bootstrap_nova_user_profile(:B::uuid, 'filleul.test@example.invalid', 'Filleul Exemple');
-- Reçus SMS fictifs (format MonCash 12 chiffres)
SELECT public.nova_sms_ingest('MonCash', '900000000001', 2000, 'TEST FICTIF', '000');
SELECT public.nova_sms_ingest('MonCash', '900000000002', 1000, 'TEST FICTIF', '000');

-- Branche jetable uniquement : on active un service à packs pour le test.
UPDATE public.services SET is_active = true WHERE code = 'free_fire';
CREATE OR REPLACE FUNCTION pg_temp.as_user(u uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', u)::text, false) $$;

-- 1. Parrainage
SET ROLE nova_boost_api;
SELECT pg_temp.as_user(:A::uuid);
\echo '--- résumé A'
SELECT public.nova_referral_summary(:A::uuid) ->> 'code' AS code_a \gset
SELECT :'code_a' ~ '^NOVA[A-HJ-NP-Z2-9]{6}$' AS code_format_ok;
\echo '--- A tente d appliquer son propre code => self'
SELECT public.nova_referral_apply(:A::uuid, :'code_a')->>'status' AS self_attempt;
\echo '--- A tente d appliquer pour B (usurpation) => unauthenticated'
SELECT public.nova_referral_apply(:B::uuid, :'code_a')->>'status' AS spoof;
SELECT pg_temp.as_user(:B::uuid);
SELECT public.nova_referral_apply(:B::uuid, 'NOVAZZZZZZ')->>'status' AS unknown_code;
SELECT public.nova_referral_apply(:B::uuid, lower(:'code_a'))->>'status' AS apply_b;
SELECT public.nova_referral_apply(:B::uuid, :'code_a')->>'status' AS apply_again;
\echo '--- B dépose 2000 HTG => A reçoit 10 HTG'
SELECT public.nova_wallet_deposit_sms(:B::uuid, 'moncash', '900000000001')->>'status' AS dep1;
SELECT public.nova_wallet_deposit_sms(:B::uuid, 'moncash', '900000000001')->>'status' AS dep1_replay;
SELECT public.nova_wallet_deposit_sms(:B::uuid, 'moncash', '900000000002')->>'status' AS dep2;
SELECT pg_temp.as_user(:A::uuid);
SELECT (public.nova_referral_summary(:A::uuid))->>'total_bonus' AS total_bonus_expected_15,
       (public.nova_referral_summary(:A::uuid))->>'count' AS count_expected_1;
SELECT public.nova_my_wallet()->>'balance_usd' AS a_balance_expected_15;
\echo '--- A ne peut plus devenir filleul de B (circular)'
SELECT pg_temp.as_user(:B::uuid);
SELECT public.nova_referral_summary(:B::uuid)->>'code' AS code_b \gset
SELECT pg_temp.as_user(:A::uuid);
SELECT public.nova_referral_apply(:A::uuid, :'code_b')->>'status' AS circular;
\echo '--- B ayant déjà déposé ne peut plus appliquer un code (can_apply false)'
SELECT pg_temp.as_user(:B::uuid);
SELECT public.nova_referral_summary(:B::uuid)->>'can_apply' AS b_can_apply_false;

-- 2. Ancienne faille : contournement par variable de session
\echo '--- faille nova.pack_purchase : doit renvoyer pack_required'
RESET ROLE;
SELECT sp.service_code AS svc, sp.code AS pk, sp.price_htg AS price FROM public.service_packs sp JOIN public.services s ON s.code = sp.service_code AND s.is_active
 WHERE sp.active AND sp.service_code <> 'blood_strike' AND sp.price_htg <= 1400 ORDER BY sp.price_htg DESC LIMIT 1 \gset
SET ROLE nova_boost_api;
SELECT pg_temp.as_user(:B::uuid);
SELECT set_config('nova.pack_purchase', '1', false);
SELECT public.nova_wallet_purchase(:B::uuid, gen_random_uuid(), :'svc', 1, '{}'::jsonb, NULL)->>'status' AS gu_bypass;
SELECT set_config('nova.pack_purchase', '', false);

-- 3. Achat de pack + PIN, puis remboursement automatique
SELECT public.nova_pin_set(:B::uuid, '4829')->>'status' AS pin_set;
SELECT pg_temp.as_user(:B::uuid);
SELECT public.nova_pin_verify(:B::uuid, '4829', 'purchase')->>'authorization' AS auth1 \gset
SELECT public.nova_wallet_purchase_pack(:B::uuid, gen_random_uuid(), :'svc', :'pk', '{"account":"test"}'::jsonb, :'auth1'::uuid) AS buy1 \gset
SELECT :'buy1'::jsonb->>'status' AS buy1_status, :'buy1'::jsonb->>'balance_usd' AS balance_after_buy;
SELECT :'buy1'::jsonb->>'order_id' AS order1 \gset
\echo '--- réutilisation du même PIN autorisé => pin_required'
SELECT public.nova_wallet_purchase_pack(:B::uuid, gen_random_uuid(), :'svc', :'pk', '{}'::jsonb, :'auth1'::uuid)->>'status' AS pin_reuse;
\echo '--- avis sur commande non livrée => order_not_eligible'
SELECT public.nova_submit_order_review(:B::uuid, :'order1'::uuid, 5, 'Top', true)->>'status' AS review_pending;
\echo '--- admin passe la commande en failed => remboursement auto'
SELECT pg_temp.as_user(:ADM::uuid);
SELECT public.nova_admin_order_status(:'order1'::uuid, 'processing')->>'status' AS to_processing;
SELECT public.nova_admin_order_status(:'order1'::uuid, 'failed') AS failed_result;
SELECT public.nova_order_refund(:'order1'::uuid, 'double')->>'status' AS refund_again;
SELECT pg_temp.as_user(:B::uuid);
SELECT public.nova_my_wallet()->>'balance_usd' AS b_balance_expected_3000;
SELECT (SELECT jsonb_agg(i->>'status') FROM jsonb_array_elements(public.nova_my_orders(5,NULL)->'items') i) AS b_orders;

-- 4. Commande livrée + avis + stats publiques
SELECT public.nova_pin_verify(:B::uuid, '4829', 'purchase')->>'authorization' AS auth2 \gset
SELECT public.nova_wallet_purchase_pack(:B::uuid, gen_random_uuid(), :'svc', :'pk', '{"account":"test"}'::jsonb, :'auth2'::uuid)->>'order_id' AS order2 \gset
SELECT pg_temp.as_user(:ADM::uuid);
SELECT public.nova_admin_order_status(:'order2'::uuid, 'processing')->>'status', public.nova_admin_order_status(:'order2'::uuid, 'completed')->>'status';
SELECT pg_temp.as_user(:A::uuid);
SELECT public.nova_submit_order_review(:A::uuid, :'order2'::uuid, 5, 'vol', true)->>'status' AS review_other_user;
SELECT pg_temp.as_user(:B::uuid);
SELECT public.nova_submit_order_review(:B::uuid, :'order2'::uuid, 6, 'x', true)->>'status' AS bad_rating;
SELECT public.nova_submit_order_review(:B::uuid, :'order2'::uuid, 5, repeat('x', 301), true)->>'status' AS too_long;
SELECT public.nova_submit_order_review(:B::uuid, :'order2'::uuid, 5, 'Livraison rapide, merci Nova !', true)->>'status' AS review_ok;
SELECT public.nova_submit_order_review(:B::uuid, :'order2'::uuid, 4, 'encore', true)->>'status' AS review_dup;
SELECT (SELECT i->>'reviewed' FROM jsonb_array_elements(public.nova_my_orders(5,NULL)->'items') i WHERE i->>'id' = :'order2') AS reviewed_flag;
RESET ROLE;
SET ROLE nova_boost_webhook;
SELECT public.nova_public_stats() AS public_stats;
\echo '--- le rôle webhook ne doit plus lire sms_receipts'
SELECT has_table_privilege('nova_boost_webhook', 'public.sms_receipts', 'SELECT') AS webhook_reads_sms;
RESET ROLE;
\echo '--- cohérence du grand livre : solde = dernier balance_after pour chaque portefeuille'
SELECT count(*) AS ledger_mismatch FROM public.wallets w
 WHERE w.balance_usd <> COALESCE((SELECT t.balance_after FROM public.wallet_transactions t WHERE t.wallet_id = w.id ORDER BY t.created_at DESC, t.id DESC LIMIT 1), 0);
SELECT count(*) AS sum_mismatch FROM public.wallets w
 WHERE w.balance_usd <> COALESCE((SELECT sum(CASE WHEN t.type IN ('credit','refund','adjustment','transfer_in','withdrawal_release') THEN t.amount_usd ELSE -t.amount_usd END) FROM public.wallet_transactions t WHERE t.wallet_id = w.id), 0);
