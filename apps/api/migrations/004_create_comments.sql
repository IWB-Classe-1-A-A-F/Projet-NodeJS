-- création de la table des commentaires d'un carnet
CREATE TABLE comments (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journey_id  integer     NOT NULL REFERENCES journeys (id) ON DELETE CASCADE,
  author_id   integer     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  content     text        NOT NULL CHECK (content <> ''),
  created_at  timestamptz NOT NULL DEFAULT now(),

  deleted_at  timestamptz
);

CREATE INDEX comments_journey_visible ON comments (journey_id, created_at) WHERE deleted_at IS NULL;