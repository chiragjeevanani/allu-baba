-- Changes agreed in the client meeting on 30 Nov 2026.

-- Sign-up: the one star a member is the biggest fan of, plus optional social links.
ALTER TABLE user_profiles
  ADD COLUMN fan_of_celebrity_id uuid REFERENCES celebrities(id) ON DELETE SET NULL,
  ADD COLUMN instagram_url text,
  ADD COLUMN youtube_url text,
  ALTER COLUMN preferred_language SET DEFAULT 'en';

-- Each star has at most one official club, which fans join automatically.
ALTER TABLE fan_clubs ADD COLUMN is_official boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX fan_clubs_one_official ON fan_clubs (celebrity_id) WHERE is_official AND status <> 'rejected';

-- What each plan unlocks. Listing these makes the benefits explicit and configurable.
ALTER TABLE subscription_plans
  ADD COLUMN can_post_in_clubs boolean NOT NULL DEFAULT true,
  ADD COLUMN animated_reactions boolean NOT NULL DEFAULT true,
  ADD COLUMN can_hide_club_posts boolean NOT NULL DEFAULT false;
UPDATE subscription_plans SET can_hide_club_posts = true WHERE key = 'super';

-- Animated reactions for subscribers.
ALTER TABLE reactions DROP CONSTRAINT reactions_type_check;
ALTER TABLE reactions ADD CONSTRAINT reactions_type_check CHECK (type IN ('like','love','whistle','fire','blockbuster','clap','starstruck'));

-- News written by the ALLU BABA team has no outside source.
ALTER TABLE news_articles ALTER COLUMN source_id DROP NOT NULL, ALTER COLUMN source_url DROP NOT NULL;
ALTER TABLE news_articles ADD CONSTRAINT news_source_pair CHECK ((source_id IS NULL) = (source_url IS NULL));

-- Tiles that open YouTube on a topic, such as the latest trailers.
CREATE TABLE youtube_shortcuts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL, title_te text NOT NULL DEFAULT '', url text NOT NULL,
  is_active boolean NOT NULL DEFAULT true, sort_order int NOT NULL DEFAULT 0
);

-- Free live TV, OTT and FM links supplied by the client.
CREATE TABLE live_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('tv','ott','fm')),
  name text NOT NULL, description text NOT NULL DEFAULT '', url text NOT NULL,
  language text REFERENCES languages(code),
  is_active boolean NOT NULL DEFAULT true, sort_order int NOT NULL DEFAULT 0
);

INSERT INTO app_settings (key,value,description,is_public) VALUES
 ('club_posting_requires_subscription','true','Only members with a plan that allows it can post in fan clubs. Club admins can always post.',true),
 ('super_hide_daily_limit','20','Posts a super member can hide in fan clubs each day',false);
UPDATE app_settings SET description = 'What an invited friend must do before the inviter gets AB coins: onboarding or first_post' WHERE key = 'referral_qualifying_event';

UPDATE points_rules SET description = 'A friend you invited joins' WHERE key = 'referral_rewarded';
