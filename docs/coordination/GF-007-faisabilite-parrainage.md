# GF-007 — Faisabilité technique du parrainage (Claude, 11/12/2026)

Référence fonctionnelle : `docs/marketing/plan-v3.md`, section « Parrainage » (parrain avec compte, filleul sans compte, attribution côté serveur du premier clic de réservation éligible).

## Verdict : FAISABLE, sans nouvelle donnée personnelle, en ~3 jours de développement (Antigravity)

## Ce qui existe déjà dans le code
- Comptes utilisateurs (parrain) et table `friend_invites` (invitations entre amis).
- Capture des paramètres d'entrée (`utm_*`) dans `src/lib/analytics.ts`.
- Clics sortants « B protégé » (`outbound_clicks`) : qualification (robots, doublons 30 min, cadences), conservation 90 jours.

## Ce qu'il faut ajouter
1. Table `referral_codes` (code court aléatoire ↔ compte du parrain, date de création, actif oui/non).
2. Lien `https://www.golfissa.com/?ref=CODE` : le code est gardé dans le navigateur ou l'app du filleul (stockage local, 30 jours), **sans compte ni identifiant personnel**.
3. Colonne `referral_code` sur `outbound_clicks` : le serveur n'attribue que le **premier clic qualifié** du filleul (même règle 30 min / robots). L'empreinte du jour change chaque jour : l'attribution passe donc par le code stocké chez le filleul, pas par un suivi de la personne.
4. Écran « Mon parrainage » pour le parrain : lien, nombre de filleuls ayant fait un clic qualifié, statut. Aucun nom ni donnée du filleul affiché.
5. Exclusions : auto-parrainage (même compte ou même appareil que le parrain), clics du propriétaire, robots.

## Limites et règles
- **Installation de l'app** : sans service tiers d'attribution, le code ne survit pas au passage par l'App Store ou Google Play. Phase 1 : le lien ouvre le **site web** (le filleul n'a pas besoin de compte). Les liens universels iOS ne sont pas configurés (pas de `apple-app-site-association`) ; à ajouter plus tard si utile.
- **Récompenses** : aucune en phase 1. Apple interdit de récompenser le téléchargement de l'app ou les avis ; une récompense liée à une réservation demande une confirmation du partenaire (plan V3) et des conditions écrites validées par Sami.
- **Confidentialité** : ajouter une ligne aux textes de confidentialité (5 langues) : « code de parrainage conservé 30 jours sur votre appareil ».

## Échéances proposées
- GF-009 (début du développement, Antigravity) : **après** le connecteur Golfmanager du programme « prix fiables » (priorité de Sami) → nouvelle échéance **19/12/2026** (justification : priorité prix fiables, échéance 18/12).
- GF-018 (finalisation technique, Antigravity) : 18/12 → **23/12/2026**. GF-020 (fin des tests, Claude + Antigravity) : 20/12 → **27/12/2026**.
