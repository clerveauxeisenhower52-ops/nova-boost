-- Nova Boost: initial service catalogue (metadata only).
-- All entries remain inactive until provider, pricing, and fulfilment checks are complete.
-- No customer, wallet, order, credential, or payment data is copied from Cash Boost.

INSERT INTO public.services
  (code, name, category, description, is_active, display_order)
VALUES
  ('plasma_one', 'Plasma One', 'finance', 'Recharge Plasma One', false, 10),
  ('binance_usdt', 'Binance USDT', 'finance', 'Recharge Binance USDT', false, 20),
  ('karta', 'Karta', 'finance', 'Service Karta', false, 30),
  ('pocket_option', 'Pocket Option', 'finance', 'Recharge Pocket Option', false, 40),
  ('free_fire', 'Free Fire', 'games', 'Recharge Free Fire — Nord-Amérique', false, 50),
  ('pubg_mobile', 'PUBG Mobile', 'games', 'Recharge PUBG Mobile', false, 60),
  ('blood_strike', 'Blood Strike', 'games', 'Recharge Blood Strike', false, 70),
  ('poppo_live', 'Poppo Live (User)', 'games', 'Recharge Poppo Live par identifiant utilisateur', false, 80),
  ('netflix_card_usd', 'Netflix Card USD', 'gift', 'Carte cadeau Netflix USD', false, 90),
  ('apple_gift_card', 'Apple Gift Card', 'gift', 'Carte cadeau Apple', false, 100),
  ('nintendo_eshop_usa', 'Nintendo eShop USA', 'gift', 'Carte cadeau Nintendo eShop USA', false, 110)
ON CONFLICT (code) DO UPDATE
SET name = EXCLUDED.name,
    category = EXCLUDED.category,
    description = EXCLUDED.description,
    display_order = EXCLUDED.display_order,
    updated_at = now();
