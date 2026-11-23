#!/usr/bin/env bash
# Test de concurrence : 10 achats simultanés sur le même portefeuille fictif (branche Neon jetable uniquement).
# Attendu : jamais de solde négatif, nombre d'achats réussis = floor(solde / prix), grand livre cohérent.
# Puis 5 requêtes simultanées avec le MÊME request_id : un seul débit.
set -euo pipefail
U="$(cat ~/.sec/nova_test)"; B='bbbbbbbb-0000-4000-8000-00000000000b'
q() { psql "$U" -XAtq -c "SET ROLE nova_boost_api; SELECT set_config('request.jwt.claims','{\"sub\":\"$B\"}',false);" -c "$1" | tail -1; }
read SVC PK PRICE < <(psql "$U" -XAt -F' ' -c "SELECT sp.service_code, sp.code, sp.price_htg FROM service_packs sp WHERE sp.service_code='free_fire' AND sp.active AND sp.price_htg<=1400 ORDER BY price_htg DESC LIMIT 1")
BAL=$(psql "$U" -XAt -c "SELECT balance_usd FROM wallets WHERE user_id='$B'")
echo "solde initial=$BAL prix=$PRICE attendu_succes=$(python3 -c "print(int($BAL//$PRICE))")"
AUTHS=(); for i in $(seq 1 10); do AUTHS+=("$(q "SELECT nova_pin_verify('$B','4829','purchase')->>'authorization'")"); done
for i in $(seq 0 9); do q "SELECT nova_wallet_purchase_pack('$B', gen_random_uuid(), '$SVC', '$PK', '{\"account\":\"c\"}', '${AUTHS[$i]}')->>'status'" > /tmp/cc_$i & done; wait
cat /tmp/cc_* | sort | uniq -c
psql "$U" -XAt -c "SELECT 'solde final='||balance_usd FROM wallets WHERE user_id='$B'"
psql "$U" -XAtq -c "SELECT nova_sms_ingest('MonCash', '9000000$(date +%s | tail -c 6)', 5000, 'TEST FICTIF', '000')" >/dev/null
CODE=$(psql "$U" -XAt -c "SELECT transcode FROM sms_receipts WHERE raw_sms='TEST FICTIF' AND claimed_by IS NULL ORDER BY created_at DESC LIMIT 1")
echo "depot fictif: $(q "SELECT nova_wallet_deposit_sms('$B','moncash','$CODE')->>'status'")"
RID=$(python3 -c "import uuid;print(uuid.uuid4())")
AUTHS=(); for i in $(seq 1 5); do AUTHS+=("$(q "SELECT nova_pin_verify('$B','4829','purchase')->>'authorization'")"); done
psql "$U" -XAtq -c "UPDATE wallets SET balance_usd = balance_usd WHERE false"
for i in $(seq 0 4); do q "SELECT nova_wallet_purchase_pack('$B', '$RID', '$SVC', '$PK', '{}', '${AUTHS[$i]}')::text" > /tmp/ci_$i & done; wait
echo "meme request_id :"; cat /tmp/ci_* | sed 's/"order_id": "[^"]*"/order_id/' | sort | uniq -c
psql "$U" -XAt -c "SELECT 'debits pour ce request_id='||count(*) FROM orders WHERE request_id='$RID'"
psql "$U" -XAt -c "SELECT 'soldes negatifs='||count(*) FROM wallets WHERE balance_usd<0"
psql "$U" -XAt -c "SELECT 'incoherences grand livre='||count(*) FROM wallets w WHERE w.balance_usd <> COALESCE((SELECT sum(CASE WHEN t.type IN ('credit','refund','adjustment','transfer_in','withdrawal_release') THEN t.amount_usd ELSE -t.amount_usd END) FROM wallet_transactions t WHERE t.wallet_id=w.id),0)"
