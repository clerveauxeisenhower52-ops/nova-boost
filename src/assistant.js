// Assistant d'aide Nova Boost (français / créole haïtien) — v3.
// Il répond avec des réponses écrites à l'avance (mots-clés) : aucune IA, aucun appel serveur, aucune action sur le portefeuille.
// Les boutons d'action ne font que changer d'onglet ou ouvrir WhatsApp.
// Les réponses reprennent le fonctionnement réel du site (pages de commande, portefeuille, parrainage…).
// Quand le site change, il faut aussi mettre à jour les réponses ci-dessous.
const NAME = 'Nova';
const SUPPORT_URL = 'https://wa.me/50942931424';

const UI = {
  fr: {
    sub: 'Aide pour les services, dépôts et commandes',
    welcome: `Salut ! Je suis ${NAME}, l’assistant Nova Boost. Je peux t’expliquer les services, les dépôts, les transferts, les retraits et le suivi des commandes. Je ne peux effectuer aucun paiement ni modifier ton portefeuille.`,
    quick: { deposit: 'Ajouter des fonds', track: 'Suivre ma commande', services: 'Services disponibles', gift: 'Mes Gift Codes' },
    go: { services: 'Voir les services', wallet: 'Mon portefeuille', orders: 'Mes commandes', account: 'Mon compte', gifts: 'Mes Gift Codes' },
    wa: 'Écrire sur WhatsApp',
    placeholder: 'Écris ta question…', send: 'Envoyer', close: 'Fermer', open: 'Ouvrir l’aide Nova Boost',
    note: 'Ne partage jamais ton mot de passe.', lang: 'Kreyòl', langLabel: 'Passer en créole haïtien',
    fallback: 'Je n’ai pas bien compris. Essaie avec d’autres mots, ou choisis un sujet : dépôt, commande, Free Fire, cartes cadeaux, Plasma One, transfert, retrait, parrainage, mot de passe, problème.',
    fallbackSug: ['Ajouter des fonds', 'Suivre ma commande', 'Services disponibles']
  },
  ht: {
    sub: 'Èd pou sèvis, depo ak kòmand',
    welcome: `Bonjou ! Mwen se ${NAME}, asistan Nova Boost la. Mwen ka eksplike w sèvis yo, depo yo, transfè yo, retrè yo ak swivi kòmand yo. Mwen pa ka fè okenn peman ni chanje pòtfèy ou.`,
    quick: { deposit: 'Ajoute lajan', track: 'Swiv kòmand mwen', services: 'Sèvis ki disponib', gift: 'Gift Code mwen' },
    go: { services: 'Wè sèvis yo', wallet: 'Pòtfèy mwen', orders: 'Kòmand mwen', account: 'Kont mwen', gifts: 'Gift Code mwen' },
    wa: 'Ekri sou WhatsApp',
    placeholder: 'Ekri kesyon ou…', send: 'Voye', close: 'Fèmen', open: 'Louvri èd Nova Boost',
    note: 'Pa janm pataje modpas ou.', lang: 'Français', langLabel: 'Passer en français',
    fallback: 'Mwen pa byen konprann. Eseye ak lòt mo, oswa chwazi yon sijè : depo, kòmand, Free Fire, kat kado, Plasma One, transfè, retrè, parenaj, modpas, pwoblèm.',
    fallbackSug: ['Ajoute lajan', 'Swiv kòmand mwen', 'Sèvis ki disponib']
  }
};

const topic = (re, fr, ht, go, wa) => ({ re, fr, ht, go, wa });

