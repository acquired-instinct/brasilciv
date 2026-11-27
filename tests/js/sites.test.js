import test from "node:test";
import assert from "node:assert/strict";

import * as art from "../../web/js/render/art/landmarks.js";
const landmarkMotifs = ["masp", "cristo-redentor", "congresso-nacional", "teatro-amazonas", "ver-o-peso", "elevador-lacerda", "teatro-jose-de-alencar", "forte-reis-magos", "sao-francisco-ouro-preto", "sao-miguel-arcanjo", "rosario-cuiaba", "jardim-botanico-curitiba", "usina-gasometro", "palacio-leoes"];
const maritimeMotifs = ["offshore-fixed", "offshore-fpso", "offshore-semisub", "offshore-drillship", "offshore-fso", "offshore-buoy", "offshore-fpu", "offshore-tlwp", "offshore-tanker"];

function recordingContext() {
  const operations = [];
  const context = { operations };
  for (const name of ["save", "restore", "translate", "scale", "beginPath", "moveTo", "lineTo", "closePath", "fill", "stroke", "fillRect", "strokeRect", "ellipse", "arc", "bezierCurveTo", "quadraticCurveTo"]) {
    context[name] = (...args) => operations.push([name, ...args, context.fillStyle, context.strokeStyle]);
  }
  return context;
}

test("each curated landmark has its own deterministic drawing at the supplied anchor", () => {
  const drawings = [];
  for (const motif of landmarkMotifs) {
    const ctx = recordingContext();
    const site = { id: "site:" + motif, motif, x: 12, y: 34, lon: -35.195, lat: -5.7564 };
    assert.equal(art.hasSiteMotif(motif), true);
    assert.equal(art.drawSite(ctx, site, 12, 34, 8, { scale: 2, selected: false }), true);
    assert.ok(ctx.operations.some(op => op[0] === "translate" && op[1] === 12 && op[2] === 34));
    assert.equal(site.x, 12);
    const again = recordingContext();
    art.drawSite(again, site, 12, 34, 8, { scale: 2, selected: false });
    assert.deepEqual(ctx.operations, again.operations);
    drawings.push(JSON.stringify(ctx.operations));
  }
  assert.equal(new Set(drawings).size, 14);
});

test("nine maritime categories produce distinct bodies without inventing an unknown category", () => {
  const drawings = maritimeMotifs.map(motif => {
    const ctx = recordingContext();
    assert.equal(art.hasSiteMotif(motif), true);
    art.drawSite(ctx, { motif }, 10, 20, 4, { scale: 3 });
    return JSON.stringify(ctx.operations);
  });
  assert.equal(new Set(drawings).size, 9);
  const unknown = recordingContext();
  assert.equal(art.hasSiteMotif("unknown-platform"), false);
  assert.equal(art.drawSite(unknown, { motif: "unknown-platform" }, 10, 20, 4, {}), false);
  assert.deepEqual(unknown.operations, []);
});
