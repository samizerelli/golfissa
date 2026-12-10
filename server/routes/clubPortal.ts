import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { CURRENCIES, PRICE_CATEGORIES, type Currency, type GolfEditable, type PriceRow } from '../../shared/types.ts';
import { mailEnabled, sendMail } from '../auth/mailer.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { parse } from '../lib/http-helpers.ts';
import { isPlausiblePrice } from '../lib/priceBounds.ts';
import { dbRateLimit, rateLimit } from '../lib/rateLimit.ts';
import { isValidOpeningHours } from '../lib/validate.ts';
import { AUTO_KEY_PREFIX, getEditable, getGolf, saveGolf } from '../services/golfs.ts';

const CLAIM_TTL_MS = 2 * 3600_000;
const GOLF_ID_RE = /^(osm-[nwr]\d+|demo-[\w-]+|man-[\w-]+|curated-[\w-]+)$/;
const tokenHash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

export const ADMIN_INVITE_EMAIL = 'invitation@golfissa.com';
export const ADMIN_INVITE_DOMAIN = 'golfissa.com';

/** Crée un jeton d'accès à usage unique pour le Portail Club et renvoie l'URL privée complète. */
export async function createClubPortalToken(opts: {
  golfId: string;
  email: string;
  domain: string;
  ttlMs?: number;
}): Promise<{ token: string; url: string; expiresAt: string }> {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + (opts.ttlMs ?? CLAIM_TTL_MS)).toISOString();
  await db.run(
    'INSERT INTO club_claim_tokens (token_hash, golf_id, email, domain, expires_at) VALUES (?, ?, ?, ?, ?)',
    tokenHash(token),
    opts.golfId,
    opts.email,
    opts.domain,
    expiresAt,
  );
  const url = `${config.appUrl}/gerer/${encodeURIComponent(opts.golfId)}?token=${encodeURIComponent(token)}`;
  return { token, url, expiresAt };
}

const MULTI_PART_TLDS = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'me.uk',
  'com.au', 'net.au', 'org.au',
  'com.tr', 'co.th', 'com.es', 'com.pt',
  'com.br', 'com.mx', 'com.ar', 'com.co', 'com.pe',
  'co.za', 'co.nz', 'co.jp', 'co.kr', 'co.id', 'co.in', 'co.il',
  'com.sg', 'com.my', 'com.hk', 'com.tw', 'com.mu', 'com.ph', 'com.vn',
]);

/** Messageries grand public refusées pour revendiquer une fiche club (seul le domaine officiel du club fait foi). */
const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com',
  'yahoo.com', 'yahoo.fr', 'yahoo.es', 'yahoo.co.uk', 'yahoo.de', 'yahoo.it', 'ymail.com',
  'hotmail.com', 'hotmail.fr', 'hotmail.es', 'hotmail.co.uk', 'hotmail.de', 'hotmail.it',
  'outlook.com', 'outlook.fr', 'outlook.es', 'live.com', 'live.fr', 'live.co.uk', 'msn.com',
  'icloud.com', 'me.com', 'mac.com',
  'proton.me', 'protonmail.com', 'pm.me', 'tutanota.com', 'tuta.io',
  'orange.fr', 'wanadoo.fr', 'free.fr', 'sfr.fr', 'laposte.net', 'bbox.fr', 'neuf.fr',
  'bluewin.ch', 'sunrise.ch', 'hispeed.ch', 'vtx.ch',
  'gmx.com', 'gmx.de', 'gmx.ch', 'gmx.fr', 'gmx.net', 'web.de', 't-online.de',
  'aol.com', 'btinternet.com', 'sky.com', 'virginmedia.com', 'eircom.net',
  'comcast.net', 'att.net', 'verizon.net', 'sbcglobal.net', 'bellsouth.net',
  'yandex.com', 'yandex.ru', 'mail.ru', 'qq.com', '163.com', 'telefonica.net', 'movistar.es',
]);

