import { drawSite, hasSiteMotif } from "./render/art/landmarks.js";
import { drawMapSites, hitSite, reserveSelectedSite } from "./render/sites.js";
import { preparePhysical, drawPhysical, waterTreatment } from "./render/physical.js";
import { createPhysicalTiles } from "./render/physical-tiles.js";
import { createCoverTiles } from "./render/cover-tiles.js";
import { Camera } from "./camera.js";
import { createMapModel, ringBounds } from "./map-model.js";
import { prepareWorld } from "./world.js";
import { drawTerrain, prepareCoverRaster, coverRasterSource, createCoverPainter } from "./terrain.js";
import { STATE_PALETTE } from "./color.js";
import { drawOceanTexture, drawShore, drawWaterGlyphs } from "./render/art/water.js";
import { drawCityTile, drawCityDot, cityTileVisible, cityIsDot, cityDotRadius, citySymbolRadius, drawCapitalLandmark } from "./render/art/city.js";
import { hexAt } from "./render/art/lod.js";
import { drawRelief } from "./render/art/relief.js";
import { drawBiomes } from "./render/art/biome.js";
import { layoutBanners, bannerWidth, drawBanner } from "./render/banners.js";

function polygonPath(rings) {
  const path = new Path2D();
  for (const ring of rings || []) {
    if (!ring.length) continue;
    path.moveTo(...ring[0]);
    for (let i = 1; i < ring.length; i++) path.lineTo(...ring[i]);
    path.closePath();
  }
  return path;
}

