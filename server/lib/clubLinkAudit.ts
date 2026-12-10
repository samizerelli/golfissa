/**
 * Contrôle mensuel automatique des liens « site du club » (lecture seule).
 *
 * Détecte sans jamais modifier les données :
 * - `parked_or_hijacked` : domaine à vendre, page parquée, rachat casino / jeux d'argent (hors liste blanche)
 * - `cross_domain_redirect` : redirection HTTP, meta-refresh ou JS vers un autre domaine racine (y compris cloaking navigateur ≠ robot, ex. La Quinta → golfsim.co)
 * - `http_404` : page en 404 ou 410 (teste aussi la page d'accueil du domaine si l'URL est une page profonde)
 * - `dns_dead` : DNS mort (NXDOMAIN / ENOTFOUND / EAI_NODATA)
 * - `ssl_error` : certificat TLS expiré ou invalide
 * - `http_5xx` / `unreachable` : erreur serveur 5xx, connexion refusée ou délai dépassé
 */
import dns from 'node:dns/promises';

export const AUDIT_BOT_USER_AGENT = 'GolFissa/1.0 (+https://www.golfissa.com)';
export const AUDIT_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

export type ClubLinkIssueKind =
  | 'parked_or_hijacked'
  | 'cross_domain_redirect'
  | 'http_404'
  | 'dns_dead'
  | 'ssl_error'
  | 'http_5xx'
  | 'unreachable';

export type ClubLinkVerdict = 'ok' | ClubLinkIssueKind;

export interface ClubLinkTarget {
  id: string;
  name: string;
  country: string | null;
  website: string;
  curated: boolean;
  hasPrice: boolean;
}

export interface ClubLinkAuditResult {
  id: string;
  name: string;
  country: string | null;
  curated: boolean;
  hasPrice: boolean;
  url: string;
  verdict: ClubLinkVerdict;
  httpStatus: number | null;
  finalUrl: string | null;
  cloaked: boolean;
  homepageUrl: string | null;
  homepageStatus: number | null;
  reason: string;
  title: string | null;
}

export interface ClubLinkAuditReport {
  generatedAt: string;
  scope: 'priced' | 'curated' | 'all';
  checkedCount: number;
  okCount: number;
  issueCount: number;
  durationSec: number;
  countsByKind: Record<ClubLinkIssueKind, number>;
  issues: ClubLinkAuditResult[];
}

export interface ProbeResponse {
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
}

export interface AuditDeps {
  probe?: (url: string, userAgent: string, timeoutMs: number) => Promise<ProbeResponse>;
  resolveDns?: (hostname: string) => Promise<void>;
  timeoutMs?: number;
}

const MULTI_PART_TLDS = new Set([
  'co.uk',
  'org.uk',
  'gov.uk',
  'ac.uk',
  'me.uk',
  'com.au',
  'org.au',
  'net.au',
  'gov.au',
  'co.nz',
  'org.nz',
  'co.za',
  'org.za',
  'com.es',
  'nom.es',
  'org.es',
  'gob.es',
  'com.pt',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.br',
  'com.mx',
  'com.ar',
  'com.tr',
  'com.sg',
  'com.hk',
  'com.my',
  'co.id',
  'co.kr',
  'co.th',
  'com.cy',
  'com.cn',
  'com.tw',
  'com.ph',
  'com.vn',
  'com.co',
  'com.pe',
  'com.uy',
  'co.il',
  'co.in',
  'com.eg',
  'co.ma',
  'com.gr',
  'com.pl',
]);

const GAMBLING_RE =
  /betting|bookmaker|casino|kazino|казино|\bslots?\b|slot ?gacor|togel|\btoto\b|judi|gacor|maxwin|situs|daftar|bandar|poker|pokies|parlay|sbobet|sportsbook|wager|gamstop|gambling|aviator|bahis|deneme bonusu|paris sportif|plinko|crypto casino/i;

