import test from "node:test";
import assert from "node:assert/strict";
import { drawMapSites, hitSite } from "../../web/js/render/sites.js";
const ctx = new Proxy({measureText:s=>({width:s.length*6}),getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0})},{get:(t,k)=>k in t?t[k]:()=>{}});
const camera={w:800,h:600,scale:1,fitScale:1,toScreen:(x,y)=>[x,y]};
const sites=[{id:"land:1",type:"landmark",name:"Primeiro",x:100,y:200,motif:"known"},{id:"land:2",type:"landmark",name:"Segundo",x:104,y:201,motif:"known"},{id:"unknown",type:"landmark",name:"Sem motivo",x:400,y:200,motif:"missing"},{id:"sea:1",type:"platform",name:"Mar",x:500,y:300,motif:"known"}];

test("site painter uses real anchors, omits unsupported motifs and only drawn points are clickable",()=>{
  const calls=[], hits=drawMapSites(ctx,sites,camera,{radius:10,selected:null,labels:true,occupied:[],drawSite:(...args)=>calls.push(args),hasSiteMotif:m=>m==="known"});
  assert.deepEqual(calls.map(c=>[c[1].id,c[2],c[3]]).sort((a,b)=>a[0].localeCompare(b[0])),[["land:1",100,200],["land:2",104,201]]);
  assert.deepEqual(hitSite(hits,100,200),{type:"landmark",id:"land:1"});
  assert.equal(hitSite(hits,500,300),null);
  assert.equal(hitSite(hits,400,200),null);
  const plaques=hits.filter(h=>h.label).map(h=>h.label);
  for(let i=0;i<plaques.length;i++)for(let j=i+1;j<plaques.length;j++) assert.ok(plaques[i][2]<=plaques[j][0] || plaques[j][2]<=plaques[i][0] || plaques[i][3]<=plaques[j][1] || plaques[j][3]<=plaques[i][1]);
});

test("selected offshore motif remains visible nationally and plaques avoid existing city boxes",()=>{
  const occupied=[[50,130,180,180]],calls=[];
  const hits=drawMapSites(ctx,sites,camera,{radius:10,selected:{type:"platform",id:"sea:1"},labels:true,occupied,drawSite:(...args)=>calls.push(args),hasSiteMotif:m=>m==="known"});
  assert.ok(calls.some(c=>c[1].id==="sea:1" && c[5].selected));
  assert.deepEqual(hitSite(hits,500,300),{type:"platform",id:"sea:1"});
  assert.ok(hits.filter(h=>h.label).every(({label:b})=>!(b[0]<180 && b[2]>50 && b[1]<180 && b[3]>130)));
});


test("site art excludes the exact city plaque box and its hit cannot steal the visible name", () => {
  const occupied=[[50,172,150,194]], clips=[],rectangles=[];let current=[];
  const drawingContext=new Proxy({getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0}),beginPath(){current=[];},rect(...r){current.push(r);},clip(rule){clips.push({rule,rectangles:current.slice()});},measureText:s=>({width:s.length*6})},{get:(t,k)=>k in t?t[k]:()=>{}});
  const point={id:"overlap",type:"landmark",name:"Marco",x:100,y:200,motif:"known"};
  let anchor;
  const hits=drawMapSites(drawingContext,[point],camera,{radius:25,selected:null,labels:false,occupied,hasSiteMotif:()=>true,drawSite:(g,site,x,y)=>{anchor=[x,y];rectangles.push(...clips.flatMap(c=>c.rectangles));}});
  assert.deepEqual(hits[0].box,[80,172,120,220]);
  assert.deepEqual(anchor,[100,200]);
  assert.ok(clips.some(c=>c.rule==="evenodd" && c.rectangles.some(r=>r[0]===50 && r[1]===172 && r[2]===100 && r[3]===22)), "paint excludes the protected plaque");
  assert.equal(hitSite(hits,100,183),null,"city name remains above the site in hit order");
  assert.deepEqual(hitSite(hits,100,205),{type:"landmark",id:"overlap"});
});
