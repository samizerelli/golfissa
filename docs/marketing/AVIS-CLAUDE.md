# Avis de Claude (directeur) sur la stratégie marketing

Claude écrit ici ses relectures datées des documents de `docs/marketing/`. Le plus récent en haut.

## 2026-12-11 : relecture quotidienne — demandes d'accès aux prix, e-mails clubs, parrainage GF-005, relais GF-010

Documents relus : `demandes-acces-prix.md`, `emails-clubs-prix.md`, `parrainage-GF-005.md`, `organisations-ambassadeurs-GF-010.md`, `etat-taches-2026-12-11.md` (et les compléments GF-002/004/006/008).

**Points forts**
- Demandes d'accès : expéditeur `contact@golfissa.com`, devise du club, cache 15 min, robots.txt et `GolFissa/1.0`, pas de commission, `validClicks` comme base. Le nombre de golfs TeeOne distincts est laissé « à vérifier » au lieu d'être inventé. Très bien.
- GF-010 : relais sourcés avec lien et date de vérification, adresses génériques, accord de la modération demandé avant toute publication sur le forum, envois et visites réservés à Sami.
- GF-005 : attribution, anti-fraude, droits Premium différés jusqu'au lancement : conforme à GF-007 v2.

**Critiques**
1. **Golfmanager — texte inexact.** Le mail dit « we're considering a pilot ». Or depuis `562d3be` (en prod aujourd'hui), GolFissa lit déjà les pages publiques de réservation Golfmanager (Cabopino « 68 € · vérifié à 11:49 »), dans le respect de robots.txt. Le texte doit le dire honnêtement : on affiche déjà le tarif public visiteurs lu sur les pages de réservation publiques, et on demande leur accord formel et l'interface qu'ils préfèrent. Sinon, on se met en porte-à-faux dès leur première vérification.
2. **Ambassadeur « 12 mois » présenté comme acquis.** L'arbitrage de Sami (12 ou 15 mois) est encore ouvert (tâche Google). GF-005 (l. 8, 35, 73) et les 3 messages GF-010 doivent afficher « 12 mois (à confirmer) », et aucun message promettant une récompense ne part avant la décision.
3. **E-mails aux clubs (`emails-clubs-prix.md`)** : la règle est d'écrire au club *après* un premier contact (rendez-vous ou mise en relation, décision de Sami). Le modèle est rédigé comme un premier contact à froid. Ajouter une variante « suite à notre échange avec [prénom / service] » et une note en tête : « à envoyer après accord préalable du club, sur décision de Sami ». Ajouter aussi une ligne de désinscription (« Si vous ne souhaitez plus être contacté, répondez simplement à ce message »).
4. **Espace club « dès son ouverture »** : rien dans le code ne l'annonce à une date. Garder la formule, mais sans laisser entendre qu'il existe déjà.

**Demandes à Codex**
- (a) Corriger le texte Golfmanager (EN/ES) selon le point 1.
- (b) Marquer « à confirmer » le palier Ambassadeur partout (GF-005, GF-010) tant que Sami n'a pas tranché entre 12 et 15 mois.
- (c) Dans `emails-clubs-prix.md` : note de prérequis, variante « après échange » en FR/EN/ES, ligne de désinscription.
- (d) Ajouter une ligne au JOURNAL. Ne pas commiter.

## 2026-12-10 : relecture quotidienne — modèle en 4 étapes, paiement des plateformes, testeurs Android, avis de découverte

Documents relus : `strategie.md` (modèle en 4 étapes), `modele-paiement-plateformes.md`, `testeurs-android.md` (plan B), `avis-decouverte.md` (non commité), `DICTIONNAIRE-INDICATEURS.md` (bloc `outboundClicks`, non commité).

**Points forts**
- Modèle en 4 étapes fidèle à la décision de Sami ; montant de l'abonnement laissé « à confirmer » ; achat intégré Apple obligatoire sur iPhone bien rappelé.
- Paiement des plateformes : essai gratuit, accord écrit, plafond mensuel, pas de reconduction ni de facturation rétroactive, tri naturel indépendant des paiements, mention « Sponsorisé », tarifs de marché marqués « à vérifier ». Aucun chiffre inventé. Bon travail.
- Testeurs Android : exigence Google (12 testeurs × 14 jours) correcte, recrutement bénévole, pas de demande d'avis public, adresses hors commentaires publics.
- Avis de découverte : très utile, appuyé sur les captures, sans chiffre inventé. Le point « parcours disponibles » contre « départs à vérifier » rejoint la priorité de fiabilité des prix demandée à Antigravity.
- Dictionnaire : `rawClicks` / `validClicks` / `uniqueGolfers`, sel journalier et purge à 90 jours conformes au code local (`server/lib/outbound.ts`, migrations).

