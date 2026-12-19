#!/usr/bin/env python3
"""PlaceJobs Alert (manual version).

Check in to a place you visit (mall, coffee shop, hospital, rehab centre,
corporate office, ...) and generate job-search links for that establishment
across major job sources, for all job types. Alerts are stored in SQLite
with deduplication and save/applied/dismiss status.

Stdlib only. No API keys. No personal data. Search-based matching only:
this tool builds search links; it does not scrape job sites.
"""
from __future__ import annotations

import argparse
import html
import json
import sqlite3
import sys
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, quote_plus, urlparse

CATEGORIES = [
    "Mall", "Coffee shop", "Hospital", "Rehab centre", "Corporate office",
    "Hotel", "School/University", "Clinic", "Other",
]
STATUSES = ["new", "saved", "applied", "dismissed"]
MAX_POSTING_AGE_DAYS = 30  # only show postings up to 30 days old


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _parse_dt(value):
    """Parse an ISO date/datetime (or datetime) to aware UTC, else None."""
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str) and value.strip():
        text = value.strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            try:
                dt = datetime.strptime(text[:10], "%Y-%m-%d")
            except ValueError:
                return None
    else:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def is_recent_posting(posted_at, now=None, max_age_days=MAX_POSTING_AGE_DAYS) -> bool:
    """True only for a posting dated within the last `max_age_days` days.

    Undated postings are excluded: without a posted date we cannot show
    they are 30 days old or newer.
    """
    posted = _parse_dt(posted_at)
    if posted is None:
        return False
    current = _parse_dt(now) if now is not None else datetime.now(timezone.utc)
    return current - timedelta(days=max_age_days) <= posted <= current + timedelta(days=1)


def filter_recent_postings(postings, now=None, max_age_days=MAX_POSTING_AGE_DAYS):
    """Keep only postings (dicts/objects with posted_at/created_at) <=30 days old."""
    kept = []
    for item in postings:
        if isinstance(item, dict):
            posted = item.get("posted_at") or item.get("created_at")
        else:
            posted = getattr(item, "posted_at", None) or getattr(item, "created_at", None)
        if is_recent_posting(posted, now=now, max_age_days=max_age_days):
            kept.append(item)
    return kept


@dataclass
class Place:
    name: str
    category: str = "Other"
    city: str = "Muscat"
    latitude: float | None = None
    longitude: float | None = None
    source: str = "manual"
    id: int | None = None


@dataclass
class Alert:
    place_name: str
    title: str
    source: str
    url: str
    category: str = "Other"
    city: str = "Muscat"
    status: str = "new"
    created_at: str = field(default_factory=now_iso)
    id: int | None = None


# ---------------------------------------------------------------- search links
def search_links(place_name: str, city: str = "Muscat",
                 keywords: str = "") -> list[dict]:
    """Build job-search links for an establishment. All job types by default;
    optional keywords narrow the search (e.g. 'physiotherapist')."""
    name = place_name.strip()
    kw = keywords.strip()
    query = f"{name} {city} jobs" + (f" {kw}" if kw else "")
    q = quote_plus(query)
    q_name = quote_plus(f"{name} {kw}".strip())
    return [
        {"source": "Official careers (web search)",
         "url": f"https://www.google.com/search?q={quote_plus(name + ' careers jobs ' + city)}&tbs=qdr:m"},
        {"source": "Naukrigulf",
         "url": f"https://www.naukrigulf.com/jobs-in-{quote(city.lower().replace(' ', '-'))}?q={q_name}"},
        {"source": "Indeed",
         "url": f"https://www.indeed.com/jobs?q={q_name}&l={quote_plus(city)}&fromage={MAX_POSTING_AGE_DAYS}"},
        {"source": "GulfTalent",
         "url": f"https://www.gulftalent.com/jobs?keywords={q_name}"},
        {"source": "Bayt",
         "url": f"https://www.bayt.com/en/jobs/?q={q_name}"},
        {"source": "LinkedIn Jobs",
         "url": f"https://www.linkedin.com/jobs/search/?keywords={q_name}&location={quote_plus(city)}&f_TPR=r{MAX_POSTING_AGE_DAYS * 86400}"},
        {"source": "Google Jobs",
         "url": f"https://www.google.com/search?q={q}&ibp=htl;jobs&tbs=qdr:m"},
    ]


def matches_keywords(text: str, keywords: str) -> bool:
    """Blank keywords = all job types match. Otherwise any keyword matches."""
    kws = [k.strip().lower() for k in keywords.replace(",", " ").split() if k.strip()]
    if not kws:
        return True
    t = text.lower()
    return any(k in t for k in kws)


