> **Roadmap only — this Android automatic pass-by version is a plan, not a built app. The built, working version in this repo is the manual check-in prototype.**

# PlaceJobs Alert — Android App Plan
## Automatic pass-by job alerts

**Owner:** Gaurav Birwatkar, Muscat, Oman  
**Target device first:** Xiaomi 13 Lite, Android / HyperOS  
**Date:** 16 December 2026  
**Status:** Plan only — app not built yet  
**Existing prototype:** Muse Space `placejobs-alert` (manual check-in + Google Timeline JSON import)

---

## 1. Product definition

### One-line idea
> When you pass by or stop near a mall, coffee shop, hospital, rehab centre, corporate office or other establishment, the app identifies that place from your location, searches the internet for job postings by that establishment (all job types), and sends a notification with the exact posting link.

Example notification:

> **Aster Al Raffah Hospital — near you**
> Physiotherapist posted online. Tap to open the posting.

### What it is
- A location-triggered job discovery app.
- Search-based matching: establishment name + city + job keywords.
- Alerts only for **new** postings the user has not seen.

### What it is not
- Not a Google Timeline reader. Google Timeline has **no live public API** for third-party apps, and Timeline export is manual by design. This app does not use Timeline at all for automation.
- Not an auto-apply tool. It finds and links postings; applying stays manual and reviewed.
- Not a guarantee of completeness. Job sites do not offer one clean API covering all employers.

### Target user (v1)
- One user first: Gaurav in Muscat, interested in all job types near places he visits, with optional keyword filter (e.g. physiotherapist).
- Later: job seekers who move around a city and want place-based discovery.

---

## 2. User flow

### First run / onboarding
1. Welcome screen explains: pass-by detection, job search, notifications, privacy.
2. Choose categories: Mall, Coffee shop / café, Hospital, Rehab centre, Corporate office, Hotel, School/University, Other.
3. Optional keyword filter: leave blank = all job types; or enter e.g. `physiotherapist, rehabilitation, clinical specialist`.
4. Set radius (default 150 m), dwell time (default 2 minutes stopped/slow near place), quiet hours (default 22:00–07:00).
5. Grant permissions in order, each with plain-language reason:
   - Notifications
   - Location — While in use, then upgrade to **Allow all the time** (background)
   - Physical activity (Activity Recognition) — optional, improves battery
6. Xiaomi/HyperOS checklist screen: Autostart ON, Battery = No restrictions, Location permission = Allow all the time, Notifications allowed, lock app in Recents (optional).
7. Tap **Start pass-by alerts**. Persistent low-priority notification shows service is on, with Pause button.

### Daily use
1. User walks/drives past or stops near an establishment.
2. App detects significant movement stop / geofence entry / dwell.
3. App identifies nearby establishment(s) via Google Places.
4. If place category is enabled and cooldown has expired, app requests job search for that establishment.
5. Backend/search layer returns postings with title, employer, source, date if known, and exact URL.
6. Matching engine filters: new only, keyword match if set, not dismissed, not expired/duplicate.
7. If a match exists and not in quiet hours: push notification with deep link.
8. Tap notification → Alert detail screen → **Open posting** (browser/custom tab), Save, Applied, Dismiss, Mute this place.
9. If no match: no notification. Silent log entry in History: "Checked Mall of Oman — no new postings."

### Manual fallback (always available)
- **Check this place now**: type place name or use current location.
- **Scan nearby**: list establishments within radius, tap one to search.
- This mirrors the Muse prototype and works even if background location is denied.

---

## 3. Scope: MVP vs V2

### MVP (build this first)
- Android app, Kotlin, single user, sideload APK first (no Play Store initially).
- Background location with foreground service + significant-change / dwell detection.
- Google Places Nearby Search for establishment identification.
- Categories above, radius/dwell/cooldown/quiet-hours settings.
- Job search via backend endpoint (see §6) returning posting links; if backend not ready, MVP-A uses generated search links only, MVP-B adds real result parsing.
- Notifications with deep link, Save/Applied/Dismiss/Mute.
- History / Alerts / Places / Settings screens.
- Local database (Room), no account, no cloud sync.
- HyperOS setup checklist.

