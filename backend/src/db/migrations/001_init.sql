-- ALLU BABA core schema. Money is stored in paise. All timestamps are timestamptz.

CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

-- ───────────── Authentication and users ─────────────
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text UNIQUE,                       -- E.164; null once an account is de-identified
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','restricted','suspended','deleted')),
  status_reason text,
  restricted_until timestamptz,
  referral_code text NOT NULL UNIQUE,
  terms_accepted_at timestamptz,
  terms_version text,
  onboarded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE languages (
  code text PRIMARY KEY, name text NOT NULL, native_name text NOT NULL,
  ui_enabled boolean NOT NULL DEFAULT false, sort_order int NOT NULL DEFAULT 0
);

CREATE TABLE media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  purpose text NOT NULL CHECK (purpose IN ('avatar','post','club_cover','catalogue')),
  kind text NOT NULL CHECK (kind IN ('image','video')),
  mime text NOT NULL, size_bytes int NOT NULL, width int, height int,
  storage_key text NOT NULL UNIQUE,
  is_public boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','attached','removed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON media_assets (status, created_at);

CREATE TABLE user_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  username text NOT NULL, display_name text NOT NULL DEFAULT '', bio text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '', gender text,
  avatar_media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  preferred_language text NOT NULL DEFAULT 'te' REFERENCES languages(code),
  interests text[] NOT NULL DEFAULT '{}',
  is_private boolean NOT NULL DEFAULT false,
  show_city boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_profiles_username_key ON user_profiles (lower(username));

CREATE TABLE roles (key text PRIMARY KEY, name text NOT NULL, description text NOT NULL);
CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL REFERENCES roles(key),
  scopes text[] NOT NULL DEFAULT '{}',
  granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client text NOT NULL CHECK (client IN ('android','web','admin')),
  token_hash text NOT NULL UNIQUE,
  previous_hash text, rotated_at timestamptz,
  device_hash text, device_name text, ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz, revoke_reason text
);
CREATE INDEX ON user_sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX ON user_sessions (previous_hash);

CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('login','delete_account')),
  code_hash text NOT NULL,
  ip_hash text,
  attempts int NOT NULL DEFAULT 0,
  delivery_status text NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending','sent','failed')),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON otp_challenges (phone, created_at DESC);
CREATE INDEX ON otp_challenges (ip_hash, created_at DESC);

CREATE TABLE account_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','cancelled','completed')),
  retained_records text, processed_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
);
CREATE UNIQUE INDEX ON account_deletion_requests (user_id) WHERE status = 'pending';

-- ───────────── Cinema catalogue ─────────────
CREATE TABLE genres (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, name_te text NOT NULL DEFAULT '');
CREATE TABLE celebrities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, name_te text NOT NULL DEFAULT '',
  profession text NOT NULL CHECK (profession IN ('actor','actress','director','other')),
  bio text NOT NULL DEFAULT '',
  photo_media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  image_rights text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE movies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL, title_te text NOT NULL DEFAULT '',
  synopsis text NOT NULL DEFAULT '',
  language text NOT NULL REFERENCES languages(code),
  release_date date,
  release_status text NOT NULL DEFAULT 'announced' CHECK (release_status IN ('announced','upcoming','in_cinemas','released','postponed')),
  locations text[] NOT NULL DEFAULT '{}',
  poster_media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  image_rights text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON movies (release_date DESC);
CREATE TABLE movie_genres (
  movie_id uuid REFERENCES movies(id) ON DELETE CASCADE, genre_id uuid REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, genre_id)
);
CREATE TABLE movie_cast (
  movie_id uuid REFERENCES movies(id) ON DELETE CASCADE, celebrity_id uuid REFERENCES celebrities(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, celebrity_id)
);
CREATE TABLE user_favourites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  celebrity_id uuid REFERENCES celebrities(id) ON DELETE CASCADE,
  movie_id uuid REFERENCES movies(id) ON DELETE CASCADE,
  genre_id uuid REFERENCES genres(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(celebrity_id, movie_id, genre_id) = 1),
  UNIQUE (user_id, celebrity_id), UNIQUE (user_id, movie_id), UNIQUE (user_id, genre_id)
);

