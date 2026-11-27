import test from "node:test";
import assert from "node:assert/strict";
import * as terrain from "../../web/js/terrain.js";

const palette = {10:{color:"#578155"},40:{color:"#d0c786"},60:{color:"#cabe9b"},80:{color:"#83aeb6"}};
const rgba = (...pixels) => Uint8ClampedArray.from(pixels.flat());

test("illustrated palette preserves exact cover classes and transparent holes", () => {
  const input=rgba([87,129,85,255],[208,199,134,255],[202,190,155,255],[131,174,182,255],[87,129,85,0],[88,129,85,255]);
  const result=terrain.decodeCoverPixels(input,palette);
  assert.deepEqual([...result.classes],[10,40,60,80,0,0]);
  assert.notDeepEqual([...result.colors.slice(0,3)],[87,129,85],"raw categorical forest color must be styled");
  assert.equal(result.colors[19],0,"transparent forest-colored hole stays transparent");
  assert.deepEqual([...input.slice(0,4)],[87,129,85,255],"source pixels remain unchanged");
  const mask=terrain.coverMaskPixels(result.classes,10);
  assert.deepEqual([...mask.filter((_,i)=>i%4===3)],[255,0,0,0,0,0]);
});

test("screen mask uses full-resolution tile classes over overview without filling holes", () => {
  const overview={x:0,y:0,width:2,height:2,pixelKm:2,classes:Uint8Array.from([10,40,10,40])};
  const tile={x:0,y:0,width:2,height:2,pixelKm:1,classes:Uint8Array.from([10,0,40,60])};
  const classes=terrain.projectCoverClasses([overview,tile],{x:0,y:0,width:4,height:4,pixelKm:1});
  assert.deepEqual([...classes],[10,0,40,40,40,60,40,40,10,10,40,40,10,10,40,40]);
  assert.equal(terrain.coverMaskPixels(classes,10)[7],0,"tile's unknown hole must not inherit coarse forest");
  const outside=terrain.projectCoverClasses([tile],{x:-1,y:-1,width:4,height:4,pixelKm:1});
  assert.equal(outside[0],0); assert.equal(outside[5],10); assert.equal(outside[6],0);
});

function pixelCanvas(width=2,height=2) {
  const canvas={width,height,data:null,maskBuffers:[]};
  let transform={a:1,d:1,e:0,f:0},saved=[];
  const visit=(x,y,w,h,paint)=>{
    if(!canvas.data || canvas.data.length!==canvas.width*canvas.height*4)canvas.data=new Uint8ClampedArray(canvas.width*canvas.height*4);
    for(let row=0;row<canvas.height;row++) for(let col=0;col<canvas.width;col++) {
      const wx=(col+.5-transform.e)/transform.a,wy=(row+.5-transform.f)/transform.d;
      if(wx>=x && wy>=y && wx<x+w && wy<y+h) paint((row*canvas.width+col)*4,wx,wy);
    }
  };
  const g={canvas,globalCompositeOperation:"source-over",
    setTransform(a,b,c,d,e,f){transform={a,d,e,f};},getTransform(){return {...transform};},
    clearRect(x,y,w,h){visit(x,y,w,h,k=>canvas.data.fill(0,k,k+4));},
    createImageData(w,h){const image={width:w,height:h,data:new Uint8ClampedArray(w*h*4)};canvas.maskBuffers.push(image.data);return image;},
    getImageData(){return {data:canvas.data.slice()};},putImageData(image){canvas.data=image.data.slice();},
    drawImage(image,...args){
      let sx=0,sy=0,sw=image.width,sh=image.height,dx=0,dy=0,dw=sw,dh=sh;
      if(args.length===2)[dx,dy]=args;
      if(args.length===4)[dx,dy,dw,dh]=args;
      if(args.length===8)[sx,sy,sw,sh,dx,dy,dw,dh]=args;
      visit(dx,dy,dw,dh,(k,wx,wy)=>{
        const ix=Math.floor(sx+(wx-dx)/dw*sw),iy=Math.floor(sy+(wy-dy)/dh*sh),n=(iy*image.width+ix)*4;
        const alpha=image.data?.[n+3] || 0;
        if(this.globalCompositeOperation==="destination-in")canvas.data[k+3]=Math.round(canvas.data[k+3]*alpha/255);
        else if(alpha) canvas.data.set(image.data.slice(n,n+4),k);
      });
    },
    fillRect(x,y,w,h){visit(x,y,w,h,k=>{canvas.data[k+3]=255;});},
    createPattern(){return {setTransform(){}};},createLinearGradient(){return {addColorStop(){}};},createRadialGradient(){return {addColorStop(){}};},
    save(){saved.push({operation:this.globalCompositeOperation,transform:{...transform}});},restore(){const state=saved.pop();this.globalCompositeOperation=state.operation;transform=state.transform;},
  };
  canvas.getContext=()=>new Proxy(g,{get(target,key){return target[key] ?? (()=>{});}});
  return canvas;
}

