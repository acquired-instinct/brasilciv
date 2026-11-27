"""Controlled receipt times and temporary stores exercise analytics contracts."""

import copy
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid

from analytics.store import AnalyticsError, Catalog, Store, decode_batch


NOW = datetime(2026, 11, 26, 16, tzinfo=timezone.utc)


def uid():
    return str(uuid.uuid4())


def event(kind="search", **data):
    return {"id": uid(), "type": kind, "data": data or {"results": "0"}}


def view(**changes):
    data = dict(source="direct", referrer="direct", utm_source="none",
                campaign="none", perf_sampled=False, navigation=True)
    data.update(changes)
    return event("page_view", **data)


def opening(place_id="1100001", place_type="municipality", elapsed_ms=300, **changes):
    data = dict(place_type=place_type, place_id=place_id, source="map",
                lens="base", elapsed_ms=elapsed_ms)
    data.update(changes)
    return event("place_open", **data)


def counters(**changes):
    data = dict(active_ms=0, motion_frames=0, motion_slow_frames=0, motion_draw_ms=0,
                settled_frames=0, settled_slow_frames=0, settled_draw_ms=0)
    data.update(changes)
    return event("page_summary", **data)


def batch(*events, **changes):
    data = dict(schema="brasilciv-analytics-1", browser_id=uid(), session_id=uid(),
                page_id=uid(), device="desktop", events=list(events or (view(),)))
    data.update(changes)
    return data


def make_catalog(root):
    values = {
        "meta": {"metrics": {"population": {"year": 2026}}},
        "municipalities": [
            {"id": "1100001", "name": "Primeiro", "stateId": "11", "population": 20000},
            {"id": "1100002", "name": "Segundo", "stateId": "11", "population": None},
            {"id": "1100003", "name": "Terceiro", "stateId": "11", "population": 0},
        ],
        "states": [{"id": "11", "name": "Rondônia"}],
        "sites": {
            "landmarks": [{"id": "iphan:1", "name": "Marco", "municipalityId": "1100001"}],
            "platforms": [{"id": "anp:1", "name": "Primeiro", "municipalityId": None}],
            "excludedFuturePlatforms": [{"id": "anp:future", "name": "Futura"}],
        },
    }
    root.mkdir()
    for name, value in values.items():
        (root / (name + ".json")).write_text(json.dumps(value), encoding="utf-8")
    return root


class AnalyticsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.catalog = Catalog(make_catalog(self.root / "data"))
        self.database = self.root / "private" / "analytics.sqlite3"
        self.store = Store(self.database, self.catalog, clock=lambda: NOW)

    def ingest(self, body, now=NOW - timedelta(seconds=1)):
        return self.store.ingest(decode_batch(json.dumps(body).encode(), self.catalog), now=now)

    def summary(self, days=7, now=NOW):
        return self.store.summary(days, now=now)

    def assert_error(self, body, status=400):
        with self.assertRaises(AnalyticsError) as raised:
            self.ingest(body)
        self.assertEqual(raised.exception.status, status)

    def test_empty_summary_preserves_zero_and_unknown_denominators(self):
        result = self.summary()
        self.assertEqual(result["totals"]["visits"], 0)
        self.assertIsNone(result["totals"]["exploration_rate"])
        self.assertIsNone(result["totals"]["first_place_p50_ms"])
        self.assertEqual(len(result["daily"]), 7)
        self.assertEqual(result["daily"][0]["date"], "2026-11-20")
        self.assertEqual([r["visits"] for r in result["distinct_places"]], [0] * 5)
        self.assertEqual([r["device"] for r in result["performance"]], ["mobile", "tablet", "desktop"])
        self.assertEqual([r["visits_per_100k"] for r in result["municipalities"]], [0, None, None])
        self.assertIsNone(result["coverage"]["earliest_receipt"])

    def test_invalid_fields_types_ids_and_future_platforms_never_create_visits(self):
        samples = []
        for key, value in (("url", "https://private.invalid"), ("device", "bot"),
                           ("browser_id", uid().upper()), ("session_id", "x")):
            samples.append(batch(**{key: value}))
        samples.extend([
            batch(event("search", results=0)),
            batch(event("search", results="0", query="private")),
            batch(event("load_ready", duration_ms=False)),
            batch(event("load_ready", duration_ms=1.0)),
            batch(event("load_ready", duration_ms=300001)),
            batch(opening(elapsed_ms=-1)),
            batch(opening("x' OR 1=1; --")),
            batch(opening("anp:future", "platform")),
            batch(counters(motion_frames=1, motion_slow_frames=2)),
            batch(view(navigation=1)),
        ])
        for body in samples:
            with self.subTest(body=body):
                self.assert_error(body)
        self.assertEqual(self.summary()["totals"]["visits"], 0)

    def test_duplicate_keys_nonfinite_json_and_batch_limits(self):
        for raw in (b'{"schema":1,"schema":2}', b'{"x":NaN}', b'{"x":Infinity}',
                    b'[]', b'null', b'\xff'):
            with self.subTest(raw=raw), self.assertRaises(AnalyticsError) as raised:
                decode_batch(raw, self.catalog)
            self.assertEqual(raised.exception.status, 400)
        self.assert_error(batch(*[event() for _ in range(21)]), 413)
        self.assert_error(batch(events=[]))
        with self.assertRaises(AnalyticsError) as raised:
            decode_batch(b" " * 16385, self.catalog)
        self.assertEqual(raised.exception.status, 413)

    def test_retry_and_conflicting_event_id_are_atomic(self):
        body = batch(view(), opening())
        self.assertEqual(self.ingest(body), {"accepted": 2, "duplicates": 0})
        self.assertEqual(self.ingest(body), {"accepted": 0, "duplicates": 2})
        conflicting = copy.deepcopy(body)
        conflicting["events"][1]["data"]["lens"] = "gdp"
        conflicting["events"].insert(0, opening("1100002"))
        self.assert_error(conflicting, 409)
        self.assertEqual(self.summary()["totals"]["place_opens"], 1)
        within = batch(event())
        within["events"] *= 2
        self.assertEqual(self.ingest(within), {"accepted": 1, "duplicates": 1})

    def test_concurrent_retry_commits_one_visit_and_one_action(self):
        body = batch(opening())
        with ThreadPoolExecutor(max_workers=4) as executor:
            results = list(executor.map(lambda _: self.ingest(body), range(4)))
        self.assertEqual(sum(row["accepted"] for row in results), 1)
        self.assertEqual(sum(row["duplicates"] for row in results), 3)
        self.assertEqual(self.summary()["totals"]["visits"], 1)
        self.assertEqual(self.summary()["totals"]["place_opens"], 1)

    def test_session_page_event_ownership_and_device_are_immutable(self):
        body = batch(view())
        self.ingest(body)
        for updates in ({"browser_id": uid()}, {"session_id": uid()}, {"device": "mobile"}):
            changed = {**body, **updates, "events": [event()]}
            self.assert_error(changed, 409)
        other = batch(body["events"][0])
        self.assert_error(other, 409)
        self.assertEqual(self.summary()["totals"]["visits"], 1)

    def test_cumulative_maxima_reload_and_semantic_duplicates(self):
        body = batch(view(perf_sampled=True), counters(active_ms=1000, motion_frames=10,
                    motion_slow_frames=2, motion_draw_ms=80), event("load_ready", duration_ms=80))
        self.ingest(body)
        self.ingest({**body, "events": [counters(active_ms=400, motion_frames=5,
                    motion_slow_frames=1, motion_draw_ms=20), view(perf_sampled=True),
                    event("load_ready", duration_ms=200)]})
        self.ingest({**body, "page_id": uid(), "events": [view(perf_sampled=True),
                    counters(active_ms=500, settled_frames=3, settled_draw_ms=9)]})
        result = self.summary()
        self.assertEqual(result["totals"]["active_ms"], 1500)
        self.assertEqual(result["totals"]["page_views"], 2)
        perf = result["performance"][2]
        self.assertEqual(perf["motion"], {"frames": 10, "slow_frames": 2,
                         "slow_rate": 0.2, "draw_ms": 80, "avg_draw_ms": 8})
        self.assertEqual(perf["settled"]["frames"], 3)
        self.assertEqual(perf["sampled_pages"], 2)
        self.assertEqual(perf["sampled_visits"], 1)
        self.assertEqual(perf["ready_p95_ms"], 80)

    def test_first_metadata_stays_stable_across_out_of_order_pages(self):
        body = batch(opening())
        self.ingest(body)
        self.assertEqual(self.summary()["acquisition"][0]["source"], "direct")
        self.ingest({**body, "events": [view(source="linkedin", utm_source="linkedin")]})
        self.ingest({**body, "page_id": uid(), "events": [view(source="x", utm_source="x")]})
        self.assertEqual(self.summary()["acquisition"][0]["source"], "linkedin")
        self.assert_error({**body, "page_id": uid(), "events": [view(perf_sampled=True)]}, 409)
        self.assert_error({**body, "events": [view(navigation=False)]}, 409)

    def test_unsampled_frames_rejected_and_late_sampling_is_counted(self):
        self.assert_error(batch(view(), counters(motion_frames=1)), 400)
        body = batch(counters(motion_frames=2, motion_draw_ms=20))
        self.ingest(body)
        self.assertEqual(self.summary()["performance"][2]["motion"]["frames"], 0)
        self.ingest({**body, "events": [view(perf_sampled=True)]})
        self.assertEqual(self.summary()["performance"][2]["motion"]["frames"], 2)

    def test_controlled_cohort_rankings_rates_nearest_rank_and_utc_returns(self):
        browser = uid()
        self.ingest(batch(browser_id=browser), NOW - timedelta(days=10))
        first = batch(view(source="linkedin", utm_source="linkedin"), opening(elapsed_ms=400),
                      opening("iphan:1", "landmark", elapsed_ms=800),
                      opening("anp:1", "platform", elapsed_ms=1000),
                      event("share_copy", place_type="municipality", place_id="1100001"),
                      event("lens_change", lens="gdp"), event("search", results="0"),
                      browser_id=browser)
        self.ingest(first, NOW - timedelta(days=1))
        self.ingest({**first, "events": [opening(elapsed_ms=100),
                    event("search", results="12+")]}, NOW - timedelta(hours=12))
        self.ingest(batch(opening(elapsed_ms=2000), browser_id=browser), NOW - timedelta(hours=1))
        self.ingest(batch(event("search", results="1-5")), NOW - timedelta(minutes=1))
        result = self.summary()
        totals = result["totals"]
        self.assertEqual(totals["visits"], 3)
        self.assertEqual(totals["browsers"], 2)
        self.assertEqual(totals["exploring_visits"], 1)
        self.assertEqual(totals["exploration_rate"], 0.333333)
        self.assertEqual(totals["avg_distinct_places"], 1.333333)
        self.assertEqual(totals["returning_visits"], 2)
        self.assertEqual(totals["returning_browsers"], 1)
        self.assertEqual(totals["opened_visits"], 2)
        self.assertEqual(totals["first_place_p50_ms"], 100)
        self.assertEqual(totals["first_place_p95_ms"], 2000)
        self.assertEqual([r["visits"] for r in result["distinct_places"]], [1, 1, 0, 1, 0])
        muni = result["municipalities"][0]
        self.assertEqual((muni["opens"], muni["visits"], muni["browsers"], muni["visits_per_100k"]),
                         (3, 2, 1, 10))
        self.assertEqual(result["popular_places"][0]["share_copies"], 1)
        platform = next(p for p in result["popular_places"] if p["place_type"] == "platform")
        self.assertIsNone(platform["municipality_id"])
        self.assertIsNone(platform["state_id"])
        self.assertEqual(result["search"]["no_result_rate"], 0.333333)
        self.assertEqual(result["place_sources"][0]["visits"], 2)
        self.assertEqual(result["daily"][-2]["visits"], 1)
        self.assertEqual(result["daily"][-1]["visits"], 2)

    def test_same_day_revisits_do_not_qualify_and_window_uses_first_receipt(self):
        browser = uid()
        self.ingest(batch(browser_id=browser), NOW - timedelta(hours=2))
        self.ingest(batch(browser_id=browser), NOW - timedelta(hours=1))
        old = batch(opening())
        self.ingest(old, NOW - timedelta(days=8))
        self.ingest({**old, "events": [opening()]})
        self.assertEqual(self.summary()["totals"]["returning_visits"], 0)
        self.assertEqual(self.summary()["totals"]["place_opens"], 0)
        self.assertEqual(self.summary()["totals"]["visits"], 2)

    def test_readiness_load_error_semantics_and_device_denominators(self):
        body = batch(view(), event("load_ready", duration_ms=10),
                     event("load_error", resource="terrain_tile", reason="http"), device="mobile")
        self.ingest(body)
        self.ingest({**body, "events": [event("load_error", resource="terrain_tile", reason="http")]})
        self.ingest(batch(view(), event("load_ready", duration_ms=90), device="mobile"))
        self.ingest(batch(view(), device="mobile"))
        self.ingest(batch(view(navigation=False), event("load_ready", duration_ms=500), device="mobile"))
        result = self.summary()
        mobile = result["performance"][0]
        self.assertEqual((mobile["visits"], mobile["navigation_pages"], mobile["ready_pages"]), (4, 3, 2))
        self.assertEqual(mobile["load_error_rate"], 0.333333)
        self.assertEqual((mobile["ready_p50_ms"], mobile["ready_p95_ms"]), (10, 90))
        self.assertEqual(result["load_errors"][0]["events"], 1)
        self.assertIsNone(result["performance"][1]["load_error_rate"])

    def test_retention_removes_old_event_ids_and_orphaned_identities(self):
        old = batch(opening())
        self.ingest(old, NOW - timedelta(days=91))
        self.ingest(batch(), NOW - timedelta(days=89))
        self.store.prune(now=NOW)
        result = self.summary(90)
        self.assertEqual(result["totals"]["visits"], 1)
        connection = sqlite3.connect(self.database)
        try:
            for table in ("sessions", "pages", "events"):
                self.assertEqual(connection.execute("SELECT count(*) FROM " + table).fetchone()[0], 1)
        finally:
            connection.close()
        self.assertEqual(self.ingest(old), {"accepted": 1, "duplicates": 0})

    def test_expired_context_cannot_accept_fresh_events_or_pages(self):
        old = batch(opening())
        self.ingest(old, NOW - timedelta(days=91))
        self.assert_error({**old, "events": [opening()]}, 409)
        self.assert_error({**old, "page_id": uid(), "events": [opening()]}, 409)
        with self.store.connection() as connection:
            for table in ("sessions", "pages", "events"):
                self.assertEqual(connection.execute("SELECT count(*) FROM " + table).fetchone()[0], 1)

    def test_prune_deletes_recent_events_dependent_on_expired_contexts(self):
        old = batch(opening())
        self.ingest(old, NOW - timedelta(days=91))
        # Reproduce rows retained by the previous release, including a newer page.
        with self.store.connection() as connection, connection:
            fresh_page = uid()
            connection.execute("INSERT INTO pages VALUES (?, ?, ?, ?)",
                               (fresh_page, old["session_id"], "desktop", NOW.timestamp() - 1))
            for page_id in (old["page_id"], fresh_page):
                connection.execute("INSERT INTO events VALUES (?, ?, ?, ?, ?)",
                                   (uid(), page_id, "search", '{"results":"0"}', NOW.timestamp() - 1))
        self.store.prune(now=NOW)
        with self.store.connection() as connection:
            for table in ("sessions", "pages", "events"):
                self.assertEqual(connection.execute("SELECT count(*) FROM " + table).fetchone()[0], 0)

    def test_summary_snapshot_remains_stable_while_collector_commits(self):
        body = batch(view())
        self.ingest(body)
        build_tables = self.store._summary_tables
        def commit_after_snapshot(*args):
            self.ingest({**body, "events": [opening()]})
            return build_tables(*args)
        with patch.object(self.store, "_summary_tables", side_effect=commit_after_snapshot):
            self.assertEqual(self.summary()["totals"]["place_opens"], 0)
        self.assertEqual(self.summary()["totals"]["place_opens"], 1)

    def test_first_view_and_ready_follow_receipt_then_insert_order(self):
        body = batch(event())
        self.ingest(body, NOW - timedelta(days=3))
        self.ingest({**body, "events": [view(source="x", utm_source="x")]}, NOW - timedelta(days=1))
        self.ingest({**body, "page_id": uid(), "events": [view(source="linkedin", utm_source="linkedin")]},
                    NOW - timedelta(days=2))
        self.ingest({**body, "events": [event("load_ready", duration_ms=900)]}, NOW - timedelta(hours=1))
        self.ingest({**body, "events": [event("load_ready", duration_ms=300),
                    event("load_ready", duration_ms=100)]}, NOW - timedelta(hours=2))
        result = self.summary()
        self.assertEqual(result["acquisition"][0]["source"], "linkedin")
        self.assertEqual(result["performance"][2]["ready_p50_ms"], 300)

    def test_summary_memory_stays_bounded_with_100000_retained_visits(self):
        count = 100000
        receipt = (NOW - timedelta(days=1)).timestamp()
        def identity(index, tag):
            return f"{index:08x}-0000-4000-8000-{tag:012x}"
        view_data = json.dumps(view()["data"])
        open_data = json.dumps(opening()["data"])
        with self.store.connection() as connection, connection:
            connection.executemany("INSERT INTO sessions VALUES (?, ?, ?)",
                                   ((identity(index, 1), identity(index, 2), receipt) for index in range(count)))
            connection.executemany("INSERT INTO pages VALUES (?, ?, ?, ?)",
                                   ((identity(index, 3), identity(index, 1), "desktop", receipt) for index in range(count)))
            connection.executemany("INSERT INTO events VALUES (?, ?, 'page_view', ?, ?)",
                                   ((identity(index, 4), identity(index, 3), view_data, receipt) for index in range(count)))
            connection.executemany("INSERT INTO events VALUES (?, ?, 'place_open', json_set(?, '$.elapsed_ms', ?), ?)",
                                   ((identity(index, 5), identity(index, 3), open_data, index % 10000, receipt) for index in range(count)))
        script = """
import json, resource, sys
from datetime import datetime
from analytics.store import Catalog, Store
now = datetime.fromisoformat(sys.argv[3])
store = Store(sys.argv[1], Catalog(sys.argv[2]), clock=lambda: now)
summary = store.summary(90)
rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
print(json.dumps({"peak_bytes": rss if sys.platform == "darwin" else rss * 1024,
                  "totals": summary["totals"], "municipality": summary["municipalities"][0]}))
"""
        process = subprocess.run([sys.executable, "-c", script, str(self.database), str(self.root / "data"), NOW.isoformat()],
                                 capture_output=True, text=True, timeout=120, check=True)
        result = json.loads(process.stdout)
        self.assertLess(result["peak_bytes"], 128 * 1024 ** 2,
                        "Summary must leave memory for the collector inside the 256 MiB service limit")
        totals = result["totals"]
        self.assertEqual((totals["visits"], totals["browsers"], totals["page_views"], totals["place_opens"]),
                         (100000, 100000, 100000, 100000))
        self.assertEqual((totals["first_place_p50_ms"], totals["first_place_p95_ms"]), (4999, 9499))
        self.assertEqual(totals["exploration_rate"], 0)
        self.assertEqual(result["municipality"]["visits"], 100000)

    def test_database_full_rolls_back_atomic_batch(self):
        limited = Store(self.root / "limited.sqlite3", self.catalog, clock=lambda: NOW,
                        max_bytes=65536)
        wrote = 0
        for _ in range(500):
            body = decode_batch(json.dumps(batch(*[opening() for _ in range(20)])).encode(), self.catalog)
            try:
                limited.ingest(body, now=NOW - timedelta(seconds=1))
                wrote += 1
            except sqlite3.Error:
                break
        else:
            self.fail("SQLite never reached the configured file limit")
        result = limited.summary(7, now=NOW)
        self.assertEqual(result["totals"]["visits"], wrote)
        self.assertEqual(result["totals"]["place_opens"], wrote * 20)


if __name__ == "__main__":
    unittest.main()
