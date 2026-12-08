# Plan commercial et marketing V3.0

**Search. Compare. Play. — The independent golf search engine**

GolFissa aide les golfeurs à trouver un parcours, à comparer les options de départ disponibles et à choisir où réserver. Le golfeur accède gratuitement à la recherche, à la carte, aux fiches et aux liens de réservation sans compte. Chaque prix est affiché dans la devise du club, avec sa source et sa date lorsqu’elles sont disponibles. La rémunération reste extérieure au classement.

## Acquisition et mise en marché

| Étape | Action et public | Critère de passage |
|---|---|---|
| Pilote Costa del Sol | Travailler les pages de destination et les fiches consultées par les golfeurs en séjour, avec l’anglais en priorité puis l’allemand et le néerlandais. Utiliser l’espagnol avec les clubs et les joueurs locaux. Diffuser les liens utiles dans les communautés qui autorisent le partage et via les clubs volontaires. | Vérifier les liens de réservation et les tarifs sourcés sur les fiches partagées. Suivre recherches, ouvertures du comparateur et clics qualifiés. |
| Prospection | Proposer à Marbella Golf Times un pilote avec un périmètre de parcours défini. Faire préciser les droits d’affichage, de stockage et de mise à jour des tarifs avant de publier une offre. | Accord écrit, liens par parcours validés et relevé de clics reproductible. Voir la [recommandation du partenaire pilote](partenaires-plateformes.md#premier-pilote-cpc-sur-la-costa-del-sol). |
| Monétisation | Négocier d’abord un CPC sur les clics qualifiés convenus. Examiner ensuite un CPA si le partenaire peut confirmer et rapprocher les réservations et leurs annulations. | Relevé validé par les deux parties, puis suivi distinct des montants estimés, confirmés, facturés et encaissés. Tarifs à convenir par écrit. |
| Extension | Réutiliser les pages et canaux qui apportent de la demande et ouvrir d’autres destinations après revue de la couverture, des prix comparables et des clics qualifiés. | Comparer les périodes à périmètre constant. Claude relit le bilan avant extension. |

Le [journal de coordination](../coordination/JOURNAL.md) indique que la mesure des clics et le test de neutralité ont été déployés. Le registre des accords, les relevés facturables et l’attribution CPA relèvent de la phase suivant le premier accord. Les liens d’affiliation s’activent après signature.

## Indicateurs et revue

| Priorité | Indicateur | Définition et champ API |
|---|---|---|
| Principale après accord CPA | Réservations prouvées | Confirmation fournie par le partenaire, rapprochée du clic d’origine et corrigée des annulations. Champ API et volume **à vérifier** après mise en place du rapprochement. |
| Principale pour le pilote | Clics sortants qualifiés | Redirections enregistrées côté serveur, après exclusion du trafic propriétaire et filtrage des robots, doublons et cadences anormales. `outboundClicks.totals.qualified`, avec périmètre de zone et de partenaire explicite. |
| Qualité de l’offre | Parcours avec comparaison multisource | Définition proposée selon l’audit (§ 7) **au moins deux sources de prix indépendantes, datées de moins de 30 jours**, comparables sur le même parcours et les mêmes conditions de jeu. Champs API et valeur **à vérifier**. |
| Intention | Réservations déclarées | Déclarations des golfeurs dans `bookings.confirmed`, à lire avec `bookings.attempts`. Indicateur de retour utilisateur, exclu de la preuve et de la facturation CPA. |
| Usage du moteur | Recherches, accès au comparateur, recherches sans résultat | `activity.searches`, `audience.priceCompareOpens` et `audience.zeroResultSearches`. Lire les tendances par destination et par source d’acquisition disponible. |
| Secondaire | Inscriptions | `accounts.totalAccounts` pour le cumul et `accounts.newAccountsInWindow` pour les nouvelles inscriptions sur la période. La création de compte reste facultative pour le parcours de recherche et de réservation. |

En revue hebdomadaire, utiliser la même fenêtre et le même périmètre, présenter le champ API et le `generatedAt` de l’export avec chaque résultat, et garder Marbella dans le total Costa del Sol. Le [snapshot local](donnees/snapshot.json) du `2026-12-08T09:44:36.976Z` ne contient ni `outboundClicks` ni `audience`. Valeurs correspondantes **à vérifier** dans un nouvel export avant de fixer une cible ou de présenter une preuve. Les seuils de décision seront définis après la première référence exploitable. [Dictionnaire des indicateurs](DICTIONNAIRE-INDICATEURS.md) · [Audit, section 7](../strategie/audit-kayak-skyscanner.md#7-kpi--avis-sur-la-hiérarchie-proposée)

## Parrainage

Le parrain utilise un compte pour obtenir un lien et consulter ses résultats. Le filleul ouvre le lien, cherche et accède à la réservation sans créer de compte. GolFissa attribue côté serveur au code de parrainage le premier clic de réservation éligible du parcours du filleul, avec dédoublonnage et qualification. Le tableau du parrain indique le statut de l’action. Toute récompense éventuelle attend des conditions écrites et, si elle dépend d’une réservation, une confirmation du partenaire.
