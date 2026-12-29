#!/usr/bin/env node
// Synthetic pixels only: benchmark the actual selection path without
// capture, image encoding, OCR, or external calls. Run each mode in a
// fresh process; maxRSS includes the Node process and fixture buffers.
import {diffFrame,diffScrollFrame,diffAutoScrollFrame} from '../desktop/frame-delta.mjs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
const [mode,scenario,W,H]=[process.argv[2],process.argv[3],+process.argv[4],+process.argv[5]];
assert.ok(['normal','explicit','auto'].includes(mode)&&['unchanged','cursor','scroll','partial','ambiguous','occlusion'].includes(scenario)&&Number.isInteger(W)&&Number.isInteger(H)&&W>=320&&H>=240&&W*H<=4*1024*1024,'Usage: node --expose-gc tools/benchmark-auto-scroll-algorithm.mjs <normal|explicit|auto> <unchanged|cursor|scroll|partial|ambiguous|occlusion> <width> <height>');
assert.equal(typeof global.gc,'function','Run with --expose-gc');
const a={width:W,height:H,pixels:Buffer.alloc(W*H*4,255)};
function row(f,y,start,end,seed){for(let x=start;x<end;x++){
 const off=(y*W+x)*4,n=((seed+17)*2654435761^(x+7)*2246822519)>>>0;
 f.pixels[off]=n&255;f.pixels[off+1]=n>>>8&255;f.pixels[off+2]=n>>>16&255;
}}
for(let y=0;y<H;y++)row(a,y,0,W,y);
const r={x:Math.floor(W*.2),y:Math.floor(H*.15),width:Math.floor(W*.6),height:Math.floor(H*.65)},b={...a,pixels:Buffer.from(a.pixels)};
if(scenario==='cursor')b.pixels[(Math.floor(H/2)*W+Math.floor(W/2))*4]^=255;
if(scenario==='ambiguous'){
 for(let y=r.y;y<r.y+r.height;y++)row(a,y,r.x,r.x+r.width,y%16);
 a.pixels.copy(b.pixels);
}
if(['scroll','occlusion','partial','ambiguous'].includes(scenario)){
 const dy=scenario==='ambiguous'?-16:-24;
 for(let y=r.y;y<r.y+r.height;y++){
  const at=(y*W+r.x)*4,from=y-dy;
  if(from<r.y+r.height)a.pixels.copy(b.pixels,at,(from*W+r.x)*4,(from*W+r.x+r.width)*4);
  else b.pixels.fill(121,at,at+r.width*4);
 }
 if(scenario==='partial')for(let y=r.y;y<r.y+r.height;y++)row(b,y,r.x,r.x+Math.floor(r.width*.6),100000+y*9);
 if(scenario==='occlusion')for(let y=r.y;y<r.y+r.height;y++)row(b,y,r.x,r.x+r.width,100000+y*9); // independent broad replacement, no stable shift
}
const area=d=>d.rects.reduce((n,x)=>n+x.width*x.height,0)
const fn=()=>{let d=diffFrame(a,b);
 if(d.kind!=='unchanged'&&mode!=='normal'&&(mode==='explicit'||d.kind==='full'||area(d)>=8192)){
  const scroll=mode==='auto'?diffAutoScrollFrame(a,b):diffScrollFrame(a,b,{region:r});
  if(scroll&&(d.kind==='full'||area(scroll)<area(d)*.8))d=scroll;
 }return d;
}
const n=30;let result;
for(let i=0;i<5;i++) result=fn()
global.gc();const before=process.memoryUsage().rss,cpu=process.cpuUsage(),values=[];
for(let i=0;i<n;i++){const t=performance.now();result=fn();values.push(performance.now()-t);}
const end=process.cpuUsage(cpu),after=process.memoryUsage().rss,sorted=values.sort((a,b)=>a-b),perc=p=>sorted[Math.ceil(n*p)-1];
if(scenario==='scroll'&&mode!=='normal')assert.equal(result.kind,'scroll');
if(scenario==='occlusion'||scenario==='ambiguous')assert.notEqual(result.kind,'scroll');
if(result.kind!=='full'){
 const out=Buffer.from(a.pixels);
 if(result.move){const {source,x,y}=result.move;
  for(let j=0;j<source.height;j++){
   const at=((source.y+j)*W+source.x)*4;
   a.pixels.copy(out,((y+j)*W+x)*4,at,at+source.width*4);
  }
 }
 for(const p of result.rects)for(let y=p.y;y<p.y+p.height;y++){
  const at=(y*W+p.x)*4;b.pixels.copy(out,at,at,at+p.width*4);
 }
 assert.deepEqual(out,b.pixels);
}
console.log(JSON.stringify({mode,scenario,W,H,n,kind:result.kind,p50_ms:perc(.5),p95_ms:perc(.95),cpu_ms:(end.user+end.system)/1000/n,rss_start_mib:before/1048576,rss_end_mib:after/1048576,max_rss_mib:process.resourceUsage().maxRSS/1024,dirtyPixels:area(result)}))
