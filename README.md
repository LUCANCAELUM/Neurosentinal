# NeuroSentinel

Seizure diary and care-sharing web app. Release 0.1.

> **Not a medical device.** NeuroSentinel does not detect, predict, diagnose or prevent seizures.
> It does not call, text or notify anyone. In an emergency, call your local emergency number.

## Contents
[Features](#features) · [Quick start](#quick-start) · [Using the app](#using-the-app) ·
[Roles](#roles-and-permissions) · [EEG import](#eeg-import) · [Patterns](#patterns) ·
[Offline](#offline-behaviour) · [Configuration](#configuration-and-deployment) · [API](#api) ·
[Structure](#project-structure) · [Testing](#testing) · [Security](#security-and-privacy) ·
[Limitations](#limitations-and-roadmap) · [Troubleshooting](#troubleshooting)

## Features

| Area | What it does |
|---|---|
| Diary | Seizures, auras, sleep, medications and doses |
| Emergency | Seizure timer with 5-minute warning, first aid, personal safety plan, call button |
| Care sharing | Patient grants and removes access; in-app help alert and acknowledgement |
| Review | Label events; clinician labels take precedence and history is kept |
| Patterns | Time of day, weekday, spacing, clusters, sleep comparison |
| EEG | CSV import, trace preview, band power, basic quality checks, labelled simulation |
| Data | JSON export, account deletion, activity log |
| Access | Fits phone screens, installable, larger-text option |

## Quick start

Needs Python (tested on 3.13).

```bash
cd neurosentinel
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python run.py
```

Open <http://127.0.0.1:8000>. The database `neurosentinel.db` is created in the current folder.
No demo accounts are included.

**Stack:** Python, Flask, Pydantic, SQLite, NumPy, SciPy; plain JavaScript with no build step.

## Using the app

**Try care sharing**
1. Create a caregiver account.
2. In a private window, create a patient account.
3. As the patient, open **Settings → People with access** and add the caregiver's email.
4. Press **Ask for help**. The caregiver sees the alert while their app is open.

| Tab | Purpose |
|---|---|
| Overview | 30-day event and dose counts, last sleep, recent events |
| Log | Add seizures, auras, sleep, medications and doses |
| Patterns | History statistics and all events |
| EEG | Simulation and imported recordings |
| Emergency | Timer, first aid, safety plan |
| Settings | Text size, access, export, activity log, account deletion |

**Event labels:** Confirmed, Suspected, Not a seizure, Insufficient information.
Events labelled *Not a seizure* are left out of counts and patterns.

**Status messages:** *Monitoring: off* and *Forecast: Unavailable* are permanent in this release,
because neither feature exists. An empty diary does not mean no seizures occurred.

## Roles and permissions

| Action | Patient (own data) | Caregiver (granted) | Clinician (granted) |
|---|:---:|:---:|:---:|
| View seizures, auras, alerts, safety plan | ✓ | ✓ | ✓ |
| View sleep, medication, doses, EEG, patterns | ✓ | – | ✓ |
| Add seizures and auras | ✓ | ✓ | – |
| Add sleep, medication, doses, alerts, EEG | ✓ | – | – |
| Label seizures | ✓ | – | ✓ |
| Acknowledge alerts | ✓ | ✓ | ✓ |
| Delete records, edit plan, manage access, export | ✓ | – | – |

Clinician accounts are **not verified**. Grant access only to people you know.

## EEG import

Header row of channel names, then one row per sample, in microvolts:

```csv
Fp1,Fp2,O1,O2
12.4,11.9,-3.1,-2.8
13.0,12.2,-2.7,-2.5
```

| Limit | Value |
|---|---|
| Sampling rate (entered at upload) | 100–2000 Hz |
| Minimum length | 4 seconds |
| Maximum | 32 channels, 500,000 samples, 8 MB request |

- **Bands (Hz):** delta 0.5–4, theta 4–8, alpha 8–13, beta 13–30, gamma 30–45
- **Method:** Welch's method, shown as each band's share of 0.5–45 Hz power
- **Quality flags:** flat signal, clipping, very large amplitude (over 500 µV peak to peak)
- **Preview:** first 10 seconds
- **Stored:** the summary and preview only; keep your original file

No filtering, artifact removal or event detection is performed. Band power is not a diagnosis.

## Patterns

| Output | Shown when |
|---|---|
| Time of day, weekday, median gap, events within 24 h | At least 5 events |
| Short sleep (under 6 h) compared with other nights | At least 5 nights in each group |

These are counts of logged entries. An association is not a cause.

## Offline behaviour

| Situation | Result |
|---|---|
| Add a diary entry | Queued on the device, uploaded once when back online |
| View records | Last saved copy, marked **Offline** |
| Ask for help | **Not sent**; the app says so |
| Settings changes, reviews, EEG upload | Need a connection |

The queue uploads when the connection returns or the app is next opened.
Offline loading requires `localhost` or HTTPS.

## Configuration and deployment

| Variable | Default | Purpose |
|---|---|---|
| `NS_DATABASE` | `neurosentinel.db` | SQLite file path |
| `NS_SECURE_COOKIES` | off | Set to `1` when served over HTTPS |

`run.py` listens on this computer only and is for local use.

A `Dockerfile` (Gunicorn, non-root) is included but **has not been built or tested**:

```bash
docker build -t neurosentinel .
docker run -p 8000:8000 -v ns-data:/data neurosentinel
```

Put it behind an HTTPS proxy. The image sets secure cookies, so sign-in over plain HTTP
on a remote host will not work.

## API

Base path `/api/v1`. JSON in and out, except EEG upload (multipart).
Sign-in uses the `ns_session` cookie. Every write needs the header `X-NS: 1`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/register` | `email`, `name`, `password`, `role` |
| POST | `/login` · `/logout` | Start or end a session |
| GET | `/me` | Current user and accessible patients |
| DELETE | `/me` | Delete account (`password`) |
| GET | `/patients/{id}/overview` | Records, plan and patterns, filtered by role |
| POST | `/patients/{id}/records` | Add a record |
| DELETE | `/patients/{id}/records/{rid}` | Delete a record |
| POST | `/patients/{id}/records/{rid}/reviews` | `label` |
| POST | `/patients/{id}/members` | Grant access (`email`) |
| DELETE | `/patients/{id}/members/{mid}` | Remove access |
| PUT | `/patients/{id}/safety-plan` | `emergency_number`, `notes` |
| POST | `/patients/{id}/eeg` | `file`, `rate` |
| GET | `/patients/{id}/export` | Download records and safety plan |

**Record format**

```json
{
  "kind": "seizure",
  "occurred_at": "2026-12-10T21:30:00+03:00",
  "body": {"duration_seconds": 90, "awareness": "impaired", "description": ""},
  "client_id": "optional-unique-id"
}
```

| `kind` | `body` fields |
|---|---|
| `seizure` | `duration_seconds` (or null), `awareness` (`aware`, `impaired`, `unknown`), `description` |
| `aura` | `symptom` |
| `sleep` | `hours` (0–24); `occurred_at` is wake time |
| `medication` | `name`, `dose` |
| `dose` | `medication_id`, `status` (`taken`, `missed`) |
| `alert` | `message` |

Timestamps need a UTC offset and cannot be in the future. A repeated `client_id` is stored once.

**Errors** return `{"error": "..."}`: 400 bad request, 401 signed out, 403 not allowed,
404 not found or no access, 409 email in use, 413 too large, 422 invalid, 429 too many sign-ins.

## Project structure

```
neurosentinel/
├── run.py              Local entry point
├── requirements.txt
├── Dockerfile
├── server/
│   ├── app.py          Routes, sessions, permissions
│   ├── db.py           Schema
│   ├── models.py       Input validation
│   ├── patterns.py     History statistics
│   └── eeg.py          CSV parsing and band power
├── web/
│   ├── index.html
│   ├── app.js          All views and offline queue
│   ├── style.css
│   ├── sw.js           Offline app shell
│   └── manifest.webmanifest, icon.svg
├── tests/test_app.py
└── docs/STATUS.md      Progress against the product brief
```

## Testing

```bash
pip install pytest
python -m pytest
```

11 tests cover sign-in protection, permissions, review precedence, validation, duplicate
uploads, account deletion, pattern thresholds and EEG analysis.

## Security and privacy

**In place:** hashed passwords; 7-day sessions in HttpOnly, SameSite=Strict cookies;
write-request header check; sign-in throttling (5 failures in 5 minutes); parameterised
queries; strict input validation; Content Security Policy.

**Missing before real patient use:**
- HTTPS hosting, encryption at rest, backups
- Email verification, password reset, multi-factor sign-in
- Clinician verification
- Independent security review
- Data-protection compliance (in Kenya, the Data Protection Act, 2019)
- Clinical review of safety wording

Offline copies on a device are **not encrypted**. Signing out removes saved records,
but entries not yet uploaded stay on the device.

## Limitations and roadmap

Not built: native Android/iOS apps, push or SMS alerts, medication reminders, live EEG,
wearables or other hardware, seizure detection or forecasting, 3D brain model, event
reconstruction, smart-home control, voice assistant, admin dashboard, research platform.

Next steps:
1. SMS or push alerts with delivery confirmation
2. Pilot with a few patients and a neurologist
3. Integrate one device and collect consented data
4. Research detection under ethics approval

See [docs/STATUS.md](docs/STATUS.md) for module-by-module status.

## Troubleshooting

| Problem | Fix |
|---|---|
| `ModuleNotFoundError` | Activate the virtual environment and reinstall requirements |
| Port 8000 in use | Change `port` in `run.py` |
| Signed out straight after signing in | Unset `NS_SECURE_COOKIES` for local HTTP |
| Phone cannot reach the app | Expected with `run.py`; deploy behind HTTPS |
| Old screen after an update | Reload while online |
| Forgotten password | No reset yet |

## License

No license has been chosen yet.
