# Déclarations boutiques (Apple App Privacy & Google Play Sécurité des données) — Impact P0 + P1

> **Date** : 10 décembre 2026 (mise à jour « B protégé ») · **À destination de Claude & Sami** (ne rien soumettre automatiquement ; contrôle avant la prochaine mise à jour des fiches).

## Synthèse conformité

- **Exemption CNIL préservée** : mesure d’audience 100 % propriétaire (aucun SDK tiers), zéro adresse IP enregistrée, zéro empreinte appareil (*fingerprinting*), zéro `user_id` dans `analytics_events` et `outbound_clicks` (uniquement le booléen anonyme `is_authenticated`), nom de domaine référent seul (jamais l’URL complète), purge automatique à 13 mois pour l’audience (`analytics_events`) et **90 jours** pour les lignes détaillées `outbound_clicks` (`purgeExpiredAnalytics(13, 90)` dans `netlify/functions/reminders.mts`).
- **Clics sortants « B protégé »** : plus aucun `session_id` ni `install_id` brut stocké dans `outbound_clicks` — uniquement une empreinte journalière `HMAC-SHA256` avec sel aléatoire détruit chaque jour (zéro corrélation inter-jours).
- **Apple ATT (App Tracking Transparency) : NON requis**. GolFissa ne lit aucun IDFA, ne fait aucun pistage inter-apps/inter-sites, ne partage aucune donnée avec des régies publicitaires ou courtiers de données et n’affiche aucune publicité.
- **Google Advertising ID : NON utilisé** (déclaration « Non » inchangée dans Play Console).
- **Politique de confidentialité** : mise à jour dans `src/pages/LegalPages.tsx` (version du 10 décembre 2026, FR/EN/ES/DE/NL).

---

## 1. Apple App Store Connect — *App Privacy* (Confidentialité de l’app)

Vérifier les 3 catégories suivantes lors de la mise à jour (aucun changement sur les données de compte déjà déclarées) :

| Catégorie Apple | Collectée ? | Liée à l’identité de l’utilisateur ? | Utilisée pour le suivi (Tracking / ATT) ? | Finalité(s) à cocher | Ce qui correspond à P0 + P1 |
|---|---|---|---|---|---|
| **Données d’utilisation → Interactions avec le produit** (*Product Interaction*) | **Oui** *(déjà déclaré)* | **Non** | **Non** | **Analyse** (*Analytics*), **Fonctionnalité de l’app** (*App Functionality*) | Événements anonymes (`search`, `search_no_result`, `price_compare_open`, `session_start`, `utm_*`/domaine d’origine, booléen `connecté oui/non` sans identifiant de compte) + clics sortants côté serveur `GET /go/:offer` (`outbound_clicks` avec filtrage anti-fraude). |
| **Identifiants → Identifiant d’appareil** (*Device ID*) | **Oui** *(déjà déclaré)* | **Non** | **Non** | **Analyse** (*Analytics*) | Identifiant aléatoire propre à l’installation (`gf.iid` / `session_id`) servant à dédoublonner les visites et filtrer les doublons 30 min / rafales sur `/go/`. Jamais d’IDFA ni de liaison inter-apps. |
| **Localisation → Localisation approximative** (*Coarse Location*) | **Oui** *(déjà déclaré)* | **Non** | **Non** | **Fonctionnalité de l’app** + **Analyse** | Pays / région / ville approximatifs déduits par le CDN Netlify sur `/api/t` et `/go/:offer` (sans jamais stocker l’IP ni les coordonnées GPS). |
| **Coordonnées → Nom, Adresse e-mail** (*Name, Email Address*) | **Oui** *(déjà déclaré, facultatif)* | **Oui** *(si compte créé)* | **Non** | **Fonctionnalité de l’app** | Inscription e-mail, lien magique mobile, Sign in with Apple et **Continuer avec Google** (`openid`, `email`, `profile` uniquement). |

**Point d’attention Apple** :
- Ne **PAS** cocher « Utilisée pour le suivi » (*Used to Track You*).
- Ne **PAS** ajouter de catégorie « Publicité tierce » ou « Données d’achat ».
- Lorsque **Continuer avec Google** sera activé sur iOS, Apple impose (Guideline 4.8) de proposer **Se connecter avec Apple** à parité : **déjà conforme** (`LoginPage.tsx` affiche le bouton natif Sign in with Apple sur iOS).

---

## 2. Google Play Console — *Sécurité des données* (*Data Safety*)

Comparer avec le brouillon enregistré le 8 décembre 2026 (`JOURNAL.md` ligne 153) :

| Section Google Play | Type de données | Collecté ? | Partagé avec des tiers ? | Facultatif ? | Finalités | Changement P0 + P1 ? |
|---|---|---|---|---|---|---|
| **Activité dans les applis** (*App activity*) | **Interactions dans l’application** (*App interactions*) | **Oui** | **Non** | Non *(mesure de fonctionnement & anti-fraude 1er parti)* | **Analytique**, **Prévention de la fraude, sécurité et conformité**, **Fonctionnalité de l’application** | **À vérifier / cocher « Prévention de la fraude »** en plus d’**Analytique** pour refléter la qualification anti-fraude des clics sortants `/go/` (bots, doublons 30 min, rafales). |
| **Activité dans les applis** | **Historique de recherche dans l’application** (*In-app search history*) | **Oui** *(zone/ville recherchée uniquement, anonyme, jamais liée au compte)* | **Non** | Non | **Analytique** | Inchangé (inclut désormais le comptage des recherches sans résultat). |
| **Localisation** | **Position approximative** | **Oui** | **Non** | Non *(géoloc GPS facultative ; zone pays/région/ville anonyme sur `/api/t` & `/go/`)* | **Fonctionnalité de l’application**, **Analytique** | Inchangé (zéro IP stockée). |
| **Identifiants d’appareil ou autres** | **ID d’appareil ou autres identifiants** | **Oui** | **Non** | Non | **Analytique**, **Prévention de la fraude, sécurité et conformité** | **À vérifier / cocher « Prévention de la fraude »** pour l’identifiant aléatoire de session/installation servant à la déduplication `/go/` (jamais d’Advertising ID). |
| **Informations personnelles** | **Nom, Adresse e-mail, Identifiants utilisateur** | **Oui** *(facultatif : compte optionnel)* | **Non** | **Oui** | **Gestion de compte**, **Fonctionnalité de l’application** | Inchangé (couvre aussi la connexion Google `openid`/`email`/`profile` et le lien magique mobile). |
| **Déclarations globales** | Chiffrement en transit (`HTTPS`), suppression de compte disponible (`/profil`), pas de publicité, pas d’Advertising ID | **Oui** | — | — | — | Inchangé. |
