# Fiche App Store Connect — GolFissa iOS 1.0.6 (build 87)

> **Date** : 11 décembre 2026 · **Commit déployé** : `562d3be` · **Build iOS** : `1.0.6 (87)` (`ch.golfus.app`, archive `/tmp/GolFissa-1.0.6-87.xcarchive`).
> **Règle propriétaire** : aucun agent ne clique sur « Soumettre pour vérification ». Remplir, enregistrer (**Save**), tester le build 87 sur TestFlight, puis Sami clique lui-même sur **« Soumettre pour vérification »**.

---

## 1. Nouveautés de cette version (*What's New in This Version*) — 5 langues

### Français (`fr-FR`)
```
• Nouveau logo GolFissa et écran d'accueil simplifié (recherche sans compte en un geste, connexion Apple, Google ou e-mail).
• Navigation mobile repensée : passage direct entre Filtres, Liste et Carte, et nouveau filtre Twilight.
• Tarifs plus fiables : prix en direct horodatés sur le site du club, distinction claire entre tarif officiel du club et prix indicatif, et « NA » lorsqu'aucun tarif n'est publié.
• Application désormais disponible en allemand et en néerlandais (5 langues au total).
```

### English (`en-GB` / `en-US`)
```
• New GolFissa logo and simplified welcome screen (search without an account in one tap, or sign in with Apple, Google or email).
• Redesigned mobile navigation: switch directly between Filters, List and Map, plus a new Twilight filter.
• More reliable pricing: live club rates with verification time, clear distinction between official club rates and indicative prices, and "NA" when no rate is published.
• Now available in German and Dutch as well (5 languages in total).
```

### Español (`es-ES`)
```
• Nuevo logotipo GolFissa y pantalla de bienvenida simplificada (busca sin cuenta en un toque, o accede con Apple, Google o correo).
• Navegación móvil rediseñada: cambia directamente entre Filtros, Lista y Mapa, con nuevo filtro Twilight.
• Precios más fiables: tarifas en directo con hora de verificación en la web del club, distinción clara entre tarifa oficial del club y precio orientativo, y «NA» cuando el club no publica tarifa.
• Ahora disponible también en alemán y neerlandés (5 idiomas en total).
```

### Deutsch (`de-DE`)
```
• Neues GolFissa-Logo und vereinfachter Startbildschirm (Suche ohne Konto mit einem Tipp, oder Anmeldung mit Apple, Google oder E-Mail).
• Überarbeitete mobile Navigation: direkter Wechsel zwischen Filtern, Liste und Karte sowie neuer Twilight-Filter.
• Zuverlässigere Preise: Live-Clubpreise mit Prüfzeitpunkt, klare Trennung zwischen offiziellem Clubtarif und Richtpreis sowie „NA“, wenn kein Tarif veröffentlicht ist.
• Jetzt vollständig auf Deutsch und Niederländisch verfügbar (insgesamt 5 Sprachen).
```

### Nederlands (`nl-NL`)
```
• Nieuw GolFissa-logo en vereenvoudigd startscherm (direct zoeken zonder account, of inloggen met Apple, Google of e-mail).
• Vernieuwde mobiele navigatie: direct schakelen tussen Filters, Lijst en Kaart, plus een nieuw Twilight-filter.
• Betrouwbaardere prijzen: live clubtarieven met verificatietijd, duidelijk onderscheid tussen officieel clubtarief en indicatieve prijs, en 'NA' als een club geen tarief publiceert.
• Nu volledig beschikbaar in het Nederlands en Duits (5 talen in totaal).
```

*(Pour les champs Nom / Sous-titre / Description / Mots-clés des locales `de-DE` et `nl-NL` si elles n'ont pas encore été ajoutées dans App Store Connect : reprendre exactement `docs/app-store/FICHE-DE-NL.md`.)*

---

## 2. Captures d'écran (iPhone 6,9" — `1320 × 2868`)

Les anciennes captures d'octobre/novembre 2026 portaient encore l'ancien nom **GolfUs** et l'ancienne interface. Les remplacer par les nouvelles captures **GolFissa 1.0.6** (format 6,9", 1320 × 2868) générées depuis l'app iOS :

1. `docs/app-store/1-accueil.jpg` — Écran d'accueil GolFissa (nouveau logo + 3 choix clairs : recherche sans compte, connexion, création de compte)
2. `docs/app-store/2-recherche.jpg` — Filtres (date, créneau, Twilight, trous, joueurs)
3. `docs/app-store/3-golfs-disponibles.jpg` — Liste des parcours proches (prix en direct vérifiés à HH:MM, tarifs officiels du club, distances)
4. `docs/app-store/4-comparatif-prix.jpg` — Comparateur « Réserver » (site du club vs plateformes, badge « Le moins cher » uniquement entre prix valables pour la date)
5. `docs/app-store/5-fiche-golf.jpg` — Vue Carte / fiche parcours

---

## 3. Confidentialité de l'app (*App Privacy*)

Vérifier dans App Store Connect › **App Privacy** (conforme à `docs/coordination/DECLARATIONS-P1-STORES.md`, politique publique à jour du 10/12/2026 sur `https://www.golfissa.com/confidentialite`) :

- **Tracking / ATT** : **Non** (aucun IDFA, aucune publicité, aucun SDK tiers).
- **Données d'utilisation › Interactions avec le produit** : Collecté, non lié à l'utilisateur, non suivi (`Analytics` + `App Functionality`).
- **Identifiants › Identifiant d'appareil** : Collecté, non lié à l'utilisateur, non suivi (`Analytics`).
- **Localisation › Position précise / approximative** : Collecté, non lié à l'utilisateur, non suivi (`App Functionality` + `Analytics`).
- **Coordonnées › Nom, Adresse e-mail** : Collecté (compte facultatif), lié à l'utilisateur, non suivi (`App Functionality`).

---

## 4. Informations pour l'examen Apple (*App Review Information*)

- **Sign-in required** : laisser coché et vérifier que le compte de démonstration créé par Sami (e-mail + mot de passe) est bien renseigné et fonctionnel (avec au moins un ami et une partie de démonstration si possible).
- **Notes (English)** :
```
GolFissa works without an account for searching, filtering, comparing prices and opening club booking pages ("Search for a golf course without an account").
Demo account provided above to test optional account features (Sign in with Apple / Google / email, favourites sync, friends, round invitations, notifications, data export and in-app account deletion in Profile).
Suggested path: tap "Search without an account" -> allow location or type "Marbella" -> switch between Filters (including Twilight), List and Map -> open a course -> tap "Book" to compare club and platform rates.
GolFissa sells nothing and processes no payments in-app: bookings and payments take place on the golf club's or external platform's website.
```

---

## 5. Liste de contrôle finale pour Sami au retour (2 minutes)

1. **Xcode › Settings › Accounts** : reconnecter le compte Apple (`2U3V4YM3CL`), puis dire « Xcode connecté » (Antigravity envoie `/tmp/GolFissa-1.0.6-87.xcarchive` sur TestFlight en 15 s).
2. **Navigateur à droite** : se connecter sur `https://appstoreconnect.apple.com/apps/6829306363` et dire « App Store Connect connecté » (Antigravity colle les textes 5 langues, téléverse les nouvelles captures 6,9", associe le build **87** et clique sur **Save** sans soumettre).
3. **Tester le build 87 sur TestFlight**, puis **cliquer toi-même sur « Soumettre pour vérification »**.