-- ───────────── Fan clubs ─────────────
CREATE TABLE fan_clubs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, description text NOT NULL, rules text NOT NULL DEFAULT '',
  category text NOT NULL CHECK (category IN ('celebrity','film','topic')),
  celebrity_id uuid REFERENCES celebrities(id) ON DELETE SET NULL,
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  cover_media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','private')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended')),
  review_reason text, reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX fan_clubs_name_key ON fan_clubs (lower(name)) WHERE status <> 'rejected';
CREATE TABLE fan_club_members (
  club_id uuid NOT NULL REFERENCES fan_clubs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
  status text NOT NULL CHECK (status IN ('active','pending','rejected','banned')),
  permissions text[] NOT NULL DEFAULT '{}',   -- publish | members | content (club admins only)
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, user_id),
  CHECK (role = 'admin' OR permissions = '{}')
);
CREATE INDEX ON fan_club_members (user_id, status);
CREATE TABLE club_admin_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES fan_clubs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  review_reason text, reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON club_admin_requests (club_id, user_id) WHERE status = 'pending';

-- ───────────── Social ─────────────
CREATE TABLE posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  club_id uuid REFERENCES fan_clubs(id) ON DELETE CASCADE,
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  celebrity_id uuid REFERENCES celebrities(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('text','photo','video','link')),
  body text NOT NULL DEFAULT '', link_url text,
  is_announcement boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published','pending','hidden','removed')),
  moderation_note text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON posts (status, created_at DESC);
CREATE INDEX ON posts (author_id, created_at DESC);
CREATE INDEX ON posts (club_id, created_at DESC);
CREATE INDEX ON posts (movie_id, created_at DESC);
CREATE TABLE post_media (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  media_id uuid NOT NULL UNIQUE REFERENCES media_assets(id) ON DELETE CASCADE,
  sort_order int NOT NULL DEFAULT 0, PRIMARY KEY (post_id, media_id)
);
CREATE TABLE post_hashtags (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE, tag text NOT NULL, PRIMARY KEY (post_id, tag)
);
CREATE INDEX ON post_hashtags (tag);
CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES comments(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published','pending','hidden','removed')),
  moderation_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON comments (post_id, created_at);
CREATE INDEX ON comments (parent_id);
CREATE TABLE reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id uuid REFERENCES posts(id) ON DELETE CASCADE,
  comment_id uuid REFERENCES comments(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('like','love','whistle','fire')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(post_id, comment_id) = 1),
  UNIQUE (user_id, post_id), UNIQUE (user_id, comment_id)
);
CREATE INDEX ON reactions (post_id);
CREATE INDEX ON reactions (comment_id);
CREATE TABLE saved_posts (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, post_id)
);
CREATE TABLE follows (
  follower_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','pending')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id), CHECK (follower_id <> followee_id)
);
CREATE INDEX ON follows (followee_id, status);
CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id), CHECK (blocker_id <> blocked_id)
);
CREATE INDEX ON blocks (blocked_id);

-- ───────────── Moderation ─────────────
-- One reports table covers posts, comments, profiles, jobs and clubs, so every report shares one queue.
CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,
  target_type text NOT NULL CHECK (target_type IN ('post','comment','profile','job','club')),
  target_id uuid NOT NULL,
  subject_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  category text NOT NULL CHECK (category IN ('spam','harassment','hate','nudity','violence','impersonation','scam','copyright','other')),
  details text NOT NULL DEFAULT '',
  evidence jsonb NOT NULL DEFAULT '{}',
  priority int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_review','resolved')),
  assigned_to uuid REFERENCES users(id) ON DELETE SET NULL,
  outcome text CHECK (outcome IN ('no_action','warning','hide','remove','restore','restrict','suspend')),
  outcome_reason text, resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON reports (reporter_id, target_type, target_id) WHERE status <> 'resolved';
