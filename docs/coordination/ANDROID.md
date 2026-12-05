# App Android GolFissa — plan et répartition Claude / Antigravity

Décidé avec le propriétaire le 2026-12-05 :
- Compte Google Play **personnel** (GolFissa n'est pas encore une société) → test fermé obligatoire de 12 testeurs pendant 14 jours avant la publication.
- Identifiant Android définitif : **`com.golfissa.app`** (ne pourra plus jamais changer). L'iOS garde `ch.golfus.app`.
- Même code web que le site et l'iPhone (Capacitor 8). Aucune donnée inventée, aucun secret dans l'app.

## Répartition (chacun ne commite que ses fichiers, voir AGENTS.md)

| Lot | Responsable | Fichiers |
|---|---|---|
| A. Coque Android : `npx cap add android`, `@capacitor/android`, réglages Android dans `capacitor.config.ts`, icônes et écran de démarrage, permissions (`AndroidManifest.xml`), App Links (`public/.well-known/assetlinks.json`), clé de signature (hors git), construction `.aab`, tests sur émulateur avec captures | **Claude** | `android/**`, `capacitor.config.ts` (partie `android`), `package.json` (commit immédiat), `public/.well-known/assetlinks.json` |
| B. Interface : classe `native-android` en plus de `native-ios`, bouton « retour » matériel (ferme panneau / modale avant de quitter), barre d'état et zones sûres Android, masquer « Se connecter avec Apple » sur Android, « Continuer avec Google » via le navigateur (Google refuse les WebView), autorisation des notifications Android 13+ | **Antigravity** | `src/**` (dont `src/lib/native.ts`, `src/lib/platform.ts`, `src/lib/push.ts`) |
| C. Notifications Android : envoi via Firebase Cloud Messaging (API HTTP v1, compte de service en secret Netlify `FCM_SERVICE_ACCOUNT`), colonne « plateforme » (ios / android) pour les appareils enregistrés, tests | **Antigravity** | `server/services/push.ts`, `server/routes/**`, migration |
| D. Fiche Play Store : textes FR/EN/ES, captures, image 1024×500, formulaire « Sécurité des données », classification du contenu, guide pour les 12 testeurs | **Claude** | `docs/android/**` |

## Ordre
1. Claude : lot A (coque qui démarre sur émulateur) → commit → note dans JOURNAL.md.
2. Antigravity : lots B et C sur cette base. Claude teste chaque commit sur l'émulateur et signale les écarts dans JOURNAL.md (pas de modification de `src/**` par Claude).
3. Claude : `.aab` signé + lot D. Le propriétaire crée le compte Play Console, paie les 25 $, vérifie son identité, envoie en test fermé puis en production (jamais un agent).

## À faire par le propriétaire (en parallèle, ça prend des jours)
- Compte Google Play Console personnel : https://play.google.com/console/signup (25 $ une fois, pièce d'identité).
- Projet Firebase gratuit : https://console.firebase.google.com (guidé par Claude au moment du lot C).
- Réunir 12 testeurs avec un téléphone Android (adresse Gmail de chacun).
- Sauvegarder la clé de signature Android (clé USB + gestionnaire de mots de passe) dès que Claude l'a créée.
