// Observed-cover symbols at sampled positions. Biomes do not supply cover.
// Canopy painter adapted from usaciv render/art/terrain.js (MIT).
import { bucketPx, getSprite, drawSprite, makePattern, rng } from "./sprites.js";
import { physicalSymbol, featureAt } from "../physical.js";
const TAU = Math.PI * 2;
const PALETTES = {
  tree: { deep: "#183923", dark: "#2f542d", mid: "#4e7a38", light: "#82a54c", hi: "#b6cc78" },
  shrub: { deep: "#42452a", dark: "#626440", mid: "#898b54", light: "#b1af72", hi: "#ceca91" },
};

export function biomeDecoration(world, i) {
  return physicalSymbol(world.cover?.[i]);
}

export function coverSymbols(world, i, physical, onlyCode, physicalTiles = []) {
  if (!world.cover?.[i]) return [];
  const symbols = [];
  for (const [x, y, code] of world.coverAnchors?.[i] || []) {
    if(onlyCode !== undefined && code !== onlyCode) continue;
    const source = code === 60 ? physicalTiles.find(({bounds:[x0,y0,x1,y1]}) => x >= x0 && x < x1 && y >= y0 && y < y1)?.physical ?? physical : physical;
    const kind = physicalSymbol(code, { dune: code === 60 && !!source && featureAt(source.dunes, x, y), beach: code === 60 && !!source && featureAt(source.beaches, x, y) });
    if (kind) symbols.push({ x, y, code, kind });
  }
  return symbols;
}

export function drawBiomes(ctx, w, cells, { Rpx, physical, physicalTiles, code: onlyCode }) {
  if (Rpx < 3.5) return;
  const upx = bucketPx(Math.max(18, Math.min(150, Rpx)));
  for (const i of cells) for (const { x, y, kind, code } of coverSymbols(w.raw, i, physical, onlyCode, physicalTiles)) {
    if(onlyCode !== undefined && code !== onlyCode) continue;
    if(Rpx < 9 && kind !== "tree" && kind !== "mangrove") continue;
    const variant=i % 12;
    const sprite = getSprite(`observed-cover-clump-${kind}-${variant}`, upx, { x0: -0.65, y0: -0.85, x1: 0.65, y1: 0.22 }, (g, pixels) => {
      if (kind === "tree" || kind === "mangrove" || kind === "shrub") {
        if(kind === "shrub") decidTree(g,0,0,0.36,PALETTES.shrub,1/pixels);
        else paintCanopyClump(g,pixels,variant);
        if (kind === "mangrove") {
          g.strokeStyle = "#67583c"; g.lineWidth = Math.max(0.018, 1 / pixels);
          for (const dx of [-0.16, 0.16]) { g.beginPath(); g.moveTo(0, -0.18); g.quadraticCurveTo(dx, -0.06, dx * 1.3, 0.02); g.stroke(); }
        }
      } else if (kind === "crop") {
        g.strokeStyle = "rgba(128,100,48,.8)"; g.lineWidth = Math.max(0.018, 1 / pixels);
        for (let row = 0; row < 5; row++) { g.beginPath(); g.moveTo(-0.4, row * 0.05 - 0.15); g.lineTo(0.4, row * 0.05 - 0.22); g.stroke(); }
      } else if (kind === "dune" || kind === "beach") {
        for (let row = 0; row < 3; row++) {
          g.beginPath(); g.moveTo(-0.45, row * 0.07); g.bezierCurveTo(-0.2, -0.22 + row * 0.07, 0.18, -0.22 + row * 0.07, 0.45, row * 0.07);
          g.strokeStyle = row % 2 ? "#e6d197" : "#a99060"; g.lineWidth = Math.max(0.03, 1 / pixels); g.stroke();
        }
      } else {
        g.strokeStyle = kind === "wetland" ? "#768b58" : "#89915c"; g.lineWidth = Math.max(0.018, 1 / pixels);
        for (let n = 0; n < 7; n++) { const dx = (n - 3) * 0.08; g.beginPath(); g.moveTo(dx, 0); g.quadraticCurveTo(dx - 0.025, -0.1, dx - 0.045, -0.15 - (n % 3) * 0.06); g.stroke(); }
      }
    });
    drawSprite(ctx, sprite, x, y, w.grid.R * (kind === "tree" || kind === "mangrove" ? 0.9 : 0.6));
  }
}

// Generic green canopy, adapted from the original clump painter. Internal
// crowns illustrate a sampled tree-cover anchor; they do not map tree species.
function paintCanopyClump(g,pixels,variant) {
  const random=rng(variant*7919+7),trees=[];
  for(let k=0;k<7;k++) {
    const angle=k/7*TAU+random()*.6,radius=k===0?0:.7+random()*.3;
    trees.push({x:Math.cos(angle)*.34*radius,y:Math.sin(angle)*.15*radius,h:.42+random()*.14});
  }
  trees.sort((a,b)=>a.y-b.y);softShadow(g,.14,.03,.53,.16,.3);
  for(const t of trees) decidTree(g,t.x,t.y,t.h,PALETTES.tree,1/pixels,false);
}