CREATE INDEX ON reports (status, priority DESC, created_at);
CREATE TABLE moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid REFERENCES reports(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  subject_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  target_type text NOT NULL, target_id uuid NOT NULL,
  action text NOT NULL, reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON moderation_actions (subject_user_id, created_at DESC);
CREATE TABLE appeals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action_id uuid NOT NULL UNIQUE REFERENCES moderation_actions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','upheld','overturned')),
  decision_reason text, decided_by uuid REFERENCES users(id), decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE grievances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  type text NOT NULL CHECK (type IN ('grievance','takedown','impersonation','correction')),
  name text NOT NULL, contact text NOT NULL, content_url text NOT NULL DEFAULT '', description text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','rejected')),
  resolution text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Payments ─────────────
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  purpose text NOT NULL CHECK (purpose IN ('subscription','fan_of_day')),
  amount int NOT NULL CHECK (amount > 0), currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created','pending','paid','failed','cancelled','refunded','disputed')),
  provider text NOT NULL, provider_order_id text, provider_payment_id text, checkout_url text,
  idempotency_key text NOT NULL,
  exception text,                        -- set when a person must reconcile this payment
  resolution_note text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key), UNIQUE (provider, provider_order_id), UNIQUE (provider, provider_payment_id)
);
CREATE INDEX ON payments (status, created_at DESC);
CREATE TABLE payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL, event_id text NOT NULL, type text NOT NULL,
  payment_id uuid REFERENCES payments(id), provider_order_id text, result text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);
CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
  amount int NOT NULL CHECK (amount > 0), reason text NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','processing','processed','failed','rejected')),
  provider_refund_id text UNIQUE,
  requested_by uuid REFERENCES users(id), processed_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE, name text NOT NULL, name_te text NOT NULL DEFAULT '',
  price int NOT NULL CHECK (price > 0), validity_days int NOT NULL CHECK (validity_days > 0),
  benefits text[] NOT NULL DEFAULT '{}', benefits_te text[] NOT NULL DEFAULT '{}',
  fotd_discount_percent int NOT NULL DEFAULT 0 CHECK (fotd_discount_percent BETWEEN 0 AND 90),
  terms text NOT NULL DEFAULT '', is_active boolean NOT NULL DEFAULT false, sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  plan_id uuid NOT NULL REFERENCES subscription_plans(id),
  payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
  validity_days int NOT NULL,             -- captured at purchase so later plan edits never change it
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','expired','cancelled','refunded')),
  starts_at timestamptz, expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'active' OR (starts_at IS NOT NULL AND expires_at > starts_at))
);
CREATE INDEX ON subscriptions (user_id, status, expires_at);

CREATE TABLE fan_of_day_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_date date NOT NULL, label text NOT NULL DEFAULT 'Full day',
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  price int NOT NULL CHECK (price >= 0), is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (slot_date, label), CHECK (ends_at > starts_at)
);
CREATE TABLE fan_of_day_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid NOT NULL REFERENCES fan_of_day_slots(id),
  user_id uuid NOT NULL REFERENCES users(id),
  payment_id uuid UNIQUE REFERENCES payments(id),
  message text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('held','confirmed','completed','lapsed','cancelled','refunded')),
  hold_expires_at timestamptz, status_reason text, start_notified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
-- The database itself guarantees one live booking per slot, whatever the application does.
CREATE UNIQUE INDEX fotd_one_booking_per_slot ON fan_of_day_bookings (slot_id) WHERE status IN ('held','confirmed','completed');
CREATE INDEX ON fan_of_day_bookings (user_id, created_at DESC);

-- ───────────── Ticket Hub ─────────────
CREATE TABLE ticket_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE,
  domains text[] NOT NULL CHECK (cardinality(domains) > 0),
  is_active boolean NOT NULL DEFAULT true, sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE movie_ticket_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id uuid NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES ticket_providers(id) ON DELETE CASCADE,
  url text NOT NULL, city text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true, sort_order int NOT NULL DEFAULT 0,
  UNIQUE (movie_id, provider_id, city)
);

