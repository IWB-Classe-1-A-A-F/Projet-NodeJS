CREATE TABLE steps (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journey_id  integer NOT NULL REFERENCES journeys (id) ON DELETE CASCADE,
  title       text    NOT NULL,
  description text    NOT NULL DEFAULT '',
  photo_path  text,
  position    integer NOT NULL CHECK (position >= 1),
  step_date   date    NOT NULL,

  CONSTRAINT steps_journey_position_unique UNIQUE (journey_id, position) DEFERRABLE INITIALLY DEFERRED
);