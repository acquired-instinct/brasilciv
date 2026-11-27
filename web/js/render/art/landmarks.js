// Original symbolic drawings checked against the photographic references in the curated catalogue.
// The map owns anchors, labels and hit areas. These motifs add no surrounding physical geography.

const P = { light: "#eae5cf", edge: "#716452", glass: "#83a6ad", dark: "#354c59", stone: "#b47e58", red: "#c83c39", gold: "#d4b25f" };

function polygon(g, points, fill, stroke = P.edge) {
  g.beginPath();
  g.moveTo(...points[0]);
  for (const point of points.slice(1)) g.lineTo(...point);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) { g.strokeStyle = stroke; g.stroke(); }
}

function rect(g, x, y, w, h, fill, stroke = P.edge) {
  g.fillStyle = fill; g.fillRect(x, y, w, h);
  if (stroke) { g.strokeStyle = stroke; g.strokeRect(x, y, w, h); }
}

function line(g, points, color = P.light) {
  g.beginPath(); g.moveTo(...points[0]);
  for (const point of points.slice(1)) g.lineTo(...point);
  g.strokeStyle = color; g.stroke();
}

function ellipse(g, x, y, rx, ry, color) {
  g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fillStyle = color; g.fill();
}

function dome(g, x, y, radius, height, color) {
  g.beginPath(); g.moveTo(x - radius, y);
  g.bezierCurveTo(x - radius, y - height, x + radius, y - height, x + radius, y);
  g.closePath(); g.fillStyle = color; g.fill(); g.strokeStyle = P.edge; g.stroke();
}

function windows(g, x, y, count, pitch, width = .07, height = .13, color = P.dark) {
  for (let i = 0; i < count; i++) rect(g, x + i * pitch, y, width, height, color, null);
}

function cross(g, x, y, size, color = P.edge) {
  line(g, [[x, y], [x, y - size]], color);
  line(g, [[x - size * .3, y - size * .65], [x + size * .3, y - size * .65]], color);
}

function masp(g) {
  polygon(g, [[-.6, -.72], [.55, -.72], [.7, -.83], [-.45, -.83]], "#a5a79c");
  rect(g, -.6, -.7, 1.15, .44, P.glass);
  polygon(g, [[.55, -.7], [.7, -.83], [.7, -.39], [.55, -.26]], "#506a73");
  for (let x = -.55; x < .55; x += .09) line(g, [[x, -.68], [x, -.28]], "#546d73");
  rect(g, -.76, -.86, 1.52, .11, P.red);
  rect(g, -.75, -.84, .12, .91, P.red);
  rect(g, .63, -.84, .12, .91, P.red);
  line(g, [[-.74, -.86], [.74, -.86]], "#ec6960");
}

function cristo(g) {
  rect(g, -.2, -.09, .4, .15, "#81786d");
  polygon(g, [[-.15, -.03], [-.12, -.59], [-.65, -.65], [-.75, -.76], [-.13, -.72], [0, -.78], [.13, -.72], [.75, -.76], [.65, -.65], [.12, -.59], [.15, -.03]], P.light);
  ellipse(g, 0, -.87, .1, .14, P.light);
  line(g, [[-.03, -.72], [-.03, -.1]], "#b0ac98");
  line(g, [[.07, -.6], [.04, -.4], [.12, -.3]], "#b0ac98");
}

function congresso(g) {
  rect(g, -.8, -.17, 1.6, .22, P.light);
  rect(g, -.14, -1.1, .13, .97, P.light);
  rect(g, .03, -1.1, .13, .97, "#d0d8d2");
  for (let y = -1.02; y < -.18; y += .08) line(g, [[-.13, y], [-.02, y]], "#a5b1b0");
  dome(g, -.5, -.18, .24, .28, P.light);
  polygon(g, [[.24, -.41], [.8, -.41], [.69, -.22], [.36, -.22]], P.light);
  ellipse(g, .52, -.41, .28, .045, "#d4d9cf");
}

function teatroAmazonas(g) {
  rect(g, -.66, -.5, 1.32, .53, "#cd8f89");
  dome(g, -.1, -.58, .32, .5, "#c5ad5d");
  for (const [x, color] of [[-.26, "#65917d"], [-.1, "#d4b466"], [.06, "#739caf"]]) polygon(g, [[x - .06, -.61], [x, -.91], [x + .08, -.61]], color, null);
  rect(g, -.42, -.62, .88, .13, P.light);
  polygon(g, [[-.48, -.61], [0, -.87], [.48, -.61]], "#d89589");
  for (const x of [-.42, -.2, .04, .28]) rect(g, x, -.48, .07, .44, P.light, null);
  windows(g, -.33, -.38, 3, .24, .1, .15);
  windows(g, -.54, -.04, 5, .24, .12, .07);
}