-- ───────────── OTT Hub ─────────────
CREATE TABLE ott_platforms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE,
  homepage_url text NOT NULL, domains text[] NOT NULL CHECK (cardinality(domains) > 0),
  is_active boolean NOT NULL DEFAULT true, sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE ott_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id uuid NOT NULL REFERENCES ott_platforms(id),
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  title text NOT NULL, title_te text NOT NULL DEFAULT '',
  content_type text NOT NULL CHECK (content_type IN ('movie','series')),
  language text NOT NULL REFERENCES languages(code),
  genre_id uuid REFERENCES genres(id) ON DELETE SET NULL,
  release_date date, synopsis text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'unconfirmed' CHECK (status IN ('upcoming','released','delayed','unconfirmed','removed')),
  destination_url text,                   -- null means only the platform homepage is known
  region_note text NOT NULL DEFAULT '',
  poster_media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  image_rights text NOT NULL DEFAULT '',
  is_featured boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON ott_releases (status, release_date);
CREATE TABLE ott_release_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id uuid NOT NULL REFERENCES ott_releases(id) ON DELETE CASCADE,
  url text NOT NULL, UNIQUE (release_id, url)
);

-- ───────────── Jobs ─────────────
CREATE TABLE job_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE,
  name_te text NOT NULL DEFAULT '', is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE user_job_interests (
  user_id uuid REFERENCES users(id) ON DELETE CASCADE, category_id uuid REFERENCES job_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, category_id)
);
CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submitted_by uuid NOT NULL REFERENCES users(id),
  category_id uuid NOT NULL REFERENCES job_categories(id),
  title text NOT NULL, organisation text NOT NULL, description text NOT NULL, location text NOT NULL,
  experience text NOT NULL DEFAULT '', eligibility text NOT NULL DEFAULT '', compensation text NOT NULL DEFAULT '',
  apply_method text NOT NULL CHECK (apply_method IN ('email','phone','url')), apply_value text NOT NULL,
  deadline date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','correction_requested','approved','rejected','closed','expired')),
  risk_flags text[] NOT NULL DEFAULT '{}',
  review_reason text, reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON jobs (status, deadline);

-- ───────────── News ─────────────
CREATE TABLE news_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE,
  domains text[] NOT NULL CHECK (cardinality(domains) > 0),
  feed_url text, permission_note text NOT NULL DEFAULT '', is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE news_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES news_sources(id),
  source_url text NOT NULL UNIQUE,
  title text NOT NULL, title_te text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '', summary_te text NOT NULL DEFAULT '',
  category text NOT NULL CHECK (category IN ('announcement','update','trailer','release_date','box_office','celebrity','industry','ott')),
  duplicate_of uuid REFERENCES news_articles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_review','published','rejected','unpublished','removed')),
  is_featured boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at timestamptz, corrected_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'published' OR (summary <> '' AND published_at IS NOT NULL))
);
CREATE INDEX ON news_articles (status, published_at DESC);
CREATE TABLE news_review_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES news_articles(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL, reason text NOT NULL DEFAULT '', snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON news_review_history (article_id, created_at);

-- ───────────── YouTube and TV ─────────────
CREATE TABLE youtube_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, url text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '', is_featured boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true, sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE youtube_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid NOT NULL REFERENCES youtube_channels(id) ON DELETE CASCADE,
  movie_id uuid REFERENCES movies(id) ON DELETE SET NULL,
  title text NOT NULL, url text NOT NULL UNIQUE,
  language text NOT NULL REFERENCES languages(code),
  availability text NOT NULL DEFAULT 'available' CHECK (availability IN ('available','region_restricted','unavailable')),
  is_featured boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tv_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE,
  url text NOT NULL, domains text[] NOT NULL CHECK (cardinality(domains) > 0),
  language text NOT NULL REFERENCES languages(code), description text NOT NULL DEFAULT '',
  is_featured boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true, sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE tv_programmes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid NOT NULL REFERENCES tv_channels(id) ON DELETE CASCADE,
  title text NOT NULL, url text NOT NULL, schedule text NOT NULL DEFAULT '',
  availability text NOT NULL DEFAULT 'available' CHECK (availability IN ('available','region_restricted','unavailable')),
  is_featured boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true
);

