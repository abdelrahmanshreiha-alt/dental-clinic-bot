#!/usr/bin/env bash
# Booking database tests. Run from the db/ folder on the host:
#
#   docker compose exec -T db bash /tests/run_tests.sh
#
# Everything happens in a throwaway database (booking_test) that is created
# here and dropped at the end. The demo database is never touched.
#
# Dates: 2035-01-08 is a Monday, 2035-01-13 a Saturday, 2035-01-14 a Sunday.
# Beirut is UTC+2 in January and UTC+3 in July.

set -uo pipefail

export PGUSER="$POSTGRES_USER"
TEST_DB=booking_test
SQL_DIR=/docker-entrypoint-initdb.d
HADDAD="Dr. Demo Haddad"
KHOURY="Dr. Demo Khoury"
ALL_SLOTS="09:00 09:30 10:00 10:30 11:00 11:30 12:00 12:30 13:00 13:30 14:00 14:30 15:00 15:30 16:00 16:30"

passed=0
failed=0
tmp=$(mktemp -d)

cleanup() {
  exec 3>&-
  wait
  psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)" 2>/dev/null
  rm -rf "$tmp"
}
trap cleanup EXIT

# ---------------------------------------------------------------- helpers

# Run SQL in the test database, print bare values.
q() { psql -X -qAt -v ON_ERROR_STOP=1 -d "$TEST_DB" -c "$1" 2>&1; }

# Run SQL that should fail, print "ERROR:  <sqlstate>".
q_err() { psql -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -d "$TEST_DB" -c "$1" 2>&1; }

# Run SQL with the clock frozen at Monday 2035-01-08 11:10 Beirut time.
q_frozen() { q "SET search_path = test_clock, public, pg_catalog; $1"; }

check() { # name, expected, actual
  if [[ "$2" == "$3" ]]; then
    passed=$((passed + 1))
    printf 'PASS  %s\n' "$1"
  else
    failed=$((failed + 1))
    printf 'FAIL  %s\n        expected: %s\n        actual:   %s\n' "$1" "$2" "${3//$'\n'/ | }"
  fi
}

reset() { q "TRUNCATE appointments, processed_messages RESTART IDENTITY" >/dev/null; }

book() { q "SELECT result FROM book_appointment('$1', '$2', '$3')"; }

insert_raw() { # doctor, start, end, status -> SQL text
  echo "INSERT INTO appointments (doctor, patient_ref, during, status)
        VALUES ('$1', 'P-RAW', tstzrange('$2', '$3'), '$4')"
}

free_slots() { q "SELECT string_agg(local_time, ' ' ORDER BY slot_start) FROM get_free_slots('$1', '$2')"; }

booked_count() { q "SELECT count(*) FROM appointments WHERE status = 'booked'"; }

# Wait until a pg_stat_activity condition is true for N sessions (max 10 s).
wait_for_sessions() { # count, condition
  local n
  for _ in $(seq 1 200); do
    n=$(q "SELECT count(*) FROM pg_stat_activity WHERE datname = '$TEST_DB' AND $2")
    [[ "$n" == "$1" ]] && { echo yes; return; }
    sleep 0.05
  done
  echo "no (saw $n)"
}

# Session A: a psql we feed line by line through file descriptor 3, so the
# test decides exactly when its transaction commits or rolls back.
open_session_a() {
  rm -f "$tmp/a.in"; mkfifo "$tmp/a.in"
  PGAPPNAME=session_a psql -X -qAt -d "$TEST_DB" <"$tmp/a.in" >"$tmp/a.out" 2>&1 &
  session_a=$!
  exec 3>"$tmp/a.in"
}
close_session_a() { exec 3>&-; wait "$session_a"; }

# ------------------------------------------------------------------ setup

psql -X -q -d postgres -c "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)" 2>/dev/null
psql -X -q -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $TEST_DB" || exit 2
for f in "$SQL_DIR"/01-schema.sql "$SQL_DIR"/02-functions.sql; do
  psql -X -q -v ON_ERROR_STOP=1 -d "$TEST_DB" -f "$f" || { echo "could not load $f"; exit 2; }
done
q "CREATE SCHEMA test_clock;
   CREATE FUNCTION test_clock.now() RETURNS timestamptz LANGUAGE sql STABLE
   AS \$\$ SELECT timestamptz '2035-01-08 11:10+02' \$\$" >/dev/null

echo "PostgreSQL $(q 'SHOW server_version'), database $TEST_DB"