### V2 (later, only if MVP proves useful)
- Accounts + cloud sync, multi-device.
- Saved places / watchlist: alert even when not nearby.
- Route mode: places along a planned route.
- Smarter ranking: salary, posted date, employer verification badge.
- Apply-assist: open posting with CV ready, never auto-submit.
- iOS version (significant-location-change is well supported on iOS).
- Play Store release with background-location declaration video.
- Employer-claimed postings / direct careers-page feeds.

### Explicitly out of scope
- Reading Google Timeline automatically.
- Scraping sites that prohibit it, bypassing logins/CAPTCHAs, or bulk harvesting.
- Auto-applying, messaging employers, or paying recruiters.
- Continuous GPS tracking / location history map for others.

---

## 4. Architecture

```text
┌──────────────────────── Android app (Kotlin) ────────────────────────┐
│                                                                      │
│  LocationEngine                                                      │
│   ├─ FusedLocationProvider (balanced power, significant change)      │
│   ├─ Activity Recognition (STILL / WALKING / IN_VEHICLE)             │
│   ├─ GeofencingClient (saved/watchlist places, V2)                   │
│   └─ Dwell detector (stopped >= dwell time within radius)            │
│            │                                                         │
│            ▼                                                         │
│  PlaceIdentifier ──► Google Places API Nearby Search                 │
│            │         (name, types, place_id, lat/lng, address)       │
│            ▼                                                         │
│  PlaceGate: category enabled? cooldown expired? muted? quiet hours? │
│            │ yes                                                     │
│            ▼                                                         │
│  JobSearchClient ──► Backend /search endpoint ──► Job sources        │
│            │                                        (see §6)         │
│            ▼                                                         │
│  MatchEngine: dedupe, new-only, keyword, ranking, false-positive     │
│            │                                                         │
│            ▼                                                         │
│  Room DB (places, visits, alerts, postings, settings)                 │
│            │                                                         │
│            ▼                                                         │
│  NotificationManager ──► Alert detail deep link ──► Posting URL      │
│                                                                      │
│  WorkManager: periodic cleanup, retry failed searches, daily digest  │
│  Foreground Service: keeps location engine alive on HyperOS          │
└──────────────────────────────────────────────────────────────────────┘
                              │ HTTPS, JSON
                              ▼
┌──────────────────────── Backend (small) ─────────────────────────────┐
│  POST /v1/search  { placeName, city, categories, keywords }          │
│  Cache (place+query, 6–24h) • Rate limiter • Source adapters         │
│  Returns: [{ title, employer, source, url, postedAt?, snippet }]     │
└──────────────────────────────────────────────────────────────────────┘
```

### Why a backend at all?
- Hide search/API keys (never ship secret keys in APK).
- Cache results so 100 pass-bys of the same mall = 1 search.
- Fix search logic without updating the app.
- Respect source rate limits centrally.

MVP can start with a tiny serverless function; no user accounts needed if requests carry only place name + city + keywords (no precise GPS, no identity).

---

## 5. Android components in detail

### 5.1 Language / stack (verify versions at build time)
- Kotlin, Jetpack Compose UI, Material 3.
- minSdk 26 (Android 8) or higher; targetSdk = latest stable required by Play at build time.
- AndroidX: Room, WorkManager, DataStore, Navigation Compose, Lifecycle.
- Google Play Services: Location (Fused + Geofencing + Activity Recognition), Places SDK or Places API (New) via backend.
- Networking: Retrofit/OkHttp or Ktor Client; JSON: Kotlinx Serialization.
- DI: Hilt or manual (keep simple for MVP).
- Exact library versions: **verify at build time** — do not hard-code from this plan.

### 5.2 Background location strategy
Goal: detect "stopped near a place" without draining battery or tracking every step.

