# GF-005 — Cahier des charges du parrainage, phase 1

Le parrainage mesure le passage de l’invitation à une action utile sur le web. La phase 1 prévoit **zéro récompense** pour le parrain et le filleul, quel que soit l’événement. [Faisabilité GF-007](../coordination/GF-007-faisabilite-parrainage.md) · [Plan V3](plan-v3.md)

| Étape | Exigence fonctionnelle |
|---|---|
| Parrain | Un utilisateur connecté ouvre « Mon parrainage », copie son lien web avec un code court aléatoire associé à son compte et le partage par le canal de son choix. |
| Filleul | Le lien ouvre le site. Le filleul cherche, compare et suit le lien du club ou de la plateforme sans compte. Un code absent, invalide ou inactif laisse la recherche utilisable. Le passage par un store sort du périmètre d’attribution. |
| Attribution | Conserver le code sur l’appareil du filleul pendant 30 jours. Le serveur rattache au code le premier clic sortant de réservation qualifié du parcours d’invitation. Appliquer les filtres existants de robots, cadence, trafic propriétaire et doublons sur 30 minutes. Exclure l’auto-parrainage lorsqu’il est détectable par le même compte ou appareil avec les signaux existants. |
| Tableau | Afficher au parrain son lien, le statut et le total agrégé des premiers clics attribués. Libellé proposé « Invitations suivies d’un clic de réservation ». Un clic indique une redirection vers le fournisseur. |
| Confidentialité | Aucun nouveau renseignement personnel sur le filleul. Afficher la durée de conservation locale du code dans les textes de confidentialité des cinq langues. Respecter la rétention de 90 jours des événements sortants prévue par GF-007 et documenter la fenêtre affichée dans le tableau. |

### Règle proposée pour la recette

Conserver le premier code valide pendant la fenêtre en cours et marquer localement ce parcours comme déjà attribué après confirmation du serveur. Antigravity doit valider l’idempotence des répétitions et requêtes concurrentes avec les mécanismes existants, sans suivi persistant du filleul. Un effacement du stockage ou un changement d’appareil peut rendre une nouvelle attribution possible. Le compteur représente des parcours attribués mesurables, sans prétendre dédupliquer des personnes entre appareils.

| Cas de recette | Résultat attendu |
|---|---|
| Lien valide, recherche anonyme et clic qualifié | Redirection normale et une attribution côté serveur au code. |
| Clic filtré puis clic éligible | Le premier reste exclu, le suivant peut être attribué. |
| Clic répété le même jour ou un jour suivant pendant le même parcours local | Le compteur reste inchangé après la première attribution. |
| Code inactif, expiré ou absent | Le fournisseur reste accessible, sans attribution. |
| Deux liens successifs dans la même fenêtre | Le premier code valide reste attribuable conformément à la règle proposée. |
| Auto-parrainage détectable, robot ou clic propriétaire | Aucune attribution. |
| Parrain connecté puis visiteur anonyme sur le tableau | Le parrain voit ses agrégats. Le visiteur ne voit aucun tableau de parrain. Aucun détail nominatif ni avantage n’est affiché. |

Claude relit les règles métier. Antigravity contrôle la recette et les limites techniques avec GF-009, GF-018 et GF-020 aux dates figurant dans [GF-007](../coordination/GF-007-faisabilite-parrainage.md). Toute future récompense relève d’une décision distincte avec conditions écrites validées par Sami et, pour une récompense liée à une réservation, confirmation du partenaire.
