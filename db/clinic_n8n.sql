-- Extra tables for the n8n workflows. Run after schema.sql and functions.sql.
-- Safe to re-run: it only adds, it never changes or drops anything.
BEGIN;

-- What a user is in the middle of. One row per user, ignored after 10 minutes.
--   collecting: we still need a date, a time or a choice
--   confirm:    everything is known, waiting for an explicit yes
CREATE TABLE IF NOT EXISTS pending_actions (
  channel        text        NOT NULL,
  user_ref       text        NOT NULL,
  stage          text        NOT NULL CHECK (stage IN ('collecting', 'confirm')),
  action         text        NOT NULL CHECK (action IN ('book', 'cancel')),
  wanted_date    date,
  wanted_time    time,
  doctor         text        REFERENCES doctors (name),
  start_at       timestamptz,
  appointment_id integer,
  lang           text        NOT NULL DEFAULT 'en' CHECK (lang IN ('ar', 'en')),
  expires_at     timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  PRIMARY KEY (channel, user_ref),
  CONSTRAINT pending_actions_confirm_is_complete CHECK (
    stage = 'collecting'
    OR (action = 'book' AND doctor IS NOT NULL AND start_at IS NOT NULL)
    OR (action = 'cancel' AND appointment_id IS NOT NULL))
);

-- true: we only offered an appointment ("would you like one?"), the user has not asked for anything yet.
ALTER TABLE pending_actions ADD COLUMN IF NOT EXISTS offered boolean NOT NULL DEFAULT false;

-- The day we just suggested ("the next free day is ..., does that suit you?"). Only a yes right after it picks it.
ALTER TABLE pending_actions ADD COLUMN IF NOT EXISTS next_date date;

-- The language of the last reply to each user, so that "11" or "ok" never switches the language.
CREATE TABLE IF NOT EXISTS user_languages (
  channel  text NOT NULL,
  user_ref text NOT NULL,
  lang     text NOT NULL CHECK (lang IN ('ar', 'en')),
  PRIMARY KEY (channel, user_ref)
);

-- Which variation of each text the user saw last ({"greeting": 1}), so that none is used twice in a row.
ALTER TABLE user_languages ADD COLUMN IF NOT EXISTS last_texts jsonb NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS workflow_errors (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workflow_name text,
  execution_id  text,
  failed_node   text,
  message       text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

COMMIT;
