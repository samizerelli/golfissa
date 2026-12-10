import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUDIT_BOT_USER_AGENT,
  AUDIT_BROWSER_USER_AGENT,
  auditSingleClubLink,
  detectParkedOrHijacked,
  extractClientRedirect,
  registrableDomain,
  renderAuditMarkdownReport,
  summarizeAuditResults,
  type ClubLinkTarget,
  type ProbeResponse,
} from '../lib/clubLinkAudit.ts';

const baseTarget = (overrides: Partial<ClubLinkTarget> = {}): ClubLinkTarget => ({
  id: 'osm-r12345',
  name: 'Test Golf Club',
  country: 'ES',
  website: 'https://www.testgolfclub.com/',
  curated: true,
  hasPrice: true,
  ...overrides,
});

const okDns = async () => {};

test('audit liens clubs : registrableDomain gère sous-domaines, www et TLD composés', () => {
  assert.equal(registrableDomain('https://www.laquintagolf.com/es/'), 'laquintagolf.com');
  assert.equal(registrableDomain('https://golf.marriott.com/course'), 'marriott.com');
  assert.equal(registrableDomain('https://www.st-andrews.co.uk/play'), 'st-andrews.co.uk');
  assert.equal(registrableDomain('https://bookings.royalsydney.com.au/'), 'royalsydney.com.au');
  assert.equal(registrableDomain('https://golfsim.co/'), 'golfsim.co');
});

test('audit liens clubs : détecte DNS mort, certificat SSL invalide et erreur 5xx', async () => {
  const dnsErr = Object.assign(new Error('getaddrinfo ENOTFOUND deadclub.example'), { code: 'ENOTFOUND' });
  const rDns = await auditSingleClubLink(baseTarget({ website: 'https://deadclub.example/' }), {
    resolveDns: async () => {
      throw dnsErr;
    },
  });
  assert.equal(rDns.verdict, 'dns_dead');

  const sslErr = Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' });
  const rSsl = await auditSingleClubLink(baseTarget({ website: 'https://expiredssl.example/' }), {
    resolveDns: okDns,
    probe: async () => {
      throw sslErr;
    },
  });
  assert.equal(rSsl.verdict, 'ssl_error');

  const r500 = await auditSingleClubLink(baseTarget(), {
    resolveDns: okDns,
    probe: async (url) => ({ status: 503, finalUrl: url, contentType: 'text/html', body: 'Service Unavailable' }),
  });
  assert.equal(r500.verdict, 'http_5xx');
  assert.equal(r500.httpStatus, 503);
});

test('audit liens clubs : page profonde en 404 vérifie aussi si la page d’accueil du club répond en 200', async () => {
  const probedUrls: string[] = [];
  const res = await auditSingleClubLink(
    baseTarget({ name: 'Dom Pedro Victoria', website: 'https://www.dompedrogolf.com/en/courses/victoria' }),
    {
      resolveDns: okDns,
      probe: async (url) => {
        probedUrls.push(url);
        if (url === 'https://www.dompedrogolf.com/') {
          return { status: 200, finalUrl: url, contentType: 'text/html', body: '<title>Dom Pedro Golf</title>' };
        }
        return { status: 404, finalUrl: url, contentType: 'text/html', body: '<title>Not Found</title>' };
      },
    },
  );
  assert.equal(res.verdict, 'http_404');
  assert.equal(res.httpStatus, 404);
  assert.equal(res.homepageUrl, 'https://www.dompedrogolf.com/');
  assert.equal(res.homepageStatus, 200);
  assert.match(res.reason, /page d’accueil OK/i);
  assert.ok(probedUrls.includes('https://www.dompedrogolf.com/'));
});