const PARKED_RE =
  /domain (?:is )?for sale|this domain (?:is|may be) for sale|buy this domain|inquire about this domain|make an offer on this domain|domaine (?:est )?à vendre|acheter ce domaine|dominio en venta|dominio in vendita|domain kaufen|domain zu verkaufen|this domain has expired|domain parking|parked (?:free|courtesy|domain)|hugedomains|sedo\.com|sedoparking|dan\.com|afternic|bodis\.com|parkingcrew|above\.com marketplace|godaddy\.com\/domainsearch|account suspended|cgi-sys\/suspendedpage\.cgi/i;

/** Vrais golfs liés à un casino ou situés dans une ville nommée Casino (repris de audit-hijacked.mts). */
const REAL_CASINO_GOLF_WHITELIST =
  /northernwaterscasino|baymillscasinos|risingstarcasino|dakotamagic|steugene\.ca|graceland\.co\.za|casinogolfclub\.com\.au|fantasyspringsresort/i;

const PRIVATE_HOST_RE =
  /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i;

/** Extrait le domaine racine (eTLD+1) normalisé en minuscules, sans `www.`. */
export function registrableDomain(rawHostOrUrl: string): string {
  let host = rawHostOrUrl.trim().toLowerCase();
  try {
    if (host.includes('://')) host = new URL(host).hostname.toLowerCase();
  } catch {
    // conserve la chaîne brute
  }
  host = host.replace(/\.$/, '').replace(/^www\./, '');
  if (!host || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) return host;
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

/** Extrait le contenu de la balise `<title>` (décodé sommairement). */
export function extractHtmlTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return null;
  const clean = m[1].replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, 160) : null;
}

/** Détecte une redirection côté client (`<meta http-equiv="refresh">` ou `location.replace/href = ...`). */
export function extractClientRedirect(html: string, baseUrl: string): string | null {
  const head = html.slice(0, 32_000);
  const metaRe = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi;
  for (const tagMatch of head.matchAll(metaRe)) {
    const tag = tagMatch[0];
    const contentMatch = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!contentMatch) continue;
    const urlMatch = /url\s*=\s*['"]?([^'";\s>]+)/i.exec(contentMatch[1]);
    if (!urlMatch) continue;
    try {
      const resolved = new URL(urlMatch[1].trim(), baseUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') return resolved.toString();
    } catch {
      // ignore URL invalide
    }
  }

  // Redirection JS immédiate en page courte (typique des domaines détournés ou parqués)
  if (html.length <= 25_000) {
    const jsMatch =
      /(?:window|top|self|document)\.location(?:\.href)?\s*=\s*["'](https?:\/\/[^"'\s<>]+)["']|(?:window|top|self)\.location\.replace\(\s*["'](https?:\/\/[^"'\s<>]+)["']\s*\)/i.exec(
        head,
      );
    const candidate = jsMatch?.[1] ?? jsMatch?.[2];
    if (candidate) {
      try {
        const resolved = new URL(candidate.trim(), baseUrl);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') return resolved.toString();
      } catch {
        // ignore
      }
    }
  }

  return null;
}

/** Détecte une page de domaine à vendre, parquée, suspendue ou détournée vers des jeux d'argent. */
export function detectParkedOrHijacked(url: string, html: string): { flagged: boolean; reason: string | null } {
  if (REAL_CASINO_GOLF_WHITELIST.test(url)) return { flagged: false, reason: null };

  const title = extractHtmlTitle(html) ?? '';
  const visible = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (PARKED_RE.test(title) || PARKED_RE.test(url)) {
    return { flagged: true, reason: `Domaine parqué ou à vendre (${title || url})` };
  }
  if (visible.length < 3500 && PARKED_RE.test(visible)) {
    return { flagged: true, reason: `Page parquée / domaine à vendre (${title || 'sans titre'})` };
  }
  if (GAMBLING_RE.test(title)) {
    return { flagged: true, reason: `Domaine détourné (jeux d'argent dans le titre : « ${title} »)` };
  }
  const gamblingHits = (visible.match(new RegExp(GAMBLING_RE.source, 'gi')) ?? []).length;
  if (gamblingHits >= 3) {
    return { flagged: true, reason: `Contenu jeux d'argent / casino détecté (${gamblingHits} occurrences)` };
  }

  return { flagged: false, reason: null };
}

function classifyNetworkError(err: unknown): { kind: ClubLinkIssueKind; detail: string } {
  const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = String(e?.cause?.code ?? e?.code ?? '').toUpperCase();
  const msg = String(e?.cause?.message ?? e?.message ?? err ?? '');
  const full = `${code} ${msg}`;

  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_NODATA' ||
    code === 'EAI_NONAME' ||
    /ENOTFOUND|EAI_NODATA|NXDOMAIN|getaddrinfo/i.test(full)
  ) {
    return { kind: 'dns_dead', detail: `DNS mort (${code || msg})` };
  }
  if (
    /CERT_|ERR_TLS_|UNABLE_TO_VERIFY|SELF_SIGNED|SSL|TLS/i.test(full)
  ) {
    return { kind: 'ssl_error', detail: `Certificat SSL/TLS invalide (${code || msg})` };
  }
  return { kind: 'unreachable', detail: `Site injoignable (${code || msg.slice(0, 120)})` };
}

