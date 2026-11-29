AS DE LA TRAQUE — SITE WEB (VERSION DE DÉPART)
================================================

Le dossier contient :
- index.html       Interface du classement
- styles.css      Thème sombre/or
- app.js          Connexion Supabase et affichage dynamique
- schema.sql       Tables, permissions, règles du Ladder et 6 joueurs initiaux

IMPORTANT
---------
Je ne peux pas publier le site sur tes comptes à ta place sans accès/autorisation.
Ce paquet est prêt à configurer et à héberger gratuitement sur Cloudflare Pages + Supabase.

ÉTAPE 1 — Créer la base de données
----------------------------------
1. Va sur https://supabase.com/ et crée un compte/projet gratuit.
2. Dans ton projet, ouvre SQL Editor > New query.
3. Copie-colle tout le contenu de schema.sql puis clique Run.
4. Dans Authentication > Providers, garde Email activé.
5. Dans Authentication > URL Configuration, ajoute l'URL du site après déploiement.

ÉTAPE 2 — Configurer le site
----------------------------
1. Dans Supabase > Project Settings > API, copie :
   - Project URL
   - anon/public key
2. Ouvre app.js.
3. Remplace :
   PASTE_YOUR_SUPABASE_PROJECT_URL
   PASTE_YOUR_SUPABASE_ANON_KEY
   par les deux valeurs de ton projet.
4. Ne mets JAMAIS la service_role key dans app.js ou dans un site public.

ÉTAPE 3 — Créer ton compte administrateur
-----------------------------------------
1. Déploie le site (étape 4), ouvre-le et crée ton compte.
2. Dans Supabase > SQL Editor, exécute en remplaçant l'adresse :
   update public.profiles
   set role = 'admin'
   where id = (select id from auth.users where email = 'TON-EMAIL');
3. Les comptes créés ensuite ont le rôle visiteur par défaut.
4. Pour nommer un modérateur :
   update public.profiles
   set role = 'moderator'
   where id = (select id from auth.users where email = 'EMAIL-DU-MODÉRATEUR');

ÉTAPE 4 — Héberger gratuitement sur Cloudflare Pages
----------------------------------------------------
Option simple :
1. Crée un compte sur https://github.com/ et un dépôt privé ou public.
2. Téléverse les quatre fichiers du dossier à la racine du dépôt.
3. Crée un compte sur https://dash.cloudflare.com/
4. Workers & Pages > Create > Pages > Connect to Git.
5. Choisis ton dépôt.
6. Framework preset : None.
7. Build command : laisse vide.
8. Build output directory : /
9. Déploie. Cloudflare fournit une adresse *.pages.dev.

ÉTAPE 5 — Autoriser l'adresse du site
-------------------------------------
Dans Supabase > Authentication > URL Configuration :
- Site URL : ton adresse Cloudflare Pages
- Redirect URLs : ajoute aussi cette adresse.

RÈGLES DU LADDER
----------------
- Le challenger doit être exactement une place sous le défenseur.
- Si le challenger gagne, les deux joueurs échangent leurs positions.
- Si le défenseur gagne, les positions restent identiques.
- Le duel et les statistiques des deux joueurs sont enregistrés dans la base.
- Seuls les comptes avec rôle moderator ou admin peuvent enregistrer un duel.
- Tous les visiteurs peuvent consulter le classement.

LIMITES / À SAVOIR
------------------
- Le site de départ gère la consultation, la connexion et l'enregistrement des duels.
- La gestion graphique (ajout/suppression de joueurs, édition des pseudos, page historique détaillée)
  n'est pas encore incluse : ces opérations se font dans Supabase.
- Le forfait gratuit des services a des limites et peut évoluer.
- Pour un site public, active la confirmation d'adresse courriel et utilise des mots de passe uniques.
