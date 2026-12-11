/**
 * Migrations Postgres numérotées (Netlify Database en ligne, PGlite en local).
 * Ne jamais modifier une migration déjà déployée : en ajouter une nouvelle.
 */
export const migrations: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: 'golfs, tarifs, avis, cache',
    sql: `
CREATE TABLE golfs (
  id TEXT PRIMARY KEY,
  name TEXT,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  is_demo INTEGER NOT NULL DEFAULT 0,
  holes INTEGER,
  par INTEGER,
  phone TEXT,
  email TEXT,
  website TEXT,
  booking_url TEXT,
  pricing_url TEXT,
  address TEXT,
  opening_hours TEXT,
  description TEXT NOT NULL DEFAULT '{}',
  photos TEXT NOT NULL DEFAULT '[]',
  courses TEXT NOT NULL DEFAULT '[]',
  services TEXT NOT NULL DEFAULT '{}',
  price_reliability TEXT NOT NULL DEFAULT 'unknown',
  price_updated_at TEXT,
  high_season_months TEXT NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX golfs_manual_geo ON golfs (lat, lon) WHERE id NOT LIKE 'osm-%';

CREATE TABLE prices (
  id SERIAL PRIMARY KEY,
  golf_id TEXT NOT NULL REFERENCES golfs(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  season TEXT NOT NULL DEFAULT 'all',
  day_type TEXT NOT NULL DEFAULT 'all',
  amount DOUBLE PRECISION NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  note TEXT
);
CREATE INDEX prices_golf ON prices(golf_id);

CREATE TABLE reviews (
  id SERIAL PRIMARY KEY,
  golf_id TEXT NOT NULL,
  author TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX reviews_golf ON reviews(golf_id);

CREATE TABLE api_cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);
`,
  },
  {
    id: 2,
    name: 'comptes utilisateurs (Auth.js)',
    sql: `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  email_verified TIMESTAMPTZ,
  name TEXT,
  image TEXT,
  password_hash TEXT,
  handicap_index DOUBLE PRECISION,
  lang TEXT NOT NULL DEFAULT 'fr',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  session_version INTEGER NOT NULL DEFAULT 0,
  terms_accepted_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE accounts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_account_id TEXT NOT NULL,
  refresh_token TEXT, access_token TEXT, expires_at BIGINT, token_type TEXT, scope TEXT, id_token TEXT, session_state TEXT,
  PRIMARY KEY (provider, provider_account_id)
);
CREATE INDEX accounts_user ON accounts(user_id);
CREATE TABLE verification_tokens (
  identifier TEXT NOT NULL,
  token TEXT NOT NULL,
  expires TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (identifier, token)
);
-- E-mails capturés en développement (sans serveur SMTP)
CREATE TABLE dev_outbox (
  id SERIAL PRIMARY KEY,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  text TEXT NOT NULL,
  url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    id: 3,
    name: 'amis, invitations à jouer, notifications',
    sql: `
CREATE TABLE friendships (
  user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted')),
  requested_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX friendships_b ON friendships(user_b);

CREATE TABLE outings (
  id TEXT PRIMARY KEY,
  organizer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  golf_id TEXT NOT NULL,
  golf_name TEXT NOT NULL,
  golf_lat DOUBLE PRECISION,
  golf_lon DOUBLE PRECISION,
  date TEXT NOT NULL,
  time_from TEXT NOT NULL,
  time_to TEXT NOT NULL,
  holes INTEGER,
  players INTEGER NOT NULL,
  message TEXT,
  share_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX outings_organizer ON outings(organizer_id, date);

CREATE TABLE outing_guests (
  id TEXT PRIMARY KEY,
  outing_id TEXT NOT NULL REFERENCES outings(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  guest_name TEXT,
  guest_token TEXT UNIQUE,
  response TEXT NOT NULL DEFAULT 'pending' CHECK (response IN ('pending','yes','maybe','no')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (outing_id, user_id)
);
CREATE INDEX outing_guests_user ON outing_guests(user_id);

CREATE TABLE notifications (
  id SERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications(user_id, id);
`,
  },
  {
    id: 4,
    name: 'propositions extraites des sites officiels des golfs',
    sql: `
CREATE TABLE site_extractions (
  id SERIAL PRIMARY KEY,
  golf_id TEXT NOT NULL,
  golf_name TEXT,
  site TEXT NOT NULL,
  data TEXT NOT NULL,
  price_count INTEGER NOT NULL DEFAULT 0,
  suggested_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX site_extractions_golf ON site_extractions(golf_id, created_at);
CREATE INDEX site_extractions_status ON site_extractions(status);
`,
  },
  {
    id: 5,
    name: 'tarifs par tranche horaire (twilight, early bird) : heure de début et de fin',
    sql: `
ALTER TABLE prices ADD COLUMN from_time TEXT;
ALTER TABLE prices ADD COLUMN to_time TEXT;
`,
  },
  {
    id: 6,
    name: 'tarifs par période de dates (saisons datées : JJ/MM au JJ/MM)',
    sql: `
ALTER TABLE prices ADD COLUMN IF NOT EXISTS from_date TEXT;
ALTER TABLE prices ADD COLUMN IF NOT EXISTS to_date TEXT;
`,
  },
  {
    id: 7,
    name: 'offres des plateformes de réservation (comparatif des green fees)',
    sql: `
ALTER TABLE golfs ADD COLUMN IF NOT EXISTS offers TEXT NOT NULL DEFAULT '[]';
`,
  },
  {
    id: 8,
    name: 'notifications push (appareils iOS) et rappel la veille des parties',
    sql: `
CREATE TABLE IF NOT EXISTS push_devices (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL DEFAULT 'ios',
  lang TEXT NOT NULL DEFAULT 'fr',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_devices_user ON push_devices(user_id);
ALTER TABLE outings ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ;
`,
  },
  {
    id: 9,
    name: 'modération : signalements, blocages entre joueurs, avis masqués',
    sql: `
CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('review','user','outing')),
  target_id TEXT NOT NULL,
  reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reporter_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS reports_status ON reports(status, created_at);
CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX IF NOT EXISTS user_blocks_blocked ON user_blocks(blocked_id);
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;
`,
  },
  {
    id: 10,
    name: 'messages du formulaire « Aide et contact »',
    sql: `
CREATE TABLE IF NOT EXISTS contact_messages (
  id SERIAL PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  topic TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  handled_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS contact_messages_open ON contact_messages(handled_at, created_at);
`,
  },
  {
    id: 11,
    name: 'notes web des parcours et e-mail de notation post-partie (+5h)',
    sql: `
ALTER TABLE golfs ADD COLUMN IF NOT EXISTS web_rating DOUBLE PRECISION;
ALTER TABLE golfs ADD COLUMN IF NOT EXISTS web_rating_source TEXT;
ALTER TABLE outings ADD COLUMN IF NOT EXISTS rated_email_at TIMESTAMPTZ;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS outing_id TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS user_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS reviews_outing_user ON reviews (outing_id, user_id) WHERE outing_id IS NOT NULL AND user_id IS NOT NULL;
`,
  },
  {
    id: 12,
    name: 'traçabilité des réservations (tentatives, confirmations, statistiques)',
    sql: `
CREATE TABLE IF NOT EXISTS booking_events (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  session_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web' CHECK (platform IN ('web','ios')),
  golf_id TEXT NOT NULL,
  golf_name TEXT NOT NULL,
  channel TEXT NOT NULL,
  play_date TEXT,
  time_from TEXT,
  players INTEGER,
  estimated_price DOUBLE PRECISION,
  currency TEXT,
  status TEXT NOT NULL DEFAULT 'attempted' CHECK (status IN ('attempted','confirmed','not_booked')),
  outing_id TEXT REFERENCES outings(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS booking_events_created ON booking_events(created_at DESC);
CREATE INDEX IF NOT EXISTS booking_events_status ON booking_events(status, created_at DESC);
CREATE INDEX IF NOT EXISTS booking_events_user ON booking_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS booking_events_golf ON booking_events(golf_id, created_at DESC);
`,
  },
  {
    id: 13,
    name: 'analytique propriétaire (installations, sessions, clics, régions du monde)',
    sql: `
CREATE TABLE IF NOT EXISTS analytics_installs (
  install_id TEXT PRIMARY KEY,
  platform TEXT NOT NULL DEFAULT 'web' CHECK (platform IN ('web','ios')),
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  lang TEXT,
  country TEXT,
  region TEXT,
  city TEXT,
  app_version TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  session_count INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS analytics_installs_platform ON analytics_installs(platform, first_seen_at DESC);
CREATE INDEX IF NOT EXISTS analytics_installs_last ON analytics_installs(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS analytics_installs_country ON analytics_installs(country) WHERE country IS NOT NULL;

CREATE TABLE IF NOT EXISTS analytics_events (
  id BIGSERIAL PRIMARY KEY,
  event_type TEXT NOT NULL,
  install_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  platform TEXT NOT NULL DEFAULT 'web' CHECK (platform IN ('web','ios')),
  path TEXT,
  golf_id TEXT,
  golf_name TEXT,
  country TEXT,
  region TEXT,
  city TEXT,
  search_label TEXT,
  search_lat DOUBLE PRECISION,
  search_lon DOUBLE PRECISION,
  radius_km INTEGER,
  meta JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS analytics_events_created ON analytics_events(created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_type ON analytics_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_golf ON analytics_events(golf_id, created_at DESC) WHERE golf_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS analytics_events_country ON analytics_events(country, created_at DESC) WHERE country IS NOT NULL;
CREATE INDEX IF NOT EXISTS analytics_events_install ON analytics_events(install_id, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_platform ON analytics_events(platform, created_at DESC);
`,
  },
  {
    id: 14,
    name: 'mesure d’audience anonyme : suppression du lien avec les comptes et des coordonnées de recherche',
    sql: `
UPDATE analytics_installs SET user_id = NULL WHERE user_id IS NOT NULL;
UPDATE analytics_events SET user_id = NULL, search_lat = NULL, search_lon = NULL WHERE user_id IS NOT NULL OR search_lat IS NOT NULL OR search_lon IS NOT NULL;
`,
  },
  {
    id: 15,
    name: 'accès des golfs : club privé réservé aux membres (source : site officiel)',
    sql: `
ALTER TABLE golfs ADD COLUMN IF NOT EXISTS access TEXT;
ALTER TABLE golfs ADD COLUMN IF NOT EXISTS access_source TEXT;
`,
  },
  {
    id: 16,
    name: 'confirmation de l’adresse e-mail à l’inscription (jeton à usage unique, empreinte seulement)',
    sql: `
CREATE TABLE IF NOT EXISTS email_verifications (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS email_verifications_user ON email_verifications(user_id);
`,
  },
  {
    id: 17,
    name: 'favoris synchronisés avec le compte (app + site) ; removed_at garde la trace d’un retrait pour la fusion',
    sql: `
CREATE TABLE IF NOT EXISTS user_favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  golf_id TEXT NOT NULL,
  name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  holes INTEGER,
  photo TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT false,
  added_at TIMESTAMPTZ NOT NULL,
  removed_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, golf_id)
);
`,
  },
  {
    id: 18,
    name: 'invitations d’amis par e-mail à des non-membres (empreinte de l’e-mail seulement) : prévenir l’invitant à l’inscription',
    sql: `
CREATE TABLE IF NOT EXISTS friend_invites (
  email_hash TEXT NOT NULL,
  inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (email_hash, inviter_id)
);
`,
  },
  {
    id: 19,
    name: 'lien d’invitation personnel (golfissa.com/rejoindre/<code>) : le nouveau membre devient ami de l’invitant',
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_invite_code ON users(invite_code) WHERE invite_code IS NOT NULL;
`,
  },
  {
    id: 20,
    name: 'prix payés partagés par les golfeurs (datés, anonymes et modérés par bornes + médiane)',
    sql: `
CREATE TABLE IF NOT EXISTS golf_paid_prices (
  id SERIAL PRIMARY KEY,
  golf_id TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL,
  currency TEXT NOT NULL,
  holes INTEGER NOT NULL CHECK (holes IN (9, 18)),
  played_on TEXT NOT NULL,
  reporter_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS golf_paid_prices_golf ON golf_paid_prices(golf_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS golf_paid_prices_dedupe ON golf_paid_prices(golf_id, played_on, reporter_hash);
`,
  },
  {
    id: 21,
    name: 'espace gratuit Clubs : jetons magiques à usage unique vérifiés sur le domaine officiel du club',
    sql: `
CREATE TABLE IF NOT EXISTS club_claim_tokens (
  token_hash TEXT PRIMARY KEY,
  golf_id TEXT NOT NULL,
  email TEXT NOT NULL,
  domain TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS club_claim_tokens_golf ON club_claim_tokens(golf_id, created_at DESC);
`,
  },
  {
    id: 22,
    name: 'répertoire mondial des parcours de golf (198 pays, index géo et recherche par nom)',
    sql: `
CREATE TABLE IF NOT EXISTS world_golfs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  country TEXT,
  holes INTEGER,
  par INTEGER,
  phone TEXT,
  email TEXT,
  website TEXT,
  address TEXT,
  opening_hours TEXT,
  photo TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS world_golfs_geo ON world_golfs (lat, lon);
CREATE INDEX IF NOT EXISTS world_golfs_country ON world_golfs (country) WHERE country IS NOT NULL;
CREATE INDEX IF NOT EXISTS world_golfs_name_lower ON world_golfs (LOWER(name));
CREATE INDEX IF NOT EXISTS golfs_geo_all ON golfs (lat, lon) WHERE lat IS NOT NULL AND lon IS NOT NULL;
`,
  },
  {
    id: 23,
    name: 'répertoire mondial enrichi : moteurs de réservation temps réel et grilles tarifaires officielles',
    sql: `
ALTER TABLE world_golfs ADD COLUMN IF NOT EXISTS booking_url TEXT;
ALTER TABLE world_golfs ADD COLUMN IF NOT EXISTS pricing_url TEXT;
ALTER TABLE world_golfs ADD COLUMN IF NOT EXISTS price_updated_at TEXT;
ALTER TABLE world_golfs ADD COLUMN IF NOT EXISTS prices TEXT NOT NULL DEFAULT '[]';
CREATE INDEX IF NOT EXISTS world_golfs_booking ON world_golfs (booking_url) WHERE booking_url IS NOT NULL;
`,
  },
  {
    id: 24,
    name: 'limitation de débit persistante en base (empreinte SHA-256 uniquement, aucune IP ni e-mail en clair)',
    sql: `
CREATE TABLE IF NOT EXISTS rate_limits (
  k TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  reset_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limits_reset ON rate_limits (reset_at);
`,
  },
  {
    id: 25,
    name: 'support Android : plateforme bookings/analytics étendue à android + tickets OAuth Google mobile',
    sql: `
ALTER TABLE booking_events DROP CONSTRAINT IF EXISTS booking_events_platform_check;
ALTER TABLE booking_events ADD CONSTRAINT booking_events_platform_check CHECK (platform IN ('web','ios','android'));
ALTER TABLE analytics_installs DROP CONSTRAINT IF EXISTS analytics_installs_platform_check;
ALTER TABLE analytics_installs ADD CONSTRAINT analytics_installs_platform_check CHECK (platform IN ('web','ios','android'));
ALTER TABLE analytics_events DROP CONSTRAINT IF EXISTS analytics_events_platform_check;
ALTER TABLE analytics_events ADD CONSTRAINT analytics_events_platform_check CHECK (platform IN ('web','ios','android'));
CREATE TABLE IF NOT EXISTS mobile_oauth_tickets (
  ticket_id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'google',
  lang TEXT NOT NULL DEFAULT 'fr',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','consumed')),
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mobile_oauth_tickets_expires ON mobile_oauth_tickets (expires_at);
`,
  },
  {
    id: 26,
    name: 'appareils du propriétaire exclus des statistiques (identifiant anonyme d’installation, rétroactif)',
    sql: `
CREATE TABLE IF NOT EXISTS analytics_excluded_devices (
  install_id TEXT PRIMARY KEY,
  booking_session_id TEXT,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    id: 27,
    name: 'nom local (japonais, coréen, chinois…) conservé pour la recherche dans le répertoire mondial',
    sql: `
ALTER TABLE world_golfs ADD COLUMN IF NOT EXISTS local_name TEXT;
CREATE INDEX IF NOT EXISTS world_golfs_local_name_lower ON world_golfs (LOWER(local_name)) WHERE local_name IS NOT NULL;
`,
  },
  {
    id: 28,
    name: 'nettoyage rétroactif des visites robotiques post-déploiement (Ashburn US, / seul, ≤ 30 s)',
    sql: `
WITH bot_installs AS (
  SELECT i.install_id
  FROM analytics_installs i
  WHERE i.platform = 'web'
    AND i.country = 'US'
    AND LOWER(COALESCE(i.city, '')) = 'ashburn'
    AND i.session_count <= 1
    AND NOT EXISTS (
      SELECT 1 FROM analytics_events e
      WHERE e.install_id = i.install_id
        AND (e.event_type NOT IN ('session_start', 'page_view') OR (e.path IS NOT NULL AND e.path <> '/'))
    )
    AND COALESCE(
      (SELECT EXTRACT(EPOCH FROM (MAX(e.created_at) - MIN(e.created_at))) FROM analytics_events e WHERE e.install_id = i.install_id),
      0
    ) <= 30
    AND (SELECT COUNT(*) FROM analytics_events e WHERE e.install_id = i.install_id) <= 4
),
del_ev AS (
  DELETE FROM analytics_events WHERE install_id IN (SELECT install_id FROM bot_installs)
)
DELETE FROM analytics_installs WHERE install_id IN (SELECT install_id FROM bot_installs);
`,
  },
  {
    id: 29,
    name: 'P1 Kayak/Skyscanner : mesure d’audience enrichie (connecté oui/non, acquisition UTM/domaine) + table outbound_clicks côté serveur',
    sql: `
ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS is_authenticated BOOLEAN;
ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS utm_source TEXT;
ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS utm_medium TEXT;
ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS utm_campaign TEXT;
ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS utm_content TEXT;
ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS utm_term TEXT;
ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS referrer_domain TEXT;
ALTER TABLE analytics_installs ADD COLUMN IF NOT EXISTS utm_source TEXT;
ALTER TABLE analytics_installs ADD COLUMN IF NOT EXISTS utm_medium TEXT;
ALTER TABLE analytics_installs ADD COLUMN IF NOT EXISTS utm_campaign TEXT;
ALTER TABLE analytics_installs ADD COLUMN IF NOT EXISTS referrer_domain TEXT;
CREATE INDEX IF NOT EXISTS analytics_events_auth ON analytics_events (is_authenticated, created_at DESC) WHERE is_authenticated IS NOT NULL;
CREATE INDEX IF NOT EXISTS analytics_events_utm ON analytics_events (utm_source, created_at DESC) WHERE utm_source IS NOT NULL;
CREATE INDEX IF NOT EXISTS analytics_events_ref ON analytics_events (referrer_domain, created_at DESC) WHERE referrer_domain IS NOT NULL;
CREATE TABLE IF NOT EXISTS outbound_clicks (
  id TEXT PRIMARY KEY,
  golf_id TEXT NOT NULL,
  golf_name TEXT,
  partner TEXT NOT NULL,
  channel TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web' CHECK (platform IN ('web','ios','android')),
  session_id TEXT,
  install_id TEXT,
  is_authenticated BOOLEAN,
  country TEXT,
  region TEXT,
  city TEXT,
  displayed_price DOUBLE PRECISION,
  currency TEXT,
  target_host TEXT,
  target_url TEXT,
  qualified BOOLEAN NOT NULL DEFAULT true,
  disqualify_reason TEXT CHECK (disqualify_reason IS NULL OR disqualify_reason IN ('bot','owner','duplicate_30m','rate_burst')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbound_clicks_created ON outbound_clicks (created_at DESC);
CREATE INDEX IF NOT EXISTS outbound_clicks_golf ON outbound_clicks (golf_id, created_at DESC);
CREATE INDEX IF NOT EXISTS outbound_clicks_partner ON outbound_clicks (partner, created_at DESC);
CREATE INDEX IF NOT EXISTS outbound_clicks_dedup ON outbound_clicks (session_id, golf_id, partner, created_at DESC) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS outbound_clicks_qualified ON outbound_clicks (qualified, created_at DESC);
`,
  },
  {
    id: 30,
    name: 'MCP Google Tasks (liste GolFissa uniquement) : sauvegardes persistantes et journal d’audit des modifications',
    sql: `
CREATE TABLE IF NOT EXISTS google_tasks_backups (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL,
  list_title TEXT NOT NULL,
  task_count INTEGER NOT NULL DEFAULT 0,
  open_count INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  created_by TEXT NOT NULL DEFAULT 'mcp',
  payload_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS google_tasks_backups_created ON google_tasks_backups (created_at DESC);
CREATE TABLE IF NOT EXISTS google_tasks_audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  list_id TEXT NOT NULL,
  task_id TEXT,
  backup_id TEXT,
  before_json TEXT,
  after_json TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS google_tasks_audit_created ON google_tasks_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS google_tasks_audit_task ON google_tasks_audit_log (task_id, created_at DESC) WHERE task_id IS NOT NULL;
`,
  },
  {
    id: 31,
    name: 'clics sortants « B protégé » : empreinte HMAC-SHA256 avec sel journalier éphémère, suppression définitive de session_id/install_id bruts',
    sql: `
CREATE TABLE IF NOT EXISTS outbound_daily_salts (
  day TEXT PRIMARY KEY,
  salt TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE outbound_clicks ADD COLUMN IF NOT EXISTS visitor_hash TEXT;
CREATE INDEX IF NOT EXISTS outbound_clicks_visitor_dedup ON outbound_clicks (visitor_hash, golf_id, partner, created_at DESC) WHERE visitor_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS outbound_clicks_visitor_created ON outbound_clicks (visitor_hash, created_at DESC) WHERE visitor_hash IS NOT NULL;
DROP INDEX IF EXISTS outbound_clicks_dedup;
ALTER TABLE outbound_clicks DROP COLUMN IF EXISTS session_id;
ALTER TABLE outbound_clicks DROP COLUMN IF EXISTS install_id;
`,
  },
  {
    id: 32,
    name: 'KPI hebdomadaire « prix fiables » (part 🟢 en direct + ⚪ tarif officiel du club par zone)',
    sql: `
CREATE TABLE IF NOT EXISTS price_reliability_weekly (
  week_start TEXT NOT NULL,
  zone TEXT NOT NULL,
  total_golfs INTEGER NOT NULL,
  public_golfs INTEGER NOT NULL,
  members_only INTEGER NOT NULL,
  curated_public INTEGER NOT NULL,
  curated_reliable INTEGER NOT NULL,
  live_count INTEGER NOT NULL,
  live_golfmanager INTEGER NOT NULL,
  official_count INTEGER NOT NULL,
  indicative_count INTEGER NOT NULL,
  none_count INTEGER NOT NULL,
  reliable_count INTEGER NOT NULL,
  reliable_pct_priced DOUBLE PRECISION NOT NULL,
  reliable_pct_public DOUBLE PRECISION NOT NULL,
  reliable_pct_curated DOUBLE PRECISION NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (week_start, zone)
);
CREATE INDEX IF NOT EXISTS price_reliability_weekly_zone ON price_reliability_weekly (zone, week_start DESC);
`,
  },
  {
    id: 33,
    name: 'historique horodaté de l’entonnoir golfs et tarifs (onglet Admin Évolution)',
    sql: `
CREATE TABLE IF NOT EXISTS funnel_snapshots (
  captured_at TIMESTAMPTZ NOT NULL,
  hour_bucket TEXT NOT NULL,
  region TEXT NOT NULL,
  known_golfs INTEGER NOT NULL,
  contactable INTEGER NOT NULL,
  bookable_or_priced INTEGER NOT NULL,
  with_price INTEGER NOT NULL,
  booking_link INTEGER NOT NULL,
  live INTEGER NOT NULL,
  reliable_count INTEGER,
  reliable_priced INTEGER,
  reliable_pct DOUBLE PRECISION,
  source TEXT NOT NULL DEFAULT 'auto',
  PRIMARY KEY (hour_bucket, region)
);
CREATE INDEX IF NOT EXISTS funnel_snapshots_region_time ON funnel_snapshots (region, captured_at ASC);
`,
  },
];

interface MigDriver {
  withClient<T>(fn: (q: (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>) => Promise<T>): Promise<T>;
}

/** Applique les migrations manquantes, sous verrou consultatif (plusieurs fonctions peuvent démarrer en même temps). */
/**
 * Applique les migrations manquantes. Plusieurs instances peuvent démarrer en même temps (fonctions Netlify) :
 * chaque migration se fait dans une transaction protégée par un verrou de transaction (compatible avec les
 * pools de connexions en mode transaction), avec une nouvelle vérification une fois le verrou obtenu.
 */
export async function runMigrations(d: MigDriver) {
  await d.withClient(async (q) => {
    await q('CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())', []);
    const done = new Set((await q('SELECT id FROM schema_migrations', [])).rows.map((r) => Number(r.id)));
    for (const m of migrations) {
      if (done.has(m.id)) continue;
      await q('BEGIN', []);
      try {
        await q('SELECT pg_advisory_xact_lock(727401)', []);
        // Une autre instance l'a peut-être appliquée pendant l'attente du verrou
        const already = (await q('SELECT 1 FROM schema_migrations WHERE id = $1', [m.id])).rows.length > 0;
        if (!already) {
          for (const stmt of m.sql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?)+$/.test(s))) await q(stmt, []);
          await q('INSERT INTO schema_migrations (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [m.id, m.name]);
        }
        await q('COMMIT', []);
        if (!already) console.log(`🗄️  Migration ${m.id} appliquée : ${m.name}`);
      } catch (e) {
        await q('ROLLBACK', []);
        throw new Error(`Migration ${m.id} échouée : ${(e as Error).message}`);
      }
    }
  });
}
