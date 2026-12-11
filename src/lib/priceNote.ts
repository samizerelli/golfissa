/**
 * Traduction légère et déterministe des notes tarifaires françaises (et espagnoles) issues des grilles
 * publiées et relevés de clubs vers les 5 langues de l'interface (FR / EN / ES / DE / NL).
 *
 * Les noms propres de parcours, marques ou clubs (Los Naranjos, Campo Asia, Old Course, TaylorMade,
 * Golfmanager…) sont préservés tels quels.
 */

type LangKey = 'fr' | 'en' | 'es' | 'de' | 'nl';
type TransMap = Partial<Record<LangKey, string>>;

function toLang(lang: string): LangKey {
  const base = lang.toLowerCase().slice(0, 2);
  if (base === 'en' || base === 'es' || base === 'de' || base === 'nl') return base;
  return 'fr';
}

/** Conserve la majuscule initiale si le segment source commençait par une majuscule. */
function matchCase(source: string, replacement: string): string {
  if (!source || !replacement) return replacement;
  const first = source[0];
  if (first !== first.toLowerCase() && first === first.toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/** Règles ordonnées de la plus spécifique à la plus générale (apostrophes droites et typographiques gérées). */
const PHRASE_RULES: readonly [RegExp, TransMap][] = [
  // Phrases complètes ou composés longs (prioritaires)
  [
    /disponibilit[ée]\s+et\s+prix\s+en\s+direct\s+via\s+Golfmanager/gi,
    {
      en: 'live availability and prices via Golfmanager',
      es: 'disponibilidad y precios en directo vía Golfmanager',
      de: 'Live-Verfügbarkeit und Preise über Golfmanager',
      nl: 'live beschikbaarheid en prijzen via Golfmanager',
    },
  ],
  [
    /conditions\s*\(buggy(?:…|\.\.\.)\)\s*à\s*vérifier\s+sur\s+la\s+plateforme/gi,
    {
      en: 'conditions (buggy, etc.) to check on the platform',
      es: 'condiciones (buggy…) a consultar en la plataforma',
      de: 'Bedingungen (Buggy usw.) auf der Plattform prüfen',
      nl: 'voorwaarden (buggy e.d.) te controleren op het platform',
    },
  ],
  [
    /ferm[ée]\s+aux\s+visiteurs\s+d[’']octobre\s+à\s+mars/gi,
    {
      en: 'closed to visitors from October to March',
      es: 'cerrado a visitantes de octubre a marzo',
      de: 'von Oktober bis März für Gäste geschlossen',
      nl: 'gesloten voor bezoekers van oktober tot maart',
    },
  ],
  [
    /ferm[ée]\s+hors\s+saison/gi,
    {
      en: 'closed off-season',
      es: 'cerrado fuera de temporada',
      de: 'außerhalb der Saison geschlossen',
      nl: 'buiten het seizoen gesloten',
    },
  ],
  [
    /membres\s+uniquement/gi,
    {
      en: 'members only',
      es: 'solo socios',
      de: 'nur für Mitglieder',
      nl: 'alleen voor leden',
    },
  ],
  [
    /voiturette,\s*GPS\s+et\s+balles\s+de\s+practice\s+inclus/gi,
    {
      en: 'buggy, GPS and range balls included',
      es: 'buggy, GPS y bolas de prácticas incluidos',
      de: 'Golfcart, GPS und Rangebälle inklusive',
      nl: 'buggy, gps en oefenballen inbegrepen',
    },
  ],
  [
    /voiturette\s+et\s+practice\s+inclus/gi,
    {
      en: 'buggy and driving range included',
      es: 'buggy y campo de prácticas incluidos',
      de: 'Golfcart und Driving Range inklusive',
      nl: 'buggy en driving range inbegrepen',
    },
  ],
  [
    /voiturette\s+partag[ée]e\s+incluse/gi,
    {
      en: 'shared buggy included',
      es: 'buggy compartido incluido',
      de: 'geteiltes Golfcart inklusive',
      nl: 'gedeelde buggy inbegrepen',
    },
  ],
  [
    /buggy\s+partag[ée]\s+inclus/gi,
    {
      en: 'shared buggy included',
      es: 'buggy compartido incluido',
      de: 'geteilter Buggy inklusive',
      nl: 'gedeelde buggy inbegrepen',
    },
  ],
  [
    /buggy\s+partag[ée]/gi,
    {
      en: 'shared buggy',
      es: 'buggy compartido',
      de: 'geteilter Buggy',
      nl: 'gedeelde buggy',
    },
  ],
  [
    /sans\s+buggy/gi,
    {
      en: 'without buggy',
      es: 'sin buggy',
      de: 'ohne Buggy',
      nl: 'zonder buggy',
    },
  ],
  [
    /r[ée]servation\s+le\s+jour\s+m[êe]me/gi,
    {
      en: 'same-day booking',
      es: 'reserva el mismo día',
      de: 'Buchung am selben Tag',
      nl: 'boeking op dezelfde dag',
    },
  ],
  [
    /toute\s+la\s+journ[ée]e/gi,
    {
      en: 'all day',
      es: 'todo el día',
      de: 'ganztägig',
      nl: 'hele dag',
    },
  ],
  [
    /jusqu[’']à\s+(-\d+\s*%)\s+en\s+ligne/gi,
    {
      en: 'up to $1 online',
      es: 'hasta $1 online',
      de: 'bis zu $1 online',
      nl: 'tot $1 online',
    },
  ],
  [
    /(-\d+\s*%)\s+en\s+ligne/gi,
    {
      en: '$1 online',
      es: '$1 online',
      de: '$1 online',
      nl: '$1 online',
    },
  ],
  [
    /voiturette\s+GPS\s+incluse/gi,
    {
      en: 'GPS buggy included',
      es: 'buggy con GPS incluido',
      de: 'Golfcart mit GPS inklusive',
      nl: 'buggy met gps inbegrepen',
    },
  ],
  [
    /voiturette\s+incluse/gi,
    {
      en: 'buggy included',
      es: 'buggy incluido',
      de: 'Golfcart inklusive',
      nl: 'buggy inbegrepen',
    },
  ],
  [
    /buggy\s+inclus/gi,
    {
      en: 'buggy included',
      es: 'buggy incluido',
      de: 'Buggy inklusive',
      nl: 'buggy inbegrepen',
    },
  ],
  [
    /buggy\s+non\s+inclus/gi,
    {
      en: 'buggy not included',
      es: 'buggy no incluido',
      de: 'Buggy nicht inklusive',
      nl: 'buggy niet inbegrepen',
    },
  ],
  [
    /buggy\s+en\s+suppl[ée]ment/gi,
    {
      en: 'buggy extra',
      es: 'buggy aparte',
      de: 'Buggy gegen Aufpreis',
      nl: 'buggy apart',
    },
  ],
  [
    /voiturette\s+en\s+option/gi,
    {
      en: 'optional buggy',
      es: 'buggy opcional',
      de: 'Golfcart optional',
      nl: 'buggy optioneel',
    },
  ],
  [
    /location\s+voiturette\s+par\s+joueur/gi,
    {
      en: 'buggy rental per player',
      es: 'alquiler de buggy por jugador',
      de: 'Golfcart-Miete pro Spieler',
      nl: 'buggyverhuur per speler',
    },
  ],
  [
    /location\s+de\s+clubs/gi,
    {
      en: 'club rental',
      es: 'alquiler de palos',
      de: 'Schlägerverleih',
      nl: 'clubverhuur',
    },
  ],
  [
    /chariot\s+[ée]lectrique/gi,
    {
      en: 'electric trolley',
      es: 'carrito eléctrico',
      de: 'Elektrotrolley',
      nl: 'elektrische trolley',
    },
  ],
  [
    /chariot\s+manuel/gi,
    {
      en: 'pull trolley',
      es: 'carrito manual',
      de: 'Handtrolley',
      nl: 'handtrolley',
    },
  ],
  [
    /jeton\s+de\s+practice/gi,
    {
      en: 'range token',
      es: 'ficha de prácticas',
      de: 'Range-Token',
      nl: 'muntje driving range',
    },
  ],
  [
    /balles\s+de\s+practice/gi,
    {
      en: 'range balls',
      es: 'bolas de prácticas',
      de: 'Rangebälle',
      nl: 'oefenballen',
    },
  ],
  // Créneaux / moments de la journée (inclut l'exemple explicite de Claude)
  [
    /l[’']apr[èe]s-midi\s*\(twilight\)/gi,
    {
      en: 'in the afternoon (twilight)',
      es: 'por la tarde (twilight)',
      de: 'nachmittags (Twilight)',
      nl: '’s middags (twilight)',
    },
  ],
  [
    /l[’']apr[èe]s-midi/gi,
    {
      en: 'in the afternoon',
      es: 'por la tarde',
      de: 'nachmittags',
      nl: '’s middags',
    },
  ],
  [
    /horaire\s+selon\s+la\s+saison/gi,
    {
      en: 'time varies by season',
      es: 'horario según temporada',
      de: 'Uhrzeit je nach Saison',
      nl: 'tijd afhankelijk van seizoen',
    },
  ],
  [
    /tarif\s+fin\s+de\s+journ[ée]e/gi,
    {
      en: 'twilight rate',
      es: 'tarifa de última hora',
      de: 'Twilight-Tarif',
      nl: 'twilight-tarief',
    },
  ],
  [
    /fin\s+de\s+journ[ée]e/gi,
    {
      en: 'late afternoon',
      es: 'última hora',
      de: 'Spätnachmittag',
      nl: 'namiddag',
    },
  ],
  [
    /mi-journ[ée]e/gi,
    {
      en: 'midday',
      es: 'mediodía',
      de: 'Mittagszeit',
      nl: 'middag',
    },
  ],
  [
    /en\s+journ[ée]e/gi,
    {
      en: 'daytime',
      es: 'durante el día',
      de: 'tagsüber',
      nl: 'overdag',
    },
  ],
  [
    /tarif\s+matin/gi,
    {
      en: 'morning rate',
      es: 'tarifa de mañana',
      de: 'Vormittagstarif',
      nl: 'ochtendtarief',
    },
  ],
  [
    /\bmatin\b/gi,
    {
      en: 'morning',
      es: 'mañana',
      de: 'Vormittag',
      nl: 'ochtend',
    },
  ],
  // Saisons (FR + espagnol temporada alta/media/baja)
  [
    /haute\s+saison\s+printemps/gi,
    {
      en: 'spring high season',
      es: 'temporada alta de primavera',
      de: 'Frühjahrs-Hauptsaison',
      nl: 'hoogseizoen voorjaar',
    },
  ],
  [
    /haute\s+saison\s+automne/gi,
    {
      en: 'autumn high season',
      es: 'temporada alta de otoño',
      de: 'Herbst-Hauptsaison',
      nl: 'hoogseizoen najaar',
    },
  ],
  [
    /[ée]t[ée]\s+et\s+no[ëe]l/gi,
    {
      en: 'summer & Christmas',
      es: 'verano y Navidad',
      de: 'Sommer & Weihnachten',
      nl: 'zomer & Kerst',
    },
  ],
  [
    /saison\s+moyenne/gi,
    {
      en: 'mid season',
      es: 'temporada media',
      de: 'Mittelsaison',
      nl: 'middenseizoen',
    },
  ],
  [
    /haute\s+saison/gi,
    {
      en: 'high season',
      es: 'temporada alta',
      de: 'Hauptsaison',
      nl: 'hoogseizoen',
    },
  ],
  [
    /basse\s+saison/gi,
    {
      en: 'low season',
      es: 'temporada baja',
      de: 'Nebensaison',
      nl: 'laagseizoen',
    },
  ],
  [
    /moyenne\s+saison/gi,
    {
      en: 'mid season',
      es: 'temporada media',
      de: 'Zwischensaison',
      nl: 'middenseizoen',
    },
  ],
  [
    /saison\s+premium/gi,
    {
      en: 'peak season',
      es: 'temporada premium',
      de: 'Spitzensaison',
      nl: 'topseizoen',
    },
  ],
  [
    /saison\s+d[’'][ée]t[ée]/gi,
    {
      en: 'summer season',
      es: 'temporada de verano',
      de: 'Sommersaison',
      nl: 'zomerseizoen',
    },
  ],
  [
    /temporada\s+alta/gi,
    {
      fr: 'haute saison',
      en: 'high season',
      de: 'Hauptsaison',
      nl: 'hoogseizoen',
    },
  ],
  [
    /temporada\s+media/gi,
    {
      fr: 'moyenne saison',
      en: 'mid season',
      de: 'Zwischensaison',
      nl: 'middenseizoen',
    },
  ],
  [
    /temporada\s+baja/gi,
    {
      fr: 'basse saison',
      en: 'low season',
      de: 'Nebensaison',
      nl: 'laagseizoen',
    },
  ],
  [
    /toute\s+l[’']ann[ée]e/gi,
    {
      en: 'all year',
      es: 'todo el año',
      de: 'ganzjährig',
      nl: 'het hele jaar',
    },
  ],
  [
    /\bhiver\b/gi,
    {
      en: 'winter',
      es: 'invierno',
      de: 'Winter',
      nl: 'winter',
    },
  ],
  [
    /(?<![\p{L}\p{N}])[ée]t[ée](?![\p{L}\p{N}])/giu,
    {
      en: 'summer',
      es: 'verano',
      de: 'Sommer',
      nl: 'zomer',
    },
  ],
  [
    /\bprintemps\b/gi,
    {
      en: 'spring',
      es: 'primavera',
      de: 'Frühjahr',
      nl: 'voorjaar',
    },
  ],
  [
    /\bautomne\b/gi,
    {
      en: 'autumn',
      es: 'otoño',
      de: 'Herbst',
      nl: 'najaar',
    },
  ],
  // Jours / catégories
  [
    /week-end\s+et\s+jours\s+f[ée]ri[ée]s/gi,
    {
      en: 'weekends & public holidays',
      es: 'fines de semana y festivos',
      de: 'Wochenenden & Feiertage',
      nl: 'weekenden & feestdagen',
    },
  ],
  [
    /week-end/gi,
    {
      en: 'weekend',
      es: 'fin de semana',
      de: 'Wochenende',
      nl: 'weekend',
    },
  ],
  [
    /lundi[–-]vendredi/gi,
    {
      en: 'Mon–Fri',
      es: 'lunes–viernes',
      de: 'Mo–Fr',
      nl: 'ma–vr',
    },
  ],
  [
    /jour\s+ouvrable/gi,
    {
      en: 'weekday',
      es: 'día laborable',
      de: 'Werktag',
      nl: 'werkdag',
    },
  ],
  [
    /\bsemaine\b/gi,
    {
      en: 'weekday',
      es: 'entre semana',
      de: 'Wochentag',
      nl: 'doordeweeks',
    },
  ],
  [
    /visiteur\s+international/gi,
    {
      en: 'international visitor',
      es: 'visitante internacional',
      de: 'internationaler Gast',
      nl: 'internationale bezoeker',
    },
  ],
  [
    /\bvisiteurs\b/gi,
    {
      en: 'visitors',
      es: 'visitantes',
      de: 'Gäste',
      nl: 'bezoekers',
    },
  ],
  [
    /\bvisiteur\b/gi,
    {
      en: 'visitor',
      es: 'visitante',
      de: 'Gast',
      nl: 'bezoeker',
    },
  ],
  [
    /\badulte\b/gi,
    {
      en: 'adult',
      es: 'adulto',
      de: 'Erwachsener',
      nl: 'volwassene',
    },
  ],
  // Trous et parcours
  [
    /deux\s+tours\s+du\s+9\s+trous/gi,
    {
      en: 'two loops of 9 holes',
      es: 'dos vueltas de 9 hoyos',
      de: 'zwei Runden à 9 Loch',
      nl: 'twee rondes van 9 holes',
    },
  ],
  [
    /parcours\s+(\d+)\s+trous/gi,
    {
      en: '$1-hole course',
      es: 'campo de $1 hoyos',
      de: '$1-Loch-Platz',
      nl: '$1-holesbaan',
    },
  ],
  [
    /parcours\s+par\s+(\d+)/gi,
    {
      en: 'par-$1 course',
      es: 'campo par $1',
      de: 'Par-$1-Platz',
      nl: 'par-$1-baan',
    },
  ],
  [
    /(\d+)\s+trous\s+non\s+garantis/gi,
    {
      en: '$1 holes not guaranteed',
      es: '$1 hoyos no garantizados',
      de: '$1 Loch nicht garantiert',
      nl: '$1 holes niet gegarandeerd',
    },
  ],
  [
    /(\d+)\s+trous\s+[ée]clair[ée]s/gi,
    {
      en: 'floodlit $1-hole course',
      es: '$1 hoyos iluminados',
      de: '$1 beleuchtete Löcher',
      nl: 'verlichte $1 holes',
    },
  ],
  [
    /(\d+)\s+trous/gi,
    {
      en: '$1 holes',
      es: '$1 hoyos',
      de: '$1 Loch',
      nl: '$1 holes',
    },
  ],
  // Tarification & mentions fréquentes
  [
    /remise\s+en\s+ligne\s+de\s+(\d+)\s*%\s+sur\s+le\s+tarif\s+officiel/gi,
    {
      en: '$1% online discount off official rate',
      es: '$1 % de descuento online sobre la tarifa oficial',
      de: '$1 % Online-Rabatt auf den offiziellen Tarif',
      nl: '$1% online korting op het officiële tarief',
    },
  ],
  [
    /remise\s+en\s+ligne\s+de\s+(\d+)\s*%\s+sur/gi,
    {
      en: '$1% online discount off',
      es: '$1 % de descuento online sobre',
      de: '$1 % Online-Rabatt auf',
      nl: '$1% online korting op',
    },
  ],
  [
    /tarification\s+dynamique/gi,
    {
      en: 'dynamic pricing',
      es: 'tarifa dinámica',
      de: 'dynamische Preisgestaltung',
      nl: 'dynamische prijsstelling',
    },
  ],
  [
    /tarif\s+dynamique/gi,
    {
      en: 'dynamic pricing',
      es: 'tarifa dinámica',
      de: 'dynamischer Tarif',
      nl: 'dynamisch tarief',
    },
  ],
  [
    /prix\s+variable/gi,
    {
      en: 'variable pricing',
      es: 'precio variable',
      de: 'variabler Preis',
      nl: 'variabele prijs',
    },
  ],
  [
    /hors\s+taxes\s+et\s+redevance\s+eau\s+de\s+(\d+\s*%)/gi,
    {
      en: 'excl. tax & $1 water fee',
      es: 'sin impuestos ni tasa de agua del $1',
      de: 'zzgl. Steuern & $1 Wassergebühr',
      nl: 'excl. belasting & $1 watertoeslag',
    },
  ],
  [
    /hors\s+taxes/gi,
    {
      en: 'excl. tax',
      es: 'impuestos no incluidos',
      de: 'zzgl. Steuern',
      nl: 'excl. belasting',
    },
  ],
  [
    /\(\+\s*taxes\)/gi,
    {
      en: '(+ tax)',
      es: '(+ impuestos)',
      de: '(+ Steuern)',
      nl: '(+ belasting)',
    },
  ],
  [
    /tarif\s+public\s+indicatif/gi,
    {
      en: 'indicative rack rate',
      es: 'tarifa pública orientativa',
      de: 'unverbindlicher Normaltarif',
      nl: 'indicatief standaardtarief',
    },
  ],
  [
    /tarif\s+public/gi,
    {
      en: 'rack rate',
      es: 'tarifa pública',
      de: 'Normaltarif',
      nl: 'standaardtarief',
    },
  ],
  [
    /tarif\s+visiteur\s+indicatif/gi,
    {
      en: 'indicative visitor rate',
      es: 'tarifa orientativa de visitante',
      de: 'unverbindlicher Gästetarif',
      nl: 'indicatief bezoekerstarief',
    },
  ],
  [
    /tarif\s+visiteur/gi,
    {
      en: 'visitor rate',
      es: 'tarifa de visitante',
      de: 'Gästetarif',
      nl: 'bezoekerstarief',
    },
  ],
  [
    /tarif\s+indicatif/gi,
    {
      en: 'indicative rate',
      es: 'tarifa orientativa',
      de: 'Richtpreis',
      nl: 'indicatietarief',
    },
  ],
  [
    /tarif\s+non-r[ée]sident/gi,
    {
      en: 'non-resident rate',
      es: 'tarifa para no residentes',
      de: 'Tarif für Nicht-Ansässige',
      nl: 'tarief voor niet-ingezetenen',
    },
  ],
  [
    /tarif\s+club/gi,
    {
      en: 'club rate',
      es: 'tarifa del club',
      de: 'Clubtarif',
      nl: 'clubtarief',
    },
  ],
  [
    /confirm[ée]\s+par\s+le\s+club/gi,
    {
      en: 'confirmed by club',
      es: 'confirmado por el club',
      de: 'vom Club bestätigt',
      nl: 'bevestigd door de club',
    },
  ],
  [
    /sur\s+r[ée]servation/gi,
    {
      en: 'by reservation',
      es: 'bajo reserva',
      de: 'auf Reservierung',
      nl: 'op reservering',
    },
  ],
  [
    /à\s+pied/gi,
    {
      en: 'walking',
      es: 'a pie',
      de: 'zu Fuß',
      nl: 'te voet',
    },
  ],
  [
    /en\s+ligne/gi,
    {
      en: 'online',
      es: 'online',
      de: 'online',
      nl: 'online',
    },
  ],
  [
    /grille\s+(20\d{2}(?:[–-]20\d{2})?)/gi,
    {
      en: '$1 rate sheet',
      es: 'tarifas $1',
      de: 'Preisliste $1',
      nl: 'tarievenlijst $1',
    },
  ],
  [
    /p[ée]riode\s+([A-Z])\b/g,
    {
      en: 'period $1',
      es: 'periodo $1',
      de: 'Zeitraum $1',
      nl: 'periode $1',
    },
  ],
  [
    /relev[ée]\s+pour\s+le\s+(\d{2}\/\d{2}\/\d{4})/gi,
    {
      en: 'checked for $1',
      es: 'consultado para el $1',
      de: 'geprüft für $1',
      nl: 'gecontroleerd voor $1',
    },
  ],
  [
    /relev[ée]\s+le\s+(\d{2}\/\d{2}\/\d{4})/gi,
    {
      en: 'checked $1',
      es: 'consultado el $1',
      de: 'geprüft am $1',
      nl: 'gecontroleerd op $1',
    },
  ],
  [
    /à\s+partir\s+de\s+(\d{1,2}:\d{2})/gi,
    {
      en: 'from $1',
      es: 'desde las $1',
      de: 'ab $1',
      nl: 'vanaf $1',
    },
  ],
  [
    /\bd[èe]s\s+(\d{1,2}:\d{2})/gi,
    {
      en: 'from $1',
      es: 'desde las $1',
      de: 'ab $1',
      nl: 'vanaf $1',
    },
  ],
  [
    /pour\s+(\d+)\s+holes/gi,
    {
      en: 'for $1 holes',
      es: 'para $1 hoyos',
      de: 'für $1 Loch',
      nl: 'voor $1 holes',
    },
  ],
  [
    /(?<![\p{L}\p{N}])[ée]lectrique\s*:/giu,
    {
      en: 'electric:',
      es: 'eléctrico:',
      de: 'elektrisch:',
      nl: 'elektrisch:',
    },
  ],
  [
    /\bpalos\b/gi,
    {
      fr: 'clubs',
      en: 'club rental',
      de: 'Leihschläger',
      nl: 'clubverhuur',
    },
  ],
  // Mois abrégés français (dans les parenthèses de saison ex. « (nov., fév., mai, sept.) »)
  [/\bjanv\./gi, { en: 'Jan', es: 'ene.', de: 'Jan.', nl: 'jan.' }],
  [/\bf[ée]vr?\./gi, { en: 'Feb', es: 'feb.', de: 'Feb.', nl: 'feb.' }],
  [/\bmars\b/gi, { en: 'Mar', es: 'mar.', de: 'März', nl: 'mrt.' }],
  [/\bavr\./gi, { en: 'Apr', es: 'abr.', de: 'Apr.', nl: 'apr.' }],
  [/\bmai\b/gi, { en: 'May', es: 'may.', de: 'Mai', nl: 'mei' }],
  [/\bjuin\b/gi, { en: 'Jun', es: 'jun.', de: 'Juni', nl: 'jun.' }],
  [/\bjuil\./gi, { en: 'Jul', es: 'jul.', de: 'Juli', nl: 'jul.' }],
  [/\bao[ûu]t\b/gi, { en: 'Aug', es: 'ago.', de: 'Aug.', nl: 'aug.' }],
  [/\bsept\./gi, { en: 'Sep', es: 'sept.', de: 'Sept.', nl: 'sep.' }],
  [/\boct\./gi, { en: 'Oct', es: 'oct.', de: 'Okt.', nl: 'okt.' }],
  [/\bnov\./gi, { en: 'Nov', es: 'nov.', de: 'Nov.', nl: 'nov.' }],
  [/\bd[ée]c\./gi, { en: 'Dec', es: 'dic.', de: 'Dez.', nl: 'dec.' }],
];

/**
 * Traduit les libellés tarifaires connus (Buggy inclus, Haute saison, l’après-midi (twilight),
 * 18 trous non garantis, etc.) dans la langue courante de l'interface.
 */
export function translatePriceNote(raw: string | null | undefined, lang: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const target = toLang(lang);
  let out = trimmed;
  for (const [re, map] of PHRASE_RULES) {
    const repl = map[target];
    if (!repl) continue;
    out = out.replace(re, (...args) => {
      const match = args[0] as string;
      const expanded = repl.replace(/\$(\d)/g, (_, idx) => String(args[Number(idx)] ?? ''));
      return matchCase(match, expanded);
    });
  }
  return out;
}

/**
 * Pour une offre non vérifiée pour ce créneau (`basis === 'observed'`), conserve uniquement
 * un éventuel identifiant de sous-parcours (ex. « Old Course », « New Course », « Campo Asia »,
 * « Parcours 9 trous ») et écarte les anciens montants ou mentions de relevé datées d'une autre période.
 */
export function extractObservedCourseLabel(raw: string | null | undefined, lang: string): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const head = trimmed.split(/\s*[—:]\s*/)[0].trim();
  if (!head) return null;
  // Rejette toute mention de tarif, de date, de remise ou de conditions génériques
  if (/^(?:prix|tarif|remise|conditions|buggy|voiturette|\d)/i.test(head)) return null;
  if (/(?:€|\$|£|relev[ée]|affich[ée]|plateforme|twilight|apr[èe]s-midi)/i.test(head)) return null;
  if (/^(?:old course|new course|campos?\b|parcours\b|championship\b)/i.test(head)) {
    const translated = translatePriceNote(head, lang);
    // Conjonction « et » dans « Campos America, Asia et Europa »
    const langKey = toLang(lang);
    if (langKey === 'en' || langKey === 'de') return translated.replace(/\bet\b/g, '&');
    if (langKey === 'es') return translated.replace(/\bet\b/g, 'y');
    if (langKey === 'nl') return translated.replace(/\bet\b/g, 'en');
    return translated;
  }
  return null;
}
