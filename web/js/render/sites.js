function marker(site, camera, radius, selected, protectedBoxes = []) {
  const [x,y] = camera.toScreen(site.x,site.y);
  const pixels = selected ? Math.max(18,Math.min(34,radius*camera.scale)) : Math.max(10,Math.min(28,radius*camera.scale*.8));
  return {site,x,y,size:pixels/camera.scale,protectedBoxes,box:[x-pixels,y-pixels*1.4,x+pixels,y+pixels]};
}

function plaque(ctx, hit, scale) {
  ctx.font='600 11px "Palatino Linotype", Palatino, Georgia, serif';
  let text=hit.site.name; while(text.length>1 && ctx.measureText(text).width>210) text=text.slice(0,-1);
  if(text!==hit.site.name) text=text.slice(0,-1)+"…";
  const width=ctx.measureText(text).width+16,height=22, px=hit.size*scale;
  const options=[[hit.x-width/2,hit.y-px*1.4-28],[hit.x+px+8,hit.y-height/2],[hit.x-width-px-8,hit.y-height/2],[hit.x-width/2,hit.y+px+8]];
  return {text,width,height,options};
}

export function reserveSelectedSite(ctx, site, camera, {radius, labels, frame}) {
  const hit=marker(site,camera,radius,true);
  if(hit.x < -40 || hit.x > camera.w+40 || hit.y < -50 || hit.y > camera.h+40) return null;
  if(labels) {
    const plate=plaque(ctx,hit,camera.scale);
    for(const [x,y] of plate.options) {
      if(x<frame.left+7 || y<frame.top+7 || x+plate.width>frame.right-7 || y+plate.height>frame.bottom-7) continue;
      hit.plate={...plate,label:[x,y,x+plate.width,y+plate.height]};break;
    }
  }
  return hit;
}

// Site artwork keeps its source anchor. Only plaques may move for readability.
export function drawMapSites(ctx, sites, camera, { radius, selected, labels, occupied, drawSite, hasSiteMotif, dpr = 1, reservation = null }) {
  const protectedBoxes = occupied.slice();
  const selectedId = selected?.type === "landmark" || selected?.type === "platform" ? selected.id : null;
  const local = camera.scale >= camera.fitScale * 3;
  const candidates = sites.filter(site => hasSiteMotif(site.motif) && (site.type === "landmark" || local || site.id === selectedId))
    .map(site => ({site, point:camera.toScreen(site.x,site.y)}))
    .filter(({point:[x,y]}) => x >= -40 && x <= camera.w+40 && y >= -50 && y <= camera.h+40)
    .sort((a,b) => (b.site.id === selectedId)-(a.site.id === selectedId) || (a.site.type === "platform")-(b.site.type === "platform") || Math.hypot(a.point[0]-camera.w/2,a.point[1]-camera.h/2)-Math.hypot(b.point[0]-camera.w/2,b.point[1]-camera.h/2))
    .slice(0, 90);
  const hits = candidates.map(({site}) => marker(site,camera,radius,site.id===selectedId,protectedBoxes));
  ctx.save();
  // City labels already painted in screen coordinates remain unobscured.
  // Separate subtraction clips also preserve overlapping protected boxes.
  if (protectedBoxes.length) {
    const transform = ctx.getTransform();
    ctx.setTransform(dpr,0,0,dpr,0,0);
    for (const [x0,y0,x1,y1] of protectedBoxes) {
      ctx.beginPath(); ctx.rect(0,0,camera.w,camera.h); ctx.rect(x0,y0,x1-x0,y1-y0); ctx.clip("evenodd");
    }
    ctx.setTransform(transform.a,transform.b,transform.c,transform.d,transform.e,transform.f);
  }
  for (let i=hits.length-1;i>=0;i--) {
    const hit=hits[i], isSelected=hit.site.id === selectedId;
    if (isSelected) {
      ctx.beginPath();ctx.arc(hit.site.x,hit.site.y,hit.size*1.1,0,Math.PI*2);
      ctx.strokeStyle="rgba(18,22,22,.9)";ctx.lineWidth=4/camera.scale;ctx.stroke();
      ctx.strokeStyle="#ffe2a1";ctx.lineWidth=1.7/camera.scale;ctx.stroke();
    }
    drawSite(ctx,hit.site,hit.site.x,hit.site.y,hit.size,{scale:camera.scale,selected:isSelected});
  }
  if (labels) {
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const used = [...occupied,...hits.map(hit=>hit.box)];
    let count=0;const budget=local?24:7;
    for(const hit of hits) {
      if(count>=budget && hit.site.id!==selectedId) continue;
      ctx.font='600 11px "Palatino Linotype", Palatino, Georgia, serif';
      const planned = hit.site.id===reservation?.site.id ? reservation.plate : null;
      const {text,width,height,options} = planned || plaque(ctx,hit,camera.scale);
      for(const [x,y] of planned ? [[planned.label[0],planned.label[1]]] : options) {
        const box=[x,y,x+width,y+height];
        if(x<7 || y<7 || box[2]>camera.w-7 || box[3]>camera.h-7 || (!planned && used.some(b=>x<b[2]+4 && box[2]+4>b[0] && y<b[3]+4 && box[3]+4>b[1]))) continue;
        ctx.beginPath();ctx.moveTo(hit.x,hit.y);ctx.lineTo(Math.max(x+5,Math.min(x+width-5,hit.x)),hit.y<y?y:y+height);
        ctx.strokeStyle="#aa8d4d";ctx.lineWidth=1;ctx.stroke();
        ctx.beginPath();ctx.roundRect(x,y,width,height,3);
        ctx.fillStyle="#182b35";ctx.fill();ctx.strokeStyle=hit.site.id===selectedId?"#edcc86":"#a88747";ctx.stroke();
        ctx.fillStyle=hit.site.id===selectedId?"#fff0bb":"#e6d7b3";ctx.textAlign="left";ctx.textBaseline="middle";ctx.fillText(text,x+8,y+height/2);
        hit.label=box;used.push(box);occupied.push(box);count++;break;
      }
    }
  }
  ctx.restore();
  return hits;
}

export function hitSite(hits, x, y) {
  // Artwork is painted in reverse order; the nearest foreground anchor wins.
  const inside = (b) => x>=b[0] && x<=b[2] && y>=b[1] && y<=b[3];
  if (hits[0]?.protectedBoxes.some(inside)) return null;
  const label = hits.find(hit=>hit.label && inside(hit.label));
  const hit=label || hits.filter(h=>inside(h.box)).sort((a,b)=>Math.hypot(x-a.x,y-a.y)-Math.hypot(x-b.x,y-b.y))[0];
  return hit ? {type:hit.site.type,id:hit.site.id} : null;
}
