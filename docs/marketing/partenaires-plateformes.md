# Partenariats de données avec les plateformes de réservation de golf

Dossier de prospection du 7 décembre 2026. GolFissa propose d’afficher des tarifs visiteurs autorisés et datés sur ses fiches, puis d’orienter les joueurs vers la plateforme partenaire pour réserver. Sami valide et envoie les messages. Claude prend en charge l’intégration après accord.

## Ordre d’approche

Les compteurs décrivent le catalogue unifié. Source commune pour chaque ligne, [snapshot local](donnees/snapshot.json), `generatedAt = 2026-12-08T09:44:36.976Z`. Pour les pays, les champs sont lus dans `golfs.byCountry[country=code]`. Pour la Costa del Sol, ils sont lus dans `byZone[id=costa-del-sol].golfs`. Les fiches qu’un partenaire pourrait compléter restent à vérifier parcours par parcours.

| Vague | Marché | Recensés (`totalGolfs`) | Avec site (`withWebsite`) | Avec tarif (`withPrice`) | Premier interlocuteur et motif |
| --- | --- | ---: | ---: | ---: | --- |
| Haute | Espagne (Costa del Sol) | 68 | 55 | 52 | Marbella Golf Times, pour compléter les tarifs manquants sur les fiches locales. |
| 1 | Japon (JP) | 2 049 | 264 | 57 | Rakuten GORA via le formulaire B2B. GDO en réserve. |
| 1 | Australie (AU) | 1 429 | 674 | 196 | GolfNow, programme et API documentés. Demander aussi le périmètre mexicain. |
| 1 | Corée du Sud (KR) | 703 | 246 | 7 | Kakao Golf Reservation, canal partenariats et intérêt du catalogue en coréen. |
| 1 | Chine (CN) | 352 | 11 | 0 | BaiGolf, contact commercial et intérêt des noms locaux. |
| 1 | Afrique du Sud (ZA) | 300 | 73 | 17 | Last Minute Golf, inventaire de départs consultable. |
| 2 | Argentine (AR) | 348 | 45 | 1 | Play Golf in Argentina, couverture touristique et tarifs actuellement sur devis. |
| 2 | Mexique (MX) | 163 | 36 | 3 | Tester le périmètre GolfNow avec l’Australie, puis Golf Mexico Tee Times pour compléter. |
| 2 | Malaisie (MY) | 148 | 33 | 0 | Deemples, catalogue local réservable. |
| 2 | Indonésie (ID) | 133 | 25 | 0 | GoGolf, catalogue local et canal partenariats. |
| 2 | Philippines (PH) | 112 | 10 | 0 | BaiGolf dans le même échange que la Chine, puis GolfPH pour compléter, canal à confirmer. |
| 2 | Inde (IN) | 102 | 23 | 0 | Golftripz, références B2B, canal à confirmer. Demander un périmètre ouvert au grand public. |
| 2 | Chili (CL) | 83 | 11 | 0 | Play Golf Chile, puis Tiger Booking pour compléter, canal à confirmer. |

## Affiliation et CPC

Vérification publique du 8 décembre. **Oui** indique un programme d’affiliation documenté. **À vérifier** indique qu’aucune preuve publique suffisante n’a été trouvée pour le modèle concerné. L’accès à un programme et les droits sur les données font l’objet de demandes distinctes.