test("rendered crop pattern is visible only in its measured pixels and scratch canvases dispose", () => {
  const originalDocument=globalThis.document,originalMatrix=globalThis.DOMMatrix,canvases=[];
  globalThis.document={createElement(){const canvas=pixelCanvas();canvases.push(canvas);return canvas;}};
  globalThis.DOMMatrix=class {scale(){return this;}};
  try {
    const canvas=pixelCanvas(),painter=terrain.createCoverPainter();
    const w={grid:{R:10},raw:{cover:[0],coverAnchors:[[]]}};
    painter.draw(canvas.getContext("2d"),w,[0],{Rpx:10},[{x:0,y:0,width:2,height:2,pixelKm:1,classes:Uint8Array.from([40,10,0,60])}]);
    assert.deepEqual([...canvas.data.filter((_,i)=>i%4===3)],[255,0,0,0],"full crop texture cannot paint forest, unknown or bare pixels");
    const scratch=canvases.slice(0,2);assert.ok(scratch.every(c=>c.width===2 && c.height===2));
    painter.destroy();assert.ok(scratch.every(c=>c.width===0 && c.height===0));
  } finally {globalThis.document=originalDocument;globalThis.DOMMatrix=originalMatrix;}
});

test("derived cover canvas releases its source bitmap and class bytes when evicted", () => {
  const originalDocument=globalThis.document;
  globalThis.document={createElement(){return pixelCanvas();}};
  try {
    const bitmap={width:2,height:2,data:rgba([87,129,85,255],[208,199,134,255],[0,0,0,0],[202,190,155,255]),closed:0,close(){this.closed++;}};
    const derived=terrain.prepareCoverRaster(bitmap,palette);
    assert.equal(bitmap.closed,1);
    assert.deepEqual([...terrain.coverRasterSource(derived,0,0,.25).classes],[10,40,0,60]);
    derived.close();assert.equal(derived.width,0);assert.equal(derived.height,0);
    assert.equal(terrain.coverRasterSource(derived,0,0,.25),null);
  } finally {globalThis.document=originalDocument;}
});


test("screen masks reuse one buffer across classes and repaints, resize once, and dispose three surfaces", () => {
  const originalDocument=globalThis.document,originalMatrix=globalThis.DOMMatrix,canvases=[];
  globalThis.document={createElement(){const canvas=pixelCanvas();canvases.push(canvas);return canvas;}};
  globalThis.DOMMatrix=class {scale(){return this;}};
  try {
    const canvas=pixelCanvas(),painter=terrain.createCoverPainter(),context=canvas.getContext("2d");
    const w={grid:{R:10},raw:{cover:[10],coverAnchors:[[[.5,.5,10]]]}};
    const sources=[{x:0,y:0,width:2,height:2,pixelKm:1,classes:Uint8Array.from([10,40,0,60])}];
    painter.draw(context,w,[0],{Rpx:10},sources);
    const mask=canvases[1];assert.equal(mask.maskBuffers.length,1,"tree and crop share one screen mask buffer");
    const buffer=mask.maskBuffers[0];painter.draw(context,w,[0],{Rpx:10},sources);
    assert.equal(mask.maskBuffers.length,1);assert.equal(mask.maskBuffers[0],buffer);
    canvas.width=4;painter.draw(context,w,[0],{Rpx:10},sources);
    assert.equal(mask.maskBuffers.length,2,"viewport resize allocates one replacement across all classes");
    const scratch=canvases.slice(0,3);assert.ok(scratch.every(c=>c.width===4 && c.height===2));
    painter.destroy();assert.ok(scratch.every(c=>c.width===0 && c.height===0));
    painter.draw(context,w,[0],{Rpx:10},sources);assert.ok(canvases.length>=6);painter.destroy();
  } finally {globalThis.document=originalDocument;globalThis.DOMMatrix=originalMatrix;}
});

