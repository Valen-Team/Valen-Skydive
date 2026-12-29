import {readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {decode,encode} from '../../desktop/frame-delta-codec.mjs'
import {diffFrame,diffAutoScrollFrame} from '../../desktop/frame-delta.mjs'
import {cropFrame} from '../../desktop/ocr-region-delta.mjs'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
const dir=pathToFileURL(resolve(process.argv[2])+'/')
const read=async n=>decode('data:image/png;base64,'+(await readFile(new URL(n+'.png',dir))).toString('base64'))
let old=await read('base')
const frames={}
for(const name of ['up','down']){
 const next=await read(name)
 frames[name]={}
 for(const mode of ['normal','auto']){
  const decision=mode==='normal'?diffFrame(old,next):diffAutoScrollFrame(old,next)
  assert.ok(decision); const images=[]
  if(decision.kind==='full')images.push(name+'.png')
  else for(let i=0;i<decision.rects.length;i++){
   const filename=name+'-'+mode+'-'+i+'.png'
   await writeFile(new URL(filename,dir),Buffer.from(encode(cropFrame(next,decision.rects[i])).split(',')[1],'base64'))
   images.push(filename)
  }
  let out=Buffer.from(old.pixels)
  if(decision.move){const {source,x,y}=decision.move;for(let j=0;j<source.height;j++){
   const at=((source.y+j)*old.width+source.x)*4;old.pixels.copy(out,((y+j)*old.width+x)*4,at,at+source.width*4)
  }}
  if(decision.kind!=='full')for(const r of decision.rects)for(let y=r.y;y<r.y+r.height;y++){
   const at=(y*old.width+r.x)*4;next.pixels.copy(out,at,at,at+r.width*4)
  }
  else out=next.pixels
  assert.deepEqual(out,next.pixels)
  frames[name][mode]={...decision,images}
 }
 old=next
}
await writeFile(new URL('frames.json',dir),JSON.stringify(frames,null,2))
