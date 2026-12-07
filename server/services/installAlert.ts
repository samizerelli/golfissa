import { sendMail } from '../auth/mailer.ts';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import type { RequestGeo } from '../lib/analytics.ts';
import { pushToAdmins, type AdminPushType } from './push.ts';

type Lang = 'fr' | 'en' | 'es' | 'de' | 'nl';

const UNKNOWN_LOCATION: Record<Lang, string> = {
  fr: 'Lieu inconnu',
  en: 'Unknown location',
  es: 'Ubicación desconocida',
  de: 'Unbekannter Ort',
  nl: 'Onbekende locatie',
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const displayNamesCache = new Map<Lang, Intl.DisplayNames>();
function regionName(codeOrName: string | null, lang: Lang): string | null {
  const raw = (codeOrName ?? '').trim();
  if (!raw) return null;
  if (/^[A-Za-z]{2}$/.test(raw)) {
    try {
      let dn = displayNamesCache.get(lang);
      if (!dn) {
        dn = new Intl.DisplayNames([lang], { type: 'region' });
        displayNamesCache.set(lang, dn);
      }
      const localized = dn.of(raw.toUpperCase());
      if (localized) return localized;
    } catch {
      /* Intl fallback */
    }
    return raw.toUpperCase();
  }
  return raw;
}

/** Formate la localisation approximative (ville + pays) dans la langue souhaitée, sans aucune donnée personnelle. */
export function formatInstallLocation(geo: RequestGeo, lang: Lang = 'fr'): string {
  const city = (geo.city ?? '').trim();
  const region = (geo.region ?? '').trim();
  const country = regionName(geo.country, lang);
  if (city && country) return `${city}, ${country}`;
  if (city) return city;
  if (region && country) return `${region}, ${country}`;
  if (country) return country;
  return UNKNOWN_LOCATION[lang];
}

/** Heure locale Europe/Madrid au format HH:MM (24 h, minuit = 00:00). */
export function formatMadridTime(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Europe/Madrid',
  }).format(date);
}

/** Date et heure Europe/Madrid lisibles pour l'e-mail (ex. « 07/12/2026 à 14:32 »). */
function formatMadridDateTime(date: Date = new Date()): string {
  const day = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Europe/Madrid',
  }).format(date);
  return `${day} à ${formatMadridTime(date)}`;
}

export interface NewAppInstallInput {
  installId: string;
  platform: 'ios' | 'android';
  geo: RequestGeo;
  appVersion: string | null;
}

export interface InstallAlertDeps {
  push?: (type: AdminPushType, payload: Record<string, unknown>) => Promise<unknown>;
  mail?: typeof sendMail;
  now?: () => Date;
  toEmail?: string;
}

/**
 * Envoie une alerte au propriétaire (push aux appareils des comptes admin + e-mail à contact@golfissa.com)
 * lors de la première ouverture d'une nouvelle installation iOS ou Android.
 * Exclut les appareils présents dans `analytics_excluded_devices` et ne contient aucune donnée personnelle.
 * Ne lève jamais d'erreur.
 */
export async function notifyNewAppInstall(
  input: NewAppInstallInput,
  deps?: InstallAlertDeps,
): Promise<{ notified: boolean; reason?: 'platform' | 'excluded' }> {
  if (input.platform !== 'ios' && input.platform !== 'android') {
    return { notified: false, reason: 'platform' };
  }

  const excluded = await db.get<{ install_id: string }>(
    'SELECT install_id FROM analytics_excluded_devices WHERE install_id = ?',
    input.installId,
  );
  if (excluded) {
    return { notified: false, reason: 'excluded' };
  }

  const now = (deps?.now ?? (() => new Date()))();
  const device = input.platform === 'ios' ? 'iPhone' : 'Android';
  const locationFr = formatInstallLocation(input.geo, 'fr');
  const locationEn = formatInstallLocation(input.geo, 'en');
  const locationEs = formatInstallLocation(input.geo, 'es');
  const locationDe = formatInstallLocation(input.geo, 'de');
  const locationNl = formatInstallLocation(input.geo, 'nl');
  const time = formatMadridTime(now);
  const dateTime = formatMadridDateTime(now);
  const version = (input.appVersion ?? '').trim() || '—';
  const toEmail = deps?.toEmail ?? (process.env.INSTALL_ALERT_EMAIL?.trim() || 'contact@golfissa.com');
  const statsUrl = `${config.appUrl}/admin/stats`;

  const pushFn = deps?.push ?? pushToAdmins;
  const mailFn = deps?.mail ?? sendMail;

  const subject = `📲 Nouvelle installation · ${device} · ${locationFr} · ${time}`;
  const text = [
    'Nouvelle installation de l’application GolFissa',
    '',
    `Système : ${device}`,
    `Zone approximative : ${locationFr}`,
    `Heure (Europe/Madrid) : ${dateTime}`,
    `Version de l’app : ${version}`,
    '',
    `Statistiques : ${statsUrl}`,
    '',
    'Aucune donnée personnelle (localisation approximative déduite de la connexion uniquement).',
  ].join('\n');

  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0f1a24">
<h1 style="font-size:20px;margin:0 0 12px">📲 Nouvelle installation GolFissa</h1>
<table style="border-collapse:collapse;width:100%;font-size:15px;line-height:1.6">
  <tr><td style="color:#5b6670;padding:4px 12px 4px 0">Système</td><td><strong>${esc(device)}</strong></td></tr>
  <tr><td style="color:#5b6670;padding:4px 12px 4px 0">Zone approximative</td><td><strong>${esc(locationFr)}</strong></td></tr>
  <tr><td style="color:#5b6670;padding:4px 12px 4px 0">Heure (Europe/Madrid)</td><td><strong>${esc(dateTime)}</strong></td></tr>
  <tr><td style="color:#5b6670;padding:4px 12px 4px 0">Version de l’app</td><td><strong>${esc(version)}</strong></td></tr>
</table>
<p style="margin:20px 0 12px"><a href="${esc(statsUrl)}" style="display:inline-block;background:#1f5d4a;color:#fff;padding:11px 18px;border-radius:14px;text-decoration:none;font-weight:600">Voir les statistiques</a></p>
<p style="color:#5b6670;font-size:12px">Aucune donnée personnelle (localisation approximative déduite de la connexion uniquement).</p>
</div>`;

  const results = await Promise.allSettled([
    pushFn('admin_new_install', {
      device,
      location: locationFr,
      location_fr: locationFr,
      location_en: locationEn,
      location_es: locationEs,
      location_de: locationDe,
      location_nl: locationNl,
      time,
    }),
    mailFn(toEmail, subject, text, html, statsUrl),
  ]);

  for (const r of results) {
    if (r.status === 'rejected') {
      console.warn('[install-alert]', (r.reason as Error)?.message ?? r.reason);
    }
  }
  return { notified: true };
}