test('audit liens clubs : détecte redirection autre domaine, meta/JS redirect et cloaking navigateur (cas La Quinta)', async () => {
  // 1. Redirection HTTP directe vers un autre domaine
  const rRedirect = await auditSingleClubLink(baseTarget({ website: 'https://oldclub.com/' }), {
    resolveDns: okDns,
    probe: async () => ({
      status: 200,
      finalUrl: 'https://unrelated-other-domain.net/',
      contentType: 'text/html',
      body: '<title>Other Site</title>',
    }),
  });
  assert.equal(rRedirect.verdict, 'cross_domain_redirect');
  assert.equal(rRedirect.cloaked, false);

  // 2. Redirection vers un sous-domaine du même club = OK (pas de faux positif)
  const rSameDomain = await auditSingleClubLink(baseTarget({ website: 'https://testgolfclub.com/' }), {
    resolveDns: okDns,
    probe: async () => ({
      status: 200,
      finalUrl: 'https://golf.testgolfclub.com/en/',
      contentType: 'text/html',
      body: '<title>Test Golf Club</title>',
    }),
  });
  assert.equal(rSameDomain.verdict, 'ok');

  // 3. Cloaking : réponse 200 normale au robot GolFissa/1.0 mais redirection vers golfsim.co pour un navigateur
  const rCloaked = await auditSingleClubLink(
    baseTarget({ name: 'La Quinta Golf', website: 'https://www.laquintagolf.com/' }),
    {
      resolveDns: okDns,
      probe: async (url, ua): Promise<ProbeResponse> => {
        if (ua === AUDIT_BOT_USER_AGENT) {
          return { status: 200, finalUrl: url, contentType: 'text/html', body: '<title>La Quinta Golf</title>' };
        }
        assert.equal(ua, AUDIT_BROWSER_USER_AGENT);
        return {
          status: 200,
          finalUrl: 'https://golfsim.co/promo',
          contentType: 'text/html',
          body: '<title>GolfSim</title>',
        };
      },
    },
  );
  assert.equal(rCloaked.verdict, 'cross_domain_redirect');
  assert.equal(rCloaked.cloaked, true);
  assert.equal(rCloaked.finalUrl, 'https://golfsim.co/promo');
  assert.match(rCloaked.reason, /Cloaking/i);

  // 4. Meta refresh & JS redirect
  assert.equal(
    extractClientRedirect('<meta http-equiv="refresh" content="0;url=https://golfsim.co/go">', 'https://laquintagolf.com/'),
    'https://golfsim.co/go',
  );
  assert.equal(
    extractClientRedirect('<script>window.location.href = "https://hijack.example/x";</script>', 'https://club.example/'),
    'https://hijack.example/x',
  );
});

test('audit liens clubs : détecte domaines à vendre / parqués / casino tout en respectant la liste blanche et les WAF', async () => {
  // Domaine à vendre
  const rSale = await auditSingleClubLink(baseTarget({ website: 'https://forsalegolf.example/' }), {
    resolveDns: okDns,
    probe: async (url) => ({
      status: 200,
      finalUrl: url,
      contentType: 'text/html',
      body: '<title>forsalegolf.example - This domain is for sale | HugeDomains</title>',
    }),
  });
  assert.equal(rSale.verdict, 'parked_or_hijacked');

  // Rachat casino / paris
  const hijacked = detectParkedOrHijacked(
    'https://oldclub.example/',
    '<title>Slot Gacor Maxwin Casino Online</title><body>Best betting casino slots</body>',
  );
  assert.equal(hijacked.flagged, true);

  // Vrai complexe golf + casino sur liste blanche = jamais signalé
  const whitelisted = detectParkedOrHijacked(
    'https://www.steugene.ca/',
    '<title>St. Eugene Golf Resort & Casino</title><body>Championship golf and casino resort</body>',
  );
  assert.equal(whitelisted.flagged, false);

  // WAF bloquant GolFissa/1.0 en 403 mais navigateur propre sur le même domaine = OK
  const rWaf = await auditSingleClubLink(baseTarget(), {
    resolveDns: okDns,
    probe: async (url, ua) =>
      ua === AUDIT_BOT_USER_AGENT
        ? { status: 403, finalUrl: url, contentType: 'text/html', body: 'Cloudflare challenge' }
        : { status: 200, finalUrl: url, contentType: 'text/html', body: '<title>Test Golf Club</title>' },
  });
  assert.equal(rWaf.verdict, 'ok');
});

test('audit liens clubs : génère un rapport Markdown lisible en lecture seule pour Claude', () => {
  const report = summarizeAuditResults(
    [
      {
        id: 'osm-1',
        name: 'OK Club',
        country: 'ES',
        curated: true,
        hasPrice: true,
        url: 'https://ok.example/',
        verdict: 'ok',
        httpStatus: 200,
        finalUrl: 'https://ok.example/',
        cloaked: false,
        homepageUrl: null,
        homepageStatus: null,
        reason: 'HTTP 200',
        title: 'OK Club',
      },
      {
        id: 'osm-2',
        name: 'La Quinta Golf',
        country: 'ES',
        curated: true,
        hasPrice: true,
        url: 'https://www.laquintagolf.com/',
        verdict: 'cross_domain_redirect',
        httpStatus: 200,
        finalUrl: 'https://golfsim.co/',
        cloaked: true,
        homepageUrl: null,
        homepageStatus: null,
        reason: 'Cloaking navigateur ≠ robot : Redirection vers un autre domaine (laquintagolf.com → golfsim.co)',
        title: 'GolfSim',
      },
    ],
    { scope: 'curated', generatedAt: '2026-12-10T20:00:00.000Z', durationSec: 12 },
  );

  assert.equal(report.checkedCount, 2);
  assert.equal(report.okCount, 1);
  assert.equal(report.issueCount, 1);
  assert.equal(report.countsByKind.cross_domain_redirect, 1);

  const md = renderAuditMarkdownReport(report);
  assert.match(md, /strictement en lecture seule pour Claude/i);
  assert.match(md, /La Quinta Golf/);
  assert.match(md, /\[CLOAKING\]/);
  assert.match(md, /golfsim\.co/);
});
