-- Flex City : service manuel (aucun fournisseur). À exécuter à la publication.
INSERT INTO public.services (code, name, category, description, is_active, display_order)
VALUES ('flex_city', 'Flex City', 'games', 'Diamants, Gold, Bucks et Flex Pass (livraison manuelle)', true, 66)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.service_packs (service_code, code, label, kind, quantity, price_htg, sort, active)
SELECT 'flex_city', v.code, v.label, v.kind, v.quantity, v.price, v.sort, true
FROM (VALUES
  ('fc-d340',   '340 💎',              'diamonds', 340,        750,   1),
  ('fc-d570',   '570 💎',              'diamonds', 570,        2000,  2),
  ('fc-d1165',  '1 165 💎',            'diamonds', 1165,       4900,  3),
  ('fc-d2330',  '2 330 💎',            'diamonds', 2330,       9800,  4),
  ('fc-d4750',  '4 750 💎',            'diamonds', 4750,       10500, 5),
  ('fc-d12320', '12 320 💎',           'diamonds', 12320,      20000, 6),
  ('fc-g3025',  '3 025 Gold',          'gold',     3025,       750,   7),
  ('fc-g6325',  '6 325 Gold',          'gold',     6325,       2000,  8),
  ('fc-g16500', '16 500 Gold',         'gold',     16500,      4900,  9),
  ('fc-g68750', '68 750 Gold',         'gold',     68750,      10500, 10),
  ('fc-g143k',  '143 000 Gold',        'gold',     143000,     20000, 11),
  ('fc-b2m',    '2 268 750 Bucks',     'bucks',    2268750,    750,   12),
  ('fc-b4m',    '4 743 750 Bucks',     'bucks',    4743750,    2000,  13),
  ('fc-b12m',   '12 375 000 Bucks',    'bucks',    12375000,   4900,  14),
  ('fc-b51m',   '51 562 500 Bucks',    'bucks',    51562500,   10500, 15),
  ('fc-b107m',  '107 250 000 Bucks',   'bucks',    107250000,  20000, 16),
  ('fc-pass',   'Flex Pass Premium',   'pass',     1,          535,   17),
  ('fc-plus',   'Flex Pass Premium Plus', 'pass',  1,          700,   18)
) AS v(code, label, kind, quantity, price, sort)
ON CONFLICT (service_code, code) DO NOTHING;
