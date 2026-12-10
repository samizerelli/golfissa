# Étape 3 — Paiement des plateformes partenaires

**Pour Sami · 10 décembre 2026.** À partir d’environ **20 000 abonnés payants**, proposer à une première plateforme un essai gratuit, puis un **coût par clic sortant qualifié (CPC)** avec plafond mensuel. Une fois le compteur de clics valides déployé, GolFissa pourra chiffrer le trafic apporté avant de négocier.

## Ce que font les métamoteurs

- **KAYAK** perçoit selon l’accord une rémunération au clic sortant ou à la réservation. Il vend aussi des mises en avant signalées comme sponsorisées dans les résultats et des formats publicitaires tels que les bannières. [Rémunération et résultats sponsorisés](https://www.kayak.com/c/help/bookings/does-kayak-charge-fee.62082.faq) · [Formats publicitaires KAYAK](https://www.kayak.com/c/help/about/what-are-kayak-ad-solutions.61898.faq)
- **Skyscanner** indique recevoir généralement une commission ou des frais d’apport lorsqu’un voyageur réserve chez un fournisseur (CPA, coût par acquisition). Il documente aussi des enchères au CPC pour ses partenaires hôteliers et commercialise des résultats sponsorisés et des bannières. Il tire des revenus de l’affichage d’annonces ou des clics sur celles-ci. [Fonctionnement de Skyscanner](https://www.skyscanner.net/media/how-skyscanner-works) · [CPC hôtelier](https://www.partners.skyscanner.net/about/departing-2024-arriving-in-2025) · [Formats publicitaires](https://www.partners.skyscanner.net/advertising/skyscanner-advertising-specifications)

**Tarifs de marché pour le golf à vérifier** sur devis écrits des plateformes ciblées et dans leurs conditions commerciales. Fixer le tarif GolFissa à partir du trafic qualifié observé et de la valeur que le partenaire lui attribue.

## Pilote GolFissa

1. **Essai gratuit.** Maintenir les conditions annoncées au lancement et à l’étape 2, sans frais ni commission pour les plateformes. À l’étape 3, proposer un essai gratuit d’un mois avec relevé des clics. Le passage au CPC exige un accord écrit distinct sur le tarif, le plafond et la date de départ, sans reconduction payante automatique ni facturation rétroactive.
2. **Clics.** Utiliser le suivi agrégé côté serveur par partenaire. Le compteur `validClicks` exclut les robots, les doublons et les cadences anormales. [Dictionnaire des indicateurs](DICTIONNAIRE-INDICATEURS.md)
3. **Réservations.** Demander au partenaire, après accord, un relevé mensuel agrégé des réservations confirmées attribuées à un code campagne commun aux liens GolFissa, avec les annulations et la fenêtre d’attribution convenues. Les confirmations déclarées dans GolFissa restent un indicateur séparé. Envisager le CPA une fois ces relevés fiables et rapprochables.
4. **Facture mensuelle.** Calculer la facture à partir de `validClicks` pour le partenaire sur la période couverte par l’accord, dans la limite du plafond convenu. Réserver `rawClicks` au suivi du volume brut. Envoyer le relevé des clics facturables, le tarif unitaire et le total. Fixer un plafond par partenaire et par mois. Au plafond, suspendre le compteur facturable jusqu’au mois suivant et laisser les liens accessibles.

## Règles à respecter

- **Classement.** Garder le tri naturel indépendant des paiements. Si une mise en avant est proposée plus tard, afficher **« Sponsorisé »** directement sur chaque emplacement payé, de façon visible. Rendre les principaux critères de classement et leur importance relative facilement accessibles depuis les résultats. Les règles européennes exigent de signaler clairement la publicité payante et les paiements qui améliorent le rang dans les résultats. [Directive (UE) 2019/2161, art. 3](https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX%3A32019L2161)
- **Transparence envers les partenaires.** L’article 5 du règlement P2B (UE) 2019/1150 prévoit que les principaux paramètres de classement et leur importance relative soient expliqués aux entreprises concernées. Pour un moteur de recherche en ligne, la description doit être publique et facilement accessible. Si une rémunération directe ou indirecte peut influer sur le classement, expliquer les possibilités offertes et leurs effets. Pour GolFissa, préciser que le CPC prévu rémunère le trafic et que le tri naturel reste indépendant des paiements. [Règlement P2B (UE) 2019/1150, art. 5](https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX%3A32019R1150)
- **Prix et confidentialité.** Afficher les prix dans la devise du club, sans conversion. Partager uniquement des statistiques agrégées avec les partenaires, sans donnée personnelle ni identifiant individuel.

## Comparatif

| Option | Avantage | Risque principal |
|---|---|---|
| CPC sur clic qualifié | Démarrage avec la mesure existante et un budget plafonné | Le partenaire paie même si le clic ne donne aucune réservation |
| CPA sur réservation confirmée | Le partenaire paie pour un résultat commercial mesurable | Dépend des relevés du partenaire et des règles d’attribution et d’annulation |
| Mise en avant sponsorisée | Le partenaire paie pour une visibilité identifiable | Risque de confusion avec le classement naturel |
| Publicité (étape 4) | Revenu lié aux affichages ou aux clics publicitaires | Encombrement de l’interface et pression pour ajouter du ciblage |