// Chaque sujet : mots-clés (sur texte sans accents, en minuscules), réponse FR/HT, boutons d'action.
// Le premier sujet qui correspond répond : les sujets précis sont placés avant les sujets généraux.
const TOPICS = [
  topic(/\b(merci|mesi|thanks?|thank)\b/,
    'Avec plaisir ! Pose-moi une autre question si besoin.',
    'Pa dekwa ! Poze m yon lòt kesyon si w bezwen.'),

  topic(/\b(rembours\w*|recredit\w*|ranbou\w*|rambou\w*)\b/,
    '**Remboursement :** si une recharge, une carte ou un envoi d’USDT échoue, ton solde est recrédité automatiquement et la commande passe en « Remboursée » dans Mes commandes.\n\nLes codes de cartes cadeaux déjà livrés ne sont pas remboursables, et une recharge envoyée sur un mauvais ID ou une mauvaise adresse ne peut pas être annulée.',
    '**Ranbousman :** si yon rechaj, yon kat oswa yon voye USDT echwe, yo kredite balans ou otomatikman epi kòmand lan pase an « Remboursée » nan Kòmand mwen.\n\nKòd kat kado yo deja livre pa ranbousab, epi yon rechaj ki voye sou move ID oswa move adrès pa ka anile.',
    ['orders']),

  topic(/\b(securit\w*|sekirite|arnaque\w*|eskwokri|escroc\w*|fiable|fiabilite|confiance|phishing|pirat\w*|hack\w*)\b/,
    '**Sécurité :** ne partage jamais ton mot de passe, même avec Nova Boost. Paie seulement au numéro officiel affiché dans l’application (page Dépôt) et vérifie le nom du bénéficiaire.\n\nSi quelqu’un te demande de payer ailleurs ou de lui donner un code par message, c’est une arnaque : écris-nous sur WhatsApp.',
    '**Sekirite :** pa janm pataje modpas ou, menm ak Nova Boost. Peye sèlman sou nimewo ofisyèl ki parèt nan aplikasyon an (paj Depo) epi verifye non benefisyè a.\n\nSi yon moun mande w peye yon lòt kote oswa bay li yon kòd pa mesaj, se yon eskwokri : ekri nou sou WhatsApp.',
    null, true),

  topic(/\b(support|sipo|aide humaine|probleme\w*|pwoblem\w*|erreur\w*|ere|bug|contact\w*|whatsapp|assistance|reclam\w*|plainte|agent|pas recu|pa resevwa|ne marche pas|marche pas|mache pa|bloque\w*|arrive pas)\b/,
    '**Un problème ?** Prépare le montant, l’heure et le numéro de commande ou la référence concernée (jamais ton mot de passe), puis écris-nous sur WhatsApp au +509 4293 1424.\n\nPour une commande, regarde d’abord son statut dans « Commandes » : en cas d’échec, le remboursement est automatique.',
    '**Yon pwoblèm ?** Prepare montan an, lè a ak nimewo kòmand lan oswa referans lan (pa janm modpas ou), epi ekri nou sou WhatsApp nan +509 4293 1424.\n\nPou yon kòmand, gade estati li anvan nan « Commandes » : si l echwe, ranbousman an otomatik.',
    ['orders'], true),

  topic(/\b(pin|code secret|kod pin|kod sekre|oublie pin)\b/,
    '**Code PIN :** Nova Boost ne demande plus de code PIN. Tes achats, transferts et retraits se confirment directement, sans code. Protège surtout ton mot de passe et ne le partage jamais.',
    '**Kòd PIN :** Nova Boost pa mande kòd PIN ankò. Ou konfime acha, transfè ak retrè w yo dirèkteman, san kòd. Pwoteje modpas ou epi pa janm pataje l.',
    ['account']),

  topic(/\b(gift ?codes?|codes? cadeaux?|kod kado|kod gift|recuper\w* (mon |ton )?code)\b/,
    '**Gift Codes :** quand une carte cadeau est livrée, ton code s’affiche sur la page de suivi de la commande et reste disponible dans l’onglet « Gift Codes », avec sa date. Touche « Copier mon code » pour le copier.',
    '**Gift Code yo :** lè yo livre yon kat kado, kòd ou parèt sou paj swivi kòmand lan epi li rete disponib nan onglè « Gift Codes », ak dat li. Peze « Copier mon code » pou kopye l.',
    ['gifts']),

  topic(/\b(free ?fire|ff|diamants?|diaman|player ?id|id joueur|nord ?amerique|serveur na)\b/,
    '**Free Fire (serveur Nord-Amérique, livraison automatique) :**\n1. Ouvre Services › Free Fire et choisis ton pack.\n2. Entre ton ID joueur (8 à 15 chiffres) : le compte est vérifié automatiquement et ton pseudo s’affiche.\n3. Coche la case de confirmation, puis touche « Acheter maintenant ».\n\nSeuls les comptes du serveur NA sont acceptés. Tu paies avec ton solde, et la recharge est remboursée automatiquement si elle échoue. Le suivi s’affiche sur la page, puis dans Mes commandes.',
    '**Free Fire (sèvè Nò-Amerik, livrezon otomatik) :**\n1. Louvri Sèvis › Free Fire epi chwazi pak ou.\n2. Mete ID jwè ou (8 a 15 chif) : kont lan verifye otomatikman epi non jwè a parèt.\n3. Make kaz konfimasyon an, epi peze « Acheter maintenant ».\n\nSèlman kont sèvè NA aksepte. Ou peye ak balans ou, epi yo ranbouse rechaj la otomatikman si l echwe. Swivi a parèt sou paj la, apre sa nan Kòmand mwen.',
    ['services']),

  topic(/\b(pubg|uc)\b/,
    '**PUBG Mobile (version Global) :** ouvre Services › PUBG Mobile, choisis ton pack d’UC et entre ton ID joueur (5 à 20 chiffres). Il est vérifié automatiquement. Seuls les comptes PUBG Mobile version Global sont acceptés. Coche la confirmation, puis « Acheter maintenant ». Remboursement automatique si la recharge échoue.',
    '**PUBG Mobile (vèsyon Global) :** louvri Sèvis › PUBG Mobile, chwazi pak UC ou epi mete ID jwè ou (5 a 20 chif). Li verifye otomatikman. Sèlman kont PUBG Mobile vèsyon Global aksepte. Make konfimasyon an, epi peze « Acheter maintenant ». Ranbousman otomatik si rechaj la echwe.',
    ['services']),

  topic(/\b(blood ?strike|bloodstrike)\b/,
    '**Blood Strike :** ouvre Services › Blood Strike, choisis ton pack et entre ton ID joueur (5 à 20 chiffres). Il est vérifié automatiquement avant l’achat. Coche la confirmation, puis « Acheter maintenant ». Remboursement automatique si la recharge échoue.',
    '**Blood Strike :** louvri Sèvis › Blood Strike, chwazi pak ou epi mete ID jwè ou (5 a 20 chif). Li verifye otomatikman anvan acha a. Make konfimasyon an, epi peze « Acheter maintenant ». Ranbousman otomatik si rechaj la echwe.',
    ['services']),

  topic(/\b(poppo\w*|coins?)\b/,
    '**Poppo Live :** choisis ton pack, puis saisis ton ID utilisateur (5 à 20 chiffres) deux fois à l’identique : il ne peut pas être vérifié automatiquement. Tu le trouves dans ton profil Poppo Live. Coche la confirmation, puis « Acheter maintenant ».\n\nUne recharge envoyée sur un mauvais ID ne peut pas être annulée : vérifie-le bien.',
    '**Poppo Live :** chwazi pak ou, epi ekri ID itilizatè ou (5 a 20 chif) de fwa menm jan : li pa ka verifye otomatikman. Ou jwenn li nan pwofil Poppo Live ou. Make konfimasyon an, epi peze « Acheter maintenant ».\n\nYon rechaj ki voye sou move ID pa ka anile : verifye l byen.',
    ['services']),

  topic(/\b(plasma\w*|pocket ?option|usdt|bep20|bnb|bsc|binance|crypto|tether|karta)\b/,
    '**Plasma One et Pocket Option (USDT) :**\n1. Ouvre Services › Plasma One ou Pocket Option.\n2. Entre le nombre d’USDT voulu (les limites sont affichées sur la page).\n3. Colle l’adresse de réception USDT sur le réseau BNB Smart Chain (BEP20) : elle commence par 0x et contient 42 caractères.\n4. Vérifie le récapitulatif (taux en direct, frais, total en HTG), coche la confirmation, puis « Acheter maintenant ».\n\nLes USDT sont envoyés automatiquement et la page affiche la transaction. Un envoi vers une mauvaise adresse ou un autre réseau (TRON, Ethereum…) est perdu. Remboursement automatique si l’envoi échoue. Binance USDT et Karta arrivent bientôt.',
    '**Plasma One ak Pocket Option (USDT) :**\n1. Louvri Sèvis › Plasma One oswa Pocket Option.\n2. Mete kantite USDT ou vle a (limit yo parèt sou paj la).\n3. Kole adrès resepsyon USDT sou rezo BNB Smart Chain (BEP20) : li kòmanse ak 0x epi li gen 42 karaktè.\n4. Verifye rezime a (to an dirèk, frè, total an HTG), make konfimasyon an, epi peze « Acheter maintenant ».\n\nYo voye USDT yo otomatikman epi paj la montre tranzaksyon an. Yon voye sou move adrès oswa sou yon lòt rezo (TRON, Ethereum…) pèdi. Ranbousman otomatik si voye a echwe. Binance USDT ak Karta ap vini talè.',
    ['services']),

  topic(/\b(gifts?|cadeaux?|kado|cartes?|apple|itunes|netflix|nintendo|eshop|redeem|region)\b/,
    '**Cartes cadeaux (Apple, Netflix, Nintendo eShop USA) :** ce sont des cartes en USD, utilisables uniquement avec un compte de la région États-Unis (Netflix : compte des États-Unis facturé en USD). Vérifie la région de ton compte avant d’acheter.\n\nChoisis ton montant, puis « Acheter maintenant » : aucun e-mail ni identifiant n’est demandé. Ton code s’affiche dès la livraison et reste dans « Gift Codes ». Un pack en rupture de stock est bloqué. Les codes livrés ne sont pas remboursables.\n\nPour l’utiliser : Apple, dans l’échange de cartes cadeaux de ton compte ; Netflix, sur netflix.com/redeem ; Nintendo, dans le eShop avec « Utiliser un code ».',
    '**Kat kado (Apple, Netflix, Nintendo eShop USA) :** se kat an USD, ou ka sèvi ak yo sèlman ak yon kont rejyon Etazini (Netflix : kont Etazini ki peye an USD). Verifye rejyon kont ou anvan ou achte.\n\nChwazi montan ou, epi peze « Acheter maintenant » : yo pa mande imel ni idantifyan. Kòd ou a parèt le yo livre l epi li rete nan « Gift Codes ». Yon pak ki fini nan stòk bloke. Kòd yo deja livre pa ranbousab.\n\nPou itilize l : Apple, nan echanj kat kado kont ou ; Netflix, sou netflix.com/redeem ; Nintendo, nan eShop ak « Utiliser un code ».',
    ['services', 'gifts']),

  topic(/\b(depots?|depo|ajout\w*|fonds|moncash|natcash|txn|transcode|sms|alimenter|credit\w*|lajan|recharg\w* (mon |ton |le )?(solde|portefeuille|compte))\b/,
    '**Ajouter des fonds (MonCash ou NatCash) :**\n1. Ouvre Portefeuille › Dépôt et choisis MonCash ou NatCash.\n2. Envoie ton paiement au numéro officiel affiché sur la page, après avoir vérifié le nom du bénéficiaire.\n3. Copie le code du SMS : le Txn ID MonCash (12 chiffres) ou le TransCode NatCash (14 chiffres).\n4. Saisis-le et touche « Vérifier mon dépôt ».\n\nLe montant est lu dans le SMS : tu n’en saisis aucun. Un code ne peut servir qu’une fois. Si le code est « introuvable », attends que le SMS arrive au serveur puis réessaie ; après trop d’essais, patiente 15 minutes. Si le bouton est grisé, les dépôts sont temporairement suspendus : ne paie pas.',
    '**Ajoute lajan (MonCash oswa NatCash) :**\n1. Louvri Pòtfèy › Depo epi chwazi MonCash oswa NatCash.\n2. Voye peman ou sou nimewo ofisyèl ki parèt sou paj la, apre ou fin verifye non benefisyè a.\n3. Kopye kòd SMS la : Txn ID MonCash (12 chif) oswa TransCode NatCash (14 chif).\n4. Mete l epi peze « Vérifier mon dépôt ».\n\nYo li montan an nan SMS la : ou pa mete okenn. Yon kòd ka sèvi yon sèl fwa. Si kòd la « introuvable », tann SMS la rive sou sèvè a epi eseye ankò ; apre twòp eseye, tann 15 minit. Si bouton an gri, depo yo sispann pou kounye a : pa peye.',
    ['wallet']),

  topic(/\b(transfert\w*|transfer\w*|transfe|voyer|envoyer|envoi|nb|code portefeuille|code wallet|kod potfey|kod wallet)\b/,
    '**Transfert interne :** dans Portefeuille, touche « Transfert », saisis le code portefeuille du destinataire (format NB-XXXX), vérifie le nom affiché, indique le montant (minimum 25 HTG) et confirme.\n\nUn transfert envoyé ne peut pas être annulé, et tu ne peux pas t’envoyer de l’argent à toi-même. Ton propre code est affiché sous ton solde.',
    '**Transfè entèn :** nan Pòtfèy, peze « Transfert », mete kòd pòtfèy moun nan (fòma NB-XXXX), verifye non ki parèt la, mete montan an (minimòm 25 HTG) epi konfime.\n\nYon transfè ki pati pa ka anile, epi ou pa ka voye lajan bay tèt ou. Kòd pa w la parèt anba balans ou.',
    ['wallet']),

  topic(/\b(retrait\w*|retire\w*|retrer?|retre|cash ?out|withdraw\w*|sortir)\b/,
    '**Retrait :** dans Portefeuille, touche « Retrait », indique le montant (minimum 100 HTG), le réseau (par exemple moncash, natcash ou usdt_trc20) et la destination, puis confirme.\n\nLe montant est bloqué tout de suite et la demande est payée après vérification manuelle. Vérifie bien la destination avant de confirmer.',
    '**Retrè :** nan Pòtfèy, peze « Retrait », mete montan an (minimòm 100 HTG), rezo a (pa egzanp moncash, natcash oswa usdt_trc20) ak destinasyon an, epi konfime.\n\nMontan an bloke touswit epi yo peye demann lan apre yon verifikasyon manyèl. Verifye destinasyon an byen anvan ou konfime.',
    ['wallet']),

  topic(/\b(parrain\w*|filleul\w*|invit\w*|referral|parenaj|parena|fiyel|bonus|nova[a-hj-np-z2-9]{0,6})\b/,
    '**Parrainage :** dans Compte › Parrainage, tu trouves ton code (NOVA suivi de 6 caractères) et un lien à partager. Tu reçois 0,5 % de chaque dépôt MonCash ou NatCash vérifié de tes filleuls, crédité automatiquement sur ton portefeuille, sans rien retirer à leur compte.\n\nSi tu as été invité, saisis le code de ton parrain au même endroit avant ton premier dépôt.',
    '**Parenaj :** nan Kont › Parenaj, ou jwenn kòd ou (NOVA ak 6 karaktè) ak yon lyen pou pataje. Ou resevwa 0,5 % nan chak depo MonCash oswa NatCash verifye fiyèl ou yo, kredite otomatikman nan pòtfèy ou, san yo pa retire anyen nan kont yo.\n\nSi yo envite w, mete kòd parenn ou an menm kote a anvan premye depo ou.',
    ['account']),

  topic(/\b(avis|notes?|etoiles?|etwal|review\w*|commentaires?|temoignages?)\b/,
    '**Avis :** quand une commande est terminée, un bouton « Laisser un avis » apparaît dans Mes commandes. Tu choisis une note de 1 à 5 étoiles, tu peux ajouter un commentaire (300 caractères maximum) et choisir d’afficher ou non ton prénom.',
    '**Avi :** lè yon kòmand fini, yon bouton « Laisser un avis » parèt nan Kòmand mwen. Ou chwazi yon nòt de 1 a 5 etwal, ou ka ajoute yon kòmantè (300 karaktè maksimòm) epi chwazi si ou vle montre premye non ou oswa non.',
    ['orders']),

  topic(/\b(notif\w*|alertes?|push|cloche)\b/,
    '**Notifications :** touche la cloche en haut de l’écran, ou Compte › Notifications, pour lire tes alertes (dépôts, commandes, portefeuille). « Notifications sur ce téléphone » dans Compte te prévient quand un dépôt est crédité ou qu’une commande est livrée.',
    '**Notifikasyon :** peze klòch la anwo ekran an, oswa Kont › Notifikasyon, pou li alèt ou yo (depo, kòmand, pòtfèy). « Notifications sur ce téléphone » nan Kont lan avèti w lè yo kredite yon depo oswa lè yo livre yon kòmand.',
    ['account']),

  topic(/\b(delais?|combien de temps|temps de livraison|duree|konbyen tan|lontan|rapide|instantane\w*|minutes?|heures?)\b/,
    '**Délais :** les recharges de jeux, les cartes cadeaux et les envois d’USDT sont traités automatiquement, en général en quelques minutes. Suis l’avancement sur la page de la commande, puis dans « Commandes ». Un dépôt est crédité dès que le code du SMS est vérifié. Un retrait est payé après vérification manuelle.\n\nSi une livraison prend plus de temps que prévu, ne repaie pas : ta commande reste suivie.',
    '**Dele :** rechaj jwèt yo, kat kado yo ak voye USDT yo trete otomatikman, an jeneral nan kèk minit. Swiv avansman an sou paj kòmand lan, apre sa nan « Commandes ». Yon depo kredite le kòd SMS la verifye. Yon retrè peye apre yon verifikasyon manyèl.\n\nSi yon livrezon pran plis tan, pa repeye : kòmand ou an toujou swiv.',
    ['orders']),

  topic(/\b(comment (commander|acheter|payer|passer)|commander|acheter|achat\w*|achte|komande|kijan pou m (achte|komande)|payer|peye)\b/,
    '**Commander :**\n1. Si besoin, ajoute des fonds dans Portefeuille › Dépôt.\n2. Ouvre Services et choisis ton service (« Bientôt » = pas encore ouvert).\n3. Choisis ton pack ou ton montant et renseigne l’ID ou l’adresse demandé.\n4. Coche la confirmation, puis touche « Acheter maintenant » : ton solde est débité tout de suite.\n\nTu paies uniquement avec ton solde en HTG. Le suivi est dans « Commandes ».',
    '**Kòmande :**\n1. Si w bezwen, ajoute lajan nan Pòtfèy › Depo.\n2. Louvri Sèvis epi chwazi sèvis ou (« Bientôt » = poko louvri).\n3. Chwazi pak ou oswa montan ou epi ranpli ID oswa adrès yo mande a.\n4. Make konfimasyon an, epi peze « Acheter maintenant » : balans ou debite touswit.\n\nOu peye sèlman ak balans ou an HTG. Swivi a nan « Commandes ».',
    ['services', 'wallet']),

  topic(/\b(suiv\w*|swiv\w*|statuts?|estati|commandes?|kommand\w*|komand\w*|livraison\w*|livr\w*|ou est|historique)\b/,
    '**Suivre une commande :** ouvre l’onglet « Commandes ». Chaque commande affiche son statut : En attente, En cours, Terminée, Livrée, Annulée, Échouée ou Remboursée. Tu peux filtrer par statut. Le numéro de commande (8 caractères) est sur la page de suivi.',
    '**Swiv yon kòmand :** louvri onglè « Commandes ». Chak kòmand montre estati li : An atant, Ap trete, Fini, Livre, Anile, Echwe oswa Ranbouse. Ou ka filtre pa estati. Nimewo kòmand lan (8 karaktè) sou paj swivi a.',
    ['orders']),

  topic(/\b(solde|balance|balans|portefeuille|potfey|wallet)\b/,
    '**Portefeuille :** ton solde est en gourdes (HTG). Les boutons Dépôt, Transfert, Retrait et Achat sont en haut, et l’historique est filtrable (dépôts, achats, transferts, retraits). Ton code portefeuille (NB-XXXX) est sous le solde, et l’icône en forme d’œil masque le montant.\n\nSi un bouton est grisé, l’opération est temporairement suspendue.',
    '**Pòtfèy :** balans ou an goud (HTG). Bouton Depo, Transfè, Retrè ak Acha yo anwo, epi istorik la ka filtre (depo, acha, transfè, retrè). Kòd pòtfèy ou (NB-XXXX) anba balans lan, epi ikòn je a kache montan an.\n\nSi yon bouton gri, operasyon an sispann pou kounye a.',
    ['wallet']),

  topic(/\b(sessions?|expire\w*|deconnect\w*|connexion|connecter|login|log in|mot de passe|modpas|password|konekte|google|inscri\w*|creer (un )?compte|kreye|e-?mail|imel|compte|kont)\b/,
    '**Compte et connexion :** tu peux te connecter avec e-mail et mot de passe (8 caractères minimum) ou avec Google. Pour changer ton mot de passe : Compte › Changer le mot de passe (il faut ton mot de passe actuel ; impossible pour un compte Google).\n\nLa modification de l’adresse e-mail et la réinitialisation d’un mot de passe oublié ne sont pas encore disponibles : écris-nous sur WhatsApp. Si tu vois « Session expirée », recharge la page ou reconnecte-toi.',
    '**Kont ak koneksyon :** ou ka konekte ak imel ak modpas (omwen 8 karaktè) oswa ak Google. Pou chanje modpas ou : Kont › Changer le mot de passe (ou bezwen modpas aktyèl ou ; sa pa posib pou yon kont Google).\n\nChanje adrès imel la ak reyinisyalize yon modpas ou bliye poko disponib : ekri nou sou WhatsApp. Si w wè « Session expirée », rechaje paj la oswa konekte ankò.',
    ['account'], true),

  topic(/\b(services?|sevis|disponibles?|disponib|prix|cout\w*|koute|tarifs?|konbyen|catalogue|bientot|liste|htg|gourdes?)\b/,
    '**Services :** ouvre l’onglet Services.\n• Jeux : Free Fire (serveur NA), PUBG Mobile (Global), Blood Strike, Poppo Live.\n• Cartes cadeaux USA : Apple, Netflix, Nintendo eShop.\n• Finance et crypto : Plasma One, Pocket Option.\n\nUn service s’ouvre au toucher ; « Bientôt » veut dire qu’il n’est pas encore ouvert. Tous les prix sont en HTG et s’affichent sur la page du service avant l’achat.',
    '**Sèvis :** louvri onglè Sèvis la.\n• Jwèt : Free Fire (sèvè NA), PUBG Mobile (Global), Blood Strike, Poppo Live.\n• Kat kado Etazini : Apple, Netflix, Nintendo eShop.\n• Finans ak kripto : Plasma One, Pocket Option.\n\nYon sèvis louvri lè w manyen l ; « Bientôt » vle di li poko louvri. Tout pri yo an HTG epi yo parèt sou paj sèvis la anvan acha a.',
    ['services']),

  topic(/\b(nova boost|c'est quoi|cest quoi|qu'est[- ]ce que|kisa|presentation|a propos)\b/,
    '**Nova Boost** est une plateforme de services numériques : recharges de jeux, cartes cadeaux, finance et crypto, avec un portefeuille en gourdes (HTG) et le suivi de tes commandes au même endroit. Demande-moi un sujet : dépôt, commande, services, transfert, retrait…',
    '**Nova Boost** se yon platfòm sèvis nimerik : rechaj jwèt, kat kado, finans ak kripto, ak yon pòtfèy an goud (HTG) epi swivi kòmand ou yo nan yon sèl kote. Mande m yon sijè : depo, kòmand, sèvis, transfè, retrè…',
    ['services']),

  topic(/\b(salut|bonjour|bonsoir|hello|hi|hey|coucou|bonjou|bonswa|alo|sak pase)\b/,
    'Salut ! Dis-moi ce que tu veux savoir : dépôt, commande, services, transfert, retrait, cartes cadeaux…',
    'Bonjou ! Di m sa w vle konnen : depo, kòmand, sèvis, transfè, retrè, kat kado…')
];

