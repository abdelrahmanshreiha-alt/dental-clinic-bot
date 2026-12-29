-- Dental clinic DEMO: tables and constraints. Fake data only.
-- Runs automatically once, when the database volume is empty.

-- Lets the overlap constraint compare the doctor (text) inside a GiST index.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Times written without an offset ('2035-01-08 10:00') mean Beirut time.
-- Applies to every new connection to this database.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'Asia/Beirut');
END $$;

-- Fixed list of names, so a typo cannot create a "second" doctor and slip
-- past the overlap constraint.
CREATE TABLE doctors (
  name text PRIMARY KEY
);

INSERT INTO doctors (name) VALUES ('Dr. Demo Haddad'), ('Dr. Demo Khoury');

CREATE TABLE appointments (
  id          integer     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doctor      text        NOT NULL REFERENCES doctors (name),
  patient_ref text        NOT NULL,
  during      tstzrange   NOT NULL,
  status      text        NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now(),

  -- An empty range overlaps nothing, so it would bypass the constraint below.
  CONSTRAINT appointments_real_range
    CHECK (NOT isempty(during) AND NOT lower_inf(during) AND NOT upper_inf(during)),

  -- One doctor can never have two overlapping booked appointments, whoever
  -- writes the row and however many connections write at the same time.
  CONSTRAINT appointments_no_overlap
    EXCLUDE USING gist (doctor WITH =, during WITH &&) WHERE (status = 'booked')
);

-- One row per incoming message that was already handled.
CREATE TABLE processed_messages (
  channel      text        NOT NULL,
  message_id   text        NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel, message_id)
);
