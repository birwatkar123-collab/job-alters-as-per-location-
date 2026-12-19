# PlaceJobs Alert (manual version)

**Check in to a place you visit — mall, coffee shop, hospital, rehab centre,
corporate office — and get alert cards linking to that establishment's online
job postings, for all job types.**

Example: you stop at a hospital in Muscat, check in, and PlaceJobs Alert
creates alert cards with job-search links for that hospital across official
careers search, Naukrigulf, Indeed, GulfTalent, Bayt, LinkedIn Jobs and
Google Jobs. Tap a card, open the posting, apply if it fits.

![PlaceJobs schematic](placejobs-schematic.svg)

## Features
- Manual check-in: place name, category (Mall / Coffee shop / Hospital /
  Rehab centre / Corporate office / Hotel / School/University / Clinic / Other),
  city
- All job types by default, optional keyword filter (e.g. `physiotherapist`)
- Alert cards with direct search/posting links per source, deduplicated
- **Last 30 days only:** postings/alerts older than 30 days are hidden, undated
  postings are excluded, and search links carry a 30-day date filter where the
  source supports one (Google/Google Jobs past month, Indeed `fromage=30`,
  LinkedIn past 30 days)
- Save / Applied / Dismiss status per alert, stored in SQLite
- Google Timeline JSON import (visited places) — see privacy note below
- CLI + simple local web UI, Python standard library only, no API keys
- Fictional sample data in `examples/`

## Honest limits
- **Google Timeline has no live public API.** There are no automatic
  pass-by alerts in this version: check-in is manual, or you import a
  Timeline export file yourself. Automatic pass-by alerts are roadmap only
  (see `docs/ANDROID_PLAN.md` — a plan, not a built app).
- **Search-based matching.** Job sites offer no single API covering all
  employers, so this tool builds targeted search links rather than scraping.
  Some postings will be missed; duplicates via recruiters are common.
- **Verify every posting** — employer, date, eligibility, licence rules —
  on the official source before applying.
- **Never pay a recruiter fee** to apply for a job.
- **Timeline.json is your full location history.** Never post it publicly
  or send it to recruiters/strangers. It is in `.gitignore` for a reason.

## Run it
Requires Python 3.10+. No dependencies to install.

```bash
python3 app.py demo                      # fictional sample check-ins
python3 app.py checkin "Example Hospital" --category Hospital --city Muscat
python3 app.py checkin "Example Mall" --category Mall --keywords "sales manager"
python3 app.py alerts                    # list alert cards with links
python3 app.py status 1 saved            # new | saved | applied | dismissed
python3 app.py import-timeline examples/sample_timeline.json
python3 app.py serve --port 8000         # web UI at http://127.0.0.1:8000
python3 -m unittest discover -s tests    # run tests
```

Data is stored in `placejobs.db` (SQLite, git-ignored).

## Roadmap
- Android automatic pass-by alerts (background location + dwell detection +
  notifications): planned in `docs/ANDROID_PLAN.md`, not built yet.
- Real posting-result parsing via a small backend, new-posting-only alerts,
  place watchlists.

## Licence
MIT — see `LICENSE`.

Copyright (c) 2026 Gaurav Birwatkar. Permission is hereby granted, free of
charge, to any person obtaining a copy of this software and associated
documentation files, to deal in the Software without restriction, subject to
the conditions in the `LICENSE` file. THE SOFTWARE IS PROVIDED "AS IS",
WITHOUT WARRANTY OF ANY KIND.