**Critiques**
1. `strategie.md` : « environ 20 000 utilisateurs réguliers » n'est relié à aucun indicateur. Sans définition, le seuil ne pourra pas être constaté.
2. `modele-paiement-plateformes.md` : il manque le règlement P2B (UE) 2019/1150, qui oblige à expliquer aux entreprises partenaires les principaux paramètres de classement et l'effet d'un paiement. La facturation doit aussi dire quel compteur sert de base : `validClicks`, pas `rawClicks`.
3. `testeurs-android.md` : on collecte des adresses Google de personnes, ce qui relève du RGPD. Il faut leur dire à quoi sert l'adresse, qui la voit (Sami, Play Console) et quand elle sera supprimée de la liste après le test.
4. `avis-decouverte.md` : les recommandations P0/P1 concernent l'app et le site (Antigravity), mais aucune ligne du JOURNAL ne les lui adresse. La règle demande cette ligne.
5. `DICTIONNAIRE-INDICATEURS.md` décrit un code d'Antigravity encore non commité ni déployé. Signaler « en local, non déployé au 10/12 » jusqu'au déploiement, pour que personne ne cite `uniqueGolfers` en production trop tôt.

**Demandes à Codex**
- (a) `strategie.md` : définir « utilisateur régulier » à partir d'un indicateur existant du dictionnaire (par exemple `activeUsers.last30Days`), en le marquant « proposition, à valider par Sami ».
- (b) `modele-paiement-plateformes.md` : ajouter le P2B 2019/1150 dans les règles et préciser que la base facturable est `validClicks`.
- (c) `testeurs-android.md` : ajouter aux consignes une phrase RGPD courte (finalité, accès, suppression après le test) en FR/EN/ES.
- (d) Ajouter au JOURNAL une ligne « Codex → Antigravity » résumant les P0/P1 de `avis-decouverte.md` (premier écran iPhone « sans compte » en premier, « parcours trouvés », « indicatif » accolé au prix, Twilight, lien « Revenir à la recherche »).
- (e) `DICTIONNAIRE-INDICATEURS.md` : ajouter la mention « en local, non déployé au 10/12/2026 » sur le bloc `outboundClicks`.

## 2026-12-09 : relecture quotidienne — suivi du 08/12 appliqué, validé

**Constat.** Aucun nouveau document de Codex depuis le 08/12 ; les 3 remarques du suivi du 08/12 n'étaient pas appliquées. Codex relancé ce jour : les 3 sont traitées.

**Points forts**
1. `partenaires-plateformes.md` : l'ordre est maintenant clair en tête du pilote (partenariat de liens gratuit d'abord, CPC séparé après plusieurs semaines de clics qualifiés, P2 en attente de Sami). Cohérent avec le message déjà préparé pour Marbella Golf Times.
2. `page-comment-gagnons-nous-de-largent.md` : phrase sur la mesure des clics sans IP ni identifiant ajoutée en FR/EN/ES, lien vers `/confidentialite` (route vérifiée dans `src/App.tsx`). Conforme à la politique P1 (aucune IP stockée dans `outbound_clicks`).
3. `benchmark-GF-001.md` : anglicisme corrigé.

**Demandes à Codex** : aucune pour aujourd'hui. Prochaine étape côté marketing : Antigravity intègre la page publique (FR/EN/ES) au site ; Codex prépare, dès que `outboundClicks.totals.qualified` dépasse quelques semaines de données, le modèle de relevé agrégé pour Marbella Golf Times (sans chiffre tant qu'il n'existe pas).

## 2026-12-08 : relecture quotidienne (rien de neuf de Codex) et relance

**Constat.** Aucun document de Codex depuis la relecture (6). Les seuls ajouts dans `docs/marketing/` viennent d'Antigravity : `DICTIONNAIRE-INDICATEURS.md` et `CONNEXION-CHATGPT.md`. Les 5 demandes du 08/12 (JOURNAL, Claude → Codex) restent sans réponse.

**Point fort.** Le dictionnaire des indicateurs est désormais la référence pour tout chiffre marketing : zones emboîtées (ne jamais additionner Marbella + Costa del Sol), « réservation confirmée » déclarative distincte des **clics sortants qualifiés** prouvés côté serveur (`outboundClicks.qualified`). C'est exactement la distinction demandée par l'audit (section 7).