Recommended layered approach:
1. **FusedLocationProvider, PRIORITY_BALANCED_POWER_ACCURACY**, updates only when moving significantly (e.g. displacement 100–200 m, interval minutes not seconds).
2. **Activity Recognition**: when `STILL` for dwell time after movement → trigger place check. When `IN_VEHICLE` fast → skip (driving past at speed should not alert unless user enables drive-by mode).
3. **Dwell detector**: cluster locations within radius for >= dwell minutes → one place check.
4. **GeofencingClient**: only for saved/watchlist places (V2) — Android limits geofence count (~100 per app) and radius accuracy; not suitable for "every building in Muscat".
5. **Significant-change**: Android has no direct iOS-style significant-change API; approximate with balanced-power fused location + activity transitions.

Trade-off: detection delay of 1–5 minutes is acceptable; instant alerts are not worth GPS-every-second battery cost.

### 5.3 Foreground service trade-offs
- **With foreground service (recommended for HyperOS):** reliable background detection, visible persistent notification (transparency + Play policy), user can pause. Cost: permanent notification, slightly higher battery, must declare foreground service type `location` in manifest + Play declaration.
- **Without:** WorkManager periodic checks (minimum 15 min) + geofences only; cheaper, but HyperOS may kill/defer, alerts late or missed.
- Decision: MVP uses foreground service with clear Pause/Stop; settings toggle "Battery saver mode" switches to periodic checks.

### 5.4 Place identification
- Google Places API Nearby Search (or Places SDK `findCurrentPlace` / nearby) with lat/lng + radius + included types.
- Map Google place types → app categories:
  - Mall: `shopping_mall`, `department_store`
  - Coffee shop: `cafe`, `coffee_shop`
  - Hospital: `hospital`, `medical_center` (verify type list at build)
  - Rehab centre: `physiotherapist`, health-related types + name keywords (`rehab`, `physiotherapy`)
  - Corporate office: `corporate_office`, `business_center` + name heuristics
- Pick best candidate: nearest + category match + prominence; if ambiguous (mall with 80 shops), alert at mall level, not every shop.
- Store `place_id` as stable key for cooldown/mute/history.

### 5.5 Deduplication & cooldown
- Place cooldown: default 7 days per place_id before re-searching (configurable 1–30 days).
- Posting dedupe: hash of normalised URL + title + employer.
- Alert dedupe: never notify same posting twice; re-notify only if posting materially changes (rare).
- Daily cap: default max 5 pass-by notifications/day; extra matches go to in-app inbox + optional evening digest.

### 5.6 WorkManager jobs
- Retry failed job searches with backoff (network constraint).
- Daily cleanup: expire old postings, prune location clusters.
- Optional daily digest at user time: "3 new postings near places you visited."
- Cache refresh for watchlist places (V2).

### 5.7 Notifications & deep links
- Channels: `Job alerts` (high importance), `Service status` (low, persistent), `Daily digest` (default).
- Notification actions: Open posting, Save, Dismiss.
- Deep link: `placejobs://alert/{alertId}` → Alert detail; posting opens in Chrome Custom Tab.
- Group notifications by place if multiple postings.
- Respect quiet hours: queue to inbox, notify after quiet hours only if still new that day (or digest only — user setting).

---

## 6. Backend / job search layer

### 6.1 Job sources, in priority order
1. **Official employer careers pages** — most trustworthy; search `site:employer-domain careers jobs`.
2. **Google Jobs / general web search** — broad discovery, exact posting links.
3. **Naukrigulf** — strong Gulf coverage.
4. **Indeed** (Oman/UAE) — broad, location-aware.
5. **GulfTalent, Bayt** — Gulf professional roles.
6. **LinkedIn Jobs** — useful but login-walled; link out only, do not scrape behind login.

### 6.2 Matching approach: search-based, honestly
There is no single API that answers "jobs posted by establishment X". Backend constructs queries such as:

```text
"Aster Al Raffah Hospital" jobs Muscat
"Aster Al Raffah" careers vacancy
site:naukrigulf.com "Aster" physiotherapist Muscat
```

Then filters results: employer name match (exact/fuzzy), city match, posting-like URL, date if extractable, exclude aggregator spam and expired pages where detectable.