function verOPeso(g) {
  rect(g, -.68, -.43, 1.36, .47, "#638797");
  polygon(g, [[-.76, -.43], [0, -.64], [.76, -.43]], "#bd8352");
  for (const [x, y] of [[-.62, -.55], [-.44, -.67], [.44, -.67], [.62, -.55]]) {
    rect(g, x - .07, y, .14, .47, "#698a9b");
    polygon(g, [[x - .1, y], [x, y - .43], [x + .1, y]], "#496071");
    line(g, [[x, y - .45], [x, y - .51]], P.light);
  }
  for (let x = -.5; x < .55; x += .18) { dome(g, x, -.08, .075, .19, P.light); rect(g, x - .055, -.1, .11, .14, P.dark, null); }
}

function lacerda(g) {
  rect(g, .12, -1.08, .25, 1.16, P.light);
  polygon(g, [[.37, -1.08], [.46, -1.16], [.46, .03], [.37, .08]], "#a4afa8");
  rect(g, -.79, -.76, 1.31, .2, "#dddcca");
  windows(g, -.71, -.73, 8, .14, .085, .14, "#4c6774");
  rect(g, .12, -1.18, .33, .4, P.light);
  windows(g, .17, -1.11, 2, .12, .04, .22);
  line(g, [[.21, -.53], [.21, .03]], "#aaa999");
}

function teatroAlencar(g) {
  rect(g, -.75, -.5, 1.5, .54, "#d0cdb1");
  dome(g, 0, -.57, .36, .35, P.glass);
  dome(g, -.57, -.52, .18, .2, P.glass); dome(g, .57, -.52, .18, .2, P.glass);
  for (const x of [-.68, -.45, -.22, .02, .25, .48]) {
    rect(g, x, -.57, .04, .61, "#e6dcc2", null);
    dome(g, x + .13, -.05, .11, .25, "#637b80");
  }
  line(g, [[-.74, -.3], [.74, -.3]], P.light);
  windows(g, -.6, -.51, 5, .25, .17, .13, "#647c97");
}

function forte(g) {
  polygon(g, [[-.76, -.25], [-.48, -.58], [-.18, -.42], [.26, -.63], [.49, -.29], [.8, -.12], [.5, .2], [.16, .1], [-.21, .24], [-.5, .06]], P.light);
  polygon(g, [[-.47, -.25], [-.18, -.38], [.22, -.37], [.47, -.17], [.25, .07], [-.17, .08]], "#a79370");
  polygon(g, [[-.76, -.25], [-.5, .06], [-.21, .24], [-.21, .13], [-.53, -.03], [-.76, -.35]], "#c4c3ad");
  rect(g, -.25, -.32, .5, .16, "#d4cbb5");
  polygon(g, [[-.28, -.32], [0, -.43], [.28, -.32]], "#a47355");
  windows(g, -.6, -.21, 5, .26, .055, .055, P.dark);
}

function ouroPreto(g) {
  rect(g, -.43, -.63, .86, .68, "#ece2be");
  polygon(g, [[-.44, -.61], [-.2, -.73], [0, -.84], [.2, -.73], [.44, -.61]], P.light);
  for (const x of [-.56, .56]) {
    rect(g, x - .1, -.83, .2, .88, "#d5c6a0");
    dome(g, x, -.84, .13, .18, "#85988b");
    rect(g, x - .04, -.79, .08, .18, P.dark, null);
    cross(g, x, -.97, .12);
  }
  rect(g, -.1, -.31, .2, .36, "#5f7350");
  windows(g, -.32, -.56, 2, .51, .14, .2, "#6a815e");
  ellipse(g, 0, -.56, .09, .12, "#b39b75");
  cross(g, 0, -.82, .17);
}

function missoes(g) {
  rect(g, -.7, -.51, 1.4, .57, P.stone);
  polygon(g, [[-.52, -.51], [-.28, -.62], [-.2, -.77], [.18, -.77], [.41, -.51]], "#bc895f");
  rect(g, -.69, -.98, .27, 1.04, "#9d704e");
  polygon(g, [[-.7, -.98], [-.61, -1.08], [-.61, -.98], [-.54, -.98], [-.54, -1.02], [-.42, -1.02], [-.42, -.89]], P.stone);
  windows(g, -.58, -.78, 1, .1, .08, .18, "#302b23");
  rect(g, -.09, -.34, .18, .4, "#302b23", null);
  rect(g, -.07, -.65, .14, .17, "#5a4b37", null);
  windows(g, -.48, -.31, 2, .84, .13, .23, "#453a2c");
  for (let y = -.48; y < .02; y += .12) line(g, [[-.68, y], [.68, y]], "#a07350");
}