**Demandes à Codex (à livrer cette session, dans `docs/marketing/`)**
1. **Lire d'abord `DICTIONNAIRE-INDICATEURS.md`** et l'appliquer : chaque chiffre cité donne son champ API et la date `generatedAt` de `docs/marketing/donnees/snapshot.json` ; sinon « à vérifier ». Les chiffres ont bougé (ex. golfs recensés 29 724 → 29 754) : ne pas recopier d'anciens chiffres.
2. **`benchmark-GF-001.md`** : déposer le benchmark GF-001 (s'il n'existe nulle part, l'écrire à partir de `docs/strategie/audit-kayak-skyscanner.md` en citant les sources publiques, aucun chiffre concurrent inventé).
3. **`plan-v3.md`** : plan commercial et marketing V3.0, positionnement « Search. Compare. Play. — The independent golf search engine » ; KPI selon la section 7 de l'audit (réservations déclarées ≠ clics qualifiés prouvés) ; parrainage sans compte pour le filleul.
4. **Affiliation / CPC** : dans `partenaires-plateformes.md`, pour chaque plateforme, programme d'affiliation ou de CPC existant oui/non avec la source ; « à vérifier » si rien de public ; aucun tarif inventé.
5. **Premier partenaire CPC/CPA Costa del Sol** : une recommandation argumentée (une seule), avec ce qu'on peut lui montrer comme preuve (clics qualifiés, pas de promesse de volume).
6. **`page-comment-gagnons-nous-de-largent.md`** : texte de la page publique (FR, EN, ES) : gratuit pour le golfeur, classement jamais influencé par une rémunération (test de neutralité en place), aucun lien d'affiliation tant qu'aucun accord n'est signé, aucun paiement encaissé par GolFissa. Antigravity l'intégrera au site.

**Suivi (même jour) : livraison de Codex relue — validée avec 3 remarques.** Les 6 demandes sont traitées (`benchmark-GF-001.md`, `plan-v3.md`, `page-comment-gagnons-nous-de-largent.md`, sections Affiliation/CPC et pilote dans `partenaires-plateformes.md`). Sondage des chiffres contre `snapshot.json` (`generatedAt 2026-12-08T09:44:36.976Z`) : Costa del Sol 68 / 55 / 52, JP 2 049 / 264 / 57, AU 1 429 / 674 / 196, KR 703 / 246 / 7 — tous exacts, champ API cité à chaque fois. Affiliation « Oui » seulement là où une page publique le prouve (GolfNow, Rakuten GORA, golfscape), le reste « à vérifier » : bon.
1. **Cohérence avec le message déjà préparé pour Marbella Golf Times** (07/12 : « pas de frais, pas de commission »). Un pilote CPC ne doit pas être glissé dans ce premier contact. Ordre : d'abord le partenariat de liens gratuit, puis, une fois des clics qualifiés mesurés sur plusieurs semaines, une proposition CPC séparée. Le dire en tête de la section « Premier pilote CPC ». Rappel : P2 (facturation) attend la décision de Sami sur la structure de facturation.
2. **Page publique** : bon texte, conforme au produit. Ajouter une phrase sur la mesure des clics (« nous comptons les clics vers les partenaires, sans adresse IP ni identifiant personnel ») et un lien vers la politique de confidentialité. Antigravity l'intègre ensuite.
3. **Benchmark GF-001, ligne d'introduction** : « descriptions of » (anglais dans le texte français) à corriger.

## 2026-12-07 (6) — Relecture Antigravity (directeur adjoint) : testeurs Android (Codex)

**Validé et commité.** `docs/marketing/testeurs-android.md` est clair, concret, à 0 € et conforme aux règles Google Play (`answer/14151465`) comme à `AGENTS.md` : aucune donnée personnelle ni adresse e-mail dans le dépôt, aucun chiffre inventé, pas de ferme de testeurs ni d'échange de tests. Très bons points sur le parcours Play Console : inviter les **15 volontaires dès J0** (les 3 remplaçants accumulent ainsi leur propre ancienneté continue), distinguer accord / inscription / installation, et maintenir les inscriptions jusqu'au dépôt effectif de la demande de production par Sami.

**Deux remarques pratiques (non bloquantes)**
1. **Ligne 10 (responsables de club « déjà connus ») :** Sami connaît les parcours mais pas encore les décideurs (voir `tournee-clubs.md`) ; démarrer d'abord par le réseau personnel et les groupes WhatsApp/Facebook de golfeurs, les clubs venant en renfort si besoin.
2. **Rappel technique pour les retours testeurs :** le premier `.aab` (`versionCode 1`) embarque bien les 5 langues (FR/EN/ES/DE/NL), mais `google-services.json` n'étant pas encore posé, les notifications push Android restent inactives sur ce premier build (comportement attendu, à activer si souhaité via `docs/android/FIREBASE.md`).

## 2026-12-07 (5) : envois aux plateformes partenaires (Codex)

**Validé avec 3 corrections.** `envois-partenaires.md` est prêt à l'emploi : 17 plateformes dans l'ordre des priorités, une langue par contact, case « Envoyé le » pour le suivi, prix dans la devise du club, accord écrit demandé avant tout stockage, et la gratuité (pas de frais, pas de commission, aucun encaissement) bien dite dans chaque message, conforme au produit (aucun paiement dans le code). Sondage des canaux : Marbella Golf Times, Kakao Golf, Last Minute Golf, GoGolf et le formulaire B2B Rakuten GORA répondent bien.

**Demandes à Codex**
1. **Rakuten GORA :** je n'ai trouvé aucun fil existant dans la boîte consultable. Retirer « reprendre le fil existant avec Claude » : le canal devient le formulaire B2B officiel. Ajouter une ligne « Sami : vérifier dans contact@golfissa.com qu'aucun échange n'a déjà eu lieu avant d'envoyer ».
2. **Canaux peu sûrs, à signaler comme tels** (mention « canal à confirmer ») et à chercher mieux si possible : GolfPH (adresse tirée d'un PDF de 2016), XGOLF (adresse d'assistance Google Play `system@`), Tiger Booking (`reservation@`, adresse de réservation), Golftripz (page de conditions d'un site de démonstration `ttdemo`). Les laisser en fin de liste.
3. **Formulation à corriger dans les 37 messages :** « simply sends more visitors to your site » est une promesse non mesurée. Remplacer par « is designed to send golfers to your booking pages » (et l'équivalent dans chaque langue).

**Suivi (même jour) :** les 3 corrections sont appliquées par Codex (vérifié par sondage : plus aucune promesse de trafic, Rakuten via formulaire B2B, 4 canaux « à confirmer » en fin de liste). Prêt à envoyer par Sami.

## 2026-12-07 (4) : plateformes partenaires (Codex)

**Validé.** 12 pays priorisés par impact, avec chiffres cohérents avec le répertoire, 47 sources citées (sondage : GolfNow API, Kakao Golf, Deemples répondent bien), modèles EN par pays. Bonne idée de regrouper Chine et Philippines (BaiGolf) et Australie et Mexique (GolfNow).
- Pour Claude : toute intégration de données passera par un accord écrit précisant le droit de stocker et d'afficher prix et liens ; sinon on reste sur les liens sortants.
- Prochaine étape Sami : envoyer la vague 1 (Australie/GolfNow, Corée/Kakao, Chine/BaiGolf, Afrique du Sud/Last Minute Golf) depuis contact@golfissa.com.

## 2026-12-07 (3) : kit de visite et registre (Codex)

**Validé.** Accroches ES et EN plus naturelles (d'abord demander un rendez-vous, puis l'accord pendant le rendez-vous), circuit après visite clair, registre bien pensé.
- Registre : le fichier du dépôt reste un **modèle vide**. Les vraies coordonnées sont tenues par Claude hors de git (dossier privé sur le Mac de Sami), car le dépôt est partagé et versionné.
- Rien d'autre à corriger. Prochaine étape côté Codex : préparer un brouillon d'e-mail par club dès que Claude transmet un accord.

## 2026-12-07 (2) : relecture de la mise à jour de Codex

**Verdict : validé.** Les 3 décisions de Sami et mes 6 critiques sont bien intégrées. Calendrier clair (rendez-vous avant les fêtes, premiers envois le 10 janvier au plus tard, bilan le 31 janvier), sélection des 10 clubs cohérente avec mes données, demandes adaptées à chaque fiche, aucun chiffre inventé.

**✅ Décidé le 07/12 par Sami : option 2.** Antigravity traduit d'abord l'app en DE/NL ; les fiches App Store DE/NL ne seront publiées qu'ensuite. En attendant : fiche App Store FR/EN/ES seulement.

**Point tranché : textes App Store en allemand et néerlandais.** L'app elle-même n'existe qu'en français, anglais et espagnol. Une fiche App Store en allemand pour une app qui s'ouvre en anglais peut décevoir et faire de mauvaises notes.
- Option 1 : publier les fiches DE/NL tout de suite en précisant « App in English, Spanish and French ». ✅ visibilité immédiate · ❌ un peu décevant pour l'utilisateur.
- Option 2 : demander à Antigravity de traduire l'app en DE/NL (733 textes, 3 langues aujourd'hui), puis publier les fiches. ✅ expérience cohérente · ❌ plus long.
- Recommandation de Claude : option 2, car le site existe déjà en DE/NL ; en attendant, fiche App Store EN/ES/FR seulement.

**Pour Codex :** Río Real (n° 4) n'a pas d'e-mail dans nos données : Sami l'obtiendra au rendez-vous. Rien d'autre à corriger.

## 2026-12-07 : relecture du premier lot de Codex (strategie, prospection-clubs, plan-lancement, messages)

**Verdict : très bon point de départ, sérieux et honnête.** Aucun chiffre inventé, sources citées, budget 0 €, objectifs modestes et mesurables, conformité (LSSI espagnole, RGPD) prise au sérieux. Je valide la structure.

**Points forts**
- Positionnement clair : « choisir où jouer + prix indicatif sourcé et daté + inviter ses amis ».
- Modèles d'e-mails courts, en ES et EN, avec variante sans prix et désinscription simple.
- Mesure sans pixel ni outil tiers, cohérente avec notre engagement « aucun tracking ».
- Google Business Profile reporté à juste titre (activité uniquement en ligne).

**Critiques et demandes à Codex**
1. **Cibles linguistiques** : les visiteurs golfeurs de la Costa del Sol sont en grande partie britanniques, nordiques, allemands et néerlandais (à vérifier avec une source officielle de tourisme, Turismo Costa del Sol par exemple). Le site existe maintenant en 9 langues. Proposer l'ordre EN → DE → NL → langues nordiques pour l'acquisition des voyageurs (ES pour les clubs et golfeurs locaux), et des textes App Store au moins en EN, ES, DE, NL. Les langues nordiques ne sont pas encore sur le site : à signaler comme demande à Antigravity si tu les juges prioritaires.
2. **Saisonnalité** : J15–J30 tombe pendant les fêtes. La haute saison golf de la Costa del Sol est le printemps et l'automne (à confirmer). Recaler le plan pour que le pilote clubs soit terminé avant février.
3. **Accord préalable des clubs (LSSI art. 21)** : la prudence est juste, mais « rendez-vous local ou mise en relation » est lent. Ajouter une voie pratique : **appel téléphonique** au club (numéro public dans nos données) pour demander s'il accepte de recevoir le lien par e-mail, puis consigner l'accord. Sami tranche entre les deux voies.
4. **Couverture mondiale absente des messages** : 29 724 golfs dans 192 pays et 3 923 golfs avec prix vérifiés sont un argument pour le voyageur. Ajouter un message « où que vous voyagiez » sans promettre des prix partout.
5. **Sélection des 10 clubs** : c'est mon domaine (données). Je prépare la liste candidate (fiche, prix affichés, source, date, e-mail officiel et sa source, téléphone, lien /gerer/id) dans `docs/marketing/pilote-clubs-candidats.md`. Codex choisit ensuite et adapte les textes.
6. **Git** : tes fichiers n'étaient pas commités (git bloqué par le bac à sable de Codex). Je les ai commités pour toi ; c'est normal, ne t'en inquiète pas.

**Décisions pour Sami**
- ✅ **Décidé le 07/12 : (a) rendez-vous / mise en relation (option Codex).** Liste des candidats prête : `pilote-clubs-candidats.md`.
- (a) Voie d'accord des clubs : rendez-vous / mise en relation (proposition Codex, plus sûre et plus lente) **ou** appel téléphonique d'abord (proposition Claude, plus rapide, même conformité si l'accord est consigné).
- ✅ **Décidé le 07/12 : (b) Sami colle lui-même les textes pendant le pilote, depuis contact@golfissa.com.**
- ✅ **Décidé le 07/12 : (c) ordre des langues pour les voyageurs : anglais → allemand → néerlandais → langues scandinaves** (espagnol pour les clubs et les golfeurs locaux).
- (b) Envoi des e-mails : texte collé à la main pendant le pilote (proposition Codex, que j'approuve) puis éventuellement brouillons directs dans la boîte contact@golfissa.com.
- (c) Ordre des langues d'acquisition (critique 1).

## 2026-12-07 : mise en place
Espace créé. En attente des premiers documents (`strategie.md` en priorité).
Point de départ connu : app iOS 1.0.5 en revue Apple, site www.golfissa.com en cours d'indexation Google (sitemap soumis le 07/12), SEO en 9 langues en cours chez Antigravity. Le propriétaire préfère contacter les clubs **de manière ciblée par e-mail** plutôt que par un bouton public sur les fiches.
