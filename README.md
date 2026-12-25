# PlaceJobs Alert

**Live location job scanner for malls, hospitals, government offices, rehab centres, corporate offices, hotels, and universities — showing official contact details and job openings from the last 30 days.**

![PlaceJobs schematic](placejobs-schematic.svg)

## Live App & Architecture
- **Live Web Radar & Backend API:** https://placejobs-alert-569968261567.asia-southeast1.run.app
- **Backend API (`server.js`, `jobDiscovery.js`):**
  - Uses **Google Places API (New)** (`places:searchNearby` with `POPULARITY` ranking + strict `includedPrimaryTypes` + prominence filtering) to identify verified real establishments and fetch official phone numbers, websites, addresses, and Google Maps links.
  - **3-layer job & contact discovery (≤ 30 days only):**
    1. Official employer website & `/careers` page inspection for schema.org `JobPosting` JSON-LD and public HR contact emails.
    2. Optional live job aggregator adapters (`SERPAPI_API_KEY` for Google Jobs, `RAPIDAPI_KEY` for JSearch) with employer-name matching.
    3. Country-aware, exact-phrase 30-day portal search links (India portals: Naukri, Indeed India, `gov.in`/`ncs.gov.in`; Gulf portals: Naukrigulf, GulfTalent, Bayt, Indeed; Global: LinkedIn Jobs, Google Jobs).
- **Web Companion (`src/`):** Mobile-friendly live Google Maps radar, tap-to-call / email HR buttons, verified live postings, collapsible manual portal searches, browser notifications (live openings only), and Google Sign-In alert tracking (`firestore.rules`).
- **Native Android App (`android/`):** Kotlin + Jetpack Compose app with `FusedLocationProviderClient` balanced-power background service (`LocationScanService`), dwell detection (`DwellDetector`), boot restart (`BootReceiver`), rich job + contact notifications (`JobAlertNotifier`), and Xiaomi/HyperOS setup checklist.
- **Manual CLI Prototype (`app.py`):** Original zero-dependency Python 3.10+ CLI + SQLite prototype with Google Timeline JSON import.

## Get the Android APK
1. Every push to `main` runs `.github/workflows/build-and-test.yml` and builds a downloadable **`placejobs-alert-debug-apk`** artifact under the repository's **Actions** tab.
2. Or open `android/` in Android Studio and run `gradle assembleDebug` (`android/app/build/outputs/apk/debug/app-debug.apk`).

## Run Locally

### Node.js Backend + Web Companion (Node 22+)
```bash
npm install
# Create .env with VITE_GOOGLE_MAPS_API_KEY and GOOGLE_MAPS_API_KEY
# Optional: SERPAPI_API_KEY or RAPIDAPI_KEY for live cross-portal job parsing
npm run build
npm start               # http://localhost:8080
npm run test:backend    # backend unit tests
```

### Python Manual CLI Prototype (Python 3.10+, stdlib only)
```bash
python3 app.py demo
python3 app.py checkin "Example Hospital" --category Hospital --city Muscat
python3 app.py alerts
python3 app.py status 1 saved
python3 app.py import-timeline examples/sample_timeline.json
python3 app.py serve --port 8000
python3 -m unittest discover -s tests
```

## Honest Limits & Privacy
- **Verified vs. manual search:** Notifications fire only when verified live postings (≤ 30 days) are found. Without a live job-search API key (`SERPAPI_API_KEY` / `RAPIDAPI_KEY`), automatic discovery relies on structured `JobPosting` data published on an establishment's official website, with exact-match manual portal links as backup.
- **Google Maps Platform compliance:** Only `placeId` is stored for cooldowns/mutes; fresh establishment attributes are fetched on demand.
- **Verify every posting** — employer, date, eligibility, licence rules — on the official source before applying. **Never pay a recruiter fee.**
- **`Timeline.json` is your full location history.** Never commit or share it publicly.

## Licence
MIT — see `LICENSE`.

Copyright (c) 2026 Gaurav Birwatkar.