-- ───────────── Points and referrals ─────────────
CREATE TABLE points_rules (
  key text PRIMARY KEY, description text NOT NULL, description_te text NOT NULL DEFAULT '',
  points int NOT NULL CHECK (points >= 0), daily_limit int NOT NULL DEFAULT 1 CHECK (daily_limit > 0),
  expiry_days int CHECK (expiry_days > 0), is_active boolean NOT NULL DEFAULT false
);
CREATE TABLE points_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  entry_type text NOT NULL CHECK (entry_type IN ('earned','redeemed','adjusted','expired')),
  delta int NOT NULL CHECK (delta <> 0),
  rule_key text REFERENCES points_rules(key),
  reference text NOT NULL, reason text NOT NULL,
  reverses_id uuid UNIQUE REFERENCES points_ledger(id),
  actor_id uuid REFERENCES users(id), expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, reference)
);
CREATE INDEX ON points_ledger (user_id, created_at DESC);
CREATE TRIGGER points_ledger_append_only BEFORE UPDATE OR DELETE ON points_ledger FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TABLE points_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, name_te text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '', cost int NOT NULL CHECK (cost > 0), is_active boolean NOT NULL DEFAULT false
);
CREATE TABLE points_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id), reward_id uuid NOT NULL REFERENCES points_rewards(id),
  ledger_id uuid NOT NULL UNIQUE REFERENCES points_ledger(id), cost int NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','fulfilled','rejected')),
  note text NOT NULL DEFAULT '', processed_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inviter_id uuid NOT NULL REFERENCES users(id),
  invitee_id uuid NOT NULL UNIQUE REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','review','rewarded','rejected')),
  qualified_at timestamptz, risk_flags text[] NOT NULL DEFAULT '{}',
  decision_reason text, decided_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (inviter_id <> invitee_id)
);
CREATE INDEX ON referrals (inviter_id, created_at DESC);

-- ───────────── Notifications and operations ─────────────
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL, type text NOT NULL, title text NOT NULL, body text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}', event_key text NOT NULL,
  in_app boolean NOT NULL DEFAULT true, read_at timestamptz,
  push_status text NOT NULL DEFAULT 'skipped' CHECK (push_status IN ('skipped','queued','sent','failed')),
  push_attempts int NOT NULL DEFAULT 0, push_next_at timestamptz, push_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, event_key)
);
CREATE INDEX ON notifications (user_id, created_at DESC);
CREATE INDEX ON notifications (push_next_at) WHERE push_status = 'queued';
CREATE TABLE notification_preferences (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, category text NOT NULL,
  in_app boolean NOT NULL DEFAULT true, push boolean NOT NULL DEFAULT true, PRIMARY KEY (user_id, category)
);
CREATE TABLE device_tokens (
  token text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES user_sessions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON device_tokens (user_id);
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid, action text NOT NULL, target_type text NOT NULL, target_id text,
  reason text NOT NULL DEFAULT '', meta jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON audit_logs (created_at DESC);
CREATE INDEX ON audit_logs (target_type, target_id);
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TABLE app_settings (
  key text PRIMARY KEY, value jsonb NOT NULL, description text NOT NULL,
  is_public boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE banners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, title_te text NOT NULL DEFAULT '',
  link_url text, media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  starts_at timestamptz, ends_at timestamptz, is_active boolean NOT NULL DEFAULT false, sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE language_strings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  language text NOT NULL REFERENCES languages(code), key text NOT NULL, value text NOT NULL,
  UNIQUE (language, key)
);
CREATE TABLE legal_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL, language text NOT NULL REFERENCES languages(code),
  title text NOT NULL, body text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (slug, language)
);

DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.column_name = 'updated_at'
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION touch_updated_at()', 'touch_' || t, t);
  END LOOP;
END $$;
