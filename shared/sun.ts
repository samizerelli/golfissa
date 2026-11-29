/**
 * Calcul astronomique du lever du soleil (algorithme NOAA, précision ±1 min, sans appel réseau).
 * Sert à positionner le premier créneau du matin après le lever du jour (arrondi à la demi-heure suivante)
 * tout en laissant le curseur libre dès 06:00 pour les jours futurs (parcours éclairés).
 */

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/**
 * Heure locale du lever du soleil en minutes depuis minuit (0..1439), ou null aux latitudes polaires sans lever.
 * @param dateStr Date au format AAAA-MM-JJ
 * @param lat Latitude en degrés (-90..90)
 * @param lon Longitude en degrés (-180..180)
 * @param tzOffsetMin Décalage horaire explicite en minutes par rapport à UTC (ex. +60 pour CET, +120 pour CEST) ;
 *                    si omis, utilise le fuseau local de l'appareil pour cette date (avec repli solaire si autre continent).
 */
export function sunriseMinutes(dateStr: string, lat: number, lon: number, tzOffsetMin?: number): number | null {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return null;

  // Jour julien à 12:00 UTC et siècle julien
  const jd = Date.UTC(y, m - 1, d, 12, 0, 0) / 86_400_000 + 2440587.5;
  const t = (jd - 2451545.0) / 36525.0;

  // Longitude moyenne et anomalie moyenne du Soleil (degrés)
  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const anom = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const ecc = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);

  // Équation du centre et longitude apparente
  const eqCtr =
    Math.sin(anom * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * anom * RAD) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * anom * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const appLong = l0 + eqCtr - 0.00569 - 0.00478 * Math.sin(omega * RAD);

  // Obliquité corrigée de l'écliptique et déclinaison solaire
  const meanObliq = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliq = meanObliq + 0.00256 * Math.cos(omega * RAD);
  const decl = Math.asin(Math.sin(obliq * RAD) * Math.sin(appLong * RAD));

  // Équation du temps (en minutes)
  const yTan = Math.tan((obliq * RAD) / 2);
  const y2 = yTan * yTan;
  const eqTime =
    4 *
    DEG *
    (y2 * Math.sin(2 * l0 * RAD) -
      2 * ecc * Math.sin(anom * RAD) +
      4 * ecc * y2 * Math.sin(anom * RAD) * Math.cos(2 * l0 * RAD) -
      0.5 * y2 * y2 * Math.sin(4 * l0 * RAD) -
      1.25 * ecc * ecc * Math.sin(2 * anom * RAD));

  // Angle horaire au lever du soleil (zénith 90,833° : disque solaire + réfraction atmosphérique)
  const latRad = lat * RAD;
  const cosHa = Math.cos(90.833 * RAD) / (Math.cos(latRad) * Math.cos(decl)) - Math.tan(latRad) * Math.tan(decl);
  if (cosHa < -1 || cosHa > 1) return null;
  const haDeg = Math.acos(cosHa) * DEG;

  const sunriseUtc = 720 - 4 * lon - eqTime - 4 * haDeg;

  let offsetMin: number;
  if (tzOffsetMin !== undefined) {
    offsetMin = tzOffsetMin;
  } else {
    // Fuseau de l'appareil pour la date cible (gère heure d'été/hiver en Europe) ; repli fuseau solaire pour un autre continent
    const deviceTz = -new Date(y, m - 1, d, 12, 0, 0).getTimezoneOffset();
    const solarTz = Math.round(lon / 15) * 60;
    offsetMin = Math.abs(deviceTz - solarTz) <= 120 ? deviceTz : solarTz;
  }

  return ((Math.round(sunriseUtc + offsetMin) % 1440) + 1440) % 1440;
}

/**
 * Premier créneau du matin après le lever du soleil, arrondi à la demi-heure suivante
 * (ex. lever à 08:11 → 08:30, lever à 07:55 → 08:00, lever à 05:44 → 06:00), borné dans [minSlot, 12:00].
 * Sans coordonnées connues, repli prudent à 08:00 (recalculé dès que le lieu est connu).
 */
export function firstMorningSlotMin(
  dateStr: string,
  coords?: { lat: number; lon: number } | null,
  tzOffsetMin?: number,
  minSlot = 6 * 60,
): number {
  if (!coords) return 8 * 60;
  const sr = sunriseMinutes(dateStr, coords.lat, coords.lon, tzOffsetMin);
  if (sr == null) return 8 * 60;
  const ceiled = Math.ceil(sr / 30) * 30;
  return Math.max(minSlot, Math.min(12 * 60, ceiled));
}
