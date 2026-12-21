# Publier une annonce (bannière + cloche)

Une annonce est une ligne de `user_notifications` dont `kind` vaut `announcement`, une par compte.
Elle s'affiche en bannière sous l'en-tête jusqu'à ce que le client la ferme (ou ouvre la cloche), et compte dans la
pastille de la cloche. Le texte est affiché tel quel, sans mise en forme : un titre court et une ou deux phrases.

## Tester sur un seul compte

```sql
INSERT INTO public.user_notifications (user_id, kind, title, body)
SELECT id, 'announcement', '🔥 Titre de l''annonce', 'Texte de l''annonce.'
FROM public.profiles WHERE email = 'ton-adresse@exemple.com';
```

## Envoyer à tous les comptes

```sql
INSERT INTO public.user_notifications (user_id, kind, title, body)
SELECT id, 'announcement', '🔥 Titre de l''annonce', 'Texte de l''annonce.'
FROM public.profiles;
```

Pour ne pas doubler un compte qui l'a déjà reçue, ajouter :
`WHERE NOT EXISTS (SELECT 1 FROM public.user_notifications n WHERE n.user_id = profiles.id AND n.kind = 'announcement' AND n.title = '🔥 Titre de l''annonce')`.

## Corriger ou retirer une annonce

Tant qu'elle n'a pas été lue (`read_at IS NULL`), elle peut être corrigée ou supprimée sans laisser de trace :

```sql
UPDATE public.user_notifications SET body = 'Nouveau texte.'
WHERE kind = 'announcement' AND title = '🔥 Titre de l''annonce' AND read_at IS NULL;

DELETE FROM public.user_notifications
WHERE kind = 'announcement' AND title = '🔥 Titre de l''annonce' AND read_at IS NULL;
```

## À savoir

- Les clients abonnés aux notifications sur leur téléphone (Compte, puis « Notifications sur ce téléphone ») reçoivent
  aussi l'annonce en push dans les 24 h qui suivent l'insertion.
- Seule l'annonce non lue la plus récente s'affiche en bannière ; fermer la bannière marque lues les annonces en attente.
- Les autres types de notification (commande, dépôt, USDT envoyés…) alimentent la pastille mais jamais la bannière.
