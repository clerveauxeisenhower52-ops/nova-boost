# Dépôts MonCash / NatCash (staging)

Portés du flux Cash Boost (fonction Supabase `receive-sms` + RPC `wallet_deposit`). Montants en HTG.

## Flux
1. Le téléphone qui reçoit les SMS envoie chaque SMS à `POST /api/sms/ingest` (corps `{"sms_text": "..."}`, en-tête `x-internal-secret`).
2. Le Worker lit le SMS (code de transaction, montant, fournisseur) et l'enregistre avec `nova_sms_ingest` (rôle `nova_boost_backend`).
3. Le client connecté colle son code : `POST /api/deposit/sms` (corps `{"provider": "MonCash"|"NatCash", "code": "..."}`, JWT Neon Auth) appelle `nova_wallet_deposit_sms`.
4. Le crédit est idempotent : un SMS ne crédite qu'un seul portefeuille, une seule fois.

## Secrets du Worker à configurer (staging)
- `SMS_WEBHOOK_SECRET` : secret partagé avec l'application qui transfère les SMS (valeur à choisir, jamais dans le dépôt).
- `API_DATABASE_URL` : secret existant du Worker ; la route passe en rôle restreint `nova_boost_api` pour appeler `nova_sms_ingest`.
- `FINANCIAL_OPS_ENABLED=true` : requis pour que `/api/deposit/sms` crédite (désactivé par défaut).

## Réponses de `/api/deposit/sms`
`credited` (200), `not_found` (404, le SMS peut arriver avec un léger délai : réessayer), `already_used` (409), `invalid_code` (400), `too_many_attempts` (429), `wallet_frozen` (423), `wallet_missing` (404).

## Migration SQL
`db/migrations/0009_sms_deposits.sql` (appliquée sur la branche Neon de test).
