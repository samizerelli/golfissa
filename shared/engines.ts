/**
 * Moteurs de réservation interrogés en temps réel (partagé serveur + client), tous conformes robots.txt :
 * - Golfmanager (*.golfmanager.com, hors eu./eu2./uk./us./www. dont robots.txt interdit l'accès)
 * - TeeItUp (*.book.teeitup.golf, *.book-v2.teeitup.golf, *.book.teeitup.com, *.play.teeitup.com)
 * - ClubV1 (<club>.hub.clubv1.com/visitors/booking ou /visitors/TeeSheet)
 *
 * BRS Golf (Disallow: /api/*) et IntelligentGolf (Disallow: /visitorbooking/) sont coupés en attente d'un accord partenaire officiel.
 */

export function isLiveGolfmanagerHost(host: string | null | undefined): host is string {
  if (!host) return false;
  const h = host.toLowerCase();
  return h.endsWith('.golfmanager.com') && !/^(?:eu\d*|uk\d*|us\d*|www)\.golfmanager\.com$/.test(h);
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

const IG_HOST_RE = /^([a-z0-9][a-z0-9-]{1,62})\.intelligentgolf\.co\.uk$/i;
const IG_RESERVED = new Set(['www', 'app', 'api', 'admin', 'designmode', 'static', 'cdn', 'mail']);

/** Extrait le slug + course facultatif d'une page visiteurs IntelligentGolf (<club>.intelligentgolf.co.uk/visitorbooking/). */
export function intelligentGolfTarget(url: string | null | undefined): { slug: string; courseId: number | null } | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const m = IG_HOST_RE.exec(u.hostname);
  if (!m) return null;
  const slug = m[1].toLowerCase();
  if (IG_RESERVED.has(slug)) return null;
  if (!/^\/visitorbooking(?:\/|$)/i.test(u.pathname)) return null;
  const cq = u.searchParams.get('course') ?? /[#&]course=(\d{1,3})\b/.exec(u.hash)?.[1] ?? null;
  return { slug, courseId: cq && /^\d{1,3}$/.test(cq) ? Number(cq) : null };
}

const CLUBV1_HOST_RE = /^([a-z0-9][a-z0-9-]{1,62})\.hub\.clubv1\.com$/i;
const CLUBV1_RESERVED = new Set(['www', 'app', 'api', 'admin', 'members', 'howdidido', 'default']);

/** Extrait le slug + courseId facultatif d'une page visiteurs ClubV1 (<club>.hub.clubv1.com/visitors/...). */
export function clubV1Target(url: string | null | undefined): { slug: string; courseId: number | null } | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const m = CLUBV1_HOST_RE.exec(u.hostname);
  if (!m) return null;
  const slug = m[1].toLowerCase();
  if (CLUBV1_RESERVED.has(slug)) return null;
  if (!/^\/visitors(?:\/|$)/i.test(u.pathname)) return null;
  const cq = u.searchParams.get('courseId') ?? u.searchParams.get('course') ?? /[#&]courseId=(\d{1,8})\b/.exec(u.hash)?.[1] ?? null;
  return { slug, courseId: cq && /^\d{1,8}$/.test(cq) ? Number(cq) : null };
}

/** True si le lien de réservation pointe vers un moteur interrogeable en temps réel (conforme robots.txt). */
export function isLiveBookingUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    if (isLiveGolfmanagerHost(host)) return true;
  } catch {
    return false;
  }
  // BRS Golf (Disallow: /api/*) et IntelligentGolf (Disallow: /visitorbooking/) sont exclus tant qu'aucun accord partenaire n'est conclu
  return teeitupAlias(url) != null || clubV1Target(url) != null;
}

/**
 * Renvoie le lien de réservation s'il pointe réellement vers une page/un moteur de réservation,
 * ou null s'il ne fait que répéter la page d'accueil du site vitrine du club.
 */
export function realBookingUrl(bookingUrl: string | null | undefined, website: string | null | undefined): string | null {
  const b = bookingUrl?.trim();
  if (!b) return null;
  if (!website?.trim()) return b;
  try {
    const bu = new URL(b);
    const wu = new URL(website.trim());
    const bh = bu.hostname.replace(/^www\./i, '').toLowerCase();
    const wh = wu.hostname.replace(/^www\./i, '').toLowerCase();
    if (bh !== wh) return b;
    const bp = bu.pathname.replace(/\/+$/, '');
    const wp = wu.pathname.replace(/\/+$/, '');
    // Même domaine + même chemin (ou racine nue) sans paramètres : c'est le site vitrine, pas un moteur de réservation
    if (!bu.search && !bu.hash && (bp === '' || bp === wp)) return null;
    return b;
  } catch {
    return b;
  }
}
