# GF-007 — Faisabilité technique du parrainage — v2 (Claude, 11/12/2026)

Version 2 après la relance de Sami du 11/12 (programme Parrain / Ambassadeur). Remplace la v1 du même jour.
Cahier des charges fonctionnel : GF-005 (ChatGPT, `docs/marketing/parrainage-GF-005.md`, à aligner sur cette v2).

## 1. État d'avancement réel
Étude **terminée le 11/12/2026** (échéance demandée : 13/12). Reste à obtenir la confirmation des estimations par Antigravity (section 6).

## 2. Faisabilité, fonction par fonction
| Fonction | Faisable ? | Comment |
|---|---|---|
| Parrain : 10 nouveaux utilisateurs → 3 mois Premium | **Oui, avec réserve** | Compteur et droit acquis enregistrés tout de suite. **Premium n'existe pas encore** (étape 2 du modèle, vers 20 000 utilisateurs) : le droit est crédité au compte et activé au lancement de Premium. Le texte doit le dire clairement (« 3 mois offerts dès le lancement de Premium »), sinon promesse trompeuse. |
| Ambassadeur : 100 nouveaux utilisateurs → 12 mois Premium | **Oui, même réserve** | Même mécanisme, palier 100. |
| Lien et QR code personnalisés | **Oui** | Lien `https://www.golfissa.com/r/CODE` ; QR code généré dans l'app (bibliothèque libre, 0 €). |
| Comptabilisation fiable des nouveaux utilisateurs | **Oui** | « Nouvel utilisateur » = **compte créé avec e-mail vérifié + au moins une recherche réelle dans les 30 jours**. Le code passe par le lien (web) ou est **saisi à l'inscription** (champ « Code parrain »), seule méthode gratuite et fiable après un passage par l'App Store ou Google Play. |
| Tableau de suivi individuel | **Oui** | Écran « Mon parrainage » : lien, QR, filleuls en attente / validés, palier atteint, droits acquis. Aucun nom de filleul affiché. |
| Prévention des doublons et fraudes | **Oui** | Un seul parrain par compte ; pas d'auto-parrainage (même compte, même appareil) ; e-mail vérifié ; e-mails jetables refusés ; activité réelle exigée ; plafond quotidien de validations par parrain ; revue manuelle dans l'admin au-delà d'un seuil (ex. ambassadeur). |
| Attribution automatique des avantages | **Oui, en deux temps** | Aujourd'hui : droit crédité automatiquement au palier. Au lancement de Premium : sur le web, activation directe ; sur iOS, **codes d'offre d'abonnement Apple** (Offer Codes, prévus par Apple pour ce cas) ; sur Android, codes promotionnels Google Play. |

## 3. Blocages et solutions
1. **Premium n'existe pas** → crédit de droits maintenant, activation au lancement (voir ci-dessus).
2. **Le lien ne survit pas à l'installation** de l'app → champ « Code parrain » à l'inscription (+ code rempli automatiquement si le filleul ouvre le lien sur le web).
3. **Règles Apple** : un programme de parrainage est accepté ; interdit : récompenser une note ou un avis, ou activer Premium hors achat intégré Apple sur iOS → d'où les Offer Codes. (Correction de la v1 : Apple n'interdit pas le parrainage en lui-même.)
4. **Droit de la consommation** : conditions du programme écrites (paliers, définition du nouvel utilisateur, durée, possibilité de retrait en cas de fraude), validées par Sami avant lancement.
5. **Confidentialité** : ajouter le parrainage aux textes de confidentialité (5 langues).

## 4. Ressources et coûts
- Développement : Antigravity, **~5 jours** (codes, lien, QR, champ code, comptage, anti-fraude, tableau, admin). Contrôle : Claude. Textes et conditions : ChatGPT (GF-005).
- Coûts externes : **0 €** (pas de service tiers d'attribution ; Offer Codes Apple et codes Google Play gratuits). Un seul déploiement Netlify (~15 crédits), groupé.

## 5. Calendrier (en parallèle du connecteur Golfmanager)
| Étape | Responsable | Date |
|---|---|---|
| Étude de faisabilité (GF-007) | Claude | **11/12 — faite** |
| Cahier des charges aligné v2 + conditions du programme (GF-005) | ChatGPT | 13/12 |
| Développement (GF-009) | Antigravity | 15/12 → 19/12 |
| Tests (GF-020) | Claude + Antigravity | 20/12 → 21/12 |
| Mise en production web (déploiement groupé, « OK déploie » de Sami) + build iOS 86 (accord de Sami) | Antigravity | 22/12 |
| Activation des avantages Premium | — | au lancement de Premium (étape 2) |

## 6. À confirmer par Antigravity (réponse dans le JOURNAL)
Estimation de ~5 jours et démarrage le 15/12 en parallèle du connecteur Golfmanager (18/12).
