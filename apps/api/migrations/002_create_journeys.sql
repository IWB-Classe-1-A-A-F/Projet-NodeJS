CREATE TABLE journeys (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  author_id   integer     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  summary     text        NOT NULL DEFAULT '',
  cover_path  text,
  visibility  text        NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX journeys_author_id ON journeys (author_id);
CREATE INDEX journeys_visibility_created_at ON journeys (visibility, created_at DESC);

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX journeys_title_trgm ON journeys USING gin (title gin_trgm_ops);
CREATE INDEX journeys_summary_trgm ON journeys USING gin (summary gin_trgm_ops);

CREATE TRIGGER journeys_set_updated_at
  BEFORE UPDATE ON journeys
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE journey_tags (
  journey_id integer NOT NULL REFERENCES journeys (id) ON DELETE CASCADE,
  tag        text    NOT NULL CHECK (tag <> ''),
  PRIMARY KEY (journey_id, tag)
);