test("national zoom skips invisible symbol classes while preserving crop mask pixels", () => {
  const originalDocument=globalThis.document,originalMatrix=globalThis.DOMMatrix,canvases=[];
  globalThis.document={createElement(){const canvas=pixelCanvas();canvases.push(canvas);return canvas;}};
  globalThis.DOMMatrix=class {scale(){return this;}};
  try {
    const canvas=pixelCanvas(),painter=terrain.createCoverPainter();
    const w={grid:{R:10},raw:{cover:[20],coverAnchors:[[[.5,.5,20]]]}};
    const context=canvas.getContext("2d"),images=[];const draw=context.drawImage;
    context.drawImage=(...args)=>{images.push(args);draw.apply(context,args);};
    painter.draw(context,w,[0],{Rpx:4},[{x:0,y:0,width:2,height:2,pixelKm:1,classes:Uint8Array.from([20,40,0,60])}]);
    assert.equal(images.length,1,"crop remains, invisible shrub and unclassified bare passes disappear");
    assert.deepEqual([...canvas.data.filter((_,i)=>i%4===3)],[0,255,0,0]);painter.destroy();
  } finally {globalThis.document=originalDocument;globalThis.DOMMatrix=originalMatrix;}
});


test("multiple masked classes composite once to the main canvas with bounded scratch surfaces", () => {
  const originalDocument=globalThis.document,originalMatrix=globalThis.DOMMatrix,canvases=[];
  globalThis.document={createElement(){const canvas=pixelCanvas();canvases.push(canvas);return canvas;}};
  globalThis.DOMMatrix=class {scale(){return this;}};
  try {
    const canvas=pixelCanvas(12,10),painter=terrain.createCoverPainter(),context=canvas.getContext("2d"),images=[];
    const draw=context.drawImage;context.drawImage=(...args)=>{images.push(args);draw.apply(context,args);};
    const w={grid:{R:10},raw:{cover:[10],coverAnchors:[[[2,3,10]]]}};
    const classes=Uint8Array.from({length:120},(_,i)=>i%3===0?10:i%3===1?40:0);
    painter.draw(context,w,[0],{Rpx:10},[{x:0,y:0,width:12,height:10,pixelKm:1,classes}]);
    assert.equal(images.length,1,"forest and crop reach the main canvas in one final blit");
    assert.ok(canvases.slice(0,3).every(c=>c.width<=4096 && c.height<=4096));
    assert.ok([...canvas.data.filter((_,i)=>i%4===3)].every((alpha,i)=>classes[i]!==0 || alpha===0),"class composite cannot fill unknown pixels");
    painter.destroy();assert.ok(canvases.slice(0,3).every(c=>c.width===0 && c.height===0));
  } finally {globalThis.document=originalDocument;globalThis.DOMMatrix=originalMatrix;}
});

