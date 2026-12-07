/**
 * Détermine un fuseau horaire IANA plausible à partir des coordonnées (lat, lon) d'un parcours,
 * sans dépendance externe : gère l'heure d'été (DST) dans toutes les grandes zones de golf
 * et bascule sur Etc/GMT±N pour le reste du monde.
 */
export function timeZoneForCoords(lat: number | null | undefined, lon: number | null | undefined, fallback = 'Europe/Madrid'): string {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return fallback;

  // Îles Canaries (UTC+0/+1) & Madère
  if (lat >= 27 && lat <= 33.5 && lon >= -18.5 && lon <= -13) return 'Atlantic/Canary';

  // Maroc
  if (lat >= 27 && lat <= 36 && lon >= -13 && lon <= -1) return 'Africa/Casablanca';

  // Europe
  if (lat >= 34.5 && lat <= 71.5 && lon >= -11 && lon <= 45) {
    // Irlande & Royaume-Uni
    if (lat >= 49.5 && lon < 1.8 && (lat >= 51.2 || lon < -0.5)) return 'Europe/London';
    // Portugal continental
    if (lat >= 36.8 && lat <= 42.2 && lon >= -9.6 && lon <= -6.2) return 'Europe/Lisbon';
    // Europe centrale & occidentale (CET/CEST : Espagne, France, Suisse, Belgique, Pays-Bas, Allemagne, Italie, Suède…)
    if (lon <= 23.5) return 'Europe/Madrid';
    // Turquie
    if (lat <= 42.3 && lon >= 26) return 'Europe/Istanbul';
    // Grèce / Europe de l'Est
    return 'Europe/Athens';
  }

  // Émirats arabes unis / Golfe
  if (lat >= 22 && lat <= 27 && lon >= 51 && lon <= 57) return 'Asia/Dubai';

  // Île Maurice
  if (lat >= -21 && lat <= -19 && lon >= 56 && lon <= 58.5) return 'Indian/Mauritius';

  // Afrique du Sud
  if (lat >= -35.5 && lat <= -22 && lon >= 16 && lon <= 33.5) return 'Africa/Johannesburg';

  // Thaïlande & Asie du Sud-Est
  if (lat >= 5 && lat <= 21 && lon >= 97 && lon <= 106) return 'Asia/Bangkok';

  // Japon & Corée
  if (lat >= 24 && lat <= 46 && lon >= 131 && lon <= 146.5) return 'Asia/Tokyo';
  if (lat >= 33 && lat <= 39 && lon >= 124 && lon < 131) return 'Asia/Seoul';

  // Australie & Nouvelle-Zélande
  if (lat >= -44 && lat <= -10 && lon >= 112 && lon <= 154) {
    if (lon < 129) return 'Australia/Perth';
    if (lon < 141) return 'Australia/Adelaide';
    return 'Australia/Sydney';
  }
  if (lat >= -48 && lat <= -34 && lon >= 165 && lon <= 179.5) return 'Pacific/Auckland';

  // Amérique du Nord (USA & Canada)
  if (lat >= 18 && lat <= 72 && lon >= -168 && lon <= -52) {
    if (lon <= -150) return 'Pacific/Honolulu';
    if (lon <= -130) return 'America/Anchorage';
    if (lon <= -115) return 'America/Los_Angeles';
    if (lat >= 31 && lat <= 37 && lon >= -115 && lon <= -109) return 'America/Phoenix';
    if (lon <= -102) return 'America/Denver';
    if (lon <= -85) return 'America/Chicago';
    return 'America/New_York';
  }

  // Repli mondial par longitude (attention : dans IANA Etc/GMT, le signe est inversé : UTC+2 = Etc/GMT-2)
  const offsetHours = Math.max(-12, Math.min(12, Math.round(lon / 15)));
  if (offsetHours === 0) return 'Etc/GMT';
  return offsetHours > 0 ? `Etc/GMT-${offsetHours}` : `Etc/GMT+${Math.abs(offsetHours)}`;
}
