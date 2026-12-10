/**
 * E-mails de notification : demande d'ami et invitation à une partie.
 * Ils complètent la cloche de l'app et les notifications iPhone, pour prévenir aussi ceux qui n'ont pas ouvert l'app.
 * Sans serveur d'envoi (EMAIL_SERVER), rien n'est envoyé ; une erreur d'envoi ne bloque jamais l'action.
 */
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { mailEnabled, sendMail } from '../auth/mailer.ts';
import { pushText } from './push.ts';

const EMAIL_TYPES = ['friend_request', 'outing_invite'] as const;
type EmailType = (typeof EMAIL_TYPES)[number];
type Lang = 'fr' | 'en' | 'es' | 'de' | 'nl';

const APP_STORE_URL = 'https://apps.apple.com/app/golfissa/id6829306363';

const T: Record<Lang, Record<EmailType, { subject: string; body: string }> & { button: string; app: string; footer: string }> = {
  fr: {
    friend_request: { subject: '{name} vous demande en ami sur GolFissa', body: 'Acceptez sa demande dans GolFissa (menu Amis) pour organiser vos parties ensemble.' },
    outing_invite: { subject: '{from} vous invite à jouer au golf', body: 'Répondez Partant, Peut-être ou Non dans GolFissa (menu Mes parties).' },
    button: 'Ouvrir GolFissa',
    app: 'Installer l’app iPhone',
    footer: 'Vous recevez cet e-mail car un ami vous a contacté sur GolFissa.',
  },
  en: {
    friend_request: { subject: '{name} wants to be your friend on GolFissa', body: 'Accept the request in GolFissa (Friends menu) to organise your rounds together.' },
    outing_invite: { subject: '{from} invites you to play golf', body: 'Answer Yes, Maybe or No in GolFissa (My rounds menu).' },
    button: 'Open GolFissa',
    app: 'Get the iPhone app',
    footer: 'You are receiving this email because a friend contacted you on GolFissa.',
  },
  es: {
    friend_request: { subject: '{name} quiere ser tu amigo en GolFissa', body: 'Acepta la solicitud en GolFissa (menú Amigos) para organizar vuestras partidas.' },
    outing_invite: { subject: '{from} te invita a jugar al golf', body: 'Responde Me apunto, Quizás o No en GolFissa (menú Mis partidas).' },
    button: 'Abrir GolFissa',
    app: 'Instalar la app para iPhone',
    footer: 'Recibes este correo porque un amigo te ha contactado en GolFissa.',
  },
  de: {
    friend_request: { subject: '{name} möchte mit Ihnen auf GolFissa befreundet sein', body: 'Nehmen Sie die Anfrage in GolFissa (Menü Freunde) an, um gemeinsam Runden zu planen.' },
    outing_invite: { subject: '{from} lädt Sie zu einer Golfrunde ein', body: 'Antworten Sie in GolFissa (Menü Meine Runden) mit Bin dabei, Vielleicht oder Nein.' },
    button: 'GolFissa öffnen',
    app: 'iPhone-App laden',
    footer: 'Sie erhalten diese E-Mail, weil ein Freund Sie über GolFissa kontaktiert hat.',
  },
  nl: {
    friend_request: { subject: '{name} wil vrienden worden op GolFissa', body: 'Accepteer het verzoek in GolFissa (menu Vrienden) om samen rondes te plannen.' },
    outing_invite: { subject: '{from} nodigt je uit om te golfen', body: 'Reageer met Ik doe mee, Misschien of Nee in GolFissa (menu Mijn rondes).' },
    button: 'GolFissa openen',
    app: 'iPhone-app downloaden',
    footer: 'Je ontvangt deze e-mail omdat een vriend contact met je heeft opgenomen op GolFissa.',
  },
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function notificationEmail(type: EmailType, lang: string, p: Record<string, unknown>) {
  const l: Lang = lang === 'en' || lang === 'es' || lang === 'de' || lang === 'nl' ? lang : 'fr';
  const t = T[l];
  const subject = t[type].subject.replace(/\{(\w+)\}/g, (_, k: string) => String(p[k] ?? '—'));
  // Phrase détaillée (golf, date) : la même que la notification iPhone
  const line = pushText(type, l, p);
  const url = config.appUrl;
  return {
    subject,
    text: `${line}\n\n${t[type].body}\n${url}\n${t.app} : ${APP_STORE_URL}\n\n${t.footer}`,
    html: `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0f1a24">
<div style="display:inline-block;background:#034835;border-radius:10px;padding:8px 14px;margin:0 0 14px"><img src="https://www.golfissa.com/logo-golfissa.png" alt="GolFissa" width="160" style="display:block;height:auto;border:0" /></div><p style="font-size:16px;font-weight:600">${esc(line)}</p><p>${esc(t[type].body)}</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#1f5d4a;color:#fff;padding:12px 20px;border-radius:14px;text-decoration:none;font-weight:600">${esc(t.button)}</a>
<a href="${APP_STORE_URL}" style="display:inline-block;margin-left:8px;background:#0f1a24;color:#fff;padding:12px 20px;border-radius:14px;text-decoration:none;font-weight:600"> ${esc(t.app)}</a></p>
<p style="color:#5b6670;font-size:13px">${esc(t.footer)}</p></div>`,
  };
}

/** Envoie l'e-mail correspondant à une notification, si ce type en prévoit un. Ne lève jamais d'erreur. */
export async function emailToUser(userId: string, type: string, payload: Record<string, unknown>) {
  if (!mailEnabled() || !(EMAIL_TYPES as readonly string[]).includes(type)) return;
  try {
    const u = await db.get<{ email: string | null; lang: string }>('SELECT email, lang FROM users WHERE id = ?', userId);
    if (!u?.email) return;
    const m = notificationEmail(type as EmailType, u.lang, payload);
    await sendMail(u.email, m.subject, m.text, m.html);
  } catch (e) {
    console.warn('[mail]', type, (e as Error).message);
  }
}
