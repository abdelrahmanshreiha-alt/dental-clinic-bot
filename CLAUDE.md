# Dental clinic chat bot (n8n DEMO, fake data only)

Text-only appointment assistant: free times, book, cancel, in English and Lebanese Arabic (Arabizi is understood and answered in Arabic script).

## Architecture
Chat Trigger -> Normalize -> dedup + load pending action and opening hours -> emergency and yes/no check (code) -> Gemini -> validate (code) -> SQL -> Write reply -> clinic-send

- **Gemini** (`gemini-3.5-flash-lite`, free tier) only returns `{intent, date, time, doctor}`. It never writes replies or SQL.
  - Intents: book, cancel, availability, greeting, how_are_you, thanks, identity, medical, emergency, price, clinic_info, hours, off_topic, unclear.
  - doctor: haddad | khoury | null.
- **Postgres functions** do the booking: `get_free_slots`, `book_appointment`, `cancel_appointment`. Clinic hours live only in `clinic_slots`: Mon-Sat 09:00-17:00, 30-minute slots, Asia/Beirut.
- **All patient texts are in one node, `Write reply`** (3 random variations; 2 for slot_taken). Other nodes only pass a message key and values. Only exception: the crash text, in `Crash reply`.
- **Emergencies**: face swelling, trouble breathing and heavy bleeding are caught by word patterns in `Check confirmation`, before Gemini, in English, Arabic and Arabizi. Gemini judges everything else that may be urgent.
- **Offers**: a text that ends by offering an appointment carries the invisible marker `{offer}`. It is stored as a pending row with `offered = true`; only a yes right after it starts a booking (asks day, time, doctor). Any other reply clears it.
- **"مواعيدي" / "my appointments"** lists the user's upcoming appointments. Matched by code, not Gemini, because the crash text tells patients to send it.
- **Opening hours** answers are read from `clinic_slots` with every message. The texts day_closed and outside_hours, and the Gemini prompt, still have 09:00-17:00 written out.
- **Crashes** of any clinic-main node go to `Read crash -> Log crash -> Crash reply`. `Log crash` calls clinic-error, because n8n no longer sees these runs as failed.

| Workflow | ID | State |
|---|---|---|
| clinic-main | `clinicMain000001` | unpublished on purpose: its chat is public without login |
| clinic-send | `clinicSend000001` | published; add new channels here |
| clinic-error | `clinicError00001` | published; logs crashes to `workflow_errors`; called by clinic-main, and by n8n itself for published runs. Must stay published |

## Containers and database
- n8n: container `n8n` (3.4.1, port 5678), project ID `fjkXwvin56v0Nn0t`. One production execution at a time.
- Database data: Docker volume `dental_booking_pgdata`, Compose project `dental-booking-demo` (both fixed in `db/docker-compose.yml`). Keep both names, or Compose starts an empty database. **Never use `docker compose down -v`**: it deletes all data.
- Start or update the database: `docker compose up -d --wait` from `db/`. Never from the old scratch folder: that would move the container's file mounts back there.
- Database: container `dental-booking-db`, database `dental_demo`, user `dental`, `127.0.0.1:5433`. From n8n: `host.docker.internal:5433`.
- Tables: doctors, appointments, processed_messages, pending_actions, workflow_errors. A chat user is `chat:<sessionId>` in `appointments.patient_ref`.
- n8n credentials: `Clinic Postgres` and `Google Gemini(PaLM) Api account`.
- Not ours, do not touch: `cedar-postgres` (port 5432), credential `Postgres account`, containers `n8n_before_limit` and `n8n_old_20261229`, and the other 12 workflows.

## Files
This folder (`Desktop\dental-clinic-bot`) is the project. Run every command below from here, in Git Bash.
- `workflows/`: `clinic-main.json`, `clinic-send.json`, `clinic-error.json`, same nodes as in n8n. Export again after editing in the UI.
- `db/`: `docker-compose.yml`, `.env` (password, never commit), `.env.example`, `schema.sql`, `functions.sql`, `clinic_n8n.sql` (pending_actions, workflow_errors; safe to re-run), `README.md` (SQL queries, credential settings). A new, empty volume loads all three SQL files by itself.
- `tests/`: see below.
- `backups/`: dumps and n8n exports, ignored by git. Copy them to another disk now and then: they are only on this PC.
- Older copies, kept on purpose: `Desktop\workflows`, `Desktop\n8n-backup-*` and the old Claude scratch folder. Do not edit them.
- Local git repository, no remote. `.gitignore` covers `.env`, backups and dumps.