export function createMap(canvas, { world, municipalities, states, boundaries, geography = null, sites = null, coverOverview = null, loadCoverTile = null, loadPhysicalTile = null, onSelect = () => {}, onViewChange = () => {}, onReady = null, onError = null, onFrame = null }) {
  const model = createMapModel({ world, municipalities, states, boundaries, geography, sites });
  const w = prepareWorld(world), ctx = canvas.getContext("2d");
  const physical = geography ? preparePhysical(geography) : null;
  coverOverview=prepareCoverRaster(coverOverview,geography?.cover?.palette);
  const coverPainter=createCoverPainter();
  const styledLoad=loadCoverTile ? (col,row)=>Promise.resolve(loadCoverTile(col,row)).then(bitmap=>prepareCoverRaster(bitmap,geography?.cover?.palette)) : null;
  const tiles = geography?.cover ? createCoverTiles({ cover: geography.cover, overview: coverOverview, loadTile: styledLoad, onChange: queueTileRedraw }) : null;
  const physicalTiles = geography?.detail ? createPhysicalTiles({ detail: geography.detail, loadTile: loadPhysicalTile, onChange: queueTileRedraw }) : null;
  const camera = new Camera(world.width, world.height);
  const statePaths = new Map(states.map((state) => [state.id, polygonPath(boundaries.states[state.id])]));
  const seaLandPaths = [];
  for (const city of physical ? [] : municipalities) {
    const rings = boundaries.municipalities[city.id] || [], bounds = ringBounds(rings);
    if (!bounds) continue;
    const range = w.grid.range(...bounds);
    let touchesSea = false;
    for (let row = range.r0; row <= range.r1 && !touchesSea; row++) {
      for (let col = range.c0; col <= range.c1; col++) {
        const water = world.water[row * w.grid.cols + col];
        if (water === 1 || water === 2) { touchesSea = true; break; }
      }
    }
    if (touchesSea) seaLandPaths.push({ bounds, path: polygonPath(rings) });
  }
  const coarseSeaPath = new Path2D();
  for (let i = 0; i < w.grid.size; i++) {
    if (!physical && (world.water[i] === 1 || world.water[i] === 2)) hexAt(coarseSeaPath, w.grid.cx(i), w.grid.cy(i), w.grid.R, 1.008);
  }
  const foreignPath = boundaries.foreign?.length ? polygonPath(boundaries.foreign) : null;
  const municipalityPaths = new Map();
  const stateIndex = new Map(states.map((state, i) => [state.id, i]));
  const mapSites = [...(sites?.landmarks || []).map(site => ({...site,type:"landmark"})), ...(sites?.platforms || []).map(site => ({...site,type:"platform"}))];
  const rankedCities = municipalities.slice().sort((a, b) => (b.capital ? 1 : 0) - (a.capital ? 1 : 0) || (b.population || 0) - (a.population || 0));
  const pointers = new Map(), listeners = [];
  let selectedPath = null, labels = true, home = true, destroyed = false;
  let frameId = 0, lastFrame = 0, lastView = "", dpr = 1, baseCache = null, lensCache = null;
  let frameObserver = typeof onFrame === "function" ? onFrame : null, readyNotified = false;
  let drag = null, gesture = null;
  let measuredOverview = null, measuredViewport = null, measuredDirty = true;
  let tileTimer=null,tileBatchStart=null;
  const inMotion = () => camera.moving || !!drag?.moved || !!gesture;
  let bannerHits = [];
  let cityHits = [], siteHits = [], labelBoxes = [], siteReservation = null;
  let viewportInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  const allCells = Array.from({ length: w.grid.size }, (_, i) => i);
  const getView = () => ({ x: camera.x, y: camera.y, scale: camera.scale });

  function freeFrame() {
    let { top, right, bottom, left } = viewportInsets;
    const horizontal = left + right, vertical = top + bottom;
    if (horizontal > camera.w - 1) { const factor = Math.max(0, camera.w - 1) / horizontal; left *= factor; right *= factor; }
    if (vertical > camera.h - 1) { const factor = Math.max(0, camera.h - 1) / vertical; top *= factor; bottom *= factor; }
    const width = camera.w - left - right, height = camera.h - top - bottom;
    return { left, top, right: camera.w - right, bottom: camera.h - bottom, width, height, x: left + width / 2, y: top + height / 2 };
  }

  function updateViewportOffset() {
    const frame = freeFrame();
    camera.viewportOffset = { x: camera.w / 2 - frame.x, y: camera.h / 2 - frame.y };
    return frame;
  }

  function selectionPoint() {
    const selection = model.selection;
    if (!selection) return null;
    if (selection.type === "municipality") { const place = model.getMunicipality(selection.id); return [place.x, place.y]; }
    if (selection.type === "landmark" || selection.type === "platform") { const site = model.siteById.get(selection.id); return [site.x,site.y]; }
    const bounds = model.stateById.get(selection.id).bounds;
    return [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
  }

  function keepSelectionVisible() {
    const point = selectionPoint();
    if (!point) return;
    const frame = freeFrame(), [x, y] = camera.toScreen(...point);
    const padX = Math.min(24, frame.width * 0.15), padY = Math.min(38, frame.height * 0.15);
    if (x < frame.left + padX || x > frame.right - padX || y < frame.top + padY || y > frame.bottom - padY) {
      const requestedScale = camera.zoomTarget?.scale ?? camera.flight?.s1;
      camera.stop();
      camera.centerOn(point[0] + camera.viewportOffset.x / camera.scale, point[1] + camera.viewportOffset.y / camera.scale);
      if(requestedScale) camera.zoomBy(frame.x,frame.y,requestedScale / camera.scale);
    }
  }

  function cancelTileBatch() {
    if(tileTimer!==null)clearTimeout(tileTimer);
    tileTimer=tileBatchStart=null;
  }

  function queueTileRedraw() {
    measuredDirty=true;
    if(inMotion()){cancelTileBatch();return;}
    tileBatchStart ??= Date.now();
    if(tileTimer!==null)clearTimeout(tileTimer);
    tileTimer=setTimeout(()=>{tileTimer=tileBatchStart=null;requestDraw();},Math.min(80,Math.max(0,200-(Date.now()-tileBatchStart))));
  }

  function requestDraw() {
    if (!destroyed && !frameId) frameId = requestAnimationFrame(drawFrame);
  }

  function worldTransform(g = ctx, scale = camera.scale, x0, y0, ratio = dpr) {
    const origin = x0 === undefined ? camera.toWorld(0, 0) : [x0, y0];
    g.setTransform(ratio * scale, 0, 0, ratio * scale, -origin[0] * ratio * scale, -origin[1] * ratio * scale);
  }

  function visibleCells() {
    const view = camera.view(), range = w.grid.range(view.x0, view.y0, view.x1, view.y1), cells = [];
    for (let row = range.r0; row <= range.r1; row++) for (let col = range.c0; col <= range.c1; col++) cells.push(row * w.grid.cols + col);
    return cells;
  }

  function newLayer(maxSize = 3000) {
    const scale = Math.min(0.55, maxSize / world.width, maxSize / world.height);
    const layer = document.createElement("canvas");
    layer.width = Math.ceil(world.width * scale); layer.height = Math.ceil(world.height * scale);
    const g = layer.getContext("2d");
    worldTransform(g, scale, 0, 0, 1);
    return { canvas: layer, ctx: g, scale };
  }

  function blendLayerEdges(layer) {
    if (!foreignPath) return;
    const g = layer.ctx, fade = Math.min(150, world.margin * 0.75);
    const masks = [
      [0, 0, fade, world.height, 0, 0, fade, 0],
      [world.width - fade, 0, fade, world.height, world.width, 0, world.width - fade, 0],
      [0, 0, world.width, fade, 0, 0, 0, fade],
      [0, world.height - fade, world.width, fade, 0, world.height, 0, world.height - fade],
    ];
    for (const [x, y, width, height, ax, ay, bx, by] of masks) {
      g.save(); g.beginPath(); g.rect(x, y, width, height); g.clip();
      const gradient = g.createLinearGradient(ax, ay, bx, by);
      gradient.addColorStop(0, "rgba(0,0,0,0)"); gradient.addColorStop(1, "rgba(0,0,0,1)");
      g.globalCompositeOperation = "destination-in"; g.fillStyle = gradient;
      g.fillRect(x, y, width, height); g.restore();
    }
  }

  function paintLens(g, cells, scale, polygons = true) {
    const cellColors = new Map();
    for (const i of cells) {
      if (world.owner[i] < 0 || (!physical && world.water[i])) continue;
      const city = municipalities[world.municipality[i]];
      if (!cellColors.has(city?.id)) cellColors.set(city?.id, model.colorForMunicipality(city));
      g.beginPath(); hexAt(g, w.grid.cx(i), w.grid.cy(i), w.grid.R, 1.008);
      g.fillStyle = cellColors.get(city?.id); g.fill();
    }
    // Polygon geometry preserves tiny and no-cell territories in the lens too.
    // At national scale the hex paint is enough; selection always uses true rings.
    if (polygons && scale >= camera.fitScale * 4) {
      const view = camera.view();
      for (const city of municipalities) {
        const rings = boundaries.municipalities[city.id];
        const b = ringBounds(rings);
        if (!b || b[2] < view.x0 || b[0] > view.x1 || b[3] < view.y0 || b[1] > view.y1) continue;
        let path = municipalityPaths.get(city.id);
        if (!path) municipalityPaths.set(city.id, (path = polygonPath(rings)));
        g.fillStyle = model.colorForMunicipality(city); g.fill(path, "evenodd");
      }
    }
  }

  function drawSymbols(g, cells, scale, sources = null, geographyPhysical = physical, physicalDetail = [], preparedCover = false) {
    const symbols = {...w,grid:{...w.grid,R:Math.min(w.grid.R,44 / scale)}};
    const options = {Rpx:symbols.grid.R * scale,physical:geographyPhysical,physicalTiles:physicalDetail};
    if(preparedCover) coverPainter.drawPrepared(g);
    else if(sources?.length) coverPainter.draw(g,symbols,cells,options,sources);
    else if(!geography?.cover?.palette) drawBiomes(g,symbols,cells,options);
    drawRelief(g,symbols,cells,options);
  }

  function clearMeasured() {
    cancelTileBatch();
    for(const layer of [measuredOverview,measuredViewport]) if(layer) { layer.canvas.width=0; layer.canvas.height=0; }
    measuredOverview=null; measuredViewport=null; measuredDirty=true;
  }

  function makeMeasuredOverview() {
    const layer=newLayer(2048),g=layer.ctx;
    g.save(); g.clip(physical.landPath,"evenodd");
    g.fillStyle="#919183";g.fill(physical.landPath,"evenodd");g.imageSmoothingEnabled=false;
    if(coverOverview)g.drawImage(coverOverview,0,0,world.width,world.height);
    if(model.lens!=="base") {g.globalAlpha=.84;paintLens(g,allCells,layer.scale,false);g.globalAlpha=1;}
    g.restore();
    // Fill-only overview avoids magnifying symbolic coast and river strokes.
    for(const water of physical.water) {
      g.globalAlpha=waterTreatment(water).opacity;
      g.fillStyle=water.regime==="permanent"?"#285b72":water.regime==="seasonal"?"#5c92a1":"#7b9aa5";
      g.fill(water.path,"evenodd");
    }
    g.globalAlpha=1;return layer;
  }

  function cacheMeasuredViewport(key) {
    const ratio=Math.min(1,4096/canvas.width,4096/canvas.height);
    const surface=measuredViewport?.canvas || document.createElement("canvas");
    surface.width=Math.max(1,Math.round(canvas.width*ratio));surface.height=Math.max(1,Math.round(canvas.height*ratio));
    surface.getContext("2d").drawImage(canvas,0,0,canvas.width,canvas.height,0,0,surface.width,surface.height);
    const [x,y]=camera.toWorld(0,0);
    measuredViewport={canvas:surface,x,y,width:camera.w/camera.scale,height:camera.h/camera.scale,key,scale:camera.scale,exact:ratio===1};measuredDirty=false;
  }

  function drawMeasuredLand(cells) {
    const view = camera.view(), scale = camera.scale;
    if(inMotion())cancelTileBatch();
    const key=`${camera.x}|${camera.y}|${scale}|${camera.w}|${camera.h}|${dpr}`;
    const national=w.grid.R * scale<3.5 || scale<=camera.fitScale*1.25;
    const detail=!national && scale>(coverOverview?.width||2048)/world.width*1.25;
    physicalTiles?.updateView(national?[0,0,-1,-1]:[view.x0,view.y0,view.x1,view.y1]);
    tiles?.updateView(detail?[view.x0,view.y0,view.x1,view.y1]:[0,0,-1,-1]);
    if(!measuredOverview)measuredOverview=makeMeasuredOverview();
    worldTransform();
    if(inMotion() || ((!measuredDirty || tileTimer!==null) && measuredViewport?.exact && measuredViewport.key===key)) {
      ctx.imageSmoothingEnabled=false;
      if(inMotion())ctx.drawImage(measuredOverview.canvas,0,0,world.width,world.height);
      if(measuredViewport && (!inMotion() || scale<=measuredViewport.scale*1.25))ctx.drawImage(measuredViewport.canvas,measuredViewport.x,measuredViewport.y,measuredViewport.width,measuredViewport.height);
      return;
    }
    cancelTileBatch();
    if (national) {
      ctx.imageSmoothingEnabled=false;
      ctx.drawImage(measuredOverview.canvas,0,0,world.width,world.height);
      drawPhysical(ctx,physical,view,{scale,fitScale:camera.fitScale,fillWater:false});
      cacheMeasuredViewport(key);
      return;
    }
    const detailTiles = physicalTiles?.getTiles() || [];
    const sources=[],overviewSource=coverRasterSource(coverOverview,0,0,world.width/(coverOverview?.width || 1),world.height/(coverOverview?.height || 1));
    if(overviewSource)sources.push(overviewSource);
    const coverTiles = tiles?.getTiles() || [];
    const pixelKm = geography.cover?.displayResolutionM / 1000, tileKm = geography.cover?.tileSize * pixelKm;
    for (const {col,row,bitmap} of coverTiles) {
      const source=coverRasterSource(bitmap,col*tileKm,row*tileKm,pixelKm);if(source)sources.push(source);
    }
    if (sources.length) {
      const symbols={...w,grid:{...w.grid,R:Math.min(w.grid.R,44 / scale)}};
      coverPainter.prepare(ctx,symbols,cells,{Rpx:symbols.grid.R * scale,physical,physicalTiles:detailTiles},sources);
    }
    function paintArea(area, areaCells) {
      ctx.save(); ctx.clip(area.landPath, "evenodd");
      ctx.fillStyle = "#919183"; ctx.fill(area.landPath, "evenodd");
      ctx.imageSmoothingEnabled = false;
      if (coverOverview) ctx.drawImage(coverOverview, 0, 0, world.width, world.height);
      for (const {col,row,bitmap} of coverTiles) ctx.drawImage(bitmap, col * tileKm, row * tileKm, bitmap.width * pixelKm, bitmap.height * pixelKm);
      drawTerrain(ctx, w, areaCells, {s:scale,Rpx:w.grid.R * scale, measured:true});
      drawSymbols(ctx,areaCells,scale,sources,physical,detailTiles,!!sources.length);
      if (model.lens !== "base") { ctx.globalAlpha = .84; paintLens(ctx,areaCells,scale); ctx.globalAlpha = 1; }
      ctx.restore();
      // Water can occupy holes in the dry-land mask; the outer area clip remains.
      drawPhysical(ctx, area, view, {scale,fitScale:camera.fitScale});
    }
    ctx.save();
    if (detailTiles.length) {
      // Exclude loaded rectangles before painting the overview, including its
      // water and strokes. Pending rectangles retain the usable overview.
      ctx.beginPath(); ctx.rect(view.x0,view.y0,view.x1-view.x0,view.y1-view.y0);
      for (const {bounds:[x0,y0,x1,y1]} of detailTiles) ctx.rect(x0,y0,x1-x0,y1-y0);
      ctx.clip("evenodd");
    }
    paintArea(physical,cells);
    ctx.restore();
    for (const {physical:area,bounds:[x0,y0,x1,y1]} of detailTiles) {
      ctx.save();ctx.beginPath();ctx.rect(x0,y0,x1-x0,y1-y0);ctx.clip();
      const areaCells=cells.filter(i=>w.grid.cx(i)+w.grid.R>=x0 && w.grid.cx(i)-w.grid.R<=x1 && w.grid.cy(i)+w.grid.R>=y0 && w.grid.cy(i)-w.grid.R<=y1);
      paintArea(area,areaCells);ctx.restore();
    }
    cacheMeasuredViewport(key);
  }

  function drawLand(cells) {
    if (physical) { drawMeasuredLand(cells); return; }
    if (!baseCache) {
      baseCache = newLayer();
      drawTerrain(baseCache.ctx, w, allCells, { s: baseCache.scale, Rpx: w.grid.R * baseCache.scale });
      drawSymbols(baseCache.ctx,allCells,baseCache.scale);
      drawShore(baseCache.ctx, w, allCells, { s: baseCache.scale, Rpx: w.grid.R * baseCache.scale });
      blendLayerEdges(baseCache);
    }
    worldTransform();
    if (camera.scale <= baseCache.scale * 1.35) ctx.drawImage(baseCache.canvas, 0, 0, world.width, world.height);
    else {
      drawWaterGlyphs(ctx, cells, w, { s: camera.scale, Rpx: w.grid.R * camera.scale });
      drawTerrain(ctx, w, cells, { s: camera.scale, Rpx: w.grid.R * camera.scale });
      drawSymbols(ctx,cells,camera.scale);
      drawShore(ctx, w, cells, { s: camera.scale, Rpx: w.grid.R * camera.scale });
    }
    // Coarse sea cells can contain real islands or coastal land fragments.
    // Draw their supplied geometry with a neutral illustrative base, without
    // inferring terrain measurements from the surrounding ocean cell.
    ctx.save();
    ctx.clip(coarseSeaPath);
    ctx.fillStyle = "#989f71";
    const view = camera.view();
    for (const { bounds, path } of seaLandPaths) {
      if (bounds[2] >= view.x0 && bounds[0] <= view.x1 && bounds[3] >= view.y0 && bounds[1] <= view.y1) ctx.fill(path, "evenodd");
    }
    ctx.restore();
    if (model.lens !== "base") {
      ctx.globalAlpha = 0.84;
      if (camera.scale <= baseCache.scale * 1.35) {
        if (!lensCache) { lensCache = newLayer(); paintLens(lensCache.ctx, allCells, lensCache.scale, false); }
        ctx.drawImage(lensCache.canvas, 0, 0, world.width, world.height);
      } else paintLens(ctx, cells, camera.scale);
      ctx.globalAlpha = 1;
    }
  }

  function drawBorders() {
    worldTransform();
    ctx.lineJoin = "round";
    for (const path of statePaths.values()) {
      ctx.strokeStyle = "rgba(19,29,24,.52)"; ctx.lineWidth = 2.6 / camera.scale; ctx.stroke(path);
      ctx.strokeStyle = "rgba(230,210,153,.58)"; ctx.lineWidth = 0.85 / camera.scale; ctx.stroke(path);
    }
    if (selectedPath) {
      ctx.fillStyle = "rgba(246,205,109,.12)"; ctx.fill(selectedPath, "evenodd");
      ctx.strokeStyle = "rgba(25,19,10,.75)"; ctx.lineWidth = 4.5 / camera.scale; ctx.stroke(selectedPath);
      ctx.strokeStyle = "#f3d28c"; ctx.lineWidth = 2 / camera.scale; ctx.stroke(selectedPath);
    }
  }

  function drawCities() {
    const scale = camera.scale, Rpx = w.grid.R * scale, moving=inMotion();
    const margin = Math.min(w.grid.R * 2, 90 / scale), view = camera.view();
    const selectedCity = model.selection?.type === "municipality" ? model.getMunicipality(model.selection.id) : null;
    const visible = rankedCities.filter((city) => city.x > view.x0 - margin && city.x < view.x1 + margin && city.y > view.y0 - margin && city.y < view.y1 + margin && (city === selectedCity || city.capital || cityTileVisible(city, Rpx)));
    worldTransform();
    const drawCity = (city) => {
      const selected = city === selectedCity;
      const radius = citySymbolRadius(w.grid.R,scale,selected);
      const color=STATE_PALETTE[(stateIndex.get(city.stateId)||0)%STATE_PALETTE.length];
      if(moving)drawCityDot(ctx,city.x,city.y,radius,{Rpx:radius*scale,s:scale,stateColor:color,capital:!!city.capital,population:city.population});
      else drawCityTile(ctx, city, city.x, city.y, radius, { Rpx: radius * scale, s: scale, seed: Number(city.id), selected, stateColor: color });
      const [x, y] = camera.toScreen(city.x, city.y);
      const dot = moving || cityIsDot(city, radius * scale);
      const hitRadius = cityDotRadius(city.population, radius, radius * scale, scale) * scale + 1;
      cityHits.push({ city, x, y, dot, radius: selected ? Math.max(hitRadius, 11, moving ? hitRadius * 1.2 : radius * scale * 1.21) : hitRadius,
        x0: x - radius * scale, x1: x + radius * scale, y0: y - radius * scale * 1.55, y1: y + radius * scale });
      if (city.capital && !dot) drawCapitalLandmark(ctx, city.x, city.y - radius * 0.7, radius * 0.7, { s: scale });
    };
    for (let i = visible.length - 1; i >= 0; i--) if (visible[i] !== selectedCity) drawCity(visible[i]);
    if (selectedCity && visible.includes(selectedCity)) {
      ctx.beginPath(); ctx.arc(selectedCity.x, selectedCity.y, Math.max(11 / scale, moving ? cityDotRadius(selectedCity.population,citySymbolRadius(w.grid.R,scale,true),citySymbolRadius(w.grid.R,scale,true)*scale,scale)*1.2 : citySymbolRadius(w.grid.R,scale,true) * 1.21), 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(20,20,15,.8)"; ctx.lineWidth = 4 / scale; ctx.stroke();
      ctx.strokeStyle = "#ffe2a1"; ctx.lineWidth = 1.7 / scale; ctx.stroke();
      drawCity(selectedCity);
    }
    if (labels) drawLabels(visible, selectedCity);
  }

  function drawLabels(cities, selectedCity) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const occupied = labelBoxes;
    const reserved = siteReservation ? [siteReservation.box, ...(siteReservation.plate ? [siteReservation.plate.label] : [])] : [];
    const linkedCity = model.getMunicipality(siteReservation?.site.municipalityId);
    const associatedCity = cities.includes(linkedCity) ? linkedCity : null;
    const priority = selectedCity || associatedCity;
    const candidates = priority ? [priority, ...cities.filter((city) => city !== priority)] : cities;
    let compactCity = null;
    if(associatedCity && !layoutBanners([associatedCity],camera,city=>bannerWidth(ctx,city),1,reserved,freeFrame()).length) {
      ctx.font='11px "Libre Baskerville", Georgia, serif';
      compactCity = layoutBanners([associatedCity],camera,city=>ctx.measureText(city.name).width+12,1,reserved,freeFrame())[0];
      if(compactCity) reserved.push([compactCity.x-4,compactCity.y-4,compactCity.x+compactCity.width+4,compactCity.y+compactCity.height+4]);
    }
    const national = camera.scale < camera.fitScale * 3;
    const budget = Math.max(7, Math.min(35, Math.floor(camera.w * camera.h / (national ? 85000 : 50000))));
    bannerHits = layoutBanners(candidates.filter((city) => city !== compactCity?.city && (city === priority || city.capital || (city.population || 0) >= (national ? 1e6 : 1e5))), camera, (city) => bannerWidth(ctx, city), budget, reserved, siteReservation ? freeFrame() : undefined);
    for (const banner of bannerHits) {
      drawBanner(ctx, banner, STATE_PALETTE[(stateIndex.get(banner.city.stateId) || 0) % STATE_PALETTE.length], banner.city === selectedCity);
      occupied.push([banner.x - 4, banner.y - 4, banner.x + banner.width + 4, banner.y + banner.height + 4]);
    }
    const bannerIds = new Set(bannerHits.map((banner) => banner.city.id));
    const label = (text, x, y, font, color, force = false, city = null) => {
      ctx.font = font;
      const width = ctx.measureText(text).width + 12, height = 19;
      const box = [x - width / 2, y - height / 2, x + width / 2, y + height / 2];
      if (!force && [...occupied,...reserved].some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return;
      if (box[2] < 0 || box[0] > camera.w || box[3] < 0 || box[1] > camera.h) return;
      occupied.push(box);
      if (city) bannerHits.push({city,x:box[0],y:box[1],width:box[2]-box[0],height:box[3]-box[1]});
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "rgba(15,25,24,.92)"; ctx.lineWidth = 3.4; ctx.lineJoin = "round";
      ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
    };
    if(compactCity) {
      label(associatedCity.name,compactCity.x+compactCity.width/2,compactCity.y+compactCity.height/2,'11px "Libre Baskerville", Georgia, serif',"#efdfbd",true,associatedCity);
      bannerIds.add(associatedCity.id);
    }
    if (selectedCity && !bannerIds.has(selectedCity.id)) {
      const [x, y] = camera.toScreen(selectedCity.x, selectedCity.y);
      label(selectedCity.name, x, y + Math.max(18, citySymbolRadius(w.grid.R,camera.scale,true) * camera.scale * 1.02), '600 14px "Libre Baskerville", Georgia, serif', "#fff0c9", true, selectedCity);
    }
    // State names form the national map; local names take over with zoom.
    if (camera.scale < camera.fitScale * 2.5) {
      for (const state of states) {
        const [x, y] = camera.toScreen(state.x, state.y);
        const b = state.bounds, width = (b[2] - b[0]) * camera.scale;
        label(width < 75 ? state.abbr : state.name, x, y, 'italic 12px "Libre Baskerville", Georgia, serif', "#e3d6b3");
      }
    }
    for (const city of cities) {
      if (city === selectedCity || bannerIds.has(city.id) || (!city.capital && camera.scale < camera.fitScale * 3 && (city.population || 0) < 1e6)) continue;
      const [x, y] = camera.toScreen(city.x, city.y);
      const offset = cityIsDot(city, citySymbolRadius(w.grid.R,camera.scale) * camera.scale) ? 12 : Math.max(17, citySymbolRadius(w.grid.R,camera.scale) * camera.scale * 0.78);
      label(city.name, x, y + offset, `${city.capital ? "600 " : ""}11px "Libre Baskerville", Georgia, serif`, "#efdfbd", false, city);
    }
    // A restrained sea label belongs to the map rather than an HTML panel.
    const sea = world.projection ? camera.toScreen(world.width - world.margin - 430, world.height * 0.55) : null;
    if (sea && camera.scale < camera.fitScale * 1.8) label("Oceano Atlântico", sea[0], sea[1], 'italic 14px "Libre Baskerville", Georgia, serif', "#738b98");
  }

  function drawFrame(time) {
    try { paintFrame(time); }
    catch (error) {
      if (readyNotified || !onError) throw error;
      const report = onError;
      controller.destroy();
      report(error);
    }
  }

  function paintFrame(time) {
    frameId = 0;
    if (destroyed) return;
    const dt = lastFrame ? Math.min(0.1, (time - lastFrame) / 1000) : 1 / 60;
    lastFrame = time;
    camera.step(dt);
    const observe = frameObserver, phase = inMotion() ? "motion" : "settled";
    const drawStarted = observe ? performance.now() : 0;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#132a3b"; ctx.fillRect(0, 0, camera.w, camera.h);
    const [x0, y0] = camera.toWorld(0, 0);
    drawOceanTexture(ctx, { x0, y0, s: camera.scale, dpr }, { Rpx: w.grid.R * camera.scale });
    if (foreignPath) {
      worldTransform();
      ctx.fillStyle = "#59634f"; ctx.fill(foreignPath, "evenodd");
      ctx.strokeStyle = "rgba(115,127,98,.4)"; ctx.lineWidth = 0.7 / camera.scale; ctx.stroke(foreignPath);
    }
    bannerHits = [];
    cityHits = []; siteHits = []; labelBoxes = [];
    const selectedSite = mapSites.find(site => site.id === model.selection?.id && site.type === model.selection?.type);
    siteReservation = selectedSite && hasSiteMotif(selectedSite.motif) ? reserveSelectedSite(ctx,selectedSite,camera,{radius:w.grid.R,labels,frame:freeFrame()}) : null;
    const cells = visibleCells();
    drawLand(cells); drawBorders(); drawCities();
    worldTransform();
    siteHits = drawMapSites(ctx,mapSites,camera,{radius:w.grid.R,selected:model.selection,labels,occupied:labelBoxes,drawSite,hasSiteMotif,dpr,reservation:siteReservation});
    const duration = observe ? performance.now() - drawStarted : 0;
    if (!readyNotified) {
      readyNotified = true;
      try { onReady?.(); } catch { /* Optional metrics cannot interrupt drawing. */ }
    }
    try { observe?.({ phase, duration }); } catch { /* Optional metrics cannot interrupt drawing. */ }
    const view = getView(), key = `${view.x}|${view.y}|${view.scale}`;
    if (key !== lastView) { lastView = key; onViewChange(view); }
    if (camera.moving) requestDraw();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    camera.resize(Math.max(1, rect.width), Math.max(1, rect.height));
    updateViewportOffset();
    dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    canvas.width = Math.round(camera.w * dpr); canvas.height = Math.round(camera.h * dpr);
    if (home) camera.fit(...model.nationalBounds, Math.min(54, camera.w * 0.08, camera.h * 0.08));
    camera.maxScale = 80; // px/km: a 250 m source pixel can grow to 20 screen pixels.
    if (!home) keepSelectionVisible();
    requestDraw();
  }

  function select(type, id, { focus = true } = {}) {
    const pointSite = type === "landmark" || type === "platform";
    const place = pointSite ? (type === "landmark" ? model.landmarkById : model.platformById).get(id) : type === "municipality" ? model.getMunicipality(id) : model.stateById.get(id);
    if (!place) return;
    if (type === "municipality") model.selectMunicipality(id); else if (type === "state") model.selectState(id); else if (type === "landmark") model.selectLandmark(id); else model.selectPlatform(id);
    const rings = pointSite ? [] : (type === "municipality" ? boundaries.municipalities : boundaries.states)[id] || [];
    selectedPath = pointSite ? null : polygonPath(rings);
    if (focus) {
      home = false;
      const frame = updateViewportOffset();
      const b = type === "state" ? place.bounds : ringBounds(rings);
      const targetScale = b ? Math.min(Math.max(1, frame.width - 100) / Math.max(1, b[2] - b[0]), Math.max(1, frame.height - 150) / Math.max(1, b[3] - b[1])) : camera.fitScale * 8;
      const scale = pointSite ? camera.fitScale * 14 : type === "municipality" ? Math.max(camera.fitScale * 5, Math.min(camera.fitScale * 14, targetScale)) : targetScale;
      const focusedScale = camera.clampScale(scale);
      camera.flyTo((type === "state" && b ? (b[0] + b[2]) / 2 : place.x) + camera.viewportOffset.x / focusedScale,
        (type === "state" && b ? (b[1] + b[3]) / 2 : place.y) + camera.viewportOffset.y / focusedScale, focusedScale);
    }
    requestDraw();
  }

  function screenPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  function click(sx, sy, stateOnly = false) {
    let hit = null, best = Infinity;
    if (!stateOnly && !hit) for (const banner of bannerHits) {
      if (sx >= banner.x && sx <= banner.x + banner.width && sy >= banner.y && sy <= banner.y + banner.height) {
        hit = { type: "municipality", id: banner.city.id }; break;
      }
    }
    if (!stateOnly && !hit) hit = hitSite(siteHits,sx,sy);
    if (!stateOnly && !hit) for (const region of cityHits) {
      const distance = Math.hypot(sx - region.x, sy - region.y);
      const inside = region.dot ? distance <= region.radius : sx >= region.x0 && sx <= region.x1 && sy >= region.y0 && sy <= region.y1;
      if (inside && distance < best) { best = distance; hit = { type: "municipality", id: region.city.id }; }
    }
    const [x, y] = camera.toWorld(sx, sy);
    hit ||= model.hitTerritory(x, y, stateOnly || camera.scale < camera.fitScale * 3);
    if (hit) select(hit.type, hit.id, { focus: false });
    else { model.clearSelection(); selectedPath = null; requestDraw(); }
    onSelect(hit);
  }

  function listen(type, callback, options) { canvas.addEventListener(type, callback, options); listeners.push([type, callback, options]); }
  listen("wheel", (event) => {
    event.preventDefault(); home = false;cancelTileBatch();
    const [x, y] = screenPoint(event);
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? camera.h : 1);
    camera.zoomBy(x, y, Math.exp(-Math.max(-180, Math.min(180, delta)) * 0.0025)); requestDraw();
  }, { passive: false });
  listen("pointerdown", (event) => {
    if (event.button !== 0) return;
    cancelTileBatch();
    canvas.setPointerCapture(event.pointerId);
    const point = screenPoint(event); pointers.set(event.pointerId, point);
    camera.stop();
    if (pointers.size === 1) drag = { start: point, point, moved: false };
    else {
      const [a, b] = [...pointers.values()];
      gesture = { distance: Math.hypot(a[0] - b[0], a[1] - b[1]), centre: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      if (drag) drag.moved = true;
    }
  });
  listen("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) return;
    const point = screenPoint(event); pointers.set(event.pointerId, point);
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()], distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const centre = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (gesture && gesture.distance > 0 && distance > 0) {
        camera.zoomAt(...gesture.centre, distance / gesture.distance);
        camera.panBy(centre[0] - gesture.centre[0], centre[1] - gesture.centre[1]);
      }
      gesture = { distance, centre }; home = false;
    } else if (drag) {
      if (Math.hypot(point[0] - drag.start[0], point[1] - drag.start[1]) > 4) drag.moved = true;
      if (drag.moved) { camera.panBy(point[0] - drag.point[0], point[1] - drag.point[1]); home = false; }
      drag.point = point;
    }
    requestDraw();
  });
  const release = (event) => {
    if (!pointers.has(event.pointerId)) return;
    const point = screenPoint(event);
    if (event.type !== "pointercancel" && pointers.size === 1 && drag && !drag.moved) click(...point, event.shiftKey);
    pointers.delete(event.pointerId); gesture = null;
    if (pointers.size === 1) { const remaining = [...pointers.values()][0]; drag = { start: remaining, point: remaining, moved: true }; }
    else drag = null;
    canvas.releasePointerCapture(event.pointerId); requestDraw();
  };
  listen("pointerup", release); listen("pointercancel", release);
  listen("keydown", (event) => {
    const step = 65;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "Escape"].includes(event.key)) event.stopPropagation();
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault(); home = false;cancelTileBatch();
      camera.panBy(event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0, event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0); requestDraw();
    } else if (event.key === "+" || event.key === "=") { event.preventDefault(); controller.zoomBy(1.4); }
    else if (event.key === "-") { event.preventDefault(); controller.zoomBy(1 / 1.4); }
    else if (event.key === "Escape") { controller.clearSelection(); onSelect(null); }
  });
  canvas.style.touchAction = "none";
  const controller = {
    resize,
    destroy() { if (destroyed) return; destroyed = true; frameObserver = null; onReady = null; onError = null; if (frameId) cancelAnimationFrame(frameId); for (const args of listeners) canvas.removeEventListener(...args); baseCache = null; lensCache = null; clearMeasured(); coverPainter.destroy(); tiles?.destroy(); physicalTiles?.destroy(); statePaths.clear(); municipalityPaths.clear(); if (!tiles) coverOverview?.close(); },
    setLens(id) { const legend = model.setLens(id); lensCache = null; clearMeasured(); requestDraw(); return legend; },
    getLegend: () => model.getLegend(),
    setFrameObserver(observer) { frameObserver = !destroyed && typeof observer === "function" ? observer : null; },
    selectMunicipality: (id, options) => select("municipality", id, options),
    selectState: (id, options) => select("state", id, options),
    selectLandmark: (id, options) => select("landmark", id, options),
    selectPlatform: (id, options) => select("platform", id, options),
    clearSelection() { model.clearSelection(); selectedPath = null; requestDraw(); },
    resetView() { home = true; camera.fit(...model.nationalBounds, Math.min(54, camera.w * 0.08, camera.h * 0.08)); requestDraw(); },
    zoomBy(factor) { if (!(factor > 0) || !Number.isFinite(factor)) return; home = false; const frame = freeFrame(); camera.zoomBy(frame.x, frame.y, factor); requestDraw(); },
    getView,
    setView(view) {
      if (![view.x, view.y, view.scale].every(Number.isFinite) || view.scale <= 0) return;
      home = false; camera.stop(); camera.x = view.x; camera.y = view.y; camera.scale = camera.clampScale(view.scale); camera.clamp(); requestDraw();
    },
    setLabels(visible) { labels = !!visible; requestDraw(); },
    setViewportInsets({ top = 0, right = 0, bottom = 0, left = 0 } = {}) {
      viewportInsets = Object.fromEntries(Object.entries({ top, right, bottom, left }).map(([key, value]) => [key, Number.isFinite(value) ? Math.max(0, value) : 0]));
      updateViewportOffset(); keepSelectionVisible(); requestDraw();
    },
  };
  resize();
  return controller;
}
