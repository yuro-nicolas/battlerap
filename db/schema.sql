-- Battlerap schema (Phase 1)
-- Public tables hold approved data. `videos` and `submissions` are staging tables.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS leagues (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE,
  region        TEXT,
  city          TEXT,
  lat           DOUBLE PRECISION,
  lng           DOUBLE PRECISION,
  logo_url      TEXT,
  founded_year  INT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sources (
  id                   SERIAL PRIMARY KEY,
  league_id            INT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  platform             TEXT NOT NULL DEFAULT 'youtube' CHECK (platform IN ('youtube')),
  channel_id           TEXT NOT NULL UNIQUE,
  channel_title        TEXT,
  uploads_playlist_id  TEXT NOT NULL,
  title_pattern        TEXT,          -- regex with named groups (?<a>…) and (?<b>…); NULL = default pattern
  last_checked_at      TIMESTAMPTZ,
  active               BOOLEAN NOT NULL DEFAULT true,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS emcees (
  id            SERIAL PRIMARY KEY,
  display_name  TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE,
  hometown      TEXT,
  active_since  INT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS emcee_aliases (
  id                SERIAL PRIMARY KEY,
  emcee_id          INT NOT NULL REFERENCES emcees(id) ON DELETE CASCADE,
  alias             TEXT NOT NULL,
  normalized_alias  TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS emcee_aliases_trgm ON emcee_aliases USING gin (normalized_alias gin_trgm_ops);

CREATE TABLE IF NOT EXISTS events (
  id          SERIAL PRIMARY KEY,
  league_id   INT REFERENCES leagues(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,
  date        DATE,
  venue       TEXT,
  city        TEXT,
  lat         DOUBLE PRECISION,
  lng         DOUBLE PRECISION,
  poster_url  TEXT,
  source_url  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tournaments (
  id          SERIAL PRIMARY KEY,
  league_id   INT REFERENCES leagues(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,
  year        INT,
  status      TEXT NOT NULL DEFAULT 'ongoing' CHECK (status IN ('upcoming', 'ongoing', 'finished')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tournament_matches (
  id             SERIAL PRIMARY KEY,
  tournament_id  INT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round          INT NOT NULL,
  position       INT NOT NULL,
  next_match_id  INT REFERENCES tournament_matches(id) ON DELETE SET NULL,
  UNIQUE (tournament_id, round, position)
);

CREATE TABLE IF NOT EXISTS videos (
  id                  SERIAL PRIMARY KEY,
  youtube_video_id    TEXT NOT NULL UNIQUE,
  source_id           INT REFERENCES sources(id) ON DELETE SET NULL,
  title               TEXT NOT NULL,
  description         TEXT,
  published_at        TIMESTAMPTZ,
  thumbnail_url       TEXT,
  view_count          BIGINT,
  stats_refreshed_at  TIMESTAMPTZ,
  parse_status        TEXT NOT NULL DEFAULT 'needs_review'
                      CHECK (parse_status IN ('parsed', 'needs_review', 'not_battle', 'approved', 'rejected')),
  parsed_json         JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS videos_status ON videos (parse_status);

CREATE TABLE IF NOT EXISTS battles (
  id                   SERIAL PRIMARY KEY,
  league_id            INT REFERENCES leagues(id) ON DELETE SET NULL,
  event_id             INT REFERENCES events(id) ON DELETE SET NULL,
  tournament_match_id  INT REFERENCES tournament_matches(id) ON DELETE SET NULL,
  title                TEXT NOT NULL,
  format               TEXT NOT NULL DEFAULT '1v1',
  battle_date          DATE,
  video_id             INT UNIQUE REFERENCES videos(id) ON DELETE SET NULL,
  winner_side          SMALLINT,
  result_source_url    TEXT,
  status               TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'hidden')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Decision: a result is only stored with proof.
  CONSTRAINT result_needs_source CHECK (winner_side IS NULL OR result_source_url IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS battle_participants (
  battle_id  INT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
  emcee_id   INT NOT NULL REFERENCES emcees(id) ON DELETE CASCADE,
  side       SMALLINT NOT NULL,
  PRIMARY KEY (battle_id, emcee_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  id            SERIAL PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN ('event', 'result', 'battle', 'league', 'emcee', 'correction', 'removal')),
  payload_json  JSONB NOT NULL,
  image_url     TEXT,
  contact       TEXT,
  ip_hash       TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id           SERIAL PRIMARY KEY,
  action       TEXT NOT NULL,
  entity       TEXT NOT NULL,
  entity_id    INT,
  before_json  JSONB,
  after_json   JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Checks kept separate so re-running this file updates databases created by earlier versions.
-- A side number goes up to 10 to allow multi-way battles ("A vs B vs C vs D vs E").
ALTER TABLE battles DROP CONSTRAINT IF EXISTS battles_format_check;
ALTER TABLE battles ADD CONSTRAINT battles_format_check CHECK (format IN ('1v1', '2v2', '3v3', 'multi', 'other'));
ALTER TABLE battles DROP CONSTRAINT IF EXISTS battles_winner_side_check;
ALTER TABLE battles ADD CONSTRAINT battles_winner_side_check CHECK (winner_side BETWEEN 1 AND 10);
ALTER TABLE battle_participants DROP CONSTRAINT IF EXISTS battle_participants_side_check;
ALTER TABLE battle_participants ADD CONSTRAINT battle_participants_side_check CHECK (side BETWEEN 1 AND 10);

-- League pages: banner, description, the people behind the league, tournament champions.
ALTER TABLE leagues ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE leagues ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE leagues ADD COLUMN IF NOT EXISTS tournament_name TEXT;

CREATE TABLE IF NOT EXISTS league_people (
  id         SERIAL PRIMARY KEY,
  league_id  INT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  role       TEXT,
  photo_url  TEXT,
  position   INT NOT NULL DEFAULT 0
);

-- Names are matched to emcee profiles when the page is shown, so a champion
-- links to their profile as soon as one exists.
CREATE TABLE IF NOT EXISTS league_champions (
  id              SERIAL PRIMARY KEY,
  league_id       INT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  year            INT NOT NULL,
  champion_name   TEXT NOT NULL,
  runner_up_name  TEXT,
  UNIQUE (league_id, year)
);

-- Several tournaments per league. `series` groups champions into one row on the page
-- (Isabuhay, Dos por Dos, Pedestal); `event` names a specific edition or one-off
-- tournament (Pedestal 1, Sunugan sa Kumu 2.0). A team champion is written "A & B".
ALTER TABLE league_champions ADD COLUMN IF NOT EXISTS series TEXT;
ALTER TABLE league_champions ADD COLUMN IF NOT EXISTS event TEXT;
ALTER TABLE league_champions ADD COLUMN IF NOT EXISTS position INT NOT NULL DEFAULT 0;
ALTER TABLE league_champions DROP CONSTRAINT IF EXISTS league_champions_league_id_year_key;
UPDATE league_champions c SET series = coalesce(l.tournament_name, 'Champions')
  FROM leagues l WHERE l.id = c.league_id AND c.series IS NULL;
ALTER TABLE league_champions ALTER COLUMN series SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS league_champions_unique
  ON league_champions (league_id, series, year, coalesce(event, ''));

-- Tournament brackets. `series`/`event`/`year` tie a tournament to its champion entry.
-- Matches count rounds back from the final: round 1 = final, 2 = semifinals, 3 = quarterfinals…
-- Position p in round r feeds position floor(p/2) in round r-1 (even p as side A, odd as side B).
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS series TEXT;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS event TEXT;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS size INT NOT NULL DEFAULT 16;
CREATE UNIQUE INDEX IF NOT EXISTS tournaments_slug ON tournaments (slug);
ALTER TABLE tournament_matches ADD COLUMN IF NOT EXISTS side_a TEXT;
ALTER TABLE tournament_matches ADD COLUMN IF NOT EXISTS side_b TEXT;
ALTER TABLE tournament_matches ADD COLUMN IF NOT EXISTS winner SMALLINT;
ALTER TABLE tournament_matches ADD COLUMN IF NOT EXISTS battle_id INT REFERENCES battles(id) ON DELETE SET NULL;
ALTER TABLE tournament_matches DROP CONSTRAINT IF EXISTS tournament_matches_winner_check;
ALTER TABLE tournament_matches ADD CONSTRAINT tournament_matches_winner_check CHECK (winner IN (1, 2));

-- Video length, used to keep YouTube Shorts (3 minutes or less) out of the archive.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS duration_seconds INT;

-- Daily view counts, so "trending" can measure views gained recently.
CREATE TABLE IF NOT EXISTS video_view_history (
  video_id    INT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  view_count  BIGINT NOT NULL,
  PRIMARY KEY (video_id, day)
);

-- Events: dated shows with a venue and a planned card of matchups.
ALTER TABLE events ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS start_time TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS card JSONB NOT NULL DEFAULT '[]';
CREATE UNIQUE INDEX IF NOT EXISTS events_slug ON events (slug);
CREATE INDEX IF NOT EXISTS events_date ON events (date);

-- Emcee profiles: bio, hometown, links and a photo.
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS bio TEXT;
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS region TEXT;
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS links JSONB NOT NULL DEFAULT '{}';
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS photo_credit TEXT;
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS photo_version INT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS emcee_photos (
  emcee_id    INT PRIMARY KEY REFERENCES emcees(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL,
  image       BYTEA NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Music: crews, groups and labels; their members; releases and their tracks.
CREATE TABLE IF NOT EXISTS crews (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  slug           TEXT NOT NULL UNIQUE,
  kind           TEXT NOT NULL DEFAULT 'crew' CHECK (kind IN ('crew', 'group', 'label')),
  founded_year   INT,
  hometown       TEXT,
  region         TEXT,
  lat            DOUBLE PRECISION,
  lng            DOUBLE PRECISION,
  description    TEXT,
  links          JSONB NOT NULL DEFAULT '{}',
  image_version  INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Members are kept as credited; they link to emcee pages through emcee aliases when the page loads.
CREATE TABLE IF NOT EXISTS crew_members (
  id        SERIAL PRIMARY KEY,
  crew_id   INT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  name_key  TEXT NOT NULL,
  role      TEXT,
  since     INT,
  until     INT,
  position  INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS crew_members_key ON crew_members (name_key);
CREATE TABLE IF NOT EXISTS releases (
  id             SERIAL PRIMARY KEY,
  slug           TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  kind           TEXT NOT NULL DEFAULT 'album' CHECK (kind IN ('album', 'ep', 'single', 'mixtape')),
  year           INT,
  artist         TEXT NOT NULL,
  artist_keys    TEXT[] NOT NULL DEFAULT '{}',
  cover_version  INT NOT NULL DEFAULT 0,
  cover_url      TEXT,
  spotify_url    TEXT,
  youtube_url    TEXT,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS releases_artist_keys ON releases USING gin (artist_keys);
CREATE TABLE IF NOT EXISTS tracks (
  id           SERIAL PRIMARY KEY,
  release_id   INT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  position     INT NOT NULL,
  title        TEXT NOT NULL,
  artist       TEXT,
  artist_keys  TEXT[] NOT NULL DEFAULT '{}',
  spotify_url  TEXT,
  youtube_id   TEXT
);
CREATE INDEX IF NOT EXISTS tracks_release ON tracks (release_id, position);
CREATE INDEX IF NOT EXISTS tracks_artist_keys ON tracks USING gin (artist_keys);
-- Uploaded crew images and release covers ('crew:12', 'release:3').
CREATE TABLE IF NOT EXISTS images (
  owner       TEXT PRIMARY KEY,
  mime        TEXT NOT NULL,
  image       BYTEA NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Live updates: YouTube pushes a message when a channel uploads (PubSubHubbub / WebSub).
ALTER TABLE sources ADD COLUMN IF NOT EXISTS push_secret TEXT;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS push_requested_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS push_expires_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS push_last_ping_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS push_error TEXT;

-- Releases imported from MusicBrainz remember where they came from, so they aren't imported twice.
ALTER TABLE releases ADD COLUMN IF NOT EXISTS musicbrainz_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS releases_musicbrainz ON releases (musicbrainz_id) WHERE musicbrainz_id IS NOT NULL;

-- Fans can suggest crews and releases.
ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_type_check;
ALTER TABLE submissions ADD CONSTRAINT submissions_type_check
  CHECK (type IN ('event', 'result', 'battle', 'league', 'emcee', 'correction', 'removal', 'music'));

-- Automatic YouTube matching for tracks.
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS length_ms INT;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS youtube_auto BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS youtube_checked_at TIMESTAMPTZ;
-- YouTube quota spent per day by optional jobs, so they never crowd out battle collection.
CREATE TABLE IF NOT EXISTS api_usage (
  day    DATE NOT NULL,
  kind   TEXT NOT NULL,
  units  INT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);

-- AI transcripts. 'draft' is public; 'held' failed the automatic checks; 'hidden' was taken down by the admin.
CREATE TABLE IF NOT EXISTS transcripts (
  battle_id   INT PRIMARY KEY REFERENCES battles(id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('draft', 'held', 'hidden')),
  model       TEXT,
  agreement   REAL,          -- share of words that matched when a part was transcribed a second time
  error       TEXT,          -- why it was held
  attempts    INT NOT NULL DEFAULT 1,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS transcript_lines (
  id             SERIAL PRIMARY KEY,
  battle_id      INT NOT NULL REFERENCES transcripts(battle_id) ON DELETE CASCADE,
  position       INT NOT NULL,
  round          SMALLINT NOT NULL,
  side           SMALLINT,   -- NULL = host or crowd
  start_seconds  INT NOT NULL,
  text           TEXT NOT NULL,
  original_text  TEXT,       -- the AI's version, kept when a fix is applied
  UNIQUE (battle_id, position)
);
-- Whether the end of the last round has been looked for. Lines after it get round 99 (judging) or 98 (outro).
ALTER TABLE transcripts ADD COLUMN IF NOT EXISTS ending_checked BOOLEAN NOT NULL DEFAULT false;

-- What the transcripts tell us: who won, a short summary, and who or what gets named.
ALTER TABLE battles ADD COLUMN IF NOT EXISTS result_auto BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE battles ADD COLUMN IF NOT EXISTS votes TEXT;
ALTER TABLE transcripts ADD COLUMN IF NOT EXISTS summary TEXT;
ALTER TABLE transcripts ADD COLUMN IF NOT EXISTS analyzed_at TIMESTAMPTZ;
ALTER TABLE transcripts ADD COLUMN IF NOT EXISTS mentions_at TIMESTAMPTZ;
-- `ok` = false remembers a word that only looks like a name (Batas the emcee, "batas" the law).
CREATE TABLE IF NOT EXISTS mentions (
  line_id    INT NOT NULL REFERENCES transcript_lines(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('emcee', 'crew', 'release')),
  target_id  INT NOT NULL,
  ok         BOOLEAN NOT NULL,
  PRIMARY KEY (line_id, kind, target_id)
);
CREATE INDEX IF NOT EXISTS mentions_target ON mentions (kind, target_id) WHERE ok;

-- Events read from video descriptions.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS event_json JSONB;
ALTER TABLE videos ADD COLUMN IF NOT EXISTS event_checked_at TIMESTAMPTZ;
ALTER TABLE events ADD COLUMN IF NOT EXISTS auto BOOLEAN NOT NULL DEFAULT false;

-- Automatic discographies.
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS mb_checked_at TIMESTAMPTZ;
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS yt_music_checked_at TIMESTAMPTZ;
ALTER TABLE crews ADD COLUMN IF NOT EXISTS mb_checked_at TIMESTAMPTZ;
ALTER TABLE crews ADD COLUMN IF NOT EXISTS yt_music_checked_at TIMESTAMPTZ;
ALTER TABLE releases ADD COLUMN IF NOT EXISTS auto_source TEXT;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS producer TEXT;
CREATE TABLE IF NOT EXISTS music_channels (
  key          TEXT PRIMARY KEY,     -- channel id + owner
  channel_id   TEXT NOT NULL,
  owner_kind   TEXT NOT NULL CHECK (owner_kind IN ('emcee', 'crew')),
  owner_id     INT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('topic', 'shared', 'official')),
  verdict      TEXT NOT NULL CHECK (verdict IN ('yes', 'no', 'unsure')),
  listed_at    TIMESTAMPTZ,          -- when its uploads were last read
  checked_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Release dates and Apple Music links, read daily from Apple's public catalog.
ALTER TABLE releases ADD COLUMN IF NOT EXISTS release_date DATE;
ALTER TABLE releases ADD COLUMN IF NOT EXISTS apple_url TEXT;
ALTER TABLE emcees ADD COLUMN IF NOT EXISTS apple_checked_at TIMESTAMPTZ;
ALTER TABLE crews ADD COLUMN IF NOT EXISTS apple_checked_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS apple_artists (
  artist_id   BIGINT NOT NULL,
  owner_kind  TEXT NOT NULL CHECK (owner_kind IN ('emcee', 'crew')),
  owner_id    INT NOT NULL,
  verdict     TEXT NOT NULL CHECK (verdict IN ('yes', 'no', 'unsure')),
  listed_at   TIMESTAMPTZ,
  PRIMARY KEY (artist_id, owner_kind, owner_id)
);
-- When an automatically added release was checked to really be by this artist.
ALTER TABLE releases ADD COLUMN IF NOT EXISTS screened_at TIMESTAMPTZ;
