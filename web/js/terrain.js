import { hash01 } from "./hex.js";
import { css, shade } from "./color.js";
import { hexAt } from "./render/art/lod.js";
import { bucketPx, getSprite, drawSprite, rng } from "./render/art/sprites.js";
import { drawBiomes, drawCropTexture, coverSymbols } from "./render/art/biome.js";

const COVER_COLORS = {
  0: [145,145,131], 10: [69,116,75], 20: [147,158,102], 30: [161,177,112],
  40: [191,166,95], 50: [170,155,146], 60: [177,169,145], 70: [213,223,224],
  80: [42,101,127], 90: [111,153,134], 95: [65,130,105], 100: [156,169,127],
};

// Exact source colors encode classes. Styling never changes those class bytes.
const ILLUSTRATED_COLORS = {
  0:[145,145,131],10:[124,146,94],20:[148,162,106],30:[160,174,110],
  40:[172,177,111],50:[157,151,129],60:[180,173,140],70:[213,223,224],
  80:[76,132,151],90:[139,162,127],95:[112,147,117],100:[156,169,127],
};
const coverRasters = new WeakMap();

export function decodeCoverPixels(pixels, palette) {
  const lookup=new Map(Object.entries(palette).map(([code,{color}])=>[parseInt(color.slice(1),16),Number(code)]));
  const classes=new Uint8Array(pixels.length / 4), colors=new Uint8ClampedArray(pixels.length);
  for(let i=0;i<classes.length;i++) {
    const k=i*4,code=pixels[k+3] ? lookup.get((pixels[k]<<16)|(pixels[k+1]<<8)|pixels[k+2]) || 0 : 0;
    classes[i]=code; const color=ILLUSTRATED_COLORS[code] || ILLUSTRATED_COLORS[0];
    colors[k]=color[0];colors[k+1]=color[1];colors[k+2]=color[2];colors[k+3]=pixels[k+3];
  }
  return {classes,colors};
}

export function prepareCoverRaster(bitmap, palette) {
  if(!bitmap || !palette) return bitmap;
  const canvas=document.createElement("canvas"); canvas.width=bitmap.width;canvas.height=bitmap.height;
  const g=canvas.getContext("2d",{willReadFrequently:true});g.drawImage(bitmap,0,0);
  const image=g.getImageData(0,0,canvas.width,canvas.height),decoded=decodeCoverPixels(image.data,palette);
  image.data.set(decoded.colors);g.putImageData(image,0,0);
  coverRasters.set(canvas,{width:canvas.width,height:canvas.height,classes:decoded.classes});
  bitmap.close();
  canvas.close=()=>{coverRasters.delete(canvas);canvas.width=0;canvas.height=0;};
  return canvas;
}

export function coverRasterSource(bitmap,x,y,pixelKm,pixelKmY=pixelKm) {
  const raster=coverRasters.get(bitmap);return raster ? {...raster,x,y,pixelKm,pixelKmY} : null;
}

export function projectCoverClasses(sources,{x,y,width,height,pixelKm}) {
  const classes=new Uint8Array(width*height);
  for(const source of sources) {
    const x0=Math.max(0,Math.ceil((source.x-x)/pixelKm-.5)),y0=Math.max(0,Math.ceil((source.y-y)/pixelKm-.5));
    const x1=Math.min(width,Math.ceil((source.x+source.width*source.pixelKm-x)/pixelKm-.5));
    const y1=Math.min(height,Math.ceil((source.y+source.height*(source.pixelKmY || source.pixelKm)-y)/pixelKm-.5));
    for(let row=y0;row<y1;row++) {
      const sy=Math.floor((y+(row+.5)*pixelKm-source.y)/(source.pixelKmY || source.pixelKm)),offset=sy*source.width;
      for(let col=x0;col<x1;col++) {
        const sx=Math.floor((x+(col+.5)*pixelKm-source.x)/source.pixelKm);
        classes[row*width+col]=source.classes[offset+sx];
      }
    }
  }
  return classes;
}

export function coverMaskPixels(classes,code,pixels=new Uint8ClampedArray(classes.length*4)) {
  for(let i=0;i<classes.length;i++) pixels[i*4+3]=classes[i]===code ? 255 : 0;
  return pixels;
}

// Three bounded surfaces retain exact integer screen masks and one main blit.
export function createCoverPainter() {
  let art=null,mask=null,result=null,maskImage=null,view=null;
  return {
    prepare(ctx,w,cells,options,sources) {
      art ||= document.createElement("canvas");mask ||= document.createElement("canvas");result ||= document.createElement("canvas");
      const t=ctx.getTransform(),ratio=Math.min(1,4096/ctx.canvas.width,4096/ctx.canvas.height);
      const width=Math.max(1,Math.round(ctx.canvas.width*ratio)),height=Math.max(1,Math.round(ctx.canvas.height*ratio));
      view={x:-t.e/t.a,y:-t.f/t.d,width,height,pixelKm:1/(t.a*ratio)};
      const classes=projectCoverClasses(sources,view),codes=new Set([40]);
      for(const code of options.Rpx<3.5?[]:options.Rpx<9?[10,95]:[10,20,30,60,90,95]) {
        if(cells.some(i=>coverSymbols(w.raw,i,options.physical,code,options.physicalTiles).length))codes.add(code);
      }
      const resized=art.width!==width || art.height!==height;
      if(resized) {art.width=mask.width=result.width=width;art.height=mask.height=result.height=height;maskImage=null;}
      const g=art.getContext("2d"),mg=mask.getContext("2d"),rg=result.getContext("2d");
      rg.clearRect(0,0,width,height);
      for(const code of [10,20,30,40,60,90,95]) {
        if(!codes.has(code) || !classes.includes(code)) continue;
        g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,width,height);
        g.setTransform(t.a*ratio,0,0,t.d*ratio,t.e*ratio,t.f*ratio);
        if(code===40) drawCropTexture(g,view,options.Rpx/w.grid.R);
        else drawBiomes(g,w,cells,{...options,code});
        maskImage ||= mg.createImageData(width,height);
        coverMaskPixels(classes,code,maskImage.data);mg.putImageData(maskImage,0,0);
        g.save();g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation="destination-in";g.drawImage(mask,0,0);g.restore();
        rg.drawImage(art,0,0);
      }
    },
    drawPrepared(ctx) {
      if(view) ctx.drawImage(result,view.x,view.y,view.width*view.pixelKm,view.height*view.pixelKm);
    },
    draw(ctx,w,cells,options,sources) {
      if(!sources.length) {drawBiomes(ctx,w,cells,options);return;}
      this.prepare(ctx,w,cells,options,sources);
      this.drawPrepared(ctx);
    },
    destroy() {for(const canvas of [art,mask,result]) if(canvas){canvas.width=0;canvas.height=0;}art=mask=result=maskImage=view=null;},
  };
}

