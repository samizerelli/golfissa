/**
 * Moteurs de réservation interrogés en temps réel (partagé serveur + client) :
 * - Golfmanager (*.golfmanager.com, hors eu./uk./www. dont robots.txt interdit l'accès)
 * - TeeItUp (*.book.teeitup.golf, *.book-v2.teeitup.golf, *.book.teeitup.com, *.play.teeitup.com)
 * - BRS Golf (visitors.brsgolf.com/<club>)
 */

export function isLiveGolfmanagerHost(host: string | null | undefined): host is string {
  if (!host) return false;
  const h = host.toLowerCase();
  return h.endsWith('.golfmanager.com') && h !== 'eu.golfmanager.com' && h !== 'uk.golfmanager.com' && h !== 'www.golfmanager.com';
}

const TEEITUP_HOST_RE = /^([a-z0-9][a-z0-9-]*)\.(?:book(?:-v2)?|play)\.teeitup\.(?:golf|com)$/i;
const TEEITUP_RESERVED = new Set(['www', 'app', 'api', 'admin']);

/** Extrait l'identifiant (alias) d'un club TeeItUp depuis son URL de réservation, ou null sinon. */
export function teeitupAlias(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const m = TEEITUP_HOST_RE.exec(u.hostname);
  if (!m) return null;
  const alias = m[1].toLowerCase();
  return TEEITUP_RESERVED.has(alias) ? null : alias;
}

/** Identifiant de parcours TeeItUp facultatif (?course=N ou #fid=N) pour un club multi-parcours. */
export function teeitupFacilityId(url: string | null | undefined): number | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const q = u.searchParams.get('course') ?? u.searchParams.get('facilityId');
    if (q && /^\d+$/.test(q)) return Number(q);
    const hm = /[#&]fid=(\d+)\b/.exec(u.hash);
    if (hm) return Number(hm[1]);
  } catch {
    /* ignore */
  }
  return null;
}

const BRS_RESERVED = new Set(['api', 'dist', 'cdn-cgi', 'login', 'logout', 'admin', 'assets', 'static', 'robots.txt']);

/** Extrait le slug club + course_id (par défaut 1, ou #/course/N) d'une page visiteurs BRS Golf. */
export function brsTarget(url: string | null | undefined): { slug: string; courseId: number } | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.hostname.toLowerCase() !== 'visitors.brsgolf.com') return null;
  const seg = u.pathname.replace(/^\/+|\/+$/g, '').split('/')[0]?.toLowerCase() ?? '';
  if (!seg || !/^[a-z0-9_-]{2,64}$/.test(seg) || BRS_RESERVED.has(seg)) return null;
  const cm = /(?:#\/course\/|[#&]course=)(\d{1,3})\b/.exec(u.hash) ?? /[?&]course_id=(\d{1,3})\b/.exec(u.search);
  return { slug: seg, courseId: cm ? Number(cm[1]) : 1 };
}

/** True si le lien de réservation pointe vers un moteur interrogeable en temps réel. */
export function isLiveBookingUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    if (isLiveGolfmanagerHost(host)) return true;
  } catch {
    return false;
  }
  return teeitupAlias(url) != null || brsTarget(url) != null;
}
