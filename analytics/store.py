"""Strict event validation, bounded SQLite storage, and visit cohorts."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
import re
import sqlite3


SCHEMA = "brasilciv-analytics-1"
MAX_BODY = 16384
MAX_DATABASE = 1024 ** 3
RETENTION_DAYS = 90
DEVICES = ("mobile", "tablet", "desktop")
LENSES = ("base", "population", "gdp", "density")
SOURCES = ("map", "search", "deep_link", "panel")
ACQUISITION = ("direct", "linkedin", "x", "search", "other")
SEARCH_BUCKETS = ("0", "1-5", "6-11", "12+")
COUNTERS = ("active_ms", "motion_frames", "motion_slow_frames", "motion_draw_ms",
            "settled_frames", "settled_slow_frames", "settled_draw_ms")
UUID4 = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\Z")


class AnalyticsError(ValueError):
    def __init__(self, status=400, code="invalid_request"):
        super().__init__(code)
        self.status = status
        self.code = code


def utc_now():
    return datetime.now(timezone.utc)


def iso(timestamp):
    if timestamp is None:
        return None
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def ratio(numerator, denominator):
    return round(numerator / denominator, 6) if denominator else None


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise AnalyticsError()
        result[key] = value
    return result


def reject_constant(value):
    raise AnalyticsError()


def strict_json(raw):
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object,
                          parse_constant=reject_constant)
    except (ValueError, UnicodeError, RecursionError) as error:
        raise AnalyticsError() from error


class Catalog:
    def __init__(self, data_root):
        root = Path(data_root)
        def read(name):
            with (root / (name + ".json")).open(encoding="utf-8") as source:
                return json.load(source)
        self.population_year = read("meta")["metrics"]["population"]["year"]
        municipalities = read("municipalities")
        states = read("states")
        sites = read("sites")
        municipality_map = {row["id"]: row for row in municipalities}
        state_ids = {row["id"] for row in states}
        self.places = {}
        self.municipalities = []
        for row in municipalities:
            place = {"name": row["name"], "state_id": row["stateId"], "municipality_id": row["id"]}
            self.places[("municipality", row["id"])] = place
            self.municipalities.append({"id": row["id"], "name": row["name"],
                                        "state_id": row["stateId"], "population": row.get("population")})
        self.municipalities.sort(key=lambda row: row["id"])
        for row in states:
            self.places[("state", row["id"])] = {
                "name": row["name"], "state_id": row["id"], "municipality_id": None}
        for kind, rows in (("landmark", sites["landmarks"]), ("platform", sites["platforms"])):
            for row in rows:
                municipality_id = row.get("municipalityId")
                municipality = municipality_map.get(municipality_id)
                state_id = municipality["stateId"] if municipality else row.get("stateId")
                self.places[(kind, row["id"])] = {
                    "name": row["name"], "municipality_id": municipality_id if municipality else None,
                    "state_id": state_id if state_id in state_ids else None}


def exact_keys(value, keys):
    if type(value) is not dict or set(value) != set(keys):
        raise AnalyticsError()


def enum(value, choices):
    if type(value) is not str or value not in choices:
        raise AnalyticsError()


def integer(value, maximum):
    if type(value) is not int or not 0 <= value <= maximum:
        raise AnalyticsError()


def validate_place(data, catalog):
    enum(data["place_type"], ("municipality", "state", "landmark", "platform"))
    place_id = data["place_id"]
    if type(place_id) is not str or not 1 <= len(place_id) <= 80:
        raise AnalyticsError()
    if (data["place_type"], place_id) not in catalog.places:
        raise AnalyticsError()


def decode_batch(raw, catalog):
    if len(raw) > MAX_BODY:
        raise AnalyticsError(413, "payload_too_large")
    body = strict_json(raw)
    exact_keys(body, ("schema", "browser_id", "session_id", "page_id", "device", "events"))
    if body["schema"] != SCHEMA:
        raise AnalyticsError()
    for field in ("browser_id", "session_id", "page_id"):
        if type(body[field]) is not str or not UUID4.fullmatch(body[field]):
            raise AnalyticsError()
    enum(body["device"], DEVICES)
    if type(body["events"]) is not list or not body["events"]:
        raise AnalyticsError()
    if len(body["events"]) > 20:
        raise AnalyticsError(413, "payload_too_large")
    for event in body["events"]:
        exact_keys(event, ("id", "type", "data"))
        if type(event["id"]) is not str or not UUID4.fullmatch(event["id"]):
            raise AnalyticsError()
        kind, data = event["type"], event["data"]
        if kind == "page_view":
            exact_keys(data, ("source", "referrer", "utm_source", "campaign", "perf_sampled", "navigation"))
            enum(data["source"], ACQUISITION)
            enum(data["referrer"], ACQUISITION)
            enum(data["utm_source"], ("none", "linkedin", "x", "search", "other"))
            enum(data["campaign"], ("none", "launch", "other"))
            if type(data["perf_sampled"]) is not bool or type(data["navigation"]) is not bool:
                raise AnalyticsError()
        elif kind == "place_open":
            exact_keys(data, ("place_type", "place_id", "source", "lens", "elapsed_ms"))
            validate_place(data, catalog)
            enum(data["source"], SOURCES)
            enum(data["lens"], LENSES)
            integer(data["elapsed_ms"], 86400000)
        elif kind == "search":
            exact_keys(data, ("results",))
            enum(data["results"], SEARCH_BUCKETS)
        elif kind == "lens_change":
            exact_keys(data, ("lens",))
            enum(data["lens"], LENSES)
        elif kind == "share_copy":
            exact_keys(data, ("place_type", "place_id"))
            validate_place(data, catalog)
        elif kind == "load_ready":
            exact_keys(data, ("duration_ms",))
            integer(data["duration_ms"], 300000)
        elif kind == "load_error":
            exact_keys(data, ("resource", "reason"))
            enum(data["resource"], ("meta", "world", "municipalities", "states", "boundaries",
                                    "geography", "sites", "terrain_overview", "terrain_tile"))
            enum(data["reason"], ("http", "network", "decode", "other"))
        elif kind == "page_summary":
            exact_keys(data, COUNTERS)
            for field in COUNTERS:
                integer(data[field], 10000000 if field.endswith("frames") else 86400000)
            for category in ("motion", "settled"):
                if data[category + "_slow_frames"] > data[category + "_frames"]:
                    raise AnalyticsError()
        else:
            raise AnalyticsError()
    return body


class Store:
    def __init__(self, database, catalog, *, clock=utc_now, max_bytes=MAX_DATABASE):
        self.database = Path(database)
        self.database.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.catalog = catalog
        self.clock = clock
        self.max_bytes = max_bytes
        with self.connection() as connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.executescript("""
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY, browser_id TEXT NOT NULL, first_receipt REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS sessions_receipt ON sessions(first_receipt);
                CREATE INDEX IF NOT EXISTS sessions_browser ON sessions(browser_id, first_receipt);
                CREATE TABLE IF NOT EXISTS pages (
                    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
                    device TEXT NOT NULL, first_receipt REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS pages_session ON pages(session_id);
                CREATE TABLE IF NOT EXISTS events (
                    id TEXT PRIMARY KEY, page_id TEXT NOT NULL REFERENCES pages(id),
                    kind TEXT NOT NULL, data TEXT NOT NULL, receipt REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS events_page ON events(page_id, receipt);
                CREATE INDEX IF NOT EXISTS events_receipt ON events(receipt);
            """)
        self.database.chmod(0o600)
        self.prune(now=clock())

    @contextmanager
    def connection(self):
        connection = sqlite3.connect(self.database, timeout=5)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA secure_delete=ON")
            connection.execute("PRAGMA journal_size_limit=16777216")
            connection.execute("PRAGMA temp_store=FILE")
            connection.execute("PRAGMA main.cache_size=-4096")
            connection.execute("PRAGMA temp.cache_size=-4096")
            connection.execute("PRAGMA mmap_size=0")
            page_size = connection.execute("PRAGMA page_size").fetchone()[0]
            connection.execute("PRAGMA max_page_count=" + str(self.max_bytes // page_size))
            yield connection
        finally:
            connection.close()

    def prune(self, *, now=None):
        now = now or self.clock()
        cutoff = (now - timedelta(days=RETENTION_DAYS)).timestamp()
        with self.connection() as connection:
            with connection:
                connection.execute("""
                    DELETE FROM events WHERE page_id IN (
                        SELECT p.id FROM pages p JOIN sessions s ON s.id=p.session_id
                        WHERE p.first_receipt < ? OR s.first_receipt < ?)
                """, (cutoff, cutoff))
                connection.execute("DELETE FROM events WHERE receipt < ?", (cutoff,))
                connection.execute("DELETE FROM pages WHERE NOT EXISTS (SELECT 1 FROM events WHERE page_id=pages.id)")
                connection.execute("DELETE FROM sessions WHERE NOT EXISTS (SELECT 1 FROM pages WHERE session_id=sessions.id)")
            connection.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        self.last_prune = now

    def maintain(self):
        now = self.clock()
        if now - self.last_prune >= timedelta(days=1):
            self.prune(now=now)

    def ingest(self, body, *, now=None):
        receipt = (now or self.clock()).timestamp()
        cutoff = receipt - RETENTION_DAYS * 86400
        session_id, page_id = body["session_id"], body["page_id"]
        with self.connection() as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            session = connection.execute("SELECT browser_id, first_receipt FROM sessions WHERE id=?", (session_id,)).fetchone()
            if session and (session["browser_id"] != body["browser_id"] or session["first_receipt"] < cutoff):
                raise AnalyticsError(409, "identity_conflict")
            if not session:
                connection.execute("INSERT INTO sessions VALUES (?, ?, ?)",
                                   (session_id, body["browser_id"], receipt))
            page = connection.execute("SELECT session_id, device, first_receipt FROM pages WHERE id=?", (page_id,)).fetchone()
            if page and (page["session_id"] != session_id or page["device"] != body["device"] or page["first_receipt"] < cutoff):
                raise AnalyticsError(409, "identity_conflict")
            if not page:
                connection.execute("INSERT INTO pages VALUES (?, ?, ?, ?)",
                                   (page_id, session_id, body["device"], receipt))
            first_view = connection.execute("""
                SELECT e.data FROM events e JOIN pages p ON p.id=e.page_id
                WHERE p.session_id=? AND e.kind='page_view' ORDER BY e.receipt, e.rowid LIMIT 1
            """, (session_id,)).fetchone()
            sampled = json.loads(first_view[0])["perf_sampled"] if first_view else None
            for event in body["events"]:
                if event["type"] == "page_view":
                    decision = event["data"]["perf_sampled"]
                    if sampled is not None and decision != sampled:
                        raise AnalyticsError(409, "identity_conflict")
                    sampled = decision
            accepted = duplicates = 0
            for event in body["events"]:
                kind, data = event["type"], canonical(event["data"])
                existing = connection.execute("SELECT page_id, kind, data FROM events WHERE id=?", (event["id"],)).fetchone()
                if existing:
                    if tuple(existing) != (page_id, kind, data):
                        raise AnalyticsError(409, "identity_conflict")
                    duplicates += 1
                    continue
                if kind == "page_view":
                    old = connection.execute("SELECT data FROM events WHERE page_id=? AND kind='page_view' LIMIT 1", (page_id,)).fetchone()
                    if old and old[0] != data:
                        raise AnalyticsError(409, "identity_conflict")
                if kind == "page_summary" and sampled is False:
                    if any(event["data"][field] for field in COUNTERS if field != "active_ms"):
                        raise AnalyticsError()
                connection.execute("INSERT INTO events VALUES (?, ?, ?, ?, ?)",
                                   (event["id"], page_id, kind, data, receipt))
                accepted += 1
        return {"accepted": accepted, "duplicates": duplicates}

    def _summary_tables(self, connection, start, end, cutoff):
        # TEMP tables spill to disk. No query returns identities to Python.
        # Use execute, not executescript: the latter commits the read snapshot.
        connection.execute("CREATE TEMP TABLE summary_window (end REAL)")
        connection.execute("INSERT INTO summary_window VALUES (?)", (end,))
        connection.execute("""
            CREATE TEMP TABLE cohort AS
            SELECT s.id, s.browser_id, date(s.first_receipt, 'unixepoch') AS date,
                   EXISTS (
                       SELECT 1 FROM sessions old WHERE old.browser_id=s.browser_id
                       AND old.first_receipt>=?
                       AND old.first_receipt<CAST(strftime('%s', date(s.first_receipt, 'unixepoch')) AS INTEGER)
                   ) AS is_returning
            FROM sessions s WHERE s.first_receipt>=? AND s.first_receipt<?
        """, (cutoff, start, end))
        connection.execute("CREATE UNIQUE INDEX cohort_id ON cohort(id)")
        connection.execute("""
            CREATE TEMP VIEW cohort_events AS
            SELECT e.rowid AS ordinal, e.page_id, e.kind, e.data, e.receipt,
                   p.session_id, p.device, c.browser_id
            FROM cohort c JOIN pages p ON p.session_id=c.id
            JOIN events e ON e.page_id=p.id
            WHERE e.receipt<(SELECT end FROM summary_window)
        """)
        counter_columns = ", ".join(
            f"COALESCE(MAX(CASE WHEN e.kind='page_summary' THEN json_extract(e.data, '$.{field}') END), 0) AS {field}"
            for field in COUNTERS)
        connection.execute(f"""
            CREATE TEMP TABLE page_metrics AS
            SELECT p.id, p.session_id, p.device,
                   (SELECT v.rowid FROM events v WHERE v.page_id=p.id AND v.kind='page_view'
                    AND v.receipt<? ORDER BY v.receipt, v.rowid LIMIT 1) AS first_view_id,
                   COALESCE((SELECT json_extract(v.data, '$.navigation') FROM events v
                    WHERE v.page_id=p.id AND v.kind='page_view' AND v.receipt<?
                    ORDER BY v.receipt, v.rowid LIMIT 1), 0) AS navigation,
                   (SELECT json_extract(r.data, '$.duration_ms') FROM events r
                    WHERE r.page_id=p.id AND r.kind='load_ready' AND r.receipt<?
                    ORDER BY r.receipt, r.rowid LIMIT 1) AS ready_ms,
                   MAX(e.kind='load_error') AS has_error, {counter_columns}
            FROM cohort c JOIN pages p ON p.session_id=c.id
            JOIN events e ON e.page_id=p.id AND e.receipt<? GROUP BY p.id
        """, (end, end, end, end))
        connection.execute("CREATE INDEX page_metrics_session ON page_metrics(session_id)")
        connection.execute("CREATE INDEX page_metrics_ready ON page_metrics(device, navigation, ready_ms)")
        connection.execute("""
            CREATE TEMP TABLE open_metrics AS
            SELECT session_id,
                   COUNT(DISTINCT json_array(json_extract(data, '$.place_type'), json_extract(data, '$.place_id'))) AS distinct_places,
                   MIN(json_extract(data, '$.elapsed_ms')) AS first_place
            FROM cohort_events WHERE kind='place_open' GROUP BY session_id
        """)
        connection.execute("CREATE UNIQUE INDEX open_metrics_session ON open_metrics(session_id)")
        connection.execute("""
            CREATE TEMP TABLE visit_metrics AS
            SELECT c.*, COALESCE(a.active_ms, 0) AS active_ms,
                   COALESCE(o.distinct_places, 0) AS distinct_places, o.first_place,
                   (SELECT e.data FROM page_metrics p JOIN events e ON e.rowid=p.first_view_id
                    WHERE p.session_id=c.id ORDER BY e.receipt, e.rowid LIMIT 1) AS first_view
            FROM cohort c
            LEFT JOIN (SELECT session_id, SUM(active_ms) AS active_ms FROM page_metrics GROUP BY session_id) a ON a.session_id=c.id
            LEFT JOIN open_metrics o ON o.session_id=c.id
        """)
        connection.execute("DROP TABLE open_metrics")
        connection.execute("CREATE UNIQUE INDEX visit_metrics_id ON visit_metrics(id)")
        connection.execute("CREATE INDEX visit_metrics_first_place ON visit_metrics(first_place)")
        connection.execute("""
            CREATE TEMP TABLE place_metrics AS
            SELECT json_extract(data, '$.place_type') AS place_type,
                   json_extract(data, '$.place_id') AS place_id,
                   SUM(kind='place_open') AS opens,
                   COUNT(DISTINCT CASE WHEN kind='place_open' THEN session_id END) AS visits,
                   COUNT(DISTINCT CASE WHEN kind='place_open' THEN browser_id END) AS browsers,
                   SUM(kind='share_copy') AS share_copies
            FROM cohort_events WHERE kind IN ('place_open', 'share_copy') GROUP BY place_type, place_id
        """)
        connection.execute("CREATE UNIQUE INDEX place_metrics_id ON place_metrics(place_type, place_id)")

    def summary(self, days=30, *, now=None):
        if type(days) is not int or days not in (7, 30, 90):
            raise AnalyticsError()
        now = (now or self.clock()).astimezone(timezone.utc).replace(microsecond=0)
        end = now.timestamp()
        start = (now.replace(hour=0, minute=0, second=0) - timedelta(days=days - 1)).timestamp()
        cutoff = (now - timedelta(days=RETENTION_DAYS)).timestamp()
        with self.connection() as connection:
            connection.execute("BEGIN")
            earliest = connection.execute("SELECT MIN(receipt) FROM events").fetchone()[0]
            self._summary_tables(connection, start, end, cutoff)

            def percentiles(query, count, parameters=()):
                if not count:
                    return None, None
                return tuple(connection.execute(query + " ORDER BY value LIMIT 1 OFFSET ?",
                             (*parameters, math.ceil(count * fraction) - 1)).fetchone()[0]
                             for fraction in (0.5, 0.95))

            totals = dict(connection.execute("""
                SELECT COUNT(*) AS visits, COUNT(DISTINCT browser_id) AS browsers,
                       COALESCE(SUM(distinct_places>=3), 0) AS exploring_visits,
                       COALESCE(SUM(distinct_places), 0) AS distinct_place_total,
                       COALESCE(SUM(active_ms), 0) AS active_ms,
                       COALESCE(SUM(is_returning), 0) AS returning_visits,
                       COUNT(DISTINCT CASE WHEN is_returning THEN browser_id END) AS returning_browsers,
                       COUNT(first_place) AS opened_visits
                FROM visit_metrics
            """).fetchone())
            totals["exploration_rate"] = ratio(totals["exploring_visits"], totals["visits"])
            totals["avg_distinct_places"] = ratio(totals.pop("distinct_place_total"), totals["visits"])
            totals["avg_active_ms"] = ratio(totals["active_ms"], totals["visits"])
            totals["returning_visit_rate"] = ratio(totals["returning_visits"], totals["visits"])
            totals["first_place_p50_ms"], totals["first_place_p95_ms"] = percentiles(
                "SELECT first_place AS value FROM visit_metrics WHERE first_place IS NOT NULL", totals["opened_visits"])
            totals.update(dict(connection.execute("""
                SELECT COALESCE(SUM(opens), 0) AS place_opens,
                       COALESCE(SUM(share_copies), 0) AS share_copies FROM place_metrics
            """).fetchone()))

            frame_columns = ", ".join(f"SUM(CASE WHEN measured THEN {field} ELSE 0 END) AS {field}"
                                      for field in COUNTERS if field != "active_ms")
            device_rows = {row["device"]: dict(row) for row in connection.execute(f"""
                WITH measured_pages AS (
                    SELECT p.*, COALESCE(json_extract(v.first_view, '$.perf_sampled'), 0)
                           AND p.motion_frames+p.settled_frames>0 AS measured
                    FROM page_metrics p JOIN visit_metrics v ON v.id=p.session_id
                )
                SELECT device, COUNT(DISTINCT session_id) AS visits,
                       SUM(navigation) AS navigation_pages,
                       SUM(navigation AND ready_ms IS NOT NULL) AS ready_pages,
                       SUM(navigation AND has_error) AS load_error_pages,
                       SUM(measured) AS sampled_pages,
                       COUNT(DISTINCT CASE WHEN measured THEN session_id END) AS sampled_visits,
                       {frame_columns}
                FROM measured_pages GROUP BY device
            """)}
            performance = []
            for device in DEVICES:
                row = device_rows.get(device, {})
                perf = {field: row.get(field, 0) for field in ("visits", "navigation_pages", "ready_pages",
                        "load_error_pages", "sampled_pages", "sampled_visits")}
                perf["device"] = device
                perf["load_error_rate"] = ratio(perf["load_error_pages"], perf["navigation_pages"])
                perf["ready_p50_ms"], perf["ready_p95_ms"] = percentiles(
                    "SELECT ready_ms AS value FROM page_metrics WHERE device=? AND navigation=1 AND ready_ms IS NOT NULL",
                    perf["ready_pages"], (device,))
                for category in ("motion", "settled"):
                    frames, slow, draw = (row.get(category + suffix, 0) for suffix in ("_frames", "_slow_frames", "_draw_ms"))
                    perf[category] = {"frames": frames, "slow_frames": slow, "slow_rate": ratio(slow, frames),
                                      "draw_ms": draw, "avg_draw_ms": ratio(draw, frames)}
                performance.append(perf)
            totals["page_views"] = sum(row["navigation_pages"] for row in performance)

            distinct = {row["bucket"]: row["visits"] for row in connection.execute("""
                SELECT CASE WHEN distinct_places<3 THEN CAST(distinct_places AS TEXT)
                            WHEN distinct_places<=5 THEN '3-5' ELSE '6+' END AS bucket,
                       COUNT(*) AS visits FROM visit_metrics GROUP BY bucket
            """)}
            day_rows = {row["date"]: dict(row) for row in connection.execute("""
                SELECT date, COUNT(*) AS visits, COUNT(DISTINCT browser_id) AS browsers,
                       SUM(distinct_places>=3) AS exploring_visits FROM visit_metrics GROUP BY date
            """)}
            daily = []
            for offset in range(days):
                date = iso(start + offset * 86400)[:10]
                row = day_rows.get(date, {"date": date, "visits": 0, "browsers": 0, "exploring_visits": 0})
                row["exploration_rate"] = ratio(row["exploring_visits"], row["visits"])
                daily.append(row)
            acquisition = []
            for record in connection.execute("""
                SELECT COALESCE(json_extract(first_view, '$.source'), 'direct') AS source,
                       COALESCE(json_extract(first_view, '$.referrer'), 'direct') AS referrer,
                       COALESCE(json_extract(first_view, '$.utm_source'), 'none') AS utm_source,
                       COALESCE(json_extract(first_view, '$.campaign'), 'none') AS campaign,
                       COUNT(*) AS visits, COUNT(DISTINCT browser_id) AS browsers,
                       SUM(distinct_places>=3) AS exploring_visits
                FROM visit_metrics GROUP BY source, referrer, utm_source, campaign
                ORDER BY visits DESC, source, referrer, utm_source, campaign
            """):
                row = dict(record)
                row["exploration_rate"] = ratio(row["exploring_visits"], row["visits"])
                acquisition.append(row)

            popular = []
            for record in connection.execute("""
                SELECT place_type, place_id, opens, visits, browsers, share_copies FROM (
                    SELECT *, ROW_NUMBER() OVER (
                        PARTITION BY place_type ORDER BY visits DESC, opens DESC, place_id
                    ) AS position FROM place_metrics WHERE opens>0
                ) WHERE position<=25 ORDER BY visits DESC, opens DESC, place_type, place_id
            """):
                row = dict(record)
                row.update(self.catalog.places.get((row["place_type"], row["place_id"]), {
                    "name": row["place_id"], "state_id": None, "municipality_id": None}))
                popular.append(row)
            municipalities = []
            for municipality in self.catalog.municipalities:
                record = connection.execute("""
                    SELECT opens, visits, browsers FROM place_metrics WHERE place_type='municipality' AND place_id=?
                """, (municipality["id"],)).fetchone()
                counts = dict(record) if record else {"opens": 0, "visits": 0, "browsers": 0}
                population = municipality["population"]
                normalized = round(counts["visits"] / population * 100000, 6) if population is not None and population > 0 else None
                municipalities.append({**municipality, **counts, "visits_per_100k": normalized})

            source_rows = {row["source"]: dict(row) for row in connection.execute("""
                SELECT json_extract(data, '$.source') AS source, COUNT(*) AS opens,
                       COUNT(DISTINCT session_id) AS visits FROM cohort_events
                WHERE kind='place_open' GROUP BY source
            """)}
            searches = {row["bucket"]: row["evaluations"] for row in connection.execute("""
                SELECT json_extract(data, '$.results') AS bucket, COUNT(*) AS evaluations
                FROM cohort_events WHERE kind='search' GROUP BY bucket
            """)}
            lens_rows = {row["lens"]: dict(row) for row in connection.execute("""
                SELECT json_extract(data, '$.lens') AS lens, SUM(kind='lens_change') AS changes,
                       COUNT(DISTINCT session_id) AS visits, SUM(kind='place_open') AS place_opens
                FROM cohort_events WHERE kind IN ('lens_change', 'place_open') GROUP BY lens
            """)}
            load_errors = [dict(row) for row in connection.execute("""
                SELECT device, json_extract(data, '$.resource') AS resource,
                       json_extract(data, '$.reason') AS reason,
                       COUNT(DISTINCT page_id) AS events, COUNT(DISTINCT page_id) AS pages
                FROM cohort_events WHERE kind='load_error' GROUP BY device, resource, reason
                ORDER BY events DESC, device, resource, reason
            """)]

        return {
            "schema": "brasilciv-analytics-summary-1",
            "window": {"days": days, "start": iso(start), "end": iso(end), "timezone": "UTC", "partial_today": True},
            "coverage": {"retention_days": RETENTION_DAYS, "earliest_receipt": iso(earliest),
                         "browser_identity": "anonymous_browser", "performance_sample_rate": 0.1,
                         "population_year": self.catalog.population_year},
            "totals": totals,
            "distinct_places": [{"bucket": key, "visits": distinct.get(key, 0)} for key in ("0", "1", "2", "3-5", "6+")],
            "daily": daily, "popular_places": popular,
            "place_sources": [source_rows.get(key, {"source": key, "opens": 0, "visits": 0}) for key in SOURCES],
            "search": {"evaluations": sum(searches.values()), "no_result_evaluations": searches.get("0", 0),
                       "no_result_rate": ratio(searches.get("0", 0), sum(searches.values())),
                       "result_buckets": [{"bucket": key, "evaluations": searches.get(key, 0)} for key in SEARCH_BUCKETS]},
            "lenses": [lens_rows.get(key, {"lens": key, "changes": 0, "visits": 0, "place_opens": 0}) for key in LENSES],
            "acquisition": acquisition, "performance": performance, "load_errors": load_errors,
            "municipalities": municipalities,
        }