const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function answer(text) {
  const q = norm(text);
  return TOPICS.find(t => t.re.test(q)) || null;
}

const CSS = `
#nba{position:fixed;right:12px;bottom:calc(92px + env(safe-area-inset-bottom,0px));z-index:900;color:#f8f8fb;font-family:inherit}
#nba *{box-sizing:border-box}
#nba-launch{display:grid;place-items:center;width:50px;height:50px;padding:0;border:2px solid #19c6e6;border-radius:50%;background:#0b1220;color:#19c6e6;box-shadow:0 8px 28px #0891b266;cursor:pointer;transition:transform .25s ease,opacity .25s ease}
#nba-launch svg{width:26px;height:26px}
#nba-launch.away{transform:translateX(90px);opacity:0;pointer-events:none}
#nba-panel{display:none;position:fixed;right:12px;bottom:calc(152px + env(safe-area-inset-bottom,0px));width:min(390px,calc(100vw - 24px));height:min(560px,calc(100dvh - 200px));background:#11131b;border:1px solid #2b3a55;border-radius:22px;overflow:hidden;box-shadow:0 20px 70px #0009;flex-direction:column}
#nba-panel.open{display:flex}
#nba-panel.kb{top:var(--nba-top,8px);bottom:auto;height:var(--nba-h,calc(100dvh - 16px));max-height:560px}
.nba-head{display:flex;align-items:center;gap:10px;padding:13px 14px;background:#151a27;border-bottom:1px solid #292d3b;flex:none}
.nba-head>div{flex:1;min-width:0}
.nba-title{font-weight:800}.nba-sub{font-size:12px;color:#aeb4c2;margin-top:2px}
.nba-lang,.nba-close{flex:none;height:36px;border:1px solid #304363;border-radius:999px;background:transparent;color:#bcd7ff;font:inherit;font-size:12px;font-weight:700;cursor:pointer}
.nba-lang{padding:0 12px}.nba-close{width:36px;font-size:22px;border-radius:10px}
#nba-msgs{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:14px;display:flex;flex-direction:column;gap:10px}
.nba-msg{max-width:90%;padding:11px 13px;border-radius:15px;line-height:1.45;font-size:14px;overflow-wrap:anywhere}
.nba-msg.bot{align-self:flex-start;background:#1b2030;border-bottom-left-radius:5px}
.nba-msg.user{align-self:flex-end;background:#2563eb;color:#fff;border-bottom-right-radius:5px}
.nba-msg p{margin:0 0 7px}.nba-msg p:last-child,.nba-msg ol:last-child{margin-bottom:0}
.nba-msg ol{margin:0 0 7px;padding-left:20px}.nba-msg li{margin:0 0 4px}.nba-msg strong{color:#fff}
.nba-actions{align-self:flex-start;display:flex;flex-wrap:wrap;gap:7px;max-width:95%}
.nba-act{display:inline-block;border:0;border-radius:999px;background:linear-gradient(135deg,#3986f6,#19c6e6);color:#07101d;padding:9px 14px;font:inherit;font-size:13px;font-weight:800;text-decoration:none;cursor:pointer}
.nba-sug,.nba-quick button{border:1px solid #304363;border-radius:999px;background:#151a27;color:#dbeafe;padding:8px 11px;font:inherit;font-size:12px;cursor:pointer}
.nba-quick{display:flex;flex-wrap:wrap;gap:7px;padding:0 12px 10px;flex:none}
.nba-form{display:flex;gap:8px;padding:12px;border-top:1px solid #292d3b;background:#151a27;flex:none}
#nba-input{min-width:0;flex:1;border:1px solid #304363;border-radius:13px;background:#0d1320;color:#f8f8fb;padding:12px;font:inherit;font-size:16px}
#nba-send{border:0;border-radius:13px;background:#19c6e6;color:#06202a;font:inherit;font-weight:800;padding:0 15px;cursor:pointer}
.nba-note{font-size:11px;color:#8d96a8;text-align:center;padding:0 12px 9px;background:#151a27;flex:none}
`;

