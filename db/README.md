# Dental clinic demo: booking database

PostgreSQL 17 in its own container, for a demo with **fake data only**. It is separate from n8n: own container (`dental-booking-db`), own volume (`dental_booking_pgdata`), own network.

Clinic rules: Mon-Sat, 09:00-17:00, 30-minute slots, timezone Asia/Beirut.

| File | What it is |
|---|---|
| `docker-compose.yml` | The Postgres service |
| `.env` / `.env.example` | Password and port (`.env` is git-ignored) |
| `schema.sql` | Tables and constraints |
| `functions.sql` | `get_free_slots`, `book_appointment`, `cancel_appointment` |
| `clinic_n8n.sql` | Extra tables for the n8n workflows |
| `../tests/db/run_tests.sh` | The tests |

## Run it

Run these in PowerShell, from this folder (`db`).

1. Only if there is no `.env` yet: create it, then fill in every value (database `dental_demo`, user `dental`, port `5433`, your own password).

   ```powershell
   Copy-Item .env.example .env
   ```

2. Start the database. The first start creates the tables, functions and two demo doctors.

   ```powershell
   docker compose up -d --wait
   ```

3. Run the tests. They use a throwaway database, so your demo data is not touched.

   ```powershell
   docker compose exec -T db bash /tests/run_tests.sh
   ```

To open a SQL prompt:

```powershell
docker compose exec db sh -c 'psql -U $POSTGRES_USER $POSTGRES_DB'
```

## Connect from the n8n container

Create a **Postgres** credential in n8n with:

| Field | Value |
|---|---|
| Host | `host.docker.internal` |
| Port | `5433` |
| Database | `dental_demo` |
| User | `dental` |
| Password | `POSTGRES_PASSWORD` from `.env` |
| SSL | Disable |

This needs no change to the n8n container. n8n runs on Docker's default `bridge` network, and Docker Desktop's `host.docker.internal` leads from there to the port published on this PC. Do not use `localhost`: inside the n8n container that means n8n itself.

### Optional: a shared Docker network

Not needed, and **not done**, because it changes the n8n container's network settings (without a restart):

```powershell
docker network connect dental-booking-demo_default n8n
```

The host is then `dental-booking-db` and the port `5432`. You would have to repeat it whenever the n8n container is recreated.

## Queries for n8n

Use the Postgres node with **Execute Query**, and pass values as query parameters (`$1`, `$2`, ...). Never paste chat text into the SQL itself.

Demo doctors: `Dr. Demo Haddad` and `Dr. Demo Khoury`. The name must match exactly; an unknown doctor raises an error.

### Was this message already handled?

```sql
WITH ins AS (
  INSERT INTO processed_messages (channel, message_id) VALUES ($1, $2)
  ON CONFLICT DO NOTHING RETURNING 1)
SELECT EXISTS (SELECT 1 FROM ins) AS is_new;
```

Always returns one row. Continue only when `is_new` is true.

### Free slots

```sql
SELECT * FROM get_free_slots($1, $2);   -- doctor, date such as 2035-01-08
```

Returns `slot_start`, `slot_end` and `local_time`. Show `local_time` (Beirut time, such as `09:30`) to the patient, and pass `slot_start` back when booking. n8n may display `slot_start` in UTC, two or three hours earlier; it is the same moment.

A closed or full day returns no rows. Turn on **Always Output Data** in the node's settings if the workflow should continue in that case.

### Book

```sql
SELECT * FROM book_appointment($1, $2, $3);   -- doctor, patient ref, start
```

Returns one row with `result` and `appointment_id` (only filled when `ok`):

| `result` | Meaning |
|---|---|
| `ok` | Booked |
| `slot_taken` | Someone else has this slot, or got it first |
| `outside_hours` | Closed, or not a valid slot start (such as 10:15) |
| `in_past` | The start time has passed |

A start without an offset (`2035-01-08 10:00`) is read as Beirut time.

### Cancel

```sql
SELECT cancel_appointment($1, $2) AS result;   -- appointment id, patient ref
```

Returns `ok`, `not_found` or `already_cancelled`. The patient ref must match the booking. The slot is free again straight away.

## Change something later

- **Clinic hours or functions:** edit `functions.sql` (the hours are in `clinic_slots`), then load it again. Data is kept.

  ```powershell
  docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U $POSTGRES_USER -d $POSTGRES_DB -f /docker-entrypoint-initdb.d/02-functions.sql'
  ```

- **Doctors:** `INSERT INTO doctors (name) VALUES ('Dr. Demo Saab');`
- **Tables or password:** `schema.sql` and `POSTGRES_PASSWORD` are only read when the volume is empty. On the existing database, make the change with SQL (`ALTER TABLE`, `ALTER USER`) after a backup.
- **Never run `docker compose down -v`:** it deletes the volume with all bookings. Plain `docker compose stop` and `up -d` keep the data.
- **Moved this folder?** Run `docker compose up -d --wait` again from the new location, without changing the project name or volume name in `docker-compose.yml`. Bookings are kept in the volume.

## Limits

- The `dental` user is the database superuser. Fine for a local demo with fake data, not for real patients.
- The database is reachable from this PC only (`127.0.0.1`), not from other devices.