function rosario(g) {
  rect(g, -.46, -.5, 1.02, .56, "#efe9d5");
  polygon(g, [[-.52, -.5], [0, -.82], [.62, -.5]], P.light);
  rect(g, -.7, -.98, .25, 1.04, P.light);
  dome(g, -.575, -.98, .12, .17, P.light);
  rect(g, -.62, -.88, .09, .22, P.dark, null);
  windows(g, -.31, -.43, 3, .25, .12, .15, "#8a5043");
  windows(g, -.08, -.2, 1, .1, .15, .26, "#6f4438");
  ellipse(g, 0, -.64, .04, .04, P.dark);
  cross(g, -.575, -1.09, .13); cross(g, 0, -.8, .13);
}

function jardim(g) {
  rect(g, -.73, -.34, 1.46, .4, "#9bb9b4");
  dome(g, 0, -.35, .74, .38, "#9ebbc0");
  for (const x of [-.46, 0, .46]) {
    rect(g, x - .17, -.73, .34, .37, "#aac5c7");
    dome(g, x, -.73, .19, .29, "#b5d1d0");
    line(g, [[x, -.96], [x, .03]], "#e4e7d7");
    for (const dx of [-.1, .1]) line(g, [[x + dx, -.91], [x + dx, -.39]], "#e4e7d7");
  }
  for (let x = -.68; x < .7; x += .13) line(g, [[x, -.48], [x, .04]], "#e4e7d7");
  line(g, [[-.7, -.23], [.7, -.23]], "#e4e7d7");
}

function gasometro(g) {
  rect(g, -.74, -.51, 1.48, .56, "#bd8a68");
  polygon(g, [[-.77, -.52], [-.34, -.77], [.7, -.64], [.74, -.51]], "#977552");
  rect(g, .27, -1.15, .11, .6, "#b8a783");
  rect(g, .25, -1.18, .15, .06, "#8f826b");
  windows(g, -.65, -.43, 7, .19, .09, .25, "#576775");
  windows(g, -.63, -.09, 7, .19, .08, .14, "#394f59");
  for (let x = -.72; x < .74; x += .19) line(g, [[x, -.47], [x, .04]], "#dfb596");
}

function palacio(g) {
  rect(g, -.78, -.61, 1.56, .65, "#e5ead8");
  rect(g, -.82, -.66, 1.64, .06, "#c2cdbb");
  for (let x = -.7; x < .75; x += .2) {
    rect(g, x, -.62, .045, .66, P.light, null);
    dome(g, x + .1, -.33, .07, .17, "#899b8e");
    rect(g, x + .045, -.33, .11, .14, "#536b5f", null);
    rect(g, x + .035, -.16, .13, .025, P.light, null);
    rect(g, x + .05, -.06, .1, .1, "#647d6b", null);
  }
  for (const x of [-.12, .16]) { ellipse(g, x, .02, .055, .035, "#746c5b"); ellipse(g, x + .02, -.015, .025, .032, "#8a8069"); }
}

function hull(g, color = "#485f67") {
  polygon(g, [[-.8, -.11], [.62, -.11], [.86, -.02], [.64, .13], [-.73, .13], [-.86, .03]], color);
  polygon(g, [[-.76, -.23], [.6, -.23], [.82, -.11], [-.8, -.11]], "#b7b8a0");
}

function derrick(g, x, y, height, color = P.gold) {
  line(g, [[x - .11, y], [x, y - height], [x + .11, y], [x - .11, y]], color);
  for (let i = 1; i < 4; i++) { const dy = height * i / 4; const w = .11 * (1 - i / 4); line(g, [[x - w, y - dy], [x + w, y - dy]], color); }
}

function crane(g, x, y, direction = 1) {
  line(g, [[x, y], [x, y - .35], [x + direction * .35, y - .54], [x, y - .27]], P.gold);
  line(g, [[x + direction * .35, y - .54], [x + direction * .35, y - .23]], P.gold);
}

function fixed(g) {
  for (const x of [-.5, .48]) line(g, [[x, .14], [x * .85, -.35]], "#cc9b63");
  line(g, [[-.5, .13], [.4, -.31], [-.41, -.31], [.48, .13]], "#a88756");
  rect(g, -.7, -.37, 1.4, .13, P.gold);
  rect(g, -.5, -.63, .38, .26, "#d4d6bd");
  derrick(g, .12, -.38, .56); crane(g, .52, -.38, -1);
}

function fpso(g) {
  hull(g, "#74594f");
  rect(g, -.67, -.57, .23, .34, "#dfdec9");
  windows(g, -.63, -.5, 2, .08, .04, .07);
  for (const x of [-.31, -.05, .22, .46]) { rect(g, x, -.36, .17, .13, "#aba681"); ellipse(g, x + .085, -.36, .085, .035, "#d5ceb0"); }
  crane(g, .34, -.28, 1);
}