| Plateforme | Affiliation éditeur | CPC | Source publique et portée |
| --- | --- | --- | --- |
| Marbella Golf Times | À vérifier | À vérifier | [Inscription partenaire](https://www.marbellagolftimes.com/partner-onboarding) pour les clubs. |
| Rakuten GORA | Oui | À vérifier | [Rakuten Affiliate pour GORA](https://affiliate.rakuten.co.jp/group/golf/) documente des liens rémunérés au résultat. |
| GDO | À vérifier | À vérifier | [Accord Value Golf](https://company.golfdigest.co.jp/corp/pr/23031401.html) sur les réservations et [exemple d’éditeur](https://www.veragolf.jp/booking/gdo) avec mention d’affiliation. Programme GDO ouvert aux éditeurs à confirmer. |
| Kakao Golf Reservation | À vérifier | À vérifier | [Canal d’alliance commerciale](https://biz.kakao.golf/alliance). |
| XGOLF | À vérifier | À vérifier | [Réservation Woori Card](https://vgolf.xgolf.com/reser_intro.asp), exemple de distribution co-marquée. |
| BaiGolf (Chine et Philippines) | À vérifier | À vérifier | [Contact commercial](https://w.baigolf.com/index.php?act=contract_we). |
| Golf007 | À vérifier | À vérifier | [Service de réservation](https://golf007.com/reservation/). |
| Deemples | À vérifier | À vérifier | [Parrainage des golfeurs](https://deemples.com/my/faqs/13-which-golf-courses-you-can-book-through-us) et [programme d’hôtes](https://deemples.com/blog/golf-game-host-partner-program-on-deemples). |
| GoGolf | À vérifier | À vérifier | [Offres de partenariat](https://gogolf.co.id/en/partners). |
| GolfPH | À vérifier | À vérifier | [Service de réservation](https://golfph.com/about/booking-service/). |
| Golftripz / Truztee | À vérifier | À vérifier | [Programme golf IDFC FIRST](https://www.idfcfirst.bank.in/content/dam/idfcfirstbank/pdf/credit-card/first-private/Golf-Terms-and-Conditions-1-FIRST-Private-Credit-Card.pdf), exemple de partenariat bancaire. |
| GolfNow Australia | Oui | À vérifier | [Programme d’affiliation australien](https://www.golfnow.com.au/business-partnership). |
| GolfNow (Mexique) | Oui, programme GolfNow documenté. Éligibilité de l’inventaire mexicain à vérifier. | À vérifier | [Portail GolfNow](https://affiliate.gnsvc.com/getting-started) et [inventaire mexicain](https://www.golfnow.com/tee-times/city/playa-del-carmen/state/quintana-roo_mx/search). |
| Golf Mexico Tee Times | À vérifier | À vérifier | [FAQ de réservation](https://golfmexicoteetimes.com/pages/frequently-asked-questions). |
| Play Golf in Argentina | À vérifier | À vérifier | [Service de réservation](https://playgolfinargentina.com.ar/argentina-golf-reservations/). |
| Tiger Booking / AGL | À vérifier | À vérifier | [Canal de partenariat AGL](https://www.aglgw.com/ko/partners). |
| Play Golf Chile | À vérifier | À vérifier | [Offre et contact](https://playgolfchile.cl/). |
| Last Minute Golf | À vérifier | À vérifier | [Présentation du service et inscription](https://lastminutegolf.co.za/register). |

## Pilote de liens sur la Costa del Sol

Pendant le lancement, proposer à **Marbella Golf Times** un partenariat de liens sans frais, sans commission et sans contrepartie. Une proposition de rémunération ne pourra être envisagée qu’à l’étape 3 du [modèle économique](strategie.md#modèle-économique-en-4-étapes).

**Recommandation à Claude** — Marbella Golf Times est le premier partenaire envisagé pour le pilote de liens. L’offre est locale, les pages par parcours permettent de tester des liens de réservation précis et Golfmanager documente déjà l’intégration de la plateforme. Commencer par vérifier le recoupement des fiches, par exemple sur Estepona Golf. La part locale des moteurs reste à vérifier avec Claude. [Présentation](https://www.marbellagolftimes.com/about) · [Page d’Estepona Golf](https://www.marbellagolftimes.com/m/estepona-golf) · [Intégrations Golfmanager](https://intercom.help/golfmanager/es/articles/5433002-integracion-api-con-una-ota-o-turoperadores-ttoo)

Présenter une démonstration du parcours fiche → redirection serveur → page de réservation, puis un relevé des clics qualifiés sur la période et le périmètre convenus. Utiliser `outboundClicks.totals.qualified` avec les filtres zone, partenaire et, selon le relevé, parcours ou plateforme. Indiquer le `generatedAt`, la fenêtre et les exclusions et partager uniquement les agrégats. Les clics déjà observés vers les clubs peuvent illustrer la demande locale si le relevé les identifie comme tels. La preuve du trafic envoyé à Marbella Golf Times viendra des clics qualifiés vers ses propres pages. À ce stade, le volume est **à vérifier** et aucun engagement de volume n’est proposé. [Dictionnaire des indicateurs](DICTIONNAIRE-INDICATEURS.md)

Convenir par écrit des pages et des clics éligibles, du format du relevé et du droit d’afficher les prix dans la devise du club. À l’étape 3, le CPC pourra être étudié. Le CPA pourra aussi être envisagé si Marbella Golf Times peut fournir des réservations attribuables et leurs annulations. Les confirmations déclarées par les golfeurs restent exclues du calcul CPA.

## Cibles et contacts publics

« À vérifier » signifie qu’aucune preuve publique suffisante n’a été trouvée pour le point indiqué. Une intégration annoncée, un programme d’affiliation ou un partenariat avec des clubs donne un interlocuteur à solliciter. L’autorisation d’afficher les prix et les conditions du flux restent à négocier.

### Espagne · ES

**Marbella Golf Times — priorité haute**

- **Couverture** — Plateforme locale de réservation de départs sur la Costa del Sol. Marbella Golf Times annonce des disponibilités en temps réel et des prix consultables grâce à des intégrations avec les systèmes de réservation des clubs. Le catalogue liste notamment Río Real, Estepona Golf et Real Club de Golf Sotogrande. Le recoupement des tarifs manquants dans GolFissa reste à faire parcours par parcours. [Présentation](https://www.marbellagolftimes.com/about) · [Catalogue](https://www.marbellagolftimes.com/m/estepona-golf)
- **Programme partenaire** — Le site propose aux clubs de référencer leur parcours via « List Your Golf Course », qui mène à sa page d’inscription partenaire. Le contenu de la page « Become a Partner » indiquée par Sami n’a pas pu être vérifié. L’éligibilité de GolFissa comme éditeur, l’existence d’un flux sortant et les conditions commerciales sont à confirmer auprès de l’équipe. [Lien officiel pour les clubs](https://www.marbellagolftimes.com/blog/en) · [Inscription partenaire](https://www.marbellagolftimes.com/partner-onboarding) · [Become a Partner](https://www.marbellagolftimes.com/become-a-partner)
- **Pilote proposé** — Choisir quelques parcours de la Costa del Sol dont les fiches GolFissa manquent de tarifs. Convenir par écrit du droit de stocker et d’afficher les prix et les liens, de la fréquence de mise à jour et de la durée de validité. Afficher les tarifs autorisés dans la devise du club, citer Marbella Golf Times et diriger les joueurs vers sa page de réservation pour le parcours concerné.

**Envoi manuel par Sami** depuis `contact@golfissa.com` à `contact@marbellagolftimes.com`. [Contact officiel](https://www.marbellagolftimes.com/about)

#### Premier message · EN

**Subject** — Costa del Sol green fees and booking partnership

> Hi Marbella Golf Times team,
>
> I’m Sami from GolFissa (www.golfissa.com), the independent golf search engine. Some of our Costa del Sol course pages are missing visitor green fees. Would you be open to a data partnership starting with a few courses?
>
> With your permission, we’d display your visitor rates in the currency charged by the club, credit Marbella Golf Times and add a booking link to each participating course page. Golfers would follow those links to book on your site.
>
> During our launch phase, GolFissa asks for nothing in return, charges your platform no fees, takes no commission and collects no money from anyone. The app is currently free for golfers and is designed to send golfers to your booking pages.
>
> Could you share a small sample of rates and course-specific booking links via CSV or API? We’d also like to agree on how often the rates would be updated, how long they can be shown and the terms for storing and displaying the data.
>
> Best,
>
> Sami · GolFissa · contact@golfissa.com

#### Premier message · ES

**Asunto** — Colaboración para mostrar green fees y enlazar a vuestras reservas

> Hola, equipo de Marbella Golf Times:
>
> Soy Sami, de GolFissa (www.golfissa.com), el buscador independiente de golf. En algunas fichas de la Costa del Sol nos faltan los green fees para visitantes. ¿Os interesaría probar una colaboración de datos con unos cuantos campos?
>
> Con vuestro permiso, mostraríamos las tarifas para visitantes en la moneda que cobra el club, citaríamos a Marbella Golf Times como fuente y añadiríamos un enlace de reserva en la ficha de cada campo del piloto. Los jugadores seguirían ese enlace para reservar en vuestra web.
>
> Durante nuestra fase de lanzamiento, GolFissa no os pide ningún pago ni nada a cambio, no cobra comisiones ni recibe pagos de nadie. La app es hoy gratuita para los golfistas y está pensada para dirigir a los golfistas a vuestras páginas de reserva.
>
> ¿Podríais compartir una pequeña muestra de tarifas y enlaces de reserva por campo, mediante CSV o API? También nos gustaría acordar la frecuencia de actualización, el plazo durante el que se pueden mostrar las tarifas y las condiciones para guardar y publicar los datos.
>
> Un saludo,
>
> Sami · GolFissa · contact@golfissa.com

### Japon · JP

- **Rakuten GORA** — Réservation de parcours et d’offres de golf au Japon. APIs publiques documentées de recherche de parcours et de plans de jeu. Conditions de réutilisation des tarifs et périmètre du compte GolFissa à vérifier par Claude. [Formulaire B2B officiel Rakuten GORA](https://rakutenkoqml.formstack.com/forms/gora_b2b_ask), publié sur la [page des services aux golfs](https://gora.golf.rakuten.co.jp/bi/service/). Sami : vérifier dans contact@golfissa.com qu'aucun échange n'a déjà eu lieu avant d'envoyer. [Service](https://gora.golf.rakuten.co.jp/) · [Documentation API](https://webservice.rakuten.co.jp/documentation) · [Conditions Rakuten Web Service](https://webservice.rakuten.co.jp/guide/rule)
- **GDO (Golf Digest Online)** — Réservations en ligne de parcours japonais. Intégrations publiquement annoncées avec Reserve with Google et Value Golf pour certaines réservations. API publique ou programme ouvert de diffusion de prix à vérifier. Contact via la page corporate, en demandant l’équipe réservation. Cible de réserve à coordonner avec Claude. [Service de réservation](https://company.golfdigest.co.jp/service/booking/) · [Intégration Google](https://company.golfdigest.co.jp/brand/news/gdo_reserve_with_google.html) · [Accord Value Golf](https://company.golfdigest.co.jp/corp/pr/23031401.html) · [Contact corporate](https://company.golfdigest.co.jp/contact/)

### Corée du Sud · KR

- **Kakao Golf Reservation** — Plateforme coréenne de réservation de départs. Canal officiel pour les propositions d’alliance commerciale. API publique de prix et possibilité de diffuser les tarifs hors de l’app à vérifier. Contact via le formulaire d’alliance (`제휴`). [Plateforme](https://www.kakao.golf/) · [Contact partenariats](https://biz.kakao.golf/alliance)
- **XGOLF (SHOWGOLF)** — Réservation en temps réel avec notamment Séoul et sa région, Jeju, Gangwon et Busan. Un service de réservation co-marqué Woori Card est visible. API publique ou programme de syndication à vérifier. **Canal à confirmer.** `system@xgolf.com` est l’adresse d’[assistance de l’application sur Google Play](https://play.google.com/store/apps/details?id=com.xgolf.booking). Demander le transfert à l’équipe partenariats. La [présentation officielle de SHOWGOLF](https://www.xgolf.com/showgolf_2024.pdf#page=6) décrit ses partenariats de réservation. [Service Woori Card](https://vgolf.xgolf.com/reser_intro.asp)

### Chine · CN

- **BaiGolf (百高)** — Plateforme de réservation de golf en Chine et en Asie. Demander un premier catalogue Chine continentale, avec noms chinois et identifiants de parcours. API publique ou programme d’affiliation pour éditeurs à vérifier. Contact commercial publié `business@baigolf.com`. [Catalogue](https://www.baigolf.com/) · [Contact commercial](https://w.baigolf.com/index.php?act=contract_we)
- **Golf007** — Réservation sur demande avec des fiches et tarifs pour plusieurs zones en Chine continentale, dont Shenzhen et Shanghai. API ou programme de diffusion à vérifier. Contact public `booking@golf007.com`, à orienter vers le responsable commercial. [Catalogue de réservation](https://golf007.com/reservation/) · [Contact](https://golf007.com/about_us/index.htm)

### Malaisie · MY

- **Deemples** — Réservation en ligne sur des parcours malaisiens, avec catalogue par parcours. Des partenariats commerciaux sont annoncés. Le programme public d’hôtes concerne l’organisation de parties. API ou programme de diffusion de prix à vérifier. Contact public `hello@deemples.com`, publié par Tourism Malaysia. [Parcours](https://deemples.com/my/courses/golf-course-in-malaysia) · [Partenariats annoncés](https://deemples.com/blog/deemples-partners-with-global-brands-to-promote-golf-in-malaysia) · [Programme d’hôtes](https://deemples.com/blog/golf-game-host-partner-program-on-deemples) · [Contact Tourism Malaysia, p. 16](https://www.tourism.gov.my/files/uploads/Golf_Packages_20252026.pdf#page=16)

### Indonésie · ID

- **GoGolf** — Réservation via l’application, avec catalogue indonésien et pages de parcours, notamment à Jakarta. Canal de partenariat publié, avec une offre dédiée aux partenaires financiers. API publique, droit de réutilisation et liens profonds web ou app à vérifier. Demande via la page partenariats ou le formulaire de contact. [Catalogue Indonésie](https://gogolf.co.id/en/golf-booking/indonesia) · [Partenariats](https://gogolf.co.id/en/partners) · [Contact](https://web.gogolf.co.id/contact)

### Philippines · PH

- **GolfPH** — Réservation assistée auprès de parcours affiliés, par demande puis confirmation auprès du club. L’ouverture aux visiteurs est présentée comme temporaire sur une page ancienne. Offre encore active et liste des parcours accessibles au public à vérifier au premier contact. API ou programme pour éditeurs à vérifier. **Canal à confirmer.** [Formulaire de contact officiel GolfPH](https://golfph.com/contact/) à privilégier pour demander l’équipe partenariats. L’adresse `admin@golfph.com` provient d’un [PDF de 2016](https://www.golfph.com/pdf/2016_GolfPH_Holiday_Gift_Guide.pdf#page=57). [Service de réservation](https://golfph.com/about/booking-service/) · [Catalogue](https://golfph.com/golf-courses/)

- **BaiGolf** — Catalogue philippin avec réservation de départs, dont Mount Malarayat à Batangas. Ajouter les Philippines à la prise de contact Chine et demander le catalogue visiteurs du pays. API ou programme pour éditeurs à vérifier. Contact commercial public `business@baigolf.com`. [Exemple de parcours réservable](https://w.baigolf.com/course.php?act=detail&golf_course_id=6909&lan=en_us) · [Contact](https://w.baigolf.com/index.php?act=contract_we)

### Inde · IN

- **Golftripz (Greenedge Enterprise / Truztee)** — Réservation de départs en Inde via des programmes bancaires, avec des parcours documentés autour de Delhi, Bengaluru, Mumbai et dans d’autres régions. Partenariats B2B attestés par les banques. API publique, réseau de tarifs pour visiteurs et parcours de réservation grand public à vérifier. **Canal à confirmer.** La [page de contact officielle de Golftripz](https://www.golftripz.com/contact-us) publie l’adresse générale `birdies@golftripz.com`. Demander le bon interlocuteur chez Greenedge / Truztee pour l’Inde. L’adresse `info@golftripz.com` figure dans les [conditions du site de démonstration](https://ttdemo.golftripz.com/Login/TermsConditions) et sur le [portail Kotak pour les demandes de confidentialité](https://kotak.golftripz.com/portal/help/privacypolicy). [Programme IDFC FIRST](https://www.idfcfirst.bank.in/content/dam/idfcfirstbank/pdf/credit-card/first-private/Golf-Terms-and-Conditions-1-FIRST-Private-Credit-Card.pdf) · [Programme American Express](https://www.americanexpress.com/content/dam/amex/in/benefits/Supp_EE_TCs.pdf#page=8)

### Australie · AU

- **GolfNow Australia** — Réservation en ligne de départs, avec inventaire consultable notamment à Sydney et Melbourne. Programme local de partenariats et API GolfNow documentée, accès sur demande. Vérifier le périmètre d’inventaire par pays et le droit d’affichage des tarifs. Contact via le formulaire partenaire australien. [Sydney](https://www.golfnow.com.au/tee-times/public-golf-courses-in-sydney-new-south-wales/search) · [Melbourne](https://www.golfnow.com.au/course-directory/au/vc/23161-melbourne) · [Programme](https://www.golfnow.com.au/business-partnership) · [API](https://api.prd.golfnow.io/) · [Formulaire](https://www.golfnow.com.au/business-partnership/form)

### Mexique · MX

- **GolfNow** — Pages de réservation pour Playa del Carmen et Cabo San Lucas. Programme d’affiliation et API documentés. Accès à l’inventaire mexicain et devises servies à vérifier. Contact via le portail d’affiliation. Regrouper la demande AU/MX dans une seule prise de contact. [Playa del Carmen](https://www.golfnow.com/tee-times/city/playa-del-carmen/state/quintana-roo_mx/search) · [Cabo San Lucas](https://www.golfnow.com/tee-times/city/cabo-san-lucas/state/baja-california-sur_mx/search) · [Affiliation et demande d’accès](https://affiliate.gnsvc.com/getting-started)
- **Golf Mexico Tee Times** — Spécialiste de la réservation de golf au Mexique, avec offres à Cancún et à Los Cabos. API ou programme pour éditeurs à vérifier. E-mail public `info@golfmexicoteetimes.com` et formulaire. [Réservation](https://golfmexicoteetimes.com/) · [Contact](https://golfmexicoteetimes.com/pages/contact-us)

### Argentine · AR

- **Play Golf in Argentina** — Service de réservation assistée pour des clubs sélectionnés à Buenos Aires, Córdoba, Mendoza, Bariloche et Chapelco. Les green fees sont sur devis, distincts des frais de gestion. API ou programme pour éditeurs à vérifier. Le formulaire officiel est le canal le plus clair, la page affichant deux variantes de l’adresse e-mail. [Réservations](https://playgolfinargentina.com.ar/argentina-golf-reservations/) · [Formulaire](https://playgolfinargentina.com.ar/contactanos/)

### Chili · CL

- **Tiger Booking (AGL)** — Catalogue de départs au Chili, par exemple La Serena, avec réservation ou demande selon l’offre. API ou programme éditeur à vérifier. **Canal à confirmer.** Privilégier le [formulaire officiel de partenariat AGL](https://www.aglgw.com/ko/partners), catégorie `Partner Channel`. L’adresse `reservation@aglgw.com` est publiée dans la [rubrique de contact de Tiger Booking](https://www.tigerbooking.com/en/golf-course/promotion) pour les demandes générales liées aux ventes. Confirmer que le formulaire AGL convient au pilote Chili. [Catalogue Chili](https://www.tigerbooking.com/en/golf-course/teetime/1/CL)
- **Play Golf Chile** — Opérateur de golf sur mesure au Chili, avec réservations individuelles ou séjours à Santiago, sur la côte, dans la région viticole et en Patagonie. Catalogue de clubs réservable à la partie et green fees publiables à vérifier. API ou programme pour éditeurs à vérifier. Prise de contact via le site officiel. [Offre et contact](https://playgolfchile.cl/) · [Présentation de l’opérateur](https://playgolfchile.cl/our-story/)

### Afrique du Sud · ZA

- **Last Minute Golf** — Réservation en ligne de départs sur des parcours sud-africains tels qu’Atlantic Beach et CMR. API publique, offre d’affiliation ou export pour éditeurs à vérifier. Contact via le formulaire officiel, en demandant l’équipe commerciale. [Inventaire](https://lastminutegolf.co.za/) · [Formulaire](https://lastminutegolf.co.za/contact-us)

## Premier message

Utiliser le modèle anglais avec la phrase du pays concerné, ou une version locale ci-dessous. Remplacer les éléments entre crochets. Pour GolfNow, joindre la phrase Mexique à la demande Australie. Pour BaiGolf, mentionner les Philippines dans la demande Chine, puis détailler ce périmètre si l’équipe le confirme. Pour Rakuten GORA, vérifier l’historique avant d’utiliser le formulaire B2B indiqué ci-dessus.

### Anglais · modèle commun

**Subject** — Golf booking referrals and data partnership in [market]

> Hi [platform] team,
>
> I’m Sami from GolFissa (www.golfissa.com). We help golfers find courses and decide where to play. Would you be open to a small data pilot in [market]? GolFissa would display approved visitor green fees in the currency charged by the club, credit [platform], and send golfers to your booking page to complete their reservation.
>
> During our launch phase, GolFissa asks for nothing in return, charges your platform no fees, takes no commission and collects no money from anyone. The app is currently free for golfers and is designed to send golfers to your booking pages.
>
> [Insert the market-specific sentence below.]
>
> Could your partnerships team share what’s possible via API or a small CSV, including official course websites where available, booking links and the terms for displaying rates? If rates are quoted on request, we can start with links to your enquiry page and add rates once you can provide them.
>
> Best,  
> Sami · GolFissa · contact@golfissa.com

| Pays | Phrase à insérer |
| --- | --- |
| JP | Could we start with a small sample of courses, including Japanese names, course IDs and a booking link for each course? |
| KR | Could the sample include Korean course names, course IDs and links that open the correct course in your web or app booking flow? |
| CN | Could we start with mainland China, including Chinese course names and whether caddie and cart fees are included? |
| MY | Could we start with a few visitor-bookable courses in Malaysia and include what each rate covers? |
| ID | Could we start with courses in Jakarta and confirm which links open a specific course on the web or in your app? |
| PH | Could you confirm which courses can currently be booked by non-members, and share the booking or enquiry URL for each course where available? |
| IN | Could we start with courses that accept public visitor bookings, with rates available to golfers outside cardholder programmes? |
| AU | Could we start with a small Australian sample and confirm which GolfNow partnership option covers rate display and booking referrals? |
| MX | Could you confirm availability for Playa del Carmen and Los Cabos, including the currency charged by each club? |
| AR | Could we start with visitor-accessible courses near Buenos Aires and distinguish the club’s green fee from any booking service charge? |
| CL | Could we start with a small Chilean sample and identify which courses offer single-round reservations or booking requests? |
| ZA | Could we start with a sample of available visitor tee times and agree how long GolFissa can display each rate? |

### Japonais · Rakuten GORA ou GDO

**件名**　ゴルフ場の料金・予約リンクに関する連携のご相談

> [サービス名] ご担当者様
>
> ゴルフ場検索サービス GolFissa（www.golfissa.com）の Sami と申します。日本のゴルフ場を対象に、少数のコースでデータ連携を試験的に実施できないか、ご相談させてください。掲載許可をいただいたビジター向け料金を、ゴルフ場が請求する通貨で表示し、貴社のサービス名を出典として明記し、予約をご希望の方は貴社の予約ページへご案内します。
>
> サービスの立ち上げ段階では、GolFissaは貴社に費用や見返りを求めず、手数料も取らず、どなたからも代金を受け取りません。ゴルファーは現在アプリを無料で利用でき、このアプリはゴルファーを貴社の予約ページに案内するためのものです。
>
> コースの日本語名、識別 ID、公式サイト（情報がある場合）、料金、コースごとの予約リンクを API または CSV でご共有いただけるか、掲載条件とあわせてご教示いただけますでしょうか。
>
> Sami · GolFissa · contact@golfissa.com

### Coréen · Kakao Golf Reservation ou XGOLF

**제목**　골프장 그린피 및 예약 링크 데이터 제휴 제안

> [플랫폼명] 제휴 담당자님, 안녕하세요. 골프장 검색 서비스 GolFissa(www.golfissa.com)의 Sami입니다.
>
> 국내 일부 골프장을 대상으로 데이터 제휴를 시범적으로 진행하고 싶습니다. GolFissa에 게시를 허용해 주신 비회원 그린피를 골프장이 청구하는 통화로 표시하고 귀사 서비스명을 출처로 명시하겠습니다. 예약을 원하는 골퍼는 귀사의 해당 골프장 예약 페이지로 연결하겠습니다.
>
> 현재 출시 단계에서 GolFissa는 귀사에 비용이나 대가를 요구하지 않으며, 수수료를 받거나 누구에게서도 결제 대금을 받지 않습니다. 골퍼는 현재 앱을 무료로 이용할 수 있으며, 이 앱은 골퍼를 귀사의 예약 페이지로 안내하도록 설계되었습니다.
>
> 골프장 한글명과 ID, 공식 웹사이트(확인 가능한 경우), 요금, 예약 링크를 API 또는 CSV로 제공할 수 있는지, 그리고 요금 게시 조건은 무엇인지 알려 주실 수 있을까요?
>
> Sami · GolFissa · contact@golfissa.com

### Chinois simplifié · BaiGolf ou Golf007

**主题**　高尔夫球场果岭费与预订链接合作

> 您好，我是 GolFissa（www.golfissa.com）的 Sami。我们想就中国大陆的少量球场开展数据合作试点。GolFissa 将按球场实际收费币种展示获准公开的访客果岭费，注明贵平台的名称作为数据来源，并把有预订需求的球友引导至贵平台完成预订。
>
> 在目前的上线初期，GolFissa 不向贵方收取费用或要求任何回报，不抽佣，也不收取任何人的款项。球友目前可免费使用这款应用，这款应用旨在引导球友前往贵方的预订页面。
>
> 请问能否通过 API 或 CSV 提供球场中文名称、球场标识、官方网站（如有）、费用及球场预订链接？也想请您说明果岭费是否包含球童和球车费用，以及报价的展示条件。若贵平台覆盖菲律宾，也欢迎一并告知可供合作的范围。
>
> Sami · GolFissa · contact@golfissa.com

Pour Golf007, retirer la dernière phrase si la demande porte uniquement sur la Chine continentale.

### Indonésien · GoGolf

**Subjek** — Kerja sama data green fee dan tautan pemesanan golf

> Halo tim GoGolf, saya Sami dari GolFissa (www.golfissa.com). Kami ingin mengusulkan kerja sama uji coba untuk beberapa lapangan di Jakarta. GolFissa akan menampilkan green fee untuk pengunjung yang telah disetujui, dalam mata uang yang ditagihkan oleh klub, mencantumkan GoGolf sebagai sumber, dan mengarahkan pemain untuk memesan melalui GoGolf.
>
> Pada tahap peluncuran ini, GolFissa tidak meminta pembayaran atau imbalan apa pun dari GoGolf, tidak mengambil komisi, dan tidak menerima pembayaran dari siapa pun. Saat ini, aplikasi ini gratis bagi pegolf dan dirancang untuk mengarahkan pegolf ke halaman pemesanan GoGolf.
>
> Apakah tim kemitraan dapat berbagi tautan pemesanan per lapangan, situs resmi klub jika tersedia, tarif, dan ketentuan penayangannya melalui API atau CSV?
>
> Sami · GolFissa · contact@golfissa.com

### Malais · Deemples

**Subjek** — Kerjasama data yuran golf dan pautan tempahan di Malaysia

> Salam pasukan Deemples, saya Sami daripada GolFissa (www.golfissa.com). Kami ingin mencadangkan kerjasama rintis melibatkan beberapa padang golf di Malaysia. GolFissa akan memaparkan yuran bermain (green fee) pelawat yang diluluskan dalam mata wang yang dicaj oleh kelab, menyatakan Deemples sebagai sumber dan mengarahkan pemain ke laman tempahan Deemples.
>
> Dalam fasa pelancaran ini, GolFissa tidak meminta bayaran atau sebarang balasan daripada Deemples, tidak mengambil komisen dan tidak menerima bayaran daripada sesiapa. Buat masa ini, aplikasi ini percuma untuk pemain golf dan direka untuk mengarahkan pemain golf ke halaman tempahan Deemples.
>
> Bolehkah pasukan perkongsian berkongsi pautan tempahan setiap padang, laman rasmi kelab jika ada, kadar dan syarat paparan melalui API atau CSV?
>
> Sami · GolFissa · contact@golfissa.com

### Espagnol · Mexique, Argentine et Chili

**Asunto** — Colaboración de datos y reservas de golf en [país]

> Hola, equipo de [plataforma]:
>
> Soy Sami, de GolFissa (www.golfissa.com). Ayudamos a golfistas a encontrar campos donde jugar. ¿Les interesaría un piloto con algunos campos de [zona]? En GolFissa publicaríamos los green fees para visitantes que nos autoricen a mostrar, en la moneda que cobra el club, citando a [plataforma] como fuente. Enviaríamos a los jugadores a su página para reservar o solicitar un horario de salida.
>
> Durante nuestra fase de lanzamiento, GolFissa no les pide ningún pago ni nada a cambio, no cobra comisiones ni recibe pagos de nadie. La app es hoy gratuita para los golfistas y está pensada para dirigir a los golfistas a sus páginas de reserva.
>
> ¿Podrían compartir por API o CSV los enlaces de reserva, los sitios oficiales de los clubes cuando estén disponibles y las tarifas con sus condiciones de publicación? Si cotizan cada reserva, podemos empezar con los enlaces de consulta e incorporar tarifas cuando estén disponibles.
>
> Un saludo,  
> Sami · GolFissa · contact@golfissa.com

Pour le Mexique, proposer Playa del Carmen et Los Cabos. Pour l’Argentine, proposer Buenos Aires et demander le green fee du club séparément des frais de gestion. Pour le Chili, proposer Santiago ou La Serena selon la cible et demander les options de réservation pour une seule partie. Pour les Philippines, l’Inde, l’Australie et l’Afrique du Sud, utiliser le modèle anglais.

## Informations à remettre à Claude après accord

- **Parcours** — Identifiant partenaire, nom local et nom latin si disponible, localisation, site officiel et lien de réservation ou de demande. Le site du club et le lien du partenaire occupent des champs distincts. Un nom seul peut désigner plusieurs parcours.
- **Tarif** — Montant dans la devise du club, unité, conditions visiteurs, date applicable, inclusions, frais obligatoires et horodatage. Si l’offre ne fournit qu’un devis, afficher le lien convenu. Si elle affiche une autre devise, demander le tarif dans la devise du club.
- **Accord** — Périmètre et droit de publication web/app, attribution, fréquence de mise à jour, durée d’affichage, retrait des offres expirées et conditions des liens. Le partenaire reçoit les visiteurs sur son propre parcours de réservation.