const BOT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.4 7.5L3 21l1.6-5.4A8.5 8.5 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" stroke-width="2.6"/></svg>';

function init() {
  if (document.getElementById('nba')) return;
  let lang = 'fr';
  try {
    const saved = localStorage.getItem('nb_as_lang');
    if (saved === 'fr' || saved === 'ht') lang = saved;
    else if (/^(ht|hat)/i.test(navigator.language || '')) lang = 'ht';
  } catch { /* sans effet */ }
  const T = () => UI[lang];

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const root = document.createElement('div');
  root.id = 'nba';
  root.innerHTML = `<section id="nba-panel" role="dialog" aria-labelledby="nba-title">
    <header class="nba-head"><div><div class="nba-title" id="nba-title">${NAME}</div><div class="nba-sub" id="nba-sub"></div></div><button type="button" class="nba-lang" id="nba-lang"></button><button type="button" class="nba-close" id="nba-close">×</button></header>
    <div id="nba-msgs" aria-live="polite"></div>
    <div class="nba-quick" id="nba-quick"><button type="button" data-k="deposit"></button><button type="button" data-k="track"></button><button type="button" data-k="services"></button><button type="button" data-k="gift"></button></div>
    <form class="nba-form" id="nba-form"><input id="nba-input" maxlength="300" autocomplete="off"><button id="nba-send" type="submit"></button></form>
    <div class="nba-note" id="nba-note"></div></section>
    <button type="button" id="nba-launch" aria-expanded="false" aria-controls="nba-panel">${BOT_ICON}</button>`;
  document.body.append(root);

  const $ = id => root.querySelector('#' + id);
  const panel = $('nba-panel'), launch = $('nba-launch'), msgs = $('nba-msgs'), input = $('nba-input'), form = $('nba-form'), quick = $('nba-quick');
  const QUICK_Q = { deposit: { fr: 'Comment ajouter des fonds ?', ht: 'Kijan pou m ajoute lajan ?' }, track: { fr: 'Comment suivre ma commande ?', ht: 'Kijan pou m swiv kòmand mwen ?' }, services: { fr: 'Quels services sont disponibles ?', ht: 'Ki sèvis ki disponib ?' }, gift: { fr: 'Où trouver mon Gift Code ?', ht: 'Ki kote m jwenn Gift Code mwen ?' } };
  let started = false;

  const scrollDown = () => { msgs.scrollTop = msgs.scrollHeight; };

  // Mise en forme sûre (aucun HTML injecté) : **gras**, listes numérotées, paragraphes.
  function inline(parent, text) {
    String(text).split('**').forEach((part, i) => {
      if (!part) return;
      if (i % 2) { const b = document.createElement('strong'); b.textContent = part; parent.append(b); }
      else parent.append(document.createTextNode(part));
    });
  }
  function rich(node, text) {
    let list = null;
    String(text).split('\n').forEach(raw => {
      const line = raw.trim();
      if (!line) { list = null; return; }
      const ol = line.match(/^\d+[.)]\s+(.*)$/);
      if (ol) {
        if (!list) { list = document.createElement('ol'); node.append(list); }
        const li = document.createElement('li'); inline(li, ol[1]); list.append(li);
      } else {
        list = null;
        const p = document.createElement('p'); inline(p, line); node.append(p);
      }
    });
  }
  function addMsg(text, role) {
    const n = document.createElement('div');
    n.className = 'nba-msg ' + role;
    if (role === 'user') n.textContent = text; else rich(n, text);
    msgs.append(n);
    scrollDown();
  }
  function addActions(gos, sugs, support) {
    const wrap = document.createElement('div');
    wrap.className = 'nba-actions';
    (gos || []).forEach(page => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'nba-act'; b.textContent = T().go[page];
      b.addEventListener('click', () => { toggle(false); document.querySelector(`.navitem[data-tab="${page}"]`)?.click(); });
      wrap.append(b);
    });
    if (support) {
      const a = document.createElement('a');
      a.className = 'nba-act'; a.href = SUPPORT_URL; a.target = '_blank'; a.rel = 'noopener'; a.textContent = T().wa;
      wrap.append(a);
    }
    (sugs || []).forEach(q => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'nba-sug'; b.textContent = q;
      b.addEventListener('click', () => ask(q));
      wrap.append(b);
    });
    if (wrap.children.length) { msgs.append(wrap); scrollDown(); }
  }

  function applyLang() {
    const t = T();
    $('nba-sub').textContent = t.sub;
    quick.querySelectorAll('button').forEach(b => { b.textContent = t.quick[b.dataset.k]; });
    input.placeholder = t.placeholder;
    input.setAttribute('aria-label', t.placeholder);
    $('nba-send').textContent = t.send;
    $('nba-note').textContent = t.note;
    $('nba-close').setAttribute('aria-label', t.close);
    launch.setAttribute('aria-label', t.open);
    $('nba-lang').textContent = t.lang;
    $('nba-lang').setAttribute('aria-label', t.langLabel);
    const w = msgs.querySelector('[data-welcome]');
    if (w) { w.textContent = ''; rich(w, t.welcome); }
  }
  const welcome = document.createElement('div');
  welcome.className = 'nba-msg bot';
  welcome.dataset.welcome = '1';
  msgs.append(welcome);
  applyLang();

  async function ask(text) {
    const q = String(text).trim();
    if (!q) return;

    // Nova est une aide FAQ locale : aucune authentification ni requête réseau.
    started = true;
    quick.style.display = 'none';
    msgs.querySelectorAll('.nba-actions').forEach(n => n.remove());
    addMsg(q, 'user');
    const found = answer(q);
    if (found) { addMsg(found[lang], 'bot'); addActions(found.go, [], found.wa); }
    else { addMsg(T().fallback, 'bot'); addActions([], T().fallbackSug); }
  }

  // Clavier mobile : le panneau suit la zone réellement visible.
  let focused = false;
  const baseH = () => baseH.v || (baseH.v = window.visualViewport ? window.visualViewport.height : window.innerHeight);
  function syncViewport() {
    const vv = window.visualViewport;
    if (!vv) return;
    if (vv.height > baseH()) baseH.v = vv.height;
    const shown = focused && panel.classList.contains('open') && baseH() - vv.height > 120 && vv.scale <= 1.05;
    panel.classList.toggle('kb', shown);
    if (shown) {
      panel.style.setProperty('--nba-top', Math.round(vv.offsetTop + 4) + 'px');
      panel.style.setProperty('--nba-h', Math.max(180, Math.min(560, Math.round(vv.height - 8))) + 'px');
    }
    launch.style.visibility = shown ? 'hidden' : '';
  }
  input.addEventListener('focus', () => { focused = true; syncViewport(); });
  input.addEventListener('blur', () => { focused = false; syncViewport(); });
  window.visualViewport?.addEventListener('resize', syncViewport, { passive: true });

  function toggle(open) {
    panel.classList.toggle('open', open);
    launch.setAttribute('aria-expanded', String(open));
    if (open) { launch.classList.remove('away'); input.focus({ preventScroll: true }); syncViewport(); }
    else { focused = false; panel.classList.remove('kb'); launch.style.visibility = ''; if (document.activeElement === input) input.blur(); }
  }

  let idle;
  const slideAway = () => {
    if (panel.classList.contains('open')) return;
    launch.classList.add('away');
    clearTimeout(idle);
    idle = setTimeout(() => launch.classList.remove('away'), 700);
  };
  window.addEventListener('scroll', slideAway, { passive: true, capture: true });

  launch.addEventListener('click', () => toggle(!panel.classList.contains('open')));
  $('nba-close').addEventListener('click', () => toggle(false));
  $('nba-lang').addEventListener('click', () => {
    lang = lang === 'fr' ? 'ht' : 'fr';
    try { localStorage.setItem('nb_as_lang', lang); } catch { /* sans effet */ }
    applyLang();
  });
  // Garder le clavier ouvert quand on touche Kreyòl, Envoyer ou une suggestion.
  [$('nba-lang'), $('nba-send'), quick].forEach(el => ['pointerdown', 'mousedown'].forEach(ev => el.addEventListener(ev, e => { if (e.target.closest('button')) e.preventDefault(); })));
  quick.addEventListener('click', e => { const b = e.target.closest('button'); if (b) ask(QUICK_Q[b.dataset.k][lang]); });
  form.addEventListener('submit', e => { e.preventDefault(); const v = input.value; input.value = ''; ask(v); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel.classList.contains('open')) toggle(false); });
  void started;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