test("rendered masks match fractional projection with unequal overview axes, tile holes and clipped sources", () => {
  const originalDocument=globalThis.document,originalMatrix=globalThis.DOMMatrix;
  globalThis.document={createElement(){return pixelCanvas();}};globalThis.DOMMatrix=class {scale(){return this;}};
  try {
    for(const [scale,tx,ty] of [[2.3,-.7,-1.2],[1.7,1.3,.4],[7.25,-8.4,-3.9]]) {
      const canvas=pixelCanvas(13,11),painter=terrain.createCoverPainter(),context=canvas.getContext("2d");context.setTransform(scale,0,0,scale,tx,ty);
      const sources=[{x:0,y:0,width:4,height:3,pixelKm:2,pixelKmY:1.7,classes:Uint8Array.from([40,40,10,40,40,0,40,40,40,40,40,40])},
        {x:1.25,y:.8,width:3,height:3,pixelKm:.75,classes:Uint8Array.from([40,0,10,40,60,40,0,40,40])}];
      painter.draw(context,{grid:{R:10},raw:{cover:[0],coverAnchors:[[]]}},[0],{Rpx:10},sources);
      const classes=terrain.projectCoverClasses(sources,{x:-tx/scale,y:-ty/scale,width:13,height:11,pixelKm:1/scale});
      assert.deepEqual([...canvas.data.filter((_,i)=>i%4===3)],Array.from(classes,code=>code===40?255:0),`scale ${scale} matches exact nearest source classes`);painter.destroy();
    }
  } finally {globalThis.document=originalDocument;globalThis.DOMMatrix=originalMatrix;}
});

test("class-specific canopy drawing does not evaluate unrelated dune or beach gates", async () => {
  const {coverSymbols}=await import("../../web/js/render/art/biome.js");
  const world={cover:[10],coverAnchors:[[[1,2,10],[3,4,60]]]};
  const physical={get dunes(){assert.fail("tree class cannot query dune membership");},get beaches(){assert.fail("tree class cannot query beach membership");}};
  assert.deepEqual(coverSymbols(world,0,physical,10),[{x:1,y:2,code:10,kind:"tree"}]);
});


test("sand classification follows the anchor tile across neighboring tile clips", async () => {
  const {coverSymbols}=await import("../../web/js/render/art/biome.js");
  const world={cover:[60],coverAnchors:[[[127.625,127.875,60]]]};
  const dune={bounds:[126,126,128,128],rings:[[[126,126],[128,126],[128,128],[126,128]]]};
  const overview={dunes:[],beaches:[]},local={dunes:[dune],beaches:[]},neighbor={dunes:[],beaches:[]};
  const tiles=[{bounds:[0,0,128,128],physical:local},{bounds:[0,128,128,256],physical:neighbor}];
  assert.deepEqual(coverSymbols(world,0,overview,60,tiles),[{x:127.625,y:127.875,code:60,kind:"dune"}],"the same source anchor supplies both sprite halves");
  assert.deepEqual(coverSymbols(world,0,overview,60,[tiles[1]]),[],"an unloaded anchor tile falls back to overview");
  assert.deepEqual(coverSymbols(world,0,local,60,[{...tiles[0],physical:neighbor}]),[],"loaded fine geometry overrides a coarse dune extent");
  assert.deepEqual(coverSymbols(world,0,local,60,[]),[{x:127.625,y:127.875,code:60,kind:"dune"}],"overview remains the fallback for an unloaded tile");
});

test("a prepared cover texture can be reused without rereading classes or rebuilding masks", () => {
  const originalDocument=globalThis.document,originalMatrix=globalThis.DOMMatrix,canvases=[];
  globalThis.document={createElement(){const canvas=pixelCanvas();canvases.push(canvas);return canvas;}};globalThis.DOMMatrix=class {scale(){return this;}};
  try {
    const canvas=pixelCanvas(),painter=terrain.createCoverPainter(),context=canvas.getContext("2d");
    assert.equal(typeof painter.prepare,"function");assert.equal(typeof painter.drawPrepared,"function");
    let reads=0;const classes=new Proxy(Uint8Array.from([40,10,0,60]),{get(target,key){if(/^\d+$/.test(String(key)))reads++;return Reflect.get(target,key,target);}});
    painter.prepare(context,{grid:{R:10},raw:{cover:[0],coverAnchors:[[]]}},[0],{Rpx:10},[{x:0,y:0,width:2,height:2,pixelKm:1,classes}]);
    const preparedReads=reads;assert.ok(preparedReads>0);
    painter.drawPrepared(context);painter.drawPrepared(context);assert.equal(reads,preparedReads);
    assert.deepEqual([...canvas.data.filter((_,i)=>i%4===3)],[255,0,0,0]);
    assert.equal(canvases[1].maskBuffers.length,1);painter.destroy();
  } finally {globalThis.document=originalDocument;globalThis.DOMMatrix=originalMatrix;}
});