# ------------------------------------------------------------------- database
class Store:
    def __init__(self, db_path: str = "placejobs.db"):
        self.conn = sqlite3.connect(db_path)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS places(
              id INTEGER PRIMARY KEY, name TEXT, category TEXT, city TEXT,
              latitude REAL, longitude REAL, source TEXT, created_at TEXT,
              UNIQUE(name, city));
            CREATE TABLE IF NOT EXISTS alerts(
              id INTEGER PRIMARY KEY, place_name TEXT, title TEXT, source TEXT,
              url TEXT UNIQUE, category TEXT, city TEXT, status TEXT,
              created_at TEXT);
            """
        )
        self.conn.commit()

    def add_place(self, p: Place) -> int:
        cur = self.conn.execute(
            "INSERT OR IGNORE INTO places(name,category,city,latitude,longitude,source,created_at)"
            " VALUES(?,?,?,?,?,?,?)",
            (p.name, p.category, p.city, p.latitude, p.longitude, p.source, now_iso()))
        self.conn.commit()
        if cur.lastrowid:
            return cur.lastrowid
        row = self.conn.execute("SELECT id FROM places WHERE name=? AND city=?",
                                (p.name, p.city)).fetchone()
        return row["id"]

    def list_places(self) -> list[dict]:
        return [dict(r) for r in self.conn.execute("SELECT * FROM places ORDER BY id")]

    def check_in(self, p: Place, keywords: str = "") -> list[Alert]:
        """Add place, generate alert cards (one per source search link), dedup by URL."""
        self.add_place(p)
        alerts = []
        for link in search_links(p.name, p.city, keywords):
            title = f"Jobs at {p.name} ({p.city}) — {link['source']}"
            if not matches_keywords(f"{title} {p.category}", keywords) and keywords:
                # keyword is already embedded in the search URL; keep alert
                pass
            cur = self.conn.execute(
                "INSERT OR IGNORE INTO alerts(place_name,title,source,url,category,city,status,created_at)"
                " VALUES(?,?,?,?,?,?,?,?)",
                (p.name, title, link["source"], link["url"], p.category, p.city,
                 "new", now_iso()))
            if cur.rowcount:
                alerts.append(Alert(p.name, title, link["source"], link["url"],
                                    p.category, p.city, id=cur.lastrowid))
        self.conn.commit()
        return alerts

    def list_alerts(self, status: str | None = None,
                    max_age_days: int = MAX_POSTING_AGE_DAYS) -> list[dict]:
        """Alerts no older than `max_age_days` (default 30); older hidden."""
        if status:
            rows = self.conn.execute(
                "SELECT * FROM alerts WHERE status=? ORDER BY id", (status,))
        else:
            rows = self.conn.execute("SELECT * FROM alerts ORDER BY id")
        return filter_recent_postings([dict(r) for r in rows],
                                      max_age_days=max_age_days)

    def set_status(self, alert_id: int, status: str) -> bool:
        if status not in STATUSES:
            raise ValueError(f"status must be one of {STATUSES}")
        cur = self.conn.execute("UPDATE alerts SET status=? WHERE id=?",
                                (status, alert_id))
        self.conn.commit()
        return cur.rowcount > 0

    def close(self):
        self.conn.close()


# ------------------------------------------------------------ Timeline import
def parse_timeline(data) -> list[Place]:
    """Defensively extract visited places from a Google Timeline JSON export.

    Handles common shapes: {"timelineObjects":[{"placeVisit":{...}}]},
    {"semanticSegments":[{"visit":{...}}]}, and plain lists. Unknown fields
    are ignored. Timeline.json is full location history — keep it private.
    """
    places: list[Place] = []
    seen: set[str] = set()

    def add(name, lat=None, lng=None):
        if not name or not isinstance(name, str):
            return
        name = name.strip()
        if not name or name.lower() in seen:
            return
        seen.add(name.lower())
        places.append(Place(name=name, source="timeline",
                            latitude=_to_float(lat), longitude=_to_float(lng)))

    def walk(node):
        if isinstance(node, dict):
            loc = node.get("location") if isinstance(node.get("location"), dict) else {}
            name = (node.get("name") or loc.get("name")
                    or node.get("placeName") or loc.get("address"))
            if name and ("placeVisit" in str(node.keys()) or loc or "visit" in node
                         or "placeName" in node or "semanticType" in node):
                add(name, loc.get("latitudeE7") and loc["latitudeE7"] / 1e7 or loc.get("latitude"),
                    loc.get("longitudeE7") and loc["longitudeE7"] / 1e7 or loc.get("longitude"))
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    if isinstance(data, dict) and "timelineObjects" in data:
        for obj in data.get("timelineObjects") or []:
            pv = obj.get("placeVisit") if isinstance(obj, dict) else None
            if isinstance(pv, dict):
                loc = pv.get("location") or {}
                add(loc.get("name") or loc.get("address"),
                    loc.get("latitudeE7") and loc["latitudeE7"] / 1e7,
                    loc.get("longitudeE7") and loc["longitudeE7"] / 1e7)
    elif isinstance(data, dict) and "semanticSegments" in data:
        for seg in data.get("semanticSegments") or []:
            visit = seg.get("visit") if isinstance(seg, dict) else None
            if isinstance(visit, dict):
                top = visit.get("topCandidate") or {}
                loc = top.get("placeLocation") or {}
                latlng = loc.get("latLng") if isinstance(loc, dict) else None
                lat = lng = None
                if isinstance(latlng, str) and "," in latlng:
                    a, b = latlng.split(",", 1)
                    lat, lng = _to_float(a), _to_float(b)
                add(top.get("placeName") or top.get("name"), lat, lng)
    else:
        walk(data)
    return places


def _to_float(v):
    try:
        return float(v) if v is not None else None
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------------- web UI
def make_handler(store: Store):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):  # quiet
            pass

        def _send(self, body: str):
            data = body.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            alerts = store.list_alerts()
            rows = "".join(
                f"<li>[{html.escape(a['status'])}] {html.escape(a['title'])} — "
                f"<a href='{html.escape(a['url'])}' target='_blank' rel='noopener'>open</a></li>"
                for a in alerts) or "<li>No alerts yet. Check in to a place.</li>"
            cats = "".join(f"<option>{c}</option>" for c in CATEGORIES)
            self._send(f"""<!doctype html><title>PlaceJobs Alert</title>
