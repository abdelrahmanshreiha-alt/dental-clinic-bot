# Dental clinic chat bot (n8n DEMO, fake data only)

Text-only appointment assistant: free times, book, cancel, in English and Lebanese Arabic (Arabizi is understood and answered in Arabic script).

## Architecture
Chat Trigger -> Normalize -> dedup + load pending action and opening hours -> emergency and yes/no check (code) -> Gemini -> validate (code) -> SQL -> Write reply -> clinic-send

- **Gemini** (`gemini-3.5-flash-lite`, free tier) only returns `{intent, date, time, doctor, day_text}`. It never writes replies or SQL.
  - Intents: book, cancel, availability, my_appointments, greeting, how_are_you, thanks, identity, medical, emergency, price, clinic_info, hours, off_topic, unclear.
  - doctor: haddad | khoury | null.
- **Postgres functions** do the booking: `get_free_slots`, `book_appointment`, `cancel_appointment`. Clinic hours live only in `clinic_slots`: Mon-Sat 09:00-17:00, 30-minute slots, Asia/Beirut.
- **All patient texts are in one node, `Write reply`** (3 variations, 2 for the less common ones, picked at random but never the one this user saw last: `user_languages.last_texts`). Other nodes only pass a message key and values. Only exception: the crash text, in `Crash reply`.
- **Emergencies**: face swelling, trouble breathing and heavy bleeding are caught by word patterns in `Check confirmation`, before Gemini, in English, Arabic and Arabizi. Gemini judges everything else that may be urgent.
- **Offers**: a text that ends by offering an appointment carries the invisible marker `{offer}`. It is stored as a pending row with `offered = true`; only a yes right after it starts a booking (asks day, time, doctor). Any other reply clears it.
- **Checked at once**: `Validate Gemini JSON` checks a time as soon as it is given, also before the day is known: `time_outside` (first and last appointment) or `time_between` (closest slots). A bad value is never saved. A day with nothing free says why: `closed_day`, `full_day` or `today_over` (only when today's last slot has passed). With a bad time too, `also_outside` comes first.
- **Next free day**: those three texts offer it and store it in `pending_actions.next_date`. A yes right after only picks that day (free times or the usual confirmation follow, without Gemini); a no asks for another day; any other reply forgets it.
- **"hl2", "b3ed shoy", "هلق", "right now"** mean today, decided by code (`given.now`). A named day wins. "هلا" is left out: it also means hello.
- **One question per reply**: while a booking or cancellation is open, a question gets its `*_open` text (no question of its own), then the open question in the same paragraph (`back_to_booking`). `got_it` replaces `missing` once something is known, and repeats it.
- **"مواعيدي" / "my appointments"** lists the user's upcoming appointments. Matched by code, not Gemini, because the crash text tells patients to send it.
- **Questions about an existing booking** ("emta maw3ade?", "shu hajzet?", "ana mn shiy hajzet 3ala 11 w nos nseet?") list the appointments, and say so if there is none at that time. Caught by patterns in `Check confirmation`; Gemini's `my_appointments` covers other wordings. The answer never offers a new booking; an open question is asked again after the list.
- **Only what the patient said**: `Check confirmation` reads the times and doctor names in the message (`given`). `Validate Gemini JSON` drops any value from Gemini that has no basis there, and asks again. Exact times ("w nos", "وربع", "ella rebe3", 11:10) come from the code, never rounded. Gemini is not sent the earlier values: it copied them into its answers.
- **day_text**: the exact words Gemini read the day from. The day counts only if they are whole words copied from this message and at least one could name a day (`given.tokens`: not a time, doctor, yes/no or polite word). So "tnann" works without a list of spellings, and "3a 11 ya habibi" gives no day. Not covered: Gemini making up a day and quoting some other unrelated word for it; the confirmation still shows the day.
- A time picked from the free times just shown is booked on the day of that list (named in the list and in the confirmation).
- **Yes**: `YES` words count for offers and confirmations. `YES_CONFIRM` (sa7, mazbout, tamem, ok...) counts only while a confirmation is open and only as the whole message. With a question mark nothing is a yes.
- **Language**: the last reply's language is kept in `user_languages`, so "eee", "11" or "ok" never switches it. An Arabic conversation switches to English only on a word of the `ENGLISH` list.
- **Opening hours**: change them only in `clinic_slots`. `Check confirmation` turns them into one value, `hours_text`, used by every text (`{hours}`) and by the Gemini prompt.
- **Sender ID**: a message without a session ID is rejected right after `Normalize` (nothing stored, no Gemini). Otherwise all such senders would share the user `chat:undefined`.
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
- Tables: doctors, appointments, processed_messages, pending_actions, user_languages, workflow_errors. A chat user is `chat:<sessionId>` in `appointments.patient_ref`.
- n8n credentials: `Clinic Postgres` and `Google Gemini(PaLM) Api account`.
- Not ours, do not touch: `cedar-postgres` (port 5432), credential `Postgres account`, containers `n8n_before_limit` and `n8n_old_20261229`, and the other 12 workflows.

## Files
This folder (`Desktop\dental-clinic-bot`) is the project. Run every command below from here, in Git Bash.
- `workflows/`: `clinic-main.json`, `clinic-send.json`, `clinic-error.json`, same nodes as in n8n. Export again after editing in the UI.
- `db/`: `docker-compose.yml`, `.env` (password, never commit), `.env.example`, `schema.sql`, `functions.sql`, `clinic_n8n.sql` (pending_actions, user_languages, workflow_errors; safe to re-run), `README.md` (SQL queries, credential settings). A new, empty volume loads all three SQL files by itself.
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
1. `node tests/offline.js`: checks every text, the offer markers and that every node has a crash path. `node tests/emergency.js`: the emergency patterns. `node tests/messages.js`: exact patient messages (times, corrections, yes words, language, questions about a booking), also with a wrong Gemini answer. `node tests/details.js`: bad times and days, "now", the next free day, one question per reply, no repeated variation. No n8n, database or Gemini.
2. `bash tests/fake-gemini/run.sh` (about 2 minutes; not in the last hour before midnight): the real workflows in a throwaway n8n and Postgres (`cltest-*`) with a scripted Gemini. Covers Gemini failures, invalid JSON, expiry, security. Removes everything afterwards.
3. From `db/`: `MSYS_NO_PATHCONV=1 docker compose exec -T db bash /tests/run_tests.sh`: booking functions, in a throwaway database.

Against the real n8n, database and Gemini (ask first; the chat is public while published):
1. `bash tests/live.sh` (about 11 minutes): publishes clinic-main, runs `live.js` (6 s between calls) and `live-expiry.js`, and always unpublishes again, also when it fails or is killed. It lists the rows it made and deletes nothing.
2. Show the owner those rows, then delete only the ones whose user starts with `test-` (`chat:test-` in appointments). Rows of other sessions are not ours.
3. `node tests/live-gemini-failure.js`: only while a copy with a wrong model name is imported. Restore the real file afterwards. The fake Gemini suite covers the same case without this.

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
Then: messages without a sender rejected, opening hours in one value, clinic_info wording (owner's exact sentence, although "تسأل" is masculine).
Then, after the owner's test chat (session 31f12): questions about an existing booking, only values the patient gave, more yes words, language memory, exact times. 11 messages in the fake Gemini suite now name the doctor or day that its Gemini answers with, and "ok" became a yes (owner agreed).
Then: day_text (owner's rule). Not yet run against the real Gemini.
Then, after the second test chat (session f7c16; its "two replies" were two texts glued together in one message): details checked at once, "now" is today, next free day, one question per reply, no repeated variation. Texts approved by the owner. Imported into the real n8n (unpublished) and the two new columns added to the real database on 29 Dec 2026.
Last run: offline 330 texts, emergency 101, messages 397, details 573, database 63, fake Gemini 166, all passed. Not run live.
Earlier run: offline 260 texts, emergency 101, messages 397, database 63, fake Gemini 149, all passed. Before day_text, live: 88 of 90, expiry 1 passed. The two: an English reply to "nhar l tanen" (fixed afterwards, not run live again) and Gemini calling gibberish off_topic instead of unclear (open). live-gemini-failure.js was not run.

## Next
- Possible step 2, not decided: Gemini writes greetings, small talk and questions for missing details from the last 10 messages, with `{placeholders}` filled in by code. Needs message storage with a real 24-hour deletion (n8n executions and backups keep messages too).
- Owner: a native speaker reviews `Write reply`, above all medical and emergency. The extra variations for medical, emergency, price, clinic_info and off_topic, and their English, were not approved one by one.
- Owner: check the chat and its line breaks in the n8n editor; check the real Gemini quota in AI Studio.
- Later: WhatsApp, voice, photos. Not started.