async function defaultResolveDns(hostname: string): Promise<void> {
  await dns.lookup(hostname);
}

async function defaultProbe(url: string, userAgent: string, timeoutMs: number): Promise<ProbeResponse> {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocole refusé');
  if (PRIVATE_HOST_RE.test(u.hostname)) throw new Error('adresse locale refusée');

  const res = await fetch(u, {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent': userAgent,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8,es;q=0.7',
    },
  });

  const contentType = res.headers.get('content-type') ?? '';
  let body = '';
  if (res.body && /text\/html|application\/xhtml|text\/plain|application\/xml/i.test(contentType)) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    const maxBytes = 256 * 1024;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        chunks.push(value);
        if (size >= maxBytes) {
          await reader.cancel();
          break;
        }
      }
    } catch {
      // tronqué proprement
    }
    body = new TextDecoder('utf-8').decode(Buffer.concat(chunks));
  } else if (res.body) {
    await res.body.cancel().catch(() => {});
  }

  return {
    status: res.status,
    finalUrl: res.url || url,
    contentType,
    body,
  };
}

function evaluateProbe(
  originalUrl: string,
  probe: ProbeResponse,
): { verdict: ClubLinkVerdict; finalUrl: string; reason: string; title: string | null } {
  const title = extractHtmlTitle(probe.body);
  const origDomain = registrableDomain(originalUrl);
  const finalDomain = registrableDomain(probe.finalUrl);

  // 1. Redirection HTTP vers un autre domaine racine
  if (origDomain && finalDomain && origDomain !== finalDomain) {
    const parked = detectParkedOrHijacked(probe.finalUrl, probe.body);
    if (parked.flagged) {
      return {
        verdict: 'parked_or_hijacked',
        finalUrl: probe.finalUrl,
        reason: `Redirigé vers ${finalDomain} · ${parked.reason}`,
        title,
      };
    }
    return {
      verdict: 'cross_domain_redirect',
      finalUrl: probe.finalUrl,
      reason: `Redirection vers un autre domaine (${origDomain} → ${finalDomain})`,
      title,
    };
  }

  // 2. HTTP 404 / 410
  if (probe.status === 404 || probe.status === 410) {
    return {
      verdict: 'http_404',
      finalUrl: probe.finalUrl,
      reason: `HTTP ${probe.status}`,
      title,
    };
  }

  // 3. HTTP 5xx
  if (probe.status >= 500) {
    return {
      verdict: 'http_5xx',
      finalUrl: probe.finalUrl,
      reason: `Erreur serveur HTTP ${probe.status}`,
      title,
    };
  }

  // 4. Redirection côté client (meta refresh / JS) vers un autre domaine
  const clientRedirect = extractClientRedirect(probe.body, probe.finalUrl);
  if (clientRedirect) {
    const targetDomain = registrableDomain(clientRedirect);
    if (origDomain && targetDomain && origDomain !== targetDomain) {
      return {
        verdict: 'cross_domain_redirect',
        finalUrl: clientRedirect,
        reason: `Redirection HTML/JS vers un autre domaine (${origDomain} → ${targetDomain})`,
        title,
      };
    }
  }

  // 5. Domaine parqué / à vendre / détourné casino
  const parked = detectParkedOrHijacked(probe.finalUrl, probe.body);
  if (parked.flagged) {
    return {
      verdict: 'parked_or_hijacked',
      finalUrl: probe.finalUrl,
      reason: parked.reason!,
      title,
    };
  }

  return {
    verdict: 'ok',
    finalUrl: probe.finalUrl,
    reason: `HTTP ${probe.status}`,
    title,
  };
}

