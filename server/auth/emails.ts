/** Textes des e-mails (FR / EN / ES / DE / IT / PT / NL). */
const T: Record<string, { subject: string; intro: string; button: string; ignore: string }> = {
  fr: { subject: 'Votre lien de connexion GolFissa', intro: 'Cliquez sur le bouton pour vous connecter (lien valable 30 minutes) :', button: 'Se connecter', ignore: 'Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail.' },
  en: { subject: 'Your GolFissa sign-in link', intro: 'Click the button to sign in (link valid for 30 minutes):', button: 'Sign in', ignore: 'If you did not request this, you can ignore this email.' },
  es: { subject: 'Tu enlace de acceso a GolFissa', intro: 'Haz clic en el botón para iniciar sesión (enlace válido 30 minutos):', button: 'Iniciar sesión', ignore: 'Si no lo has solicitado, ignora este correo.' },
  de: { subject: 'Ihr GolFissa-Anmeldelink', intro: 'Klicken Sie auf die Schaltfläche, um sich anzumelden (30 Minuten gültig):', button: 'Anmelden', ignore: 'Wenn Sie dies nicht angefordert haben, ignorieren Sie diese E-Mail.' },
  it: { subject: 'Il tuo link di accesso a GolFissa', intro: 'Fai clic sul pulsante per accedere (link valido 30 minuti):', button: 'Accedi', ignore: 'Se non hai richiesto questo accesso, ignora questa e-mail.' },
  pt: { subject: 'O seu link de acesso ao GolFissa', intro: 'Clique no botão para entrar (link válido por 30 minutos):', button: 'Entrar', ignore: 'Se não fez este pedido, ignore este e-mail.' },
  nl: { subject: 'Je inloglink voor GolFissa', intro: 'Klik op de knop om in te loggen (link 30 minuten geldig):', button: 'Inloggen', ignore: 'Heb je dit niet aangevraagd? Negeer dan deze e-mail.' },
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const V: Record<string, { subject: string; hello: string; intro: string; button: string; ignore: string }> = {
  fr: { subject: 'Confirmez votre adresse e-mail GolFissa', hello: 'Bonjour {name},', intro: 'Bienvenue sur GolFissa ! Confirmez votre adresse e-mail pour sécuriser votre compte (lien valable 48 heures) :', button: 'Confirmer mon e-mail', ignore: 'Si vous n’avez pas créé de compte GolFissa, ignorez cet e-mail.' },
  en: { subject: 'Confirm your GolFissa email address', hello: 'Hi {name},', intro: 'Welcome to GolFissa! Please confirm your email address to secure your account (link valid for 48 hours):', button: 'Confirm my email', ignore: 'If you did not create a GolFissa account, you can ignore this email.' },
  es: { subject: 'Confirma tu dirección de correo de GolFissa', hello: 'Hola {name}:', intro: '¡Bienvenido a GolFissa! Confirma tu dirección de correo para proteger tu cuenta (enlace válido 48 horas):', button: 'Confirmar mi correo', ignore: 'Si no has creado una cuenta de GolFissa, ignora este correo.' },
  de: { subject: 'Bestätigen Sie Ihre GolFissa-E-Mail-Adresse', hello: 'Hallo {name},', intro: 'Willkommen bei GolFissa! Bitte bestätigen Sie Ihre E-Mail-Adresse, um Ihr Konto zu schützen (Link 48 Stunden gültig):', button: 'Meine E-Mail bestätigen', ignore: 'Wenn Sie kein GolFissa-Konto erstellt haben, ignorieren Sie diese E-Mail.' },
  nl: { subject: 'Bevestig je e-mailadres voor GolFissa', hello: 'Hallo {name},', intro: 'Welkom bij GolFissa! Bevestig je e-mailadres om je account te beveiligen (link 48 uur geldig):', button: 'Mijn e-mail bevestigen', ignore: 'Heb je geen GolFissa-account aangemaakt? Negeer dan deze e-mail.' },
};

export function verifyEmailMessage(lang: string, name: string, url: string) {
  const t = V[lang] ?? V.fr;
  const hello = t.hello.replace('{name}', name);
  return {
    subject: t.subject,
    text: `${hello}\n\n${t.intro}\n${url}\n\n${t.ignore}`,
    html: `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0f1a24">
<div style="display:inline-block;background:#034835;border-radius:10px;padding:8px 14px;margin:0 0 14px"><img src="https://www.golfissa.com/logo-golfissa.png" alt="GolFissa" width="160" style="display:block;height:auto;border:0" /></div><p>${esc(hello)}</p><p>${esc(t.intro)}</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#1f5d4a;color:#fff;padding:12px 20px;border-radius:14px;text-decoration:none;font-weight:600">${esc(t.button)}</a></p>
<p style="color:#5b6670;font-size:13px">${esc(t.ignore)}</p></div>`,
  };
}

export function magicLinkEmail(lang: string, url: string) {
  const t = T[lang] ?? T.fr;
  return {
    subject: t.subject,
    text: `${t.intro}\n${url}\n\n${t.ignore}`,
    html: `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0f1a24">
<div style="display:inline-block;background:#034835;border-radius:10px;padding:8px 14px;margin:0 0 14px"><img src="https://www.golfissa.com/logo-golfissa.png" alt="GolFissa" width="160" style="display:block;height:auto;border:0" /></div><p>${esc(t.intro)}</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#1f5d4a;color:#fff;padding:12px 20px;border-radius:14px;text-decoration:none;font-weight:600">${esc(t.button)}</a></p>
<p style="color:#5b6670;font-size:13px">${esc(t.ignore)}</p></div>`,
  };
}