/** Extrait le domaine enregistrable (ex. `reservations.golf-evian.fr` → `golf-evian.fr`, `club.co.uk` → `club.co.uk`). */
export function extractRegistrableDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  let host = '';
  if (raw.includes('@')) {
    const parts = raw.split('@');
    if (parts.length !== 2 || !parts[1]) return null;
    host = parts[1].replace(/\.$/, '');
  } else {
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      host = u.hostname.toLowerCase().replace(/\.$/, '');
    } catch {
      return null;
    }
  }
  host = host.replace(/^(www|m)\./, '');
  if (!host || !host.includes('.') || /[^a-z0-9.-]/.test(host)) return null;
  const labels = host.split('.').filter(Boolean);
  if (labels.length < 2) return null;
  const last2 = labels.slice(-2).join('.');
  if (MULTI_PART_TLDS.has(last2) && labels.length >= 3) {
    return labels.slice(-3).join('.');
  }
  return last2;
}

export function isFreeWebmail(domain: string): boolean {
  return FREE_WEBMAIL_DOMAINS.has(domain.toLowerCase());
}

/** Domaines officiels autorisés pour un club (dérivés uniquement de son site officiel et de son e-mail officiel). */
export function allowedClubDomains(golf: { website?: string | null; email?: string | null }): string[] {
  const out = new Set<string>();
  for (const src of [golf.website, golf.email]) {
    const d = extractRegistrableDomain(src);
    if (d && !isFreeWebmail(d)) out.add(d);
  }
  return [...out];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

type ClubLang = 'fr' | 'en' | 'es' | 'de' | 'nl';

const EMAIL_COPY: Record<ClubLang, { subject: string; intro: string; perks: string; button: string; expiry: string; ignore: string }> = {
  fr: {
    subject: 'Accès gratuit à la fiche de {golf} sur GolFissa',
    intro: 'Vous avez demandé à mettre à jour la fiche de {golf} sur GolFissa.',
    perks: 'Visibilité gratuite · 0 % de commission · Réservations directes vers votre propre site.',
    button: 'Mettre à jour la fiche du club',
    expiry: 'Ce lien personnel est à usage unique et valable pendant 2 heures.',
    ignore: 'Si vous n’êtes pas à l’origine de cette demande, ignorez simplement cet e-mail.',
  },
  en: {
    subject: 'Free access to manage {golf} on GolFissa',
    intro: 'You requested to update the listing for {golf} on GolFissa.',
    perks: 'Free visibility · 0% commission · Direct bookings to your own website.',
    button: 'Update club listing',
    expiry: 'This personal link can be used once and expires in 2 hours.',
    ignore: 'If you did not request this, you can safely ignore this email.',
  },
  es: {
    subject: 'Acceso gratuito a la ficha de {golf} en GolFissa',
    intro: 'Has solicitado actualizar la ficha de {golf} en GolFissa.',
    perks: 'Visibilidad gratuita · 0 % de comisión · Reservas directas en tu propia web.',
    button: 'Actualizar la ficha del club',
    expiry: 'Este enlace personal es de un solo uso y caduca en 2 horas.',
    ignore: 'Si no has realizado esta solicitud, ignora este correo.',
  },
  de: {
    subject: 'Kostenloser Zugang zur Verwaltung von {golf} auf GolFissa',
    intro: 'Sie haben angefragt, den Eintrag von {golf} auf GolFissa zu aktualisieren.',
    perks: 'Kostenlose Sichtbarkeit · 0 % Provision · Direkte Buchungen auf Ihrer eigenen Website.',
    button: 'Clubeintrag aktualisieren',
    expiry: 'Dieser persönliche Link ist einmalig nutzbar und 2 Stunden gültig.',
    ignore: 'Wenn Sie dies nicht angefordert haben, können Sie diese E-Mail ignorieren.',
  },
  nl: {
    subject: 'Gratis toegang om {golf} te beheren op GolFissa',
    intro: 'Je hebt gevraagd om de vermelding van {golf} op GolFissa bij te werken.',
    perks: 'Gratis zichtbaarheid · 0% commissie · Directe boekingen via je eigen website.',
    button: 'Clubpagina bijwerken',
    expiry: 'Deze persoonlijke link is eenmalig te gebruiken en 2 uur geldig.',
    ignore: 'Heb je dit niet aangevraagd? Dan kun je deze e-mail negeren.',
  },
};

function clubMagicLinkMail(lang: string, golfName: string, url: string) {
  const l: ClubLang = lang === 'en' || lang === 'es' || lang === 'de' || lang === 'nl' ? lang : 'fr';
  const c = EMAIL_COPY[l];
  const subject = c.subject.replace('{golf}', golfName);
  const intro = c.intro.replace('{golf}', golfName);
  return {
    subject,
    text: `${intro}\n${c.perks}\n\n${url}\n\n${c.expiry}\n${c.ignore}`,
    html: `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:500px;margin:auto;padding:24px;color:#0f1a24">
<div style="display:inline-block;background:#034835;border-radius:10px;padding:8px 14px;margin:0 0 14px"><img src="https://www.golfissa.com/logo-golfissa.png" alt="GolFissa" width="160" style="display:block;height:auto;border:0" /></div>
<p style="font-size:15px;font-weight:600;margin:0 0 8px">${esc(intro)}</p>
<p style="color:#1f5d4a;font-size:13px;font-weight:600;margin:0 0 18px">${esc(c.perks)}</p>
<p style="margin:0 0 18px"><a href="${esc(url)}" style="display:inline-block;background:#1f5d4a;color:#fff;padding:12px 22px;border-radius:14px;text-decoration:none;font-weight:600">${esc(c.button)}</a></p>
<p style="color:#5b6670;font-size:13px;margin:0 0 6px">${esc(c.expiry)}</p>
<p style="color:#5b6670;font-size:12px;margin:0">${esc(c.ignore)}</p>
</div>`,
  };
}

const optionalHttpUrl = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null))
  .refine(
    (v) => {
      if (!v) return true;
      try {
        const u = new URL(v);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'invalid_url' },
  );

const clubPriceRowSchema = z.object({
  category: z.enum(PRICE_CATEGORIES),
  season: z.enum(['low', 'high', 'all']).default('all'),
  dayType: z.enum(['weekday', 'weekend', 'all']).default('all'),
  amount: z.number().positive(),
  currency: z.enum(CURRENCIES),
  note: z.string().trim().max(200).nullable().optional(),
  fromTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  toTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  fromDate: z.string().regex(/^\d{2}-\d{2}$/).nullable().optional(),
  toDate: z.string().regex(/^\d{2}-\d{2}$/).nullable().optional(),
});

const clubSaveSchema = z.object({
  token: z.string().trim().min(16).max(200),
  bookingUrl: optionalHttpUrl,
  pricingUrl: optionalHttpUrl,
  phone: z.string().trim().max(40).nullable().optional(),
  email: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .optional()
    .refine((v) => !v || z.string().email().safeParse(v).success, { message: 'invalid_email' }),
  openingHours: z.string().trim().max(500).nullable().optional(),
  holes: z.number().int().min(1).max(72).nullable().optional(),
  access: z.enum(['members']).nullable().optional(),
  prices: z.array(clubPriceRowSchema).max(40).default([]),
});

export const clubPortalRouter = Router();

/** Infos légères pour afficher la page « Vous gérez ce golf ? » (nom + domaine officiel attendu). */
clubPortalRouter.get('/club-portal/info/:id', rateLimit(60, 60_000), async (req, res) => {
  const id = String(req.params.id);
  if (!GOLF_ID_RE.test(id)) return res.status(400).json({ error: 'invalid_id' });
  const golf = await getGolf(id).catch(() => null);
  if (!golf) return res.status(404).json({ error: 'not_found' });
  const expectedDomains = allowedClubDomains(golf);
  res.set('Cache-Control', 'no-store').json({
    id: golf.id,
    name: golf.name,
    website: golf.website,
    expectedDomains,
    hasOfficialDomain: expectedDomains.length > 0,
    mailConfigured: mailEnabled() || !config.isProd,
  });
});

/** Demande d'un lien magique à usage unique (vérification stricte sur le domaine officiel du club). */
clubPortalRouter.post('/club-portal/request', dbRateLimit('club_req', 5, 3600_000), async (req, res) => {
  const b = parse(
    z.object({
      golfId: z.string().regex(GOLF_ID_RE),
      email: z.string().trim().toLowerCase().email().max(200),
      lang: z.enum(['fr', 'en', 'es', 'de', 'nl']).default('fr'),
    }),
    req.body,
    res,
  );
  if (!b) return;
  const golf = await getGolf(b.golfId).catch(() => null);
  if (!golf) return res.status(404).json({ error: 'not_found' });
  const expectedDomains = allowedClubDomains(golf);
  if (!expectedDomains.length) {
    return res.status(403).json({ error: 'no_club_domain', expectedDomains: [] });
  }
  const emailDomain = extractRegistrableDomain(b.email);
  if (!emailDomain || isFreeWebmail(emailDomain)) {
    return res.status(403).json({ error: 'free_email_not_allowed', expectedDomains });
  }
  if (!expectedDomains.includes(emailDomain)) {
    return res.status(403).json({ error: 'domain_mismatch', expectedDomains });
  }
  if (!mailEnabled() && config.isProd) {
    return res.status(503).json({ error: 'mail_unavailable' });
  }

  const { url } = await createClubPortalToken({ golfId: b.golfId, email: b.email, domain: emailDomain });
  const mail = clubMagicLinkMail(b.lang, golf.name || b.golfId, url);
  await sendMail(b.email, mail.subject, mail.text, mail.html, url);
  res.json({ ok: true, domain: emailDomain });
});

/** Valide un jeton reçu par e-mail et renvoie les données modifiables du club. */
clubPortalRouter.get('/club-portal/session', rateLimit(30, 3600_000), async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token) return res.status(400).json({ error: 'missing_token' });
  const row = await db.get<{ golf_id: string; email: string; domain: string; expires_at: string; used_at: string | null }>(
    'SELECT golf_id, email, domain, expires_at, used_at FROM club_claim_tokens WHERE token_hash = ?',
    tokenHash(token),
  );
  if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) {
    return res.status(401).json({ error: 'invalid_or_expired_token' });
  }
  const editable = await getEditable(row.golf_id);
  const view = await getGolf(row.golf_id).catch(() => null);
  if (!editable && !view) return res.status(404).json({ error: 'not_found' });
  const g = editable?.golf;
  const o = editable?.osm;
  res.set('Cache-Control', 'no-store').json({
    golf: {
      id: row.golf_id,
      name: g?.name ?? o?.name ?? view?.name ?? row.golf_id,
      website: g?.website ?? o?.website ?? view?.website ?? null,
      bookingUrl: g?.bookingUrl ?? view?.bookingUrl ?? null,
      pricingUrl: g?.pricingUrl ?? view?.pricingUrl ?? null,
      phone: g?.phone ?? o?.phone ?? view?.phone ?? null,
      email: g?.email ?? o?.email ?? view?.email ?? null,
      openingHours: g?.openingHours ?? o?.openingHours ?? view?.openingHours ?? null,
      holes: g?.holes ?? o?.holes ?? view?.holes ?? null,
      access: g?.access ?? view?.access ?? null,
      prices: g?.prices?.length ? g.prices : (view?.prices ?? []),
      priceUpdatedAt: g?.priceUpdatedAt ?? view?.priceUpdatedAt ?? null,
    },
    email: row.email,
    domain: row.domain,
    viaAdminInvite: row.email === ADMIN_INVITE_EMAIL,
    expiresAt: row.expires_at,
  });
});