/** Audite un lien « site du club » (lecture seule) avec détection DNS, 404 (+ test page d'accueil), domaine parqué/détourné et cloaking navigateur. */
export async function auditSingleClubLink(target: ClubLinkTarget, deps: AuditDeps = {}): Promise<ClubLinkAuditResult> {
  const probeFn = deps.probe ?? defaultProbe;
  const resolveDnsFn = deps.resolveDns ?? defaultResolveDns;
  const timeoutMs = deps.timeoutMs ?? 12_000;

  let parsed: URL;
  try {
    parsed = new URL(target.website);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('protocole non HTTP(S)');
    }
  } catch (e) {
    return {
      id: target.id,
      name: target.name,
      country: target.country,
      curated: target.curated,
      hasPrice: target.hasPrice,
      url: target.website,
      verdict: 'unreachable',
      httpStatus: null,
      finalUrl: null,
      cloaked: false,
      homepageUrl: null,
      homepageStatus: null,
      reason: `URL invalide (${(e as Error).message})`,
      title: null,
    };
  }

  // 1. Vérification DNS explicite
  try {
    await resolveDnsFn(parsed.hostname);
  } catch (e) {
    const net = classifyNetworkError(e);
    return {
      id: target.id,
      name: target.name,
      country: target.country,
      curated: target.curated,
      hasPrice: target.hasPrice,
      url: target.website,
      verdict: net.kind,
      httpStatus: null,
      finalUrl: null,
      cloaked: false,
      homepageUrl: null,
      homepageStatus: null,
      reason: net.detail,
      title: null,
    };
  }

  // 2. Requête avec User-Agent identifiable GolFissa/1.0
  let botRes: ProbeResponse | null = null;
  let botNetErr: { kind: ClubLinkIssueKind; detail: string } | null = null;
  try {
    botRes = await probeFn(target.website, AUDIT_BOT_USER_AGENT, timeoutMs);
  } catch (e) {
    botNetErr = classifyNetworkError(e);
  }

  if (!botRes) {
    return {
      id: target.id,
      name: target.name,
      country: target.country,
      curated: target.curated,
      hasPrice: target.hasPrice,
      url: target.website,
      verdict: botNetErr!.kind,
      httpStatus: null,
      finalUrl: null,
      cloaked: false,
      homepageUrl: null,
      homepageStatus: null,
      reason: botNetErr!.detail,
      title: null,
    };
  }

  let evalRes = evaluateProbe(target.website, botRes);
  let httpStatus = botRes.status;
  let cloaked = false;

  // 3. Contrôle anti-cloaking (ex. La Quinta : page normale aux robots, redirection golfsim.co aux navigateurs)
  //    et tolérance WAF (403 au robot mais 200 propre au navigateur sur le même domaine).
  if (evalRes.verdict === 'ok') {
    try {
      const browserRes = await probeFn(target.website, AUDIT_BROWSER_USER_AGENT, timeoutMs);
      const browserEval = evaluateProbe(target.website, browserRes);
      if (
        browserEval.verdict === 'cross_domain_redirect' ||
        browserEval.verdict === 'parked_or_hijacked' ||
        browserEval.verdict === 'http_404'
      ) {
        const botBlocked = botRes.status === 403 || botRes.status === 406 || botRes.status === 429;
        evalRes = {
          ...browserEval,
          reason: botBlocked
            ? `${browserEval.reason} (vérifié navigateur après HTTP ${botRes.status} robot)`
            : `Cloaking navigateur ≠ robot : ${browserEval.reason}`,
        };
        httpStatus = browserRes.status;
        cloaked = !botBlocked;
      }
    } catch {
      // si la seconde sonde échoue temporairement, on conserve le verdict GolFissa/1.0
    }
  }

  // 4. Si page profonde en 404/410 : tester si la page d'accueil du club répond en 200
  let homepageUrl: string | null = null;
  let homepageStatus: number | null = null;
  const isDeepPath = parsed.pathname && parsed.pathname !== '/' && parsed.pathname !== '';
  if (evalRes.verdict === 'http_404' && isDeepPath) {
    homepageUrl = `${parsed.origin}/`;
    try {
      const homeRes = await probeFn(homepageUrl, AUDIT_BOT_USER_AGENT, timeoutMs);
      const homeEval = evaluateProbe(homepageUrl, homeRes);
      if (homeEval.verdict === 'ok' && homeRes.status >= 200 && homeRes.status < 400) {
        homepageStatus = homeRes.status;
        evalRes = {
          ...evalRes,
          reason: `Page profonde en HTTP ${httpStatus} — page d’accueil OK (${homepageUrl})`,
        };
      } else {
        homepageStatus = homeRes.status;
      }
    } catch {
      homepageStatus = null;
    }
  }

  return {
    id: target.id,
    name: target.name,
    country: target.country,
    curated: target.curated,
    hasPrice: target.hasPrice,
    url: target.website,
    verdict: evalRes.verdict,
    httpStatus,
    finalUrl: evalRes.finalUrl,
    cloaked,
    homepageUrl,
    homepageStatus,
    reason: evalRes.reason,
    title: evalRes.title,
  };
}

