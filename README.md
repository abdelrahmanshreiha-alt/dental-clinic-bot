# Dental clinic chat bot

A chat assistant that books and cancels dental appointments in English and Lebanese Arabic, including Arabizi ("bde maw3ad bokra sa3a 11").

Built with n8n, PostgreSQL and Google Gemini.

> **This is a demo with fake data, built with AI-assisted development.** There is no real clinic, and there are no real patients.

## The problem

Patients who message a clinic may write in a mix of English, Arabic and Arabizi. They may also change their mind, or leave out the day or the doctor.

An AI model understands these messages well, but it can also invent a time, round "11:30" to "11:00", or say that something was booked when it was not. A booking system cannot accept that.

So in this project the AI only **reads** messages. Normal code and the database make every decision.

## How it works

```mermaid
flowchart TD
    A[Patient message] --> B{"Emergency words?<br/>(code)"}
    B -->|yes| C[Emergency text only]
    B -->|no| D{"Yes to an open<br/>confirmation? (code)"}
    D -->|yes| E[("PostgreSQL<br/>book or cancel")]
    D -->|no| F["Gemini returns JSON only:<br/>intent, date, time, doctor"]
    F --> G{"Valid, and backed by the<br/>patient's own words? (code)"}
    G -->|no| H[Drop the value or ask again]
    G -->|yes| I["Check hours, free times<br/>and own appointments (SQL)"]
    I --> J["Ask for a clear yes<br/>doctor, day, date, time"]
    E --> K[Fixed reply text]
    H --> K
    J --> K
```

The diagram shows the main path. Some messages, such as "my appointments" or "no", are also answered by code without Gemini.

## Safety design

- **The emergency check runs before the AI.** Face swelling, trouble breathing and heavy bleeding are found by code, so the emergency text is sent even if Gemini is down. Gemini can also flag other urgent messages.
- **The AI never acts.** Gemini returns a small JSON object. It never writes replies or SQL.
- **Code checks every AI answer.** The JSON must have exactly the right fields. A date, time or doctor counts only if the patient's own words support it. Invalid JSON is retried once, then the bot says it did not understand.
- **Nothing is booked or cancelled without a clear yes.** The confirmation shows the doctor, day, date and time. Code checks the yes, not the AI. A request expires after 10 minutes.
- **The database prevents double booking.** If two people confirm the same time at the same moment, only one gets it.
- **Users only see and cancel their own appointments.** SQL always uses query parameters.
- **Fixed reply texts.** The bot gives no medical advice and never says it is a person.

## Test results

Last run: 29 December 2026.

| Test | Gemini used | Result |
|---|---|---|
| Reply texts | none | 330 passed |
| Emergency patterns | none | 101 passed |
| Patient messages | none, the test gives its answer | 397 passed |
| Times, days and follow-up questions | none, the test gives its answer | 573 passed |
| Booking functions in PostgreSQL | none | 63 passed |
| Full workflows in a throwaway n8n and database | **fake Gemini** with scripted answers | 166 passed |
| Live tests on the running n8n, including the 10-minute expiry | **real Gemini** | 96 of 97 passed |

The one live failure: for "l jem3a" (Friday), Gemini chose the Friday one week too late. Two other messages with the same word in the same run got the right Friday. The code does not catch this yet, but the reply always shows the date, and nothing is booked without a clear yes.

Gemini's answers can change from run to run, so another live run may give a slightly different result.

## Known limitations

- It works only in the n8n web chat. There is no WhatsApp, voice or photo support.
- The chat has no login. Anyone who has a user's session ID could act as that user, so this is not ready for real patients.
- It cannot move an appointment. The user has to cancel it and book again.
- It does not know public holidays. Every Monday to Saturday counts as open.
- Impossible times such as "168" are ignored, and the bot asks for the time again.
- Gemini can sometimes pick the right weekday in the wrong week. The confirmation shows the date, so the user should check it.
- Arabizi has many spellings, so some messages will be misunderstood. The confirmation step is there to catch this.
- The emergency check uses word patterns and an AI model. It can miss something, and it is not a medical tool.
- The Arabic texts still need a full review by a native speaker who did not work on the project.
- It uses the free Gemini tier, which allowed 500 requests per day when this was tested. After that, messages that need Gemini get a "technical problem, please try again" reply until the limit resets. Emergency words and a yes to an open confirmation still work, because code handles them.
- The free Gemini tier is not suitable for real patient data.

## Project structure

| Folder | Content |
|---|---|
| `workflows/` | The three n8n workflows: main chat, sending replies, error logging |
| `db/` | PostgreSQL schema, booking functions and [setup guide](db/README.md) |
| `tests/` | All tests |

`CLAUDE.md` holds the working notes used with the AI coding assistant.

## Run the tests

You need Node.js. These four need no n8n, database or Gemini:

```bash
node tests/offline.js
node tests/emergency.js
node tests/messages.js
node tests/details.js
```

With Docker and Bash, this runs the real workflows in throwaway containers with a fake Gemini, and removes them afterwards:

```bash
bash tests/fake-gemini/run.sh
```