// Colors describe observed cover. The small grain and slope lighting are styling.
export function terrainColor(world, grid, i) {
  if (world.water[i]) return world.water[i] === 3 ? "#356e83" : world.water[i] === 2 ? "#244959" : "#142c3e";
  const fractions = world.coverFractions?.[i];
  const c = world.owner[i] === -2 ? [91,102,83] : [...(COVER_COLORS[world.cover?.[i]] || COVER_COLORS[0])];
  if (fractions && world.cover?.[i]) {
    let sum = 0; const mixed = [0,0,0];
    for (const [code, fraction] of Object.entries(fractions)) {
      const color = COVER_COLORS[code];
      if (!color || !(fraction > 0)) continue;
      sum += fraction; for (let k=0;k<3;k++) mixed[k] += color[k] * fraction;
    }
    if (sum) for (let k=0;k<3;k++) c[k] = mixed[k] / sum;
  }
  let lighting = 0;
  if (Number.isFinite(world.elev?.[i])) {
    const height = (d) => {
      const j = grid.neighbour(i, d);
      return j >= 0 && Number.isFinite(world.elev[j]) ? world.elev[j] : world.elev[i];
    };
    lighting = Math.max(-0.16, Math.min(0.13, (height(3) + height(4) - height(0) - height(1)) * 0.0001));
  }
  return css(shade(c, lighting + (hash01(i, 37) - 0.5) * 0.09));
}

export function drawTerrain(ctx, w, cells, { s, Rpx, measured = false }) {
  const { grid } = w;
  const grainPx = bucketPx(Math.max(12, Math.min(100, Rpx * 1.5)));
  for (const i of cells) {
    if (!measured && w.water[i]) continue;
    const x = grid.cx(i), y = grid.cy(i);
    ctx.beginPath();
    hexAt(ctx, x, y, grid.R, 1.008);
    if (!measured) { ctx.fillStyle = w.colors[i]; ctx.fill(); }
    else { ctx.fillStyle=w.colors[i];ctx.globalAlpha=0.16;ctx.fill();ctx.globalAlpha=1; }
    if (Rpx >= 5) {
      const variant = i % 12;
      const spr = getSprite(`br-grain-${variant}`, grainPx, { x0: -0.87, y0: -1, x1: 0.87, y1: 1 }, (g, upx) => {
        g.beginPath(); hexAt(g, 0, 0, 1, 0.98); g.clip();
        const random = rng(variant * 1457 + 7);
        for (let k = 0; k < 24; k++) {
          const bx = (random() - 0.5) * 1.8, by = (random() - 0.5) * 2;
          g.beginPath();
          g.ellipse(bx, by, 0.09 + random() * 0.25, 0.03 + random() * 0.08, -0.3, 0, Math.PI * 2);
          g.fillStyle = k % 2 ? "rgba(255,246,202,.09)" : "rgba(33,48,29,.08)";
          g.fill();
        }
        g.lineWidth = Math.max(0.008, 0.8 / upx);
        for (let k = 0; k < 48; k++) {
          const bx = (random() - 0.5) * 1.7, by = (random() - 0.5) * 1.9;
          g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + 0.02 + random() * 0.09, by - 0.015);
          g.strokeStyle = k % 2 ? "rgba(255,244,206,.13)" : "rgba(32,46,30,.1)";
          g.stroke();
        }
      });
      ctx.globalAlpha = w.raw.owner[i] === -2 ? 0.45 : 1;
      drawSprite(ctx, spr, x, y, grid.R);
      ctx.globalAlpha = 1;
    }
    ctx.beginPath();
    hexAt(ctx, x, y, grid.R, 0.998);
    ctx.strokeStyle = w.raw.owner[i] === -2 ? "rgba(12,24,24,.08)" : "rgba(53,54,31,.15)";
    ctx.lineWidth = Math.min(grid.R * 0.03, 0.7 / s);
    ctx.stroke();
    ctx.beginPath();
    const corners = grid.corners;
    ctx.moveTo(x + corners[3][0], y + corners[3][1]);
    ctx.lineTo(x + corners[4][0], y + corners[4][1]);
    ctx.lineTo(x + corners[5][0], y + corners[5][1]);
    ctx.strokeStyle = "rgba(252,237,183,.12)";
    ctx.lineWidth = Math.min(grid.R * 0.04, 0.7 / s);
    ctx.stroke();
  }
}