# ------------------------------------------------------------------ tests

echo; echo "-- Overlap constraint (raw INSERTs, no functions)"
reset
q "$(insert_raw "$HADDAD" '2035-01-08 10:00+02' '2035-01-08 10:30+02' booked)" >/dev/null
check "partly overlapping booking for the same doctor is rejected" "ERROR:  23P01" \
  "$(q_err "$(insert_raw "$HADDAD" '2035-01-08 10:15+02' '2035-01-08 10:45+02' booked)")"
check "same time with another doctor is accepted" "1" \
  "$(q "$(insert_raw "$KHOURY" '2035-01-08 10:00+02' '2035-01-08 10:30+02' booked) RETURNING 1")"
check "back-to-back booking is accepted" "1" \
  "$(q "$(insert_raw "$HADDAD" '2035-01-08 10:30+02' '2035-01-08 11:00+02' booked) RETURNING 1")"
check "a cancelled appointment may overlap a booked one" "1" \
  "$(q "$(insert_raw "$HADDAD" '2035-01-08 10:00+02' '2035-01-08 10:30+02' cancelled) RETURNING 1")"
check "that cancelled row cannot be switched back to booked" "ERROR:  23P01" \
  "$(q_err "UPDATE appointments SET status = 'booked' WHERE status = 'cancelled'")"
check "an empty time range is rejected" "ERROR:  23514" \
  "$(q_err "$(insert_raw "$HADDAD" '2035-01-08 12:00+02' '2035-01-08 12:00+02' booked)")"
check "an open-ended time range is rejected" "ERROR:  23514" \
  "$(q_err "INSERT INTO appointments (doctor, patient_ref, during) VALUES ('$HADDAD', 'P-RAW', tstzrange('2035-01-08 12:00+02', NULL))")"
check "an unknown status is rejected" "ERROR:  23514" \
  "$(q_err "$(insert_raw "$HADDAD" '2035-01-08 12:00+02' '2035-01-08 12:30+02' maybe)")"
check "an unknown doctor is rejected" "ERROR:  23503" \
  "$(q_err "$(insert_raw "Dr. Demo Hadad" '2035-01-08 12:00+02' '2035-01-08 12:30+02' booked)")"

echo; echo "-- Duplicate messages"
reset
q "INSERT INTO processed_messages (channel, message_id) VALUES ('whatsapp', 'MSG-1')" >/dev/null
check "duplicate (channel, message_id) is rejected" "ERROR:  23505" \
  "$(q_err "INSERT INTO processed_messages (channel, message_id) VALUES ('whatsapp', 'MSG-1')")"
# The query from the README: always one row, is_new = true or false.
is_new() {
  q "WITH ins AS (
       INSERT INTO processed_messages (channel, message_id) VALUES ('$1', '$2')
       ON CONFLICT DO NOTHING RETURNING 1)
     SELECT EXISTS (SELECT 1 FROM ins) AS is_new"
}
check "README query says is_new = true for a new message" "t" "$(is_new whatsapp MSG-2)"
check "README query says is_new = false for a DUPLICATE MESSAGE_ID" "f" "$(is_new whatsapp MSG-2)"
check "same message_id on another channel is accepted" "MSG-1" \
  "$(q "INSERT INTO processed_messages (channel, message_id) VALUES ('telegram', 'MSG-1') RETURNING message_id")"