function semisub(g) {
  rect(g, -.65, -.03, .46, .15, "#b37455"); rect(g, .2, -.03, .46, .15, "#b37455");
  for (const x of [-.51, -.25, .28, .54]) rect(g, x, -.35, .11, .37, "#c9ccb6");
  rect(g, -.71, -.43, 1.42, .12, "#d4b66f");
  rect(g, -.58, -.67, .45, .24, "#e1dfc5");
  rect(g, .06, -.61, .34, .18, "#b7b693");
  crane(g, .49, -.43, -1);
}

function drillship(g) {
  hull(g, "#546473");
  rect(g, -.64, -.55, .3, .32, P.light);
  windows(g, -.61, -.46, 3, .08, .05, .07);
  derrick(g, .03, -.22, .87, "#d1c6a1");
  rect(g, .24, -.36, .31, .13, "#969c9b");
  crane(g, .54, -.26, -1);
}

function fso(g) {
  hull(g, "#765a4d");
  rect(g, .46, -.49, .23, .26, P.light);
  for (const x of [-.56, -.26, .04]) { ellipse(g, x, -.23, .12, .05, "#c2b98f"); rect(g, x - .11, -.22, .22, .04, "#9f9774"); }
  line(g, [[-.65, -.15], [.38, -.15]], P.gold);
}

function buoy(g) {
  ellipse(g, 0, .02, .43, .13, "#e1a55d");
  polygon(g, [[-.29, .01], [-.15, -.29], [.15, -.29], [.29, .01]], "#bb7146");
  rect(g, -.04, -.73, .08, .44, P.gold);
  ellipse(g, 0, -.73, .07, .035, P.light);
}

function fpu(g) {
  rect(g, -.6, -.06, 1.2, .18, "#647375");
  for (const x of [-.53, .42]) rect(g, x, -.34, .12, .3, P.light);
  rect(g, -.71, -.42, 1.42, .12, "#bcc6b2");
  for (const x of [-.37, -.04, .29]) { rect(g, x, -.65, .21, .23, "#9faaa3"); ellipse(g, x + .1, -.65, .105, .04, "#d4d5b8"); }
  crane(g, -.58, -.43, 1);
}

function tlwp(g) {
  for (const x of [-.39, .34]) { rect(g, x, -.2, .08, .34, "#d0b47b"); line(g, [[x + .04, .13], [x + .04, .29]], "#a0b6ad"); }
  rect(g, -.56, -.36, 1.12, .16, P.gold);
  derrick(g, .02, -.36, .65);
  rect(g, -.45, -.53, .28, .17, "#cccab0");
}

function tanker(g) {
  hull(g, "#625a59");
  rect(g, -.68, -.48, .24, .25, P.light);
  windows(g, -.65, -.41, 2, .09, .05, .07);
  for (const x of [-.27, .02, .31]) rect(g, x, -.26, .22, .03, "#b9b8a2");
  line(g, [[-.4, -.15], [.66, -.15]], "#b2b99e");
}

const painters = {
  masp, "cristo-redentor": cristo, "congresso-nacional": congresso, "teatro-amazonas": teatroAmazonas,
  "ver-o-peso": verOPeso, "elevador-lacerda": lacerda, "teatro-jose-de-alencar": teatroAlencar,
  "forte-reis-magos": forte, "sao-francisco-ouro-preto": ouroPreto, "sao-miguel-arcanjo": missoes,
  "rosario-cuiaba": rosario, "jardim-botanico-curitiba": jardim, "usina-gasometro": gasometro, "palacio-leoes": palacio,
  "offshore-fixed": fixed, "offshore-fpso": fpso, "offshore-semisub": semisub, "offshore-drillship": drillship,
  "offshore-fso": fso, "offshore-buoy": buoy, "offshore-fpu": fpu, "offshore-tlwp": tlwp, "offshore-tanker": tanker
};

export const hasSiteMotif = motif => Object.hasOwn(painters, motif);

export function drawSite(ctx, site, x, y, size, { scale = 1, selected = false } = {}) {
  if (!hasSiteMotif(site.motif)) return false;
  ctx.save(); ctx.translate(x, y); ctx.scale(size, size);
  ctx.lineWidth = Math.max(.012, Math.min(.035, .8 / (size * scale)));
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  ellipse(ctx, .04, .09, .84, .12, "rgba(20,24,22,.25)");
  if (selected) { ctx.beginPath(); ctx.ellipse(0, .06, .92, .21, 0, 0, Math.PI * 2); ctx.strokeStyle = "#f0d998"; ctx.stroke(); }
  painters[site.motif](ctx);
  ctx.restore();
  return true;
}