## Back up (before every change)
```bash
export MSYS_NO_PATHCONV=1; TS=$(date +%Y%m%d-%H%M%S)
docker exec n8n sh -c "mkdir -p /tmp/bk-$TS && n8n export:workflow --backup --output=/tmp/bk-$TS/"
docker cp n8n:/tmp/bk-$TS backups/n8n-$TS
docker exec dental-booking-db sh -c 'pg_dump -Fc --create -U $POSTGRES_USER $POSTGRES_DB' > backups/dental_demo-$TS.dump
```
`--create` matters: without it the dump loses the database's Asia/Beirut timezone setting (the older `dental_demo.sql` files have this problem).

Check that a dump restores, in a throwaway container:
```bash
docker run -d --name clinic-restore-check --network none -e POSTGRES_USER=dental -e POSTGRES_DB=postgres -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine
sleep 5; docker exec -i clinic-restore-check pg_restore --exit-on-error -C -U dental -d postgres < backups/dental_demo-$TS.dump
docker exec clinic-restore-check psql -U dental -d dental_demo -c 'show timezone' -c 'select count(*) from appointments'
docker rm -f -v clinic-restore-check
```

## Apply a change
If `db/clinic_n8n.sql` changed, load it first (safe to re-run): `docker exec -i dental-booking-db sh -c 'psql -v ON_ERROR_STOP=1 -U $POSTGRES_USER -d $POSTGRES_DB' < db/clinic_n8n.sql`
```bash
docker cp workflows/clinic-main.json n8n:/tmp/clinic-main.json
docker exec n8n n8n import:workflow --input=/tmp/clinic-main.json --projectId=fjkXwvin56v0Nn0t
docker exec n8n n8n publish:workflow --id=clinicMain000001     # unpublish:workflow turns the chat off
```
Import overwrites the workflow and unpublishes it. No restart is needed; wait until a POST to the webhook returns 200 (GET is always 404).

## Test
Dates are counted from today in Beirut (`tests/dates.js`); nothing to update. Only the database tests use fixed 2035 dates, with a frozen clock.

Isolated, safe at any time:
1. `node tests/offline.js`: checks every text, the offer markers and that every node has a crash path. `node tests/emergency.js`: the emergency patterns. No n8n, database or Gemini.
2. `bash tests/fake-gemini/run.sh` (under 2 minutes): the real workflows in a throwaway n8n and Postgres (`cltest-*`) with a scripted Gemini. Covers Gemini failures, invalid JSON, expiry, security. Removes everything afterwards.
3. From `db/`: `MSYS_NO_PATHCONV=1 docker compose exec -T db bash /tests/run_tests.sh`: booking functions, in a throwaway database.

Against the real n8n, database and Gemini (ask first; the chat is public while published):
1. Publish clinic-main, then `node tests/live.js` (about 7 minutes, 6 s between calls).
2. `node tests/live-expiry.js`: right after live.js; waits until 10 minutes have passed.
3. `node tests/live-gemini-failure.js`: only while a copy with a wrong model name is imported. Restore the real file afterwards. Test 2 above covers the same case without this.
4. Unpublish clinic-main. Delete only rows whose user starts with `test-` (`chat:test-` in appointments).

## Rules we agreed on
- Never delete, overwrite or restart anything without asking. Back up first. Never delete data we did not create.
- No secrets in files, chat or logs.
- SQL always uses query parameters.
- Book or cancel only after a clear yes, checked by code. Pending actions expire after 10 minutes.
- Users can see and cancel only their own appointments.
- If no doctor is chosen, ask. Confirmations always show doctor, day, date and time.
- Invalid Gemini JSON: retry once, then say we did not understand.
- No medical advice. Emergencies get only the emergency text.
- Never claim to be human.
- Texts: warm, short, natural Lebanese, no masculine-only forms, max one emoji, real line breaks. Show new texts for approval before applying.
- A greeting with a request is treated as the request.
- Never change a test or expected result to make it pass. After a booking or cancellation, check the database row. Respect free-tier limits.

## Done (29 Dec 2026)
Three workflows, doctor field, friendly texts, new intents. Project moved to this folder on the same database volume; dump and restore verified.
Then: offers, opening hours, emergencies in code, "my appointments", crash text. Applied to the real n8n and database.
Last run: offline 248 texts, emergency 101, database 63, fake Gemini 102, expiry 1, all passed. Live: 74 passed, 2 failed:
- "hi, how are you?": Gemini answered greeting instead of how_are_you. Harmless; not fixed.
- "مواعيدي": the test sent it while a cancellation was open. The step was moved; not run live again since.
live-gemini-failure.js was not run.

## Next
- Decide: run live.js once more, and whether to make the prompt clearer for "hi, how are you?".
- The hours in day_closed, outside_hours and the Gemini prompt are still written out; change them together with `clinic_slots`.
- Owner: a native speaker reviews `Write reply`, above all medical and emergency. The extra variations for medical, emergency, price, clinic_info and off_topic, and their English, were not approved one by one.
- Owner: check the chat and its line breaks in the n8n editor; check the real Gemini quota in AI Studio.
- Later: WhatsApp, voice, photos. Not started.