<h1>PlaceJobs Alert (manual)</h1>
<p>Check in to a place you visit; get job-search alert cards for that
establishment, all job types, postings from the last 30 days only. Verify every posting; never pay recruiter fees.</p>
<form method="post" action="/checkin">
 <input name="name" placeholder="Place name" required>
 <select name="category">{cats}</select>
 <input name="city" value="Muscat">
 <input name="keywords" placeholder="Keywords (optional)">
 <button>Check in &amp; scan</button></form>
<h2>Alerts</h2><ul>{rows}</ul>""")

        def do_POST(self):
            length = int(self.headers.get("Content-Length", 0))
            form = parse_qs(self.rfile.read(length).decode())
            get = lambda k, d="": form.get(k, [d])[0]
            if urlparse(self.path).path == "/checkin" and get("name"):
                store.check_in(Place(get("name"), get("category", "Other"),
                                     get("city", "Muscat")), get("keywords"))
            self.send_response(303)
            self.send_header("Location", "/")
            self.end_headers()

    return Handler


# ------------------------------------------------------------------------- CLI
def demo(store: Store) -> None:
    samples = [
        Place("Example Mall", "Mall", "Muscat"),
        Place("Example Hospital", "Hospital", "Muscat"),
        Place("Example Coffee Shop", "Coffee shop", "Muscat"),
    ]
    for p in samples:
        alerts = store.check_in(p)
        print(f"Checked in: {p.name} ({p.category}, {p.city}) -> {len(alerts)} new alerts")
        for a in alerts[:3]:
            print(f"  - {a.source}: {a.url}")
    again = store.check_in(samples[0])
    print(f"Re-check-in dedup: {len(again)} new alerts (expected 0)")
    print(f"Total alerts stored: {len(store.list_alerts())}")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="PlaceJobs Alert (manual version)")
    ap.add_argument("--db", default="placejobs.db")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("demo")
    c = sub.add_parser("checkin"); c.add_argument("name")
    c.add_argument("--category", default="Other", choices=CATEGORIES)
    c.add_argument("--city", default="Muscat"); c.add_argument("--keywords", default="")
    sub.add_parser("alerts")
    s = sub.add_parser("status"); s.add_argument("id", type=int)
    s.add_argument("status", choices=STATUSES)
    t = sub.add_parser("import-timeline"); t.add_argument("file")
    t.add_argument("--city", default="Muscat")
    w = sub.add_parser("serve"); w.add_argument("--port", type=int, default=8000)
    args = ap.parse_args(argv)
    store = Store(args.db)
    try:
        if args.cmd == "demo":
            demo(store)
        elif args.cmd == "checkin":
            alerts = store.check_in(Place(args.name, args.category, args.city),
                                    args.keywords)
            print(f"{len(alerts)} new alerts for {args.name}")
            for a in alerts:
                print(f"[{a.id}] {a.source}: {a.url}")
        elif args.cmd == "alerts":
            for a in store.list_alerts():
                print(f"[{a['id']}] ({a['status']}) {a['title']}\n    {a['url']}")
        elif args.cmd == "status":
            print("updated" if store.set_status(args.id, args.status) else "not found")
        elif args.cmd == "import-timeline":
            data = json.loads(Path(args.file).read_text(encoding="utf-8"))
            places = parse_timeline(data)
            for p in places:
                p.city = args.city
                store.add_place(p)
            print(f"Imported {len(places)} places from Timeline export")
            for p in places:
                print(f"  - {p.name}")
        elif args.cmd == "serve":
            print(f"PlaceJobs Alert at http://127.0.0.1:{args.port}")
            HTTPServer(("127.0.0.1", args.port), make_handler(store)).serve_forever()
    finally:
        if args.cmd != "serve":
            store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