// This world-anchored pattern illustrates cultivation inside the observed crop
// mask. Its patchwork and furrows do not claim surveyed parcel boundaries.
export function drawCropTexture(ctx,view,scale) {
  const period=Math.min(90,128/scale),pixels=bucketPx(Math.max(32,Math.min(128,period*scale)),{min:32,max:128});
  const pattern=makePattern(ctx,"br-observed-crop-patchwork",pixels,1,(g,size)=>{
    const random=rng(14041),colors=["#8d9d61","#aab473","#bcc382","#b9ad72","#94a168"];
    for(let x=0;x<size;) {
      const width=Math.min(size-x,size*(.16+random()*.16));
      for(let y=0;y<size;) {
        const height=Math.min(size-y,size*(.12+random()*.22));
        g.fillStyle=colors[Math.floor(random()*colors.length)];g.fillRect(x,y,width,height);
        const gradient=g.createLinearGradient(x,y,x+width,y+height);
        gradient.addColorStop(0,"rgba(255,248,215,.18)");gradient.addColorStop(1,"rgba(40,40,16,.13)");
        g.fillStyle=gradient;g.fillRect(x,y,width,height);
        const horizontal=random()<.5;g.strokeStyle="rgba(59,73,34,.35)";g.lineWidth=.7;
        g.beginPath();
        for(let n=3;n<(horizontal?height:width);n+=3.5) {
          if(horizontal){g.moveTo(x,y+n);g.lineTo(x+width,y+n);}else{g.moveTo(x+n,y);g.lineTo(x+n,y+height);}
        }
        g.stroke();g.strokeStyle="rgba(244,233,177,.25)";g.lineWidth=.6;
        g.beginPath();g.moveTo(x,y+height);g.lineTo(x,y);g.lineTo(x+width,y);g.stroke();y+=height;
      }
      x+=width;
    }
  });
  pattern.setTransform(new DOMMatrix().scale(period/pixels));
  ctx.fillStyle=pattern;ctx.fillRect(view.x,view.y,view.width*view.pixelKm,view.height*view.pixelKm);
}

function softShadow(g, x, y, rx, ry, a) {
  g.save();
  g.translate(x, y);
  g.scale(1, ry / rx);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
  gr.addColorStop(0, `rgba(12,16,6,${a})`);
  gr.addColorStop(0.55, `rgba(12,16,6,${a * 0.55})`);
  gr.addColorStop(1, "rgba(12,16,6,0)");
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, rx, 0, TAU);
  g.fill();
  g.restore();
}

function decidTree(g, x, y, h, pal, px, shadow = true) {
  if (shadow) softShadow(g, x + h * 0.24, y - h * 0.01, h * 0.42, h * 0.13, 0.34);
  g.fillStyle = "#4a3622";
  g.fillRect(x - h * 0.035, y - h * 0.42, h * 0.07, h * 0.42);
  g.fillStyle = "#2a1e12";
  g.fillRect(x + h * 0.005, y - h * 0.42, h * 0.03, h * 0.42);
  const r = h * 0.3, cx = x, cy = y - h * 0.64;
  const lobes = [[-0.5, 0.18, 0.72], [0.52, 0.22, 0.7], [0.02, -0.42, 0.78], [-0.22, 0.4, 0.66], [0.28, 0.42, 0.64], [0, 0.02, 0.9]];
  const body = (grow) => {
    g.beginPath();
    for (const [dx, dy, f] of lobes) {
      g.moveTo(cx + dx * r + f * r + grow, cy + dy * r);
      g.arc(cx + dx * r, cy + dy * r, f * r + grow, 0, TAU);
    }
  };
  body(px * 1.1);
  g.fillStyle = "rgba(18,28,10,.8)";
  g.fill();
  body(0);
  g.fillStyle = pal.dark;
  g.fill();
  // Lobes back to front, each lit from the upper left; lobes on the lit side are brighter.
  for (const [dx, dy, f] of [...lobes].sort((p, q) => p[1] - q[1])) {
    const lx = cx + dx * r, ly = cy + dy * r, lr = f * r;
    const gr = g.createRadialGradient(lx - lr * 0.4, ly - lr * 0.45, lr * 0.05, lx, ly, lr * 1.05);
    const lit = dx + dy < -0.2;
    gr.addColorStop(0, lit ? pal.hi : pal.light);
    gr.addColorStop(0.45, lit ? pal.light : pal.mid);
    gr.addColorStop(1, pal.dark);
    g.fillStyle = gr;
    g.beginPath();
    g.arc(lx, ly, lr, 0, TAU);
    g.fill();
  }
  // Dark underside.
  g.save();
  body(0);
  g.clip();
  g.fillStyle = "rgba(10,25,5,.32)";
  g.beginPath();
  g.ellipse(cx + r * 0.25, cy + r * 1.05, r * 1.1, r * 0.55, 0, 0, TAU);
  g.fill();
  g.restore();
  if (h / px > 18) {
    g.fillStyle = pal.hi;
    g.globalAlpha = 0.7;
    for (const [dx, dy, f] of [[-0.45, -0.25, 0.14], [-0.1, -0.7, 0.12], [-0.6, 0.15, 0.1]]) {
      g.beginPath();
      g.arc(cx + dx * r, cy + dy * r, f * r, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
  }
}