/** Enregistre les tarifs / liens envoyés par un gestionnaire vérifié, consomme le jeton et journalise pour l'admin. */
clubPortalRouter.post('/club-portal/save', dbRateLimit('club_save', 10, 3600_000), async (req, res) => {
  const b = parse(clubSaveSchema, req.body, res);
  if (!b) return;
  const hash = tokenHash(b.token);
  const row = await db.get<{ golf_id: string; email: string; domain: string; expires_at: string; used_at: string | null }>(
    'SELECT golf_id, email, domain, expires_at, used_at FROM club_claim_tokens WHERE token_hash = ?',
    hash,
  );
  if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) {
    return res.status(401).json({ error: 'invalid_or_expired_token' });
  }
  const openingHours = b.openingHours?.trim() || null;
  if (openingHours && !isValidOpeningHours(openingHours)) {
    return res.status(400).json({ error: 'invalid_opening_hours' });
  }
  const validatedPrices: PriceRow[] = [];
  for (const p of b.prices) {
    if (!isPlausiblePrice(p.amount, p.currency as Currency, p.category)) {
      return res.status(400).json({ error: 'implausible_price' });
    }
    validatedPrices.push({
      category: p.category,
      season: p.season,
      dayType: p.dayType,
      amount: Math.round(p.amount * 100) / 100,
      currency: p.currency,
      note: p.note?.trim() || null,
      fromTime: p.fromTime ?? null,
      toTime: p.toTime ?? null,
      fromDate: p.fromDate ?? null,
      toDate: p.toDate ?? null,
    });
  }

  const editable = await getEditable(row.golf_id);
  if (!editable) return res.status(404).json({ error: 'not_found' });
  const base = editable.golf;
  const osm = editable.osm;
  const today = new Date().toISOString().slice(0, 10);

  const updated: GolfEditable = {
    ...base,
    name: base.name ?? osm?.name ?? null,
    lat: base.lat ?? osm?.lat ?? null,
    lon: base.lon ?? osm?.lon ?? null,
    par: base.par ?? osm?.par ?? null,
    website: base.website ?? osm?.website ?? null,
    address: base.address ?? osm?.address ?? null,
    bookingUrl: b.bookingUrl !== undefined ? b.bookingUrl : (base.bookingUrl ?? osm?.bookingUrl ?? null),
    pricingUrl: b.pricingUrl !== undefined ? b.pricingUrl : (base.pricingUrl ?? osm?.pricingUrl ?? null),
    phone: b.phone !== undefined ? (b.phone?.trim() || null) : (base.phone ?? osm?.phone ?? null),
    email: b.email !== undefined ? (b.email?.trim() || null) : (base.email ?? osm?.email ?? null),
    openingHours: b.openingHours !== undefined ? openingHours : (base.openingHours ?? osm?.openingHours ?? null),
    holes: b.holes !== undefined ? b.holes : (base.holes ?? osm?.holes ?? null),
    access: b.access !== undefined ? b.access : base.access,
    accessSource: b.access === 'members' ? (base.accessSource ?? base.website ?? osm?.website ?? null) : null,
    prices: validatedPrices,
    priceReliability: validatedPrices.length ? 'verified' : base.priceReliability,
    priceUpdatedAt: validatedPrices.length || b.bookingUrl ? today : base.priceUpdatedAt,
  };

  // Consommation atomique du jeton avant l'écriture pour empêcher toute réutilisation concurrente
  const consumed = await db.get<{ token_hash: string }>(
    'UPDATE club_claim_tokens SET used_at = now() WHERE token_hash = ? AND used_at IS NULL RETURNING token_hash',
    hash,
  );
  if (!consumed) return res.status(401).json({ error: 'invalid_or_expired_token' });

  await saveGolf(updated);
  await db.run('DELETE FROM api_cache WHERE key = ?', `${AUTO_KEY_PREFIX}${row.golf_id}`).catch(() => {});

  // Journal d'audit visible par l'administrateur dans /admin/messages
  const auditSummary = [
    `[Portail Club] Fiche mise à jour : ${updated.name ?? row.golf_id} (${row.golf_id})`,
    `Domaine vérifié : ${row.domain}`,
    `Tarifs enregistrés : ${validatedPrices.length}`,
    `Lien de réservation : ${updated.bookingUrl ?? 'aucun'}`,
    `Page tarifs : ${updated.pricingUrl ?? 'aucune'}`,
  ].join('\n');
  await db
    .run('INSERT INTO contact_messages (email, topic, message) VALUES (?, ?, ?)', row.email, 'club_portal', auditSummary)
    .catch(() => {});

  res.json({ ok: true, golfId: row.golf_id });
});
