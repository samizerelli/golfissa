# Guide pas-à-pas : activer « Continuer avec Google » sur GolFissa (Web, iPhone et Android)

> **Bonne nouvelle :** un **seul** client OAuth 2.0 de type **Application Web** dans Google Cloud suffit pour le site **www.golfissa.com**, l’app **iPhone** et l’app **Android**.
>
> Pourquoi ? Google bloque les WebViews intégrées. Sur iOS comme sur Android, l’app GolFissa ouvre automatiquement le navigateur système (Safari intégré / Chrome Custom Tabs) sur `https://www.golfissa.com/connexion?mobile_google=<ticket>`, qui passe par le même callback serveur `https://www.golfissa.com/api/auth/callback/google`, puis renvoie l’utilisateur dans l’app via `/api/mobile/oauth/complete` et un échange sécurisé à usage unique.

---

## Étape 1 — Créer ou ouvrir le projet Google Cloud (1 min)

1. Ouvre [Google Cloud Console](https://console.cloud.google.com/) avec le compte Google propriétaire du projet GolFissa.
2. En haut à gauche, sélectionne ton projet **GolFissa** (ou clique sur **Nouveau projet** → nom `GolFissa` → **Créer**).

---

## Étape 2 — Configurer l’écran de consentement OAuth (2 min)

Dans le menu de gauche : **Google Auth Platform** (ou **API et services → Écran de consentement OAuth**).

1. **Branding / Informations sur l’application** :
   - **Nom de l’application** : `GolFissa`
   - **E-mail d’assistance utilisateur** : `contact@golfissa.com`
   - **Logo** *(facultatif)* : icône GolFissa carrée (≤ 1 Mo)
   - **Page d’accueil** : `https://www.golfissa.com`
   - **Politique de confidentialité** : `https://www.golfissa.com/confidentialite`
   - **Conditions d’utilisation** : `https://www.golfissa.com/conditions`
   - **Domaines autorisés** : `golfissa.com`
   - **Coordonnées du développeur** : `contact@golfissa.com`
2. **Audience** :
   - Type : **Externe**
   - Statut de publication : clique sur **Publier l’application** (**En production**).
     *(Indispensable : en mode « Test », seuls les comptes ajoutés à la main pourraient se connecter.)*
3. **Accès aux données (Scopes)** :
   - Ne demander **aucun scope supplémentaire** au-delà des 3 scopes non sensibles de base :
     - `openid`
     - `email` (`.../auth/userinfo.email`)
     - `profile` (`.../auth/userinfo.profile`)
   - Comme aucun scope sensible ou restreint n’est demandé, **aucune validation Google préalable** n’est requise : l’accès est actif immédiatement.

---

## Étape 3 — Créer l’identifiant client OAuth 2.0 (1 min)

Dans le menu **Google Auth Platform → Clients** (ou **API et services → Identifiants → + Créer des identifiants → ID client OAuth**) :

1. **Type d’application** : **Application Web** *(ce seul client couvre le site, iOS et Android)*.
2. **Nom** : `GolFissa Web & Mobile`
3. **Origines JavaScript autorisées** :
   - `https://www.golfissa.com`
   - *(optionnel pour tests en local)* `http://localhost:5173`
4. **URI de redirection autorisés** :
   - `https://www.golfissa.com/api/auth/callback/google`
   - *(optionnel pour tests en local)* `http://localhost:5173/api/auth/callback/google`
5. Clique sur **Créer**, puis copie les deux valeurs affichées :
   - **ID client** (`...apps.googleusercontent.com`)
   - **Code secret du client** (`GOCSPX-...`)

> **Notes techniques vérifiées dans le code :**
> - Le serveur GolFissa verrouille explicitement les scopes Google à `openid email profile` (`server/auth/config.ts`).
> - L’option `allowDangerousEmailAccountLinking: true` est déjà active : un joueur qui avait déjà créé un compte par e-mail + mot de passe et clique sur « Continuer avec Google » avec le même e-mail vérifié retrouve automatiquement son compte existant (amis, parties, favoris, avis).
> - **Bouton « Se connecter avec Apple » sur le site web** : laisser la variable Netlify `AUTH_APPLE_WEB_BUTTON` **non définie** (bouton masqué sur le web, tandis que « Se connecter avec Apple » natif reste actif dans l’app iPhone) tant que l’alerte Chrome Safe Browsing n’est pas confirmée comme définitivement disparue.

---

## Étape 4 — Poser les 2 variables dans Netlify (1 min)

1. Ouvre [Netlify](https://app.netlify.com/) → projet **GolFissa** → **Site configuration → Environment variables**.
2. Ajoute ces 2 variables sur le contexte **Production** (cocher **Contains secret value** pour le secret) :
   - `AUTH_GOOGLE_ID` = *(ID client copié à l’étape 3)*
   - `AUTH_GOOGLE_SECRET` = *(Code secret copié à l’étape 3)*
3. Lance **Deploys → Trigger deploy → Deploy site**.

---

## Étape 5 — Vérification rapide après redéploiement

1. **API** : ouvrir `https://www.golfissa.com/api/auth-providers` → vérifier `"google": true` (et `"apple": false`).
2. **Site web** : sur `https://www.golfissa.com/connexion`, cliquer sur **Continuer avec Google** → vérifier que l’écran Google affiche « GolFissa » et demande uniquement le nom, l’e-mail et la photo de profil → vérifier l’arrivée sur `/profil`.
3. **Rattachement à un compte existant** : tester avec un e-mail déjà inscrit par mot de passe → vérifier qu’aucun doublon de compte n’est créé et que l’historique (favoris, amis, parties) est conservé.
4. **App iPhone & App Android** : toucher **Continuer avec Google** → ouverture Safari intégré / Chrome Custom Tabs → connexion Google → fermeture automatique de l’onglet et retour connecté dans l’app.
5. **Lien de connexion par e-mail (site + apps)** : demander un lien magique → toucher le lien dans l’e-mail → retour connecté dans l’app (ou sur `/profil` sur le web).