export function summarizeAuditResults(
  results: ClubLinkAuditResult[],
  meta: { scope: 'priced' | 'curated' | 'all'; generatedAt?: string; durationSec?: number },
): ClubLinkAuditReport {
  const countsByKind: Record<ClubLinkIssueKind, number> = {
    parked_or_hijacked: 0,
    cross_domain_redirect: 0,
    http_404: 0,
    dns_dead: 0,
    ssl_error: 0,
    http_5xx: 0,
    unreachable: 0,
  };
  const issues: ClubLinkAuditResult[] = [];
  for (const r of results) {
    if (r.verdict !== 'ok') {
      countsByKind[r.verdict]++;
      issues.push(r);
    }
  }
  const severityOrder: Record<ClubLinkIssueKind, number> = {
    parked_or_hijacked: 0,
    cross_domain_redirect: 1,
    http_404: 2,
    dns_dead: 3,
    ssl_error: 4,
    http_5xx: 5,
    unreachable: 6,
  };
  issues.sort((a, b) => {
    const s = severityOrder[a.verdict as ClubLinkIssueKind] - severityOrder[b.verdict as ClubLinkIssueKind];
    if (s !== 0) return s;
    if (a.hasPrice !== b.hasPrice) return a.hasPrice ? -1 : 1;
    return a.name.localeCompare(b.name, 'fr');
  });

  return {
    generatedAt: meta.generatedAt ?? new Date().toISOString(),
    scope: meta.scope,
    checkedCount: results.length,
    okCount: results.length - issues.length,
    issueCount: issues.length,
    durationSec: meta.durationSec ?? 0,
    countsByKind,
    issues,
  };
}