echo; echo "-- get_free_slots"
reset
check "empty Monday has all 16 slots" "$ALL_SLOTS" "$(free_slots "$HADDAD" 2035-01-08)"
check "Saturday is open with all 16 slots" "$ALL_SLOTS" "$(free_slots "$HADDAD" 2035-01-13)"
check "Sunday has no slots" "" "$(free_slots "$HADDAD" 2035-01-14)"
check "a date in the past has no slots" "" "$(free_slots "$HADDAD" 2020-01-06)"
check "winter 09:00 Beirut is 07:00 UTC" "2035-01-08 07:00" \
  "$(q "SELECT to_char(min(slot_start) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') FROM get_free_slots('$HADDAD', '2035-01-08')")"
check "summer 09:00 Beirut is 06:00 UTC" "2035-07-02 06:00" \
  "$(q "SELECT to_char(min(slot_start) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') FROM get_free_slots('$HADDAD', '2035-07-02')")"
check "today at 11:10 only offers 11:30 and later" "11:30 12:00 12:30 13:00 13:30 14:00 14:30 15:00 15:30 16:00 16:30" \
  "$(q_frozen "SELECT string_agg(local_time, ' ' ORDER BY slot_start) FROM get_free_slots('$HADDAD', '2035-01-08')")"
book "$HADDAD" P-1 '2035-01-08 10:00+02' >/dev/null
check "a booked slot disappears" "${ALL_SLOTS/10:00 /}" "$(free_slots "$HADDAD" 2035-01-08)"
check "the other doctor still has all slots" "$ALL_SLOTS" "$(free_slots "$KHOURY" 2035-01-08)"
check "an unknown doctor is an error, not an empty day" "ERROR:  P0001" \
  "$(q_err "SELECT * FROM get_free_slots('Dr. Demo Hadad', '2035-01-08')")"

echo; echo "-- book_appointment"
reset
check "a free slot returns ok with the appointment id" "ok|1" \
  "$(q "SELECT result, appointment_id FROM book_appointment('$HADDAD', 'P-1', '2035-01-08 10:00+02')")"
check "it is stored as a 30-minute booked appointment" "$HADDAD|P-1|2035-01-08 10:00|00:30:00|booked" \
  "$(q "SELECT doctor, patient_ref, to_char(lower(during) AT TIME ZONE 'Asia/Beirut', 'YYYY-MM-DD HH24:MI'), upper(during) - lower(during), status FROM appointments")"
check "DOUBLE BOOKING returns slot_taken" "slot_taken" "$(book "$HADDAD" P-2 '2035-01-08 10:00+02')"
check "double booking left exactly one booked row" "1" "$(booked_count)"
check "a time without UTC offset is read as Beirut time" "slot_taken" "$(book "$HADDAD" P-2 '2035-01-08 10:00')"
check "the same moment written in UTC is the same slot" "slot_taken" "$(book "$HADDAD" P-2 '2035-01-08T08:00:00.000Z')"
check "first slot of the day (09:00) is bookable" "ok" "$(book "$HADDAD" P-3 '2035-01-08 09:00+02')"
check "last slot of the day (16:30) is bookable" "ok" "$(book "$HADDAD" P-4 '2035-01-08 16:30+02')"

reset
check "OUTSIDE HOURS: 08:30 is too early" "outside_hours" "$(book "$HADDAD" P-1 '2035-01-08 08:30+02')"
check "OUTSIDE HOURS: 17:00 is closing time" "outside_hours" "$(book "$HADDAD" P-1 '2035-01-08 17:00+02')"
check "OUTSIDE HOURS: Sunday is closed" "outside_hours" "$(book "$HADDAD" P-1 '2035-01-14 10:00+02')"
check "OUTSIDE HOURS: 10:15 is not on the 30-minute grid" "outside_hours" "$(book "$HADDAD" P-1 '2035-01-08 10:15+02')"
check "PAST DATE returns in_past" "in_past" "$(book "$HADDAD" P-1 '2020-01-06 10:00+02')"
check "past date outside hours is still in_past" "in_past" "$(book "$HADDAD" P-1 '2020-01-05 03:00+02')"
check "earlier today is in_past" "in_past" \
  "$(q_frozen "SELECT result FROM book_appointment('$HADDAD', 'P-1', '2035-01-08 11:00+02')")"
check "none of the refused bookings stored a row" "0" "$(q "SELECT count(*) FROM appointments")"
check "later today is ok" "ok" \
  "$(q_frozen "SELECT result FROM book_appointment('$HADDAD', 'P-1', '2035-01-08 11:30+02')")"
check "a missing start time is an error" "ERROR:  P0001" \
  "$(q_err "SELECT * FROM book_appointment('$HADDAD', 'P-1', NULL)")"

echo; echo "-- cancel_appointment"
reset
book "$HADDAD" P-1 '2035-01-08 10:00+02' >/dev/null
check "another patient cannot cancel it" "not_found" "$(q "SELECT cancel_appointment(1, 'P-2')")"
check "it is still booked after that attempt" "1" "$(booked_count)"
check "an unknown id returns not_found" "not_found" "$(q "SELECT cancel_appointment(999, 'P-1')")"
check "the right patient can cancel" "ok" "$(q "SELECT cancel_appointment(1, 'P-1')")"
check "cancelling twice returns already_cancelled" "already_cancelled" "$(q "SELECT cancel_appointment(1, 'P-1')")"
check "the slot is offered again" "$ALL_SLOTS" "$(free_slots "$HADDAD" 2035-01-08)"
check "the slot can be booked again" "ok" "$(book "$HADDAD" P-2 '2035-01-08 10:00+02')"

echo; echo "-- Two concurrent bookings (two open transactions, same slot)"
for ending in COMMIT ROLLBACK; do
  reset
  open_session_a
  echo "BEGIN; SELECT result FROM book_appointment('$HADDAD', 'P-A', '2035-01-08 10:00+02');" >&3
  check "[$ending] A has booked but not finished its transaction" "yes" \
    "$(wait_for_sessions 1 "application_name = 'session_a' AND state = 'idle in transaction'")"
  PGAPPNAME=session_b psql -X -qAt -d "$TEST_DB" \
    -c "SELECT result FROM book_appointment('$HADDAD', 'P-B', '2035-01-08 10:00+02')" >"$tmp/b.out" 2>&1 &
  session_b=$!
  check "[$ending] B is really waiting for A" "yes" \
    "$(wait_for_sessions 1 "application_name = 'session_b' AND wait_event_type = 'Lock'")"
  echo "$ending;" >&3
  close_session_a
  wait "$session_b"
  check "[$ending] A got ok" "ok" "$(cat "$tmp/a.out")"
  if [[ $ending == COMMIT ]]; then
    check "[$ending] B got slot_taken" "slot_taken" "$(cat "$tmp/b.out")"
    check "[$ending] only A is booked" "P-A" "$(q "SELECT string_agg(patient_ref, ',') FROM appointments WHERE status = 'booked'")"
  else
    check "[$ending] B got ok, because A gave the slot up" "ok" "$(cat "$tmp/b.out")"
    check "[$ending] only B is booked" "P-B" "$(q "SELECT string_agg(patient_ref, ',') FROM appointments WHERE status = 'booked'")"
  fi
done

echo; echo "-- clinic_n8n.sql on a database from before the offered column"
load_n8n() { psql -X -q -v ON_ERROR_STOP=1 -d "$TEST_DB" -f "$SQL_DIR/03-clinic_n8n.sql" 2>&1 | grep -v NOTICE; }
load_n8n; q "ALTER TABLE pending_actions DROP COLUMN IF EXISTS offered" >/dev/null
q "INSERT INTO pending_actions (channel, user_ref, stage, action) VALUES ('chat', 'P-OLD', 'collecting', 'book')" >/dev/null
load_n8n
check "re-running adds the column and keeps the old row, not marked as an offer" "P-OLD|f" "$(q "SELECT user_ref, offered FROM pending_actions")"
load_n8n
check "running it once more changes nothing" "P-OLD|f" "$(q "SELECT user_ref, offered FROM pending_actions")"

echo; echo "-- Rush: 20 clients race for the same 5 slots at once"
reset
open_session_a
echo "SELECT pg_advisory_lock(1);" >&3     # closed starting gate
wait_for_sessions 1 "application_name = 'session_a' AND state = 'idle' AND query LIKE '%advisory%'" >/dev/null
clients=()
for i in $(seq 1 20); do
  PGAPPNAME=rush psql -X -qAt -d "$TEST_DB" >"$tmp/rush.$i" 2>&1 <<SQL &
SELECT pg_advisory_lock_shared(1) \g /dev/null
SELECT result FROM book_appointment('$HADDAD', 'P-$i', '2035-01-08 09:00+02');
SELECT result FROM book_appointment('$HADDAD', 'P-$i', '2035-01-08 09:30+02');
SELECT result FROM book_appointment('$HADDAD', 'P-$i', '2035-01-08 10:00+02');
SELECT result FROM book_appointment('$HADDAD', 'P-$i', '2035-01-08 10:30+02');
SELECT result FROM book_appointment('$HADDAD', 'P-$i', '2035-01-08 11:00+02');
SQL
  clients+=($!)
done
check "all 20 clients are at the starting gate" "yes" \
  "$(wait_for_sessions 20 "application_name = 'rush' AND wait_event = 'advisory'")"
echo "SELECT pg_advisory_unlock(1);" >&3   # open it
wait "${clients[@]}"
close_session_a
check "100 attempts gave 5 ok, 95 slot_taken and no errors" "5 ok, 95 slot_taken, 0 other" \
  "$(cat "$tmp"/rush.* | awk '{n[$0]++} END {printf "%d ok, %d slot_taken, %d other", n["ok"], n["slot_taken"], NR-n["ok"]-n["slot_taken"]}')"
check "the database holds exactly 5 booked rows" "5" "$(booked_count)"

echo
echo "$passed passed, $failed failed"
[[ $failed -eq 0 ]]
