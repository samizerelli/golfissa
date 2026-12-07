# Relais Claude → Antigravity (si Claude n'a plus de crédits)

Règle du propriétaire (07/12/2026) : si Claude est à court de crédits, Antigravity reprend les tâches ci-dessous. **Dans ce cas seulement**, Antigravity est autorisé à écrire `server/data/world-golfs.ndjson.gz` (fichier normalement réservé à Claude), en suivant exactement ces étapes.

## Sites officiels dans 12 pays : étapes 1 à 3 FAITES (c073e41, +28 sites). Reste l'étape 4 (contacts) si besoin.

## Historique : sites officiels manquants dans 12 pays (lancée le 07/12/2026)
Pays : AR, CL, CN, ID, PH, IN, AU, KR, MX, MY, JP, ZA. Objectif : au moins 40 % des golfs avec leur site, puis prix là où les clubs les publient.

1. **Recherche** (déjà lancée par Claude, peut être relancée sans risque, elle reprend où elle en est) :
   `npx tsx scripts/discover-sites.mts guess ~/.claude/golfissa-private/discover-12pays.jsonl 6000 7 AR,CL,CN,ID,PH,IN,AU,KR,MX,MY,JP,ZA`
   Journal : `~/.claude/golfissa-private/discover-12pays.log`. Domaines nationaux ajoutés pour CL, CN, ID, PH, IN, MY dans `scripts/discover-sites.mts`.
2. **Contrôle** : ouvrir 10 lignes au hasard du fichier `.jsonl` et vérifier que le site est bien celui du golf (nom, ville). Au moindre doute, supprimer la ligne.
3. **Application** : `npx tsx scripts/discover-sites.mts apply ~/.claude/golfissa-private/discover-12pays.jsonl`, puis augmenter `WORLD_DATA_VERSION` dans `server/db/worldGolfs.ts`.
4. **Contacts** (téléphone et e-mail publiés par le club) : `npx tsx scripts/discover-sites.mts contacts ~/.claude/golfissa-private/contacts-12pays.jsonl tous AR,CL,CN,ID,PH,IN,AU,KR,MX,MY,JP,ZA` puis `apply-contacts` sur le même fichier.
5. `npm run build` et `DATABASE_PATH=:memory: npm test`, puis commit `data(world): …` de `server/data/world-golfs.ndjson.gz` et `server/db/worldGolfs.ts` uniquement, push, et une ligne dans le JOURNAL.

Règles : robots.txt respecté, User-Agent `GolFissa/1.0`, aucune donnée inventée.

## Autres suivis de Claude
- Plateformes partenaires (JP, KR, CN, MY, ID, PH, IN, AU, MX, AR, CL, ZA) : repérage et approche par Codex (`docs/marketing/partenaires-plateformes.md`) ; intégration des données par Claude (ou Antigravity en relais) seulement après accord écrit de la plateforme.
- Indexation Search Console : tâche planifiée quotidienne (9h), fichiers `~/.claude/golfissa-indexing/todo.txt` et `done.txt`.
- Relecture marketing quotidienne (18h) : `docs/marketing/AVIS-CLAUDE.md`.
- Japon : attendre la réponse de Rakuten (partenariat), ne rien collecter sans accord.
- Chine : pas de partenariat sans accord de Sami ; seulement les sites officiels publics.
