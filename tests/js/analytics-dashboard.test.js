import test from "node:test";
import assert from "node:assert/strict";
import {
  formatNumber, formatPercent, formatDuration, interestBand,
  interestMaximum, groupAcquisition, placeHref, ringBounds, containsPoint,
  sortMunicipalities,
} from "../../analytics/web/dashboard.js";

test("dashboard preserves missing observations separately from observed zero", () => {
  assert.equal(formatNumber(null), "Sem dados");
  assert.equal(formatNumber(0), "0");
  assert.equal(formatNumber(1200), "1.200");
  assert.equal(formatPercent(null), "Sem dados");
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(0.125), "12,5%");
  assert.equal(formatDuration(null), "Sem dados");
  assert.equal(formatDuration(0), "0 s");
  assert.equal(formatDuration(1250), "1,3 s");
  assert.equal(formatDuration(125000), "2 min 5 s");
  assert.equal(formatDuration(3661000), "1 h 1 min");
});

test("map intervals distinguish absent denominators, zero visits and upper bounds", () => {
  assert.equal(interestBand(null, 100), -1);
  assert.equal(interestBand(0, 100), 0);
  assert.equal(interestBand(0.001, 100), 1);
  assert.equal(interestBand(25, 100), 1);
  assert.equal(interestBand(25.01, 100), 2);
  assert.equal(interestBand(50, 100), 2);
  assert.equal(interestBand(75, 100), 3);
  assert.equal(interestBand(100, 100), 4);
  assert.equal(interestBand(0, 0), 0);
});

test("map maximum ignores missing values without inventing a range for empty traffic", () => {
  assert.equal(interestMaximum([{ visits: 0 }, { visits: 120 }, { visits: 4 }], "visits"), 120);
  assert.equal(interestMaximum([{ visits_per_100k: null }, { visits_per_100k: 0 }], "visits_per_100k"), 0);
});

test("source engagement uses visit counts instead of averaging unequal cohort rates", () => {
  const result = groupAcquisition([
    { source: "linkedin", visits: 10, exploring_visits: 5 },
    { source: "direct", visits: 0, exploring_visits: 0 },
    { source: "linkedin", visits: 90, exploring_visits: 9 },
  ]);
  assert.deepEqual(result, [
    { source: "linkedin", visits: 100, exploring_visits: 14, exploration_rate: 0.14 },
    { source: "direct", visits: 0, exploring_visits: 0, exploration_rate: null },
  ]);
});

test("administrative links preserve typed places and disable collection", () => {
  assert.equal(placeHref("municipality", "3550308"), "../?analytics=off#municipio=3550308");
  assert.equal(placeHref("state", "35"), "../?analytics=off#uf=35");
  assert.equal(placeHref("landmark", "marco 1"), "../?analytics=off#marco=marco%201");
  assert.equal(placeHref("platform", "P-52"), "../?analytics=off#plataforma=P-52");
});

test("municipality ranking places missing denominators after real zero and preserves source rows", () => {
  const rows = [
    { id: "3", name: "Zero", visits_per_100k: 0 },
    { id: "1", name: "Ausente", visits_per_100k: null },
    { id: "2", name: "Líder", visits_per_100k: 25 },
  ];
  assert.deepEqual(sortMunicipalities(rows, "visits_per_100k").map(row => row.id), ["2", "3", "1"]);
  assert.deepEqual(rows.map(row => row.id), ["3", "1", "2"]);
});

test("map hit testing preserves holes and separate offshore rings", () => {
  const rings = [
    [[0, 0], [10, 0], [10, 10], [0, 10]],
    [[2, 2], [4, 2], [4, 4], [2, 4]],
    [[20, 20], [22, 20], [22, 22], [20, 22]],
  ];
  assert.deepEqual(ringBounds(rings), [0, 0, 22, 22]);
  assert.equal(containsPoint(rings, 1, 1), true);
  assert.equal(containsPoint(rings, 3, 3), false);
  assert.equal(containsPoint(rings, 21, 21), true);
  assert.equal(containsPoint(rings, 15, 15), false);
  assert.equal(ringBounds([]), null);
});