function mdEscape(s: string | null | undefined): string {
  return (s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/** Génère un rapport Markdown structuré prêt à relire par Claude (strictement sans modification de données). */
export function renderAuditMarkdownReport(report: ClubLinkAuditReport): string {
  const month = report.generatedAt.slice(0, 7);
  const lines: string[] = [
    `# Veille mensuelle des liens « site du club » — ${month}`,
    '',
    `> **Rapport strictement en lecture seule pour Claude** : aucune fiche vérifiée ni donnée du répertoire mondial n’a été modifiée automatiquement.`,
    '',
    `- **Date d’exécution (UTC)** : \`${report.generatedAt}\``,
    `- **Périmètre contrôlé** : \`${report.scope}\` (**${report.checkedCount}** liens testés en ${report.durationSec} s)`,
    `- **Liens sains** : **${report.okCount}**`,
    `- **Anomalies détectées** : **${report.issueCount}**`,
    '',
    '## Synthèse par type d’anomalie',
    '',
    '| Catégorie | Nombre | Action typique pour Claude |',
    '|---|---:|---|',
    `| Domaines détournés / à vendre / parqués (\`parked_or_hijacked\`) | ${report.countsByKind.parked_or_hijacked} | Retirer le lien immédiatement (et incrémenter \`WORLD_DATA_VERSION\`) |`,
    `| Redirections vers un autre domaine (\`cross_domain_redirect\`) | ${report.countsByKind.cross_domain_redirect} | Vérifier si changement officiel de domaine ou détournement (cloaking signalé) |`,
    `| Pages en 404 / 410 (\`http_404\`) | ${report.countsByKind.http_404} | Remplacer par la page d’accueil si \`Accueil 200\`, sinon retirer |`,
    `| DNS mort (\`dns_dead\`) | ${report.countsByKind.dns_dead} | Vérifier si le club a changé de domaine, sinon retirer |`,
    `| Certificat SSL/TLS invalide (\`ssl_error\`) | ${report.countsByKind.ssl_error} | Vérifier à la main (certificat expiré ou erreur de configuration club) |`,
    `| Erreurs serveur 5xx (\`http_5xx\`) | ${report.countsByKind.http_5xx} | Panne temporaire probable — recontrôler avant retrait |`,
    `| Injoignables / délai dépassé (\`unreachable\`) | ${report.countsByKind.unreachable} | Recontrôler à la main (blocage géographique ou coupure temporaire) |`,
    '',
  ];

  if (report.issues.length === 0) {
    lines.push('Aucune anomalie détectée sur ce périmètre.');
    return lines.join('\n') + '\n';
  }

  const sections: { kind: ClubLinkIssueKind; title: string }[] = [
    { kind: 'parked_or_hijacked', title: '1. Domaines détournés, à vendre ou parqués' },
    { kind: 'cross_domain_redirect', title: '2. Redirections vers un autre domaine (dont cloaking)' },
    { kind: 'http_404', title: '3. Pages en 404 / 410' },
    { kind: 'dns_dead', title: '4. DNS morts' },
    { kind: 'ssl_error', title: '5. Certificats SSL/TLS invalides' },
    { kind: 'http_5xx', title: '6. Erreurs serveur 5xx' },
    { kind: 'unreachable', title: '7. Sites injoignables / délai dépassé' },
  ];

  for (const sec of sections) {
    const group = report.issues.filter((i) => i.verdict === sec.kind);
    if (group.length === 0) continue;
    lines.push(`## ${sec.title} (${group.length})`, '');
    lines.push('| ID | Club | Source | URL actuelle | Détail / Destination |');
    lines.push('|---|---|---|---|---|');
    for (const item of group) {
      const src = item.curated ? (item.hasPrice ? 'curated (prix)' : 'curated') : 'world';
      const cloakTag = item.cloaked ? ' **[CLOAKING]**' : '';
      const dest = item.finalUrl && item.finalUrl !== item.url ? ` → \`${mdEscape(item.finalUrl)}\`` : '';
      lines.push(
        `| \`${mdEscape(item.id)}\` | ${mdEscape(item.name)}${item.country ? ` (${mdEscape(item.country)})` : ''} | ${src} | ${mdEscape(item.url)} | ${mdEscape(item.reason)}${cloakTag}${dest} |`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
