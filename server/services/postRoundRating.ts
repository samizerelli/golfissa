/**
 * E-mail automatique post-partie (+5 h après le départ, ex. départ 09:00 → e-mail à 14:00)
 * permettant aux joueurs de noter le golf en 1 seul geste (1 à 5 étoiles) sans avoir à se connecter.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { mailEnabled, sendMail } from '../auth/mailer.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { timeZoneForCoords } from '../lib/timezone.ts';

type Lang = 'fr' | 'en' | 'es' | 'de' | 'nl';

export interface RatingTokenPayload {
  /** outing_id */
  o: string;
  /** golf_id */
  g: string;
  /** user_id */
  u: string;
  /** Prénom affiché sur l'avis */
  n: string;
  /** Nom du golf */
  gn: string;
  /** Langue du joueur */
  l: Lang;
  /** Expiration (secondes Unix) */
  exp: number;
}

const DEFAULT_HOURS_AFTER = 5;
const MAX_HOURS_AFTER = 24;
const TOKEN_TTL_SEC = 30 * 24 * 3600;

function secretKey() {
  return createHash('sha256')
    .update(`golfissa-rate:${config.authSecret || 'dev-local-rating-secret'}`)
    .digest();
}

export function signRatingToken(payload: Omit<RatingTokenPayload, 'exp'>, nowSec = Math.floor(Date.now() / 1000)): string {
  const full: RatingTokenPayload = { ...payload, exp: nowSec + TOKEN_TTL_SEC };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = createHmac('sha256', secretKey()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyRatingToken(token: string, nowSec = Math.floor(Date.now() / 1000)): RatingTokenPayload | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac('sha256', secretKey()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as RatingTokenPayload;
    if (!p.o || !p.g || !p.u || !p.gn || typeof p.exp !== 'number' || p.exp < nowSec) return null;
    return p;
  } catch {
    return null;
  }
}

/** Convertit un instant UTC en date + minutes locales dans un fuseau donné (ex. Europe/Madrid). */
function localParts(now: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/**
 * Vrai lorsque l'heure actuelle (dans le fuseau du golf) se situe entre +5 h et +24 h après le tee time.
 * Ex. départ 09:00 → vrai à partir de 14:00 (et jusqu'au lendemain 09:00).
 */
export function isRoundFinished(date: string, timeFrom: string, now = new Date(), hoursAfter = DEFAULT_HOURS_AFTER, timeZone = 'Europe/Madrid'): boolean {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = timeFrom.split(':').map(Number);
  if (!y || !m || !d || !Number.isFinite(hh) || !Number.isFinite(mm)) return false;
  const loc = localParts(now, timeZone);
  const [ny, nm, nd] = loc.date.split('-').map(Number);
  const dayDiff = Math.round((Date.UTC(ny, nm - 1, nd) - Date.UTC(y, m - 1, d)) / 86_400_000);
  const elapsedMin = dayDiff * 1440 + loc.minutes - (hh * 60 + mm);
  return elapsedMin >= hoursAfter * 60 && elapsedMin <= MAX_HOURS_AFTER * 60;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const COPY: Record<
  Lang,
  {
    subject: string;
    hello: string;
    intro: string;
    tapHint: string;
    footer: string;
    thanksTitle: string;
    thanksBody: string;
    changeHint: string;
    openGolf: string;
    sharePriceHint: string;
    sharePriceBtn: string;
    invalidTitle: string;
    invalidBody: string;
  }
> = {
  fr: {
    subject: 'Comment était {golf} ? Notez en 1 clic ★',
    hello: 'Bonjour {name},',
    intro: 'Vous venez de jouer à {golf}. En un seul geste, quelle note sur 5 donnez-vous à ce parcours ?',
    tapHint: 'Touchez une note ci-dessous — rien d’autre à remplir :',
    footer: 'Envoyé automatiquement par GolFissa après votre partie.',
    thanksTitle: 'Merci pour votre note !',
    thanksBody: 'Votre évaluation de {stars}/5 pour {golf} est enregistrée.',
    changeHint: 'Erreur de touche ? Modifiez en 1 clic :',
    openGolf: 'Voir le parcours sur GolFissa',
    sharePriceHint: 'Aidez les autres golfeurs : combien avez-vous payé votre green fee ?',
    sharePriceBtn: 'Partager le prix payé (10 s)',
    invalidTitle: 'Lien expiré ou invalide',
    invalidBody: 'Ce lien de notation n’est plus valable.',
  },
  en: {
    subject: 'How was {golf}? Rate in 1 tap ★',
    hello: 'Hi {name},',
    intro: 'You just played at {golf}. In one single tap, how would you rate the course out of 5?',
    tapHint: 'Tap a rating below — nothing else to fill in:',
    footer: 'Sent automatically by GolFissa after your round.',
    thanksTitle: 'Thanks for your rating!',
    thanksBody: 'Your {stars}/5 rating for {golf} has been saved.',
    changeHint: 'Tapped the wrong star? Change it in 1 tap:',
    openGolf: 'View course on GolFissa',
    sharePriceHint: 'Help fellow golfers: how much did you pay for your green fee?',
    sharePriceBtn: 'Share the price paid (10 s)',
    invalidTitle: 'Invalid or expired link',
    invalidBody: 'This rating link is no longer valid.',
  },
  es: {
    subject: '¿Qué tal {golf}? Valora en 1 toque ★',
    hello: 'Hola {name},',
    intro: 'Acabas de jugar en {golf}. Con un solo toque, ¿qué nota sobre 5 le das a este campo?',
    tapHint: 'Toca una puntuación abajo — nada más que rellenar:',
    footer: 'Enviado automáticamente por GolFissa después de tu partida.',
    thanksTitle: '¡Gracias por tu valoración!',
    thanksBody: 'Tu nota de {stars}/5 para {golf} ha quedado guardada.',
    changeHint: '¿Te equivocaste de estrella? Cámbiala en 1 toque:',
    openGolf: 'Ver el campo en GolFissa',
    sharePriceHint: 'Ayuda a otros golfistas: ¿cuánto pagaste por tu green fee?',
    sharePriceBtn: 'Compartir el precio pagado (10 s)',
    invalidTitle: 'Enlace no válido o caducado',
    invalidBody: 'Este enlace de valoración ya no es válido.',
  },
  de: {
    subject: 'Wie war {golf}? In 1 Tipp bewerten ★',
    hello: 'Hallo {name},',
    intro: 'Sie haben gerade im {golf} gespielt. Welche Bewertung von 1 bis 5 Sternen geben Sie dem Platz?',
    tapHint: 'Tippen Sie unten auf eine Bewertung — sonst ist nichts auszufüllen:',
    footer: 'Automatisch von GolFissa nach Ihrer Runde gesendet.',
    thanksTitle: 'Vielen Dank für Ihre Bewertung!',
    thanksBody: 'Ihre Bewertung von {stars}/5 für {golf} wurde gespeichert.',
    changeHint: 'Falscher Stern? In 1 Tipp ändern:',
    openGolf: 'Platz auf GolFissa ansehen',
    sharePriceHint: 'Helfen Sie anderen Golfern: Wie viel haben Sie für Ihr Greenfee bezahlt?',
    sharePriceBtn: 'Bezahlten Preis teilen (10 Sek.)',
    invalidTitle: 'Ungültiger oder abgelaufener Link',
    invalidBody: 'Dieser Bewertungslink ist nicht mehr gültig.',
  },
  nl: {
    subject: 'Hoe was {golf}? Beoordeel met 1 tik ★',
    hello: 'Hallo {name},',
    intro: 'Je hebt net gespeeld op {golf}. Welk cijfer op 5 geef je deze baan met één tik?',
    tapHint: 'Tik hieronder op een score — verder hoef je niets in te vullen:',
    footer: 'Automatisch verzonden door GolFissa na je ronde.',
    thanksTitle: 'Bedankt voor je beoordeling!',
    thanksBody: 'Je score van {stars}/5 voor {golf} is opgeslagen.',
    changeHint: 'Verkeerde ster aangetikt? Pas aan met 1 tik:',
    openGolf: 'Baan bekijken op GolFissa',
    sharePriceHint: 'Help andere golfers: hoeveel betaalde je voor je greenfee?',
    sharePriceBtn: 'Deel de betaalde prijs (10 sec.)',
    invalidTitle: 'Ongeldige of verlopen link',
    invalidBody: 'Deze beoordelingslink is niet meer geldig.',
  },
};

const normLang = (l: string | null | undefined): Lang =>
  l === 'en' || l === 'es' || l === 'de' || l === 'nl' ? l : 'fr';

export function postRoundRatingEmail(lang: string, params: { golfName: string; playerName: string; token: string; golfId?: string }) {
  const l = normLang(lang);
  const t = COPY[l];
  const subject = t.subject.replace('{golf}', params.golfName);
  const hello = t.hello.replace('{name}', params.playerName);
  const intro = t.intro.replace('{golf}', params.golfName);
  const base = `${config.appUrl}/api/rate?t=${encodeURIComponent(params.token)}&s=`;
  const priceUrl = params.golfId ? `${config.appUrl}/golf/${encodeURIComponent(params.golfId)}?reportPrice=1` : null;

  const buttons = [1, 2, 3, 4, 5]
    .map(
      (s) =>
        `<a href="${esc(`${base}${s}`)}" style="display:inline-block;margin:4px 4px;padding:12px 14px;border-radius:14px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-size:18px;font-weight:700;text-decoration:none;min-width:44px;text-align:center" title="${s}/5">${'★'.repeat(s)}<br/><span style="font-size:12px;font-weight:600;color:#78350f">${s}/5</span></a>`,
    )
    .join('');

  const text = [
    hello,
    '',
    intro,
    t.tapHint,
    ...[5, 4, 3, 2, 1].map((s) => `${'★'.repeat(s)} (${s}/5) : ${base}${s}`),
    ...(priceUrl ? ['', `${t.sharePriceHint} ${priceUrl}`] : []),
    '',
    t.footer,
  ].join('\n');

  const priceBlock = priceUrl
    ? `<p style="margin:18px 0 0;padding-top:14px;border-top:1px solid #e2e8f0;font-size:13px;color:#334155">${esc(t.sharePriceHint)} <a href="${esc(priceUrl)}" style="color:#1f5d4a;font-weight:600">${esc(t.sharePriceBtn)}</a></p>`
    : '';

  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:520px;margin:auto;padding:24px;color:#0f1a24;background:#ffffff">
<div style="display:inline-block;background:#034835;border-radius:10px;padding:8px 14px;margin:0 0 14px"><img src="https://www.golfissa.com/logo-golfissa.png" alt="GolFissa" width="160" style="display:block;height:auto;border:0" /></div>
<p style="margin:0 0 8px">${esc(hello)}</p>
<p style="font-size:16px;font-weight:600;margin:0 0 12px">${esc(intro)}</p>
<p style="margin:0 0 14px;color:#475569;font-size:14px">${esc(t.tapHint)}</p>
<div style="text-align:center;margin:16px 0">${buttons}</div>${priceBlock}
<p style="color:#64748b;font-size:12px;margin-top:20px">${esc(t.footer)}</p>
</div>`;

  return { subject, text, html, url: `${base}5` };
}

/** Enregistre (ou met à jour) la note 1 clic à partir du lien signé reçu par e-mail. */
export async function recordOneTapRating(token: string, stars: number) {
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return { ok: false as const, error: 'invalid_stars' as const };
  const payload = verifyRatingToken(token);
  if (!payload) return { ok: false as const, error: 'invalid_token' as const };
  const author = (payload.n || 'Joueur').trim().slice(0, 60) || 'Joueur';
  await db.run(
    `INSERT INTO reviews (golf_id, author, rating, comment, is_demo, outing_id, user_id)
     VALUES (?, ?, ?, '', 0, ?, ?)
     ON CONFLICT (outing_id, user_id) WHERE outing_id IS NOT NULL AND user_id IS NOT NULL
     DO UPDATE SET rating = excluded.rating, created_at = now()`,
    payload.g,
    author,
    stars,
    payload.o,
    payload.u,
  );
  return { ok: true as const, golfId: payload.g, golfName: payload.gn, rating: stars, lang: payload.l, token };
}

/** Page HTML instantanée affichée juste après le clic sur une étoile dans l'e-mail. */
export function renderRatingConfirmationHtml(
  result: Awaited<ReturnType<typeof recordOneTapRating>>,
  fallbackLang: Lang = 'fr',
): string {
  const l = result.ok ? result.lang : fallbackLang;
  const t = COPY[l];
  if (!result.ok) {
    return `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GolFissa</title></head>
<body style="font-family:-apple-system,Segoe UI,sans-serif;background:#f5f9fc;color:#0f1a24;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px">
<div style="max-width:420px;width:100%;background:#fff;border-radius:24px;padding:28px;text-align:center;box-shadow:0 12px 32px rgba(15,26,36,.1)">
<h1 style="font-size:22px;margin:0 0 8px">${esc(t.invalidTitle)}</h1>
<p style="color:#475569;margin:0 0 20px">${esc(t.invalidBody)}</p>
<a href="${esc(config.appUrl)}" style="display:inline-block;background:#1f5d4a;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:600">GolFissa</a>
</div></body></html>`;
  }
  const starsVisual = '★'.repeat(result.rating) + '☆'.repeat(5 - result.rating);
  const body = t.thanksBody.replace('{stars}', String(result.rating)).replace('{golf}', result.golfName);
  const base = `${config.appUrl}/api/rate?t=${encodeURIComponent(result.token)}&s=`;
  const quickChange = [1, 2, 3, 4, 5]
    .map(
      (s) =>
        `<a href="${esc(`${base}${s}`)}" style="display:inline-block;margin:0 3px;padding:6px 10px;border-radius:999px;border:1px solid ${s === result.rating ? '#f59e0b' : '#cbd5e1'};background:${s === result.rating ? '#fef3c7' : '#fff'};color:#0f1a24;text-decoration:none;font-weight:600;font-size:13px">${s}★</a>`,
    )
    .join('');
  const golfUrl = `${config.appUrl}/golf/${encodeURIComponent(result.golfId)}`;
  const priceUrl = `${golfUrl}?reportPrice=1`;
  return `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GolFissa — ${esc(result.golfName)}</title></head>
<body style="font-family:-apple-system,Segoe UI,sans-serif;background:#eef6f2;color:#0f1a24;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px">
<div style="max-width:440px;width:100%;background:#fff;border-radius:26px;padding:30px 24px;text-align:center;box-shadow:0 14px 36px rgba(15,26,36,.12)">
<div style="display:inline-block;background:#034835;border-radius:10px;padding:7px 14px;margin:0 auto 10px"><img src="https://www.golfissa.com/logo-golfissa.png" alt="GolFissa" width="144" style="display:block;height:auto;border:0" /></div>
<div style="font-size:36px;letter-spacing:4px;color:#f59e0b;margin:8px 0 12px">${starsVisual}</div>
<h1 style="font-size:22px;margin:0 0 8px">${esc(t.thanksTitle)}</h1>
<p style="color:#334155;font-size:15px;line-height:1.5;margin:0 0 20px">${esc(body)}</p>
<p style="color:#64748b;font-size:12px;margin:0 0 8px">${esc(t.changeHint)}</p>
<div style="margin:0 0 22px">${quickChange}</div>
<div style="display:flex;flex-direction:column;gap:10px;align-items:center">
<a href="${esc(priceUrl)}" style="display:inline-block;background:#1f5d4a;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:600;font-size:14px">${esc(t.sharePriceBtn)}</a>
<a href="${esc(golfUrl)}" style="display:inline-block;color:#1f5d4a;padding:8px 16px;border-radius:999px;text-decoration:none;font-weight:600;font-size:13px">${esc(t.openGolf)}</a>
</div>
</div></body></html>`;
}

/**
 * Envoie les e-mails de notation 1 clic aux joueurs dont la partie a commencé il y a >= 5 heures
 * (calculé dans le fuseau horaire réel du parcours via ses coordonnées).
 * Chaque partie n'est traitée qu'une seule fois (verrou atomique sur rated_email_at).
 */
export async function sendPostRoundRatingEmails(now = new Date(), defaultTimeZone = 'Europe/Madrid') {
  const canSend = mailEnabled() || !config.isProd;
  if (!canSend) return { outings: 0, sent: 0, skippedNoMailer: true };

  // Fenêtre large (J-1, J, J+1 en UTC) pour couvrir tous les fuseaux horaires du globe (de Hawaï à la Nouvelle-Zélande)
  const day = (deltaDays: number) => new Date(now.getTime() + deltaDays * 86_400_000).toISOString().slice(0, 10);
  const dates = [day(-1), day(0), day(1)];

  const candidates = await db.all<{
    id: string;
    organizer_id: string;
    golf_id: string;
    golf_name: string;
    date: string;
    time_from: string;
    lat: number | null;
    lon: number | null;
  }>(
    `SELECT o.id, o.organizer_id, o.golf_id, o.golf_name, o.date, o.time_from,
            COALESCE(o.golf_lat, g.lat, w.lat) AS lat,
            COALESCE(o.golf_lon, g.lon, w.lon) AS lon
     FROM outings o
     LEFT JOIN golfs g ON g.id = o.golf_id
     LEFT JOIN world_golfs w ON w.id = o.golf_id
     WHERE o.status = 'active' AND o.rated_email_at IS NULL AND o.date IN (?, ?, ?)`,
    dates[0],
    dates[1],
    dates[2],
  );

  const due = candidates.filter((o) => {
    const tz = timeZoneForCoords(o.lat, o.lon, defaultTimeZone);
    return isRoundFinished(o.date, o.time_from, now, DEFAULT_HOURS_AFTER, tz);
  });
  let sent = 0;

  for (const o of due) {
    const claimed = await db.get<{ id: string }>(
      'UPDATE outings SET rated_email_at = now() WHERE id = ? AND rated_email_at IS NULL RETURNING id',
      o.id,
    );
    if (!claimed) continue;

    const guests = await db.all<{ user_id: string }>(
      "SELECT user_id FROM outing_guests WHERE outing_id = ? AND user_id IS NOT NULL AND response = 'yes'",
      o.id,
    );
    const userIds = [...new Set([o.organizer_id, ...guests.map((g) => g.user_id)])];
    if (!userIds.length) continue;

    const users = await db.all<{ id: string; email: string | null; name: string | null; lang: string | null }>(
      `SELECT id, email, name, lang FROM users WHERE id IN (${userIds.map(() => '?').join(',')})`,
      ...userIds,
    );

    for (const u of users) {
      if (!u.email) continue;
      const lang = normLang(u.lang);
      const playerName = u.name?.trim() || 'Joueur';
      const token = signRatingToken({
        o: o.id,
        g: o.golf_id,
        u: u.id,
        n: playerName,
        gn: o.golf_name,
        l: lang,
      });
      const mail = postRoundRatingEmail(lang, { golfName: o.golf_name, playerName, token, golfId: o.golf_id });
      try {
        await sendMail(u.email, mail.subject, mail.text, mail.html, mail.url);
        sent++;
      } catch (e) {
        console.warn('[post-round-rating]', o.id, (e as Error).message);
      }
    }
  }

  return { outings: due.length, sent, skippedNoMailer: false };
}