### 6.3 No-scraping-violations guidance
- Prefer official APIs and search APIs where available; respect each site's Terms, robots rules, and rate limits.
- Do not bypass login, CAPTCHA, paywalls, or anti-bot controls.
- Do not bulk-harvest or republish full posting text; store title, employer, source, snippet, and link — send user to source.
- Cache politely; identify backend with a proper User-Agent and contact if required.
- If a source forbids automated access, use search-result links only for that source or drop it.

### 6.4 Caching & rate limits
- Cache key: normalised place name + city + keyword set. TTL 6–24 hours (jobs don't change minute-to-minute).
- Per-place and global rate limits; queue searches, never burst.
- Backend returns cached results instantly; refresh in background if stale.

### 6.5 API key handling
- Places API key: restrict by Android package + SHA-1 if used in app, or keep server-side in backend (preferred).
- Search API keys: backend only, in environment/secret manager, never in APK or Git.
- Rotate keys; set billing alerts and daily quotas.

### 6.6 Cost estimates — ESTIMATES ONLY, verify before building
> Prices change and depend on region/volume. Verify current Google Cloud / hosting pricing at build time. Figures below are planning estimates, not quotes.

| Item | MVP estimate | Notes |
|---|---|---|
| Google Places Nearby Search | Free tier / low single-digit USD/month at personal volume | Per-request pricing; cache place_id, avoid repeat calls |
| Web/search API | USD 0–50/month | Depends on provider and searches/day; caching is key |
| Backend hosting (serverless/small VPS) | USD 0–10/month | Single user MVP can run near-free |
| Push notifications | USD 0 | Local notifications; FCM free if added later |
| Play Console (if publishing) | One-time developer fee | Verify current fee; not needed for sideload MVP |
| Domain (optional) | ~USD 10–15/year | Only if public backend |

Personal-use MVP should be **near USD 0–20/month** if caching and quotas are set. A public multi-user version needs fresh costing.

---

## 7. Data model (Room, on-device)

| Table | Key fields |
|---|---|
| `places` | place_id (PK), name, category, lat, lng, address, city, first_seen, last_checked, muted_until |
| `visits` | id, place_id FK, arrived_at, left_at?, dwell_minutes, trigger (passby/manual/import) |
| `postings` | id, url_hash (unique), title, employer, source, url, posted_at?, snippet, first_seen, expires_at? |
| `alerts` | id, place_id FK, posting_id FK, created_at, notified_at?, status (new/saved/applied/dismissed), match_score |
| `search_cache` | cache_key, place_id, query, result_json, fetched_at, ttl |
| `settings` | DataStore: categories, keywords, radius_m, dwell_min, cooldown_days, quiet_start/end, daily_cap, battery_saver |

Location clusters/raw GPS: keep only as long as needed for dwell detection (hours), then delete. Do not build a permanent location-history database by default.

Backend (if any) stores only: search cache, rate-limit counters. No user location history, no identity in MVP.

---

## 8. Matching, ranking & false-positive controls

### Match score (example)
- Employer name exact match: +50
- Employer fuzzy/brand match: +30
- Same city/area: +15
- Keyword in title: +20 (or required if filter set)
- Official careers source: +15
- Posted within 30 days: +10; older/unknown date: 0; expired signals: exclude
- Recruiter repost of same role: dedupe, keep best source

Notify only if score >= threshold (default 60) **and** posting is new.

### False-positive controls
- Mall problem: alert for mall operator/anchor tenants only, not every kiosk, unless user enables "all shops".
- Generic names ("City Centre", "Al Noor") require city + category confirmation.
- Related-employer badge: "This place posted it" vs "Related employer / nearby" (as in Muse prototype).
- User feedback: Dismiss → "Wrong employer / Not relevant / Already applied" improves thresholds.
- Never alert for postings asking candidate to pay a fee — flag/remove if detected, warn user.

### Alert rules summary
- New posting only; radius default 150 m; dwell default 2 min; categories user-selected; keywords optional (blank = all job types); quiet hours respected; daily cap; place cooldown; muted places never alert.

---

## 9. Permissions, privacy & policy

### Permissions
| Permission | Why | When asked |
|---|---|---|
| `POST_NOTIFICATIONS` | Job alerts | Onboarding |
| `ACCESS_FINE_LOCATION` | Identify nearby establishment | Onboarding |
| `ACCESS_BACKGROUND_LOCATION` | Pass-by detection when app closed | After foreground granted, with explanation screen |
| `ACTIVITY_RECOGNITION` | Still/walking/vehicle, battery saving | Optional onboarding |
| `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_LOCATION` | Reliable detection service | Manifest + Play declaration |
| `INTERNET` | Places + job search | Install time |

### Play policy (if publishing later)
- Background location is heavily scrutinised: need prominent disclosure, in-app consent, declaration form + demo video showing core feature requires it.
- Foreground service type declaration required.
- Privacy policy URL required; data safety section must match actual collection.
- Sideload MVP avoids Play review but still follow the same consent/privacy standards.

### Privacy design
- Precise GPS stays on device; backend receives place name + city + keywords only.
- No account, no ads, no analytics by default in MVP; if analytics added, opt-in.
- Data retention: raw location clusters deleted within 24h; visits/alerts kept until user deletes; "Delete all my data" button.
- Export my alerts/places (JSON/CSV) for user ownership.
- Timeline.json warning carried over: full location history file, never share publicly. App does not request it.

### Xiaomi / HyperOS setup checklist (show in app)
1. Settings → Apps → PlaceJobs → Permissions → Location → **Allow all the time**.
2. Settings → Apps → PlaceJobs → **Autostart ON**.
3. Battery saver → PlaceJobs → **No restrictions**.
4. Notifications → PlaceJobs → Allow, lock-screen notifications on if wanted.
5. Recent apps → long-press PlaceJobs → Lock (optional, prevents swipe-kill).
6. If alerts stop after HyperOS update, re-check 1–3 (updates reset these).

---

## 10. Screens / wireframe list

1. **Onboarding** (3–4 pages + permissions + HyperOS checklist)
2. **Home / Today**: service on/off, last place checked, new alerts count, Check this place now, Scan nearby
3. **Alerts inbox**: list with place, title, source, date, badge (this place / related), Save/Applied/Dismiss
4. **Alert detail**: posting summary, employer, place distance, Open posting, mute place, feedback
5. **Places / Timeline**: visited places list, map pins, last checked, mute/unmute, re-check now
6. **Nearby scan**: establishments within radius, category icons, tap to search
7. **Settings**: categories, keywords, radius, dwell, cooldown, quiet hours, daily cap, battery saver, digest time
8. **History / Log**: silent checks, no-result checks, errors (builds trust)
9. **Privacy & data**: what's stored, export, delete all
10. **Help / HyperOS setup**: checklist with screenshots placeholders

Design: Material 3, large tap targets, works one-handed, dark mode, English first (Arabic/RTL later).

---

## 11. Build roadmap (week by week, solo/part-time pace)

| Week | Deliverable |
|---|---|
| 1 | Repo, Android project skeleton, Compose navigation, Room/DataStore, settings screen, manual place search UI |
| 2 | Places API integration, nearby scan, category mapping, place detail; backend `/search` stub returning search links |
| 3 | Backend search adapters + cache + match scoring; alerts inbox, notifications, deep links |
| 4 | Background location: foreground service, activity recognition, dwell detector, cooldown/quiet hours/daily cap |
| 5 | HyperOS hardening, battery tests, onboarding + permission flows, privacy/delete/export |
| 6 | Muscat field testing (see §12), fix false positives, signed APK, install on Xiaomi 13 Lite, daily-use trial |

Add buffer: Play Store release, if wanted, is a separate 1–3 week track (declarations, video, review).

---

## 12. Testing plan (Muscat places)

### Functional
- Manual check: Aster Al Raffah Hospital, Mall of Oman, a café, a rehab centre, a corporate office — verify alerts/links, badges, dedupe.
- Pass-by walk test: walk past hospital, stop 3 min → one check, max one notification batch.
- Drive-by test: pass at road speed → no alert (unless drive-by enabled).
- Cooldown: revisit same place next day → no re-alert for same postings.
- Quiet hours, daily cap, mute place, keyword filter on/off.
- Offline/airplane mode → queued retry, no crash, clear log.

### Battery / reliability (Xiaomi 13 Lite)
- 24h battery drain with service on vs off; target: low single-digit % extra/day.
- HyperOS kill test: swipe app away, reboot phone, update simulation → service restarts or prompts user.
- Permission denial paths: no background location → manual mode still works.

### Accuracy
- Log false positives/negatives for 2 weeks; tune score threshold, radius, dwell.
- Verify every alert link opens the exact posting; remove dead-link sources.

---

## 13. Risks & mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| HyperOS kills background service | Missed alerts | Foreground service, autostart/battery checklist, restart on boot, status notification |
| Job sites block/limit search | Missing postings | Official careers + search APIs, caching, rate limits, link-out model, multiple sources |
| False positives (wrong employer) | Annoyance, uninstall | Score threshold, badges, feedback loop, daily cap, cooldown |
| Places API cost surprise | Bill | Quotas, billing alerts, cache place_id, server-side key |
| Background-location Play rejection | Can't publish | Sideload MVP first; declaration video + prominent disclosure if publishing |
| Privacy concern | Trust loss | On-device GPS, minimal backend data, delete/export, no ads/analytics default |
| Battery drain | Uninstall | Balanced power, activity recognition, dwell logic, battery-saver mode |
| Posting already filled/expired | Wasted tap | Date extraction, expiry signals, "verify on posting page" label |

---

## 14. Success metrics

- **Useful alert rate:** % alerts saved/opened vs dismissed as wrong (target >50% useful after tuning).
- **New-posting precision:** alerts that are genuinely new and by that establishment.
- **Battery:** extra drain per day on Xiaomi 13 Lite.
- **Reliability:** % of dwell stops that produced a place check.
- **Retention (personal):** still enabled after 30 days; at least one worthwhile posting found via pass-by that manual search missed.

---

## 15. Repo structure & exact next steps

### Proposed repo structure
```text
placejobs-android/
├─ PLAN.md                  (this file)
├─ README.md
├─ app/
│  ├─ build.gradle.kts
│  └─ src/main/
│     ├─ AndroidManifest.xml
│     ├─ java/.../placejobs/
│     │  ├─ ui/ (home, alerts, places, settings, onboarding)
│     │  ├─ location/ (LocationEngine, DwellDetector, ActivityReceiver)
│     │  ├─ places/ (PlacesClient, CategoryMapper)
│     │  ├─ jobs/ (JobSearchClient, MatchEngine)
│     │  ├─ data/ (Room entities, DAOs, DataStore settings)
│     │  ├─ service/ (PassByService, BootReceiver)
│     │  └─ notify/ (NotificationHelper, DeepLinks)
│     └─ res/
├─ backend/
│  ├─ src/ (search endpoint, source adapters, cache)
│  └─ README.md (env vars, deploy steps)
└─ docs/
   ├─ hyperos-setup.md
   └─ privacy-policy-draft.md
```

### Exact next steps to start coding
1. Decide MVP-A (search links only) vs MVP-B (backend parsed results). Recommendation: MVP-B with tiny serverless backend, since exact posting links are the core value.
2. Create Google Cloud project; enable Places API; create restricted API key; set quota + billing alert.
3. Choose search provider/backend host; store keys in secret manager, not Git.
4. Create GitHub repo (Gaurav creates it; Muse can push code after, as with ai-recrutement-system).
5. Scaffold Android project in Android Studio; verify latest Kotlin/Compose/targetSdk versions at that time.
6. Build Week 1–2 slice first: manual check + nearby scan + alerts, test in Muscat, then add background pass-by.
7. Install debug APK on Xiaomi 13 Lite; run HyperOS checklist; field-test one week before tuning thresholds.

### Honest limits to repeat to user
- No live Google Timeline access — automation uses phone location, not Timeline.
- No single job API — matching is search-based and can miss or misattribute postings; always verify employer, date, eligibility on the posting page.
- Background location is restricted by Android and HyperOS; setup steps and battery trade-offs are unavoidable.
- Never pay a recruiter fee to apply.

---

*Plan prepared 16 Dec 2026. Costs and library/API versions are planning estimates to verify at build time.*
