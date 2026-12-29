#!/usr/bin/env node
// Synthetic native X11 terminal benchmark. Never captures the user's display.
// Requires Xvfb, xterm, xdotool, ImageMagick, Python/Pillow, Tesseract.
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { captureNative, createMcpServer } from '../desktop/mcp.mjs'
import { decode } from '../desktop/frame-delta-codec.mjs'

const run = promisify(execFile)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const deadline = async (fn, ms = 8000) => {
  const until = Date.now() + ms
  do {
    try { const value = await fn(); if (value) return value } catch {}
    await sleep(50)
  } while (Date.now() < until)
  throw Error('Synthetic fixture did not become ready')
}
const dir = await mkdtemp(join(tmpdir(), 'skydive-scroll-benchmark-'))
const control = join(dir,'control'), ack = join(dir,'ack')
let xvfb, terminal
try {
  // -displayfd lets the server allocate its own unused display. Do not reuse
  // DISPLAY or any pre-existing X server (including an existing test server).
  xvfb = spawn('Xvfb',['-displayfd','3','-screen','0','1024x640x24','-nolisten','tcp'],
    {stdio:['ignore','ignore','inherit','pipe']})
  const ready = new Promise((resolve,reject)=>{
    xvfb.on('error',reject)
    xvfb.on('exit',code=>reject(Error('Xvfb exited '+code)))
    let value=''
    xvfb.stdio[3].on('data',chunk=>{
      value+=chunk.toString()
      if(value.includes('\n')){
        assert.match(value,/^\d+\s*$/)
        resolve(':'+value.trim())
      }
    })
  })
  const display = await Promise.race([ready,sleep(5000).then(()=>{throw Error('No isolated X display')})])
  const env = {...process.env,DISPLAY:display}
  delete env.XAUTHORITY
  const isolatedExec = (command,args,opts) => run(command,args,{...opts,env})
  const fixture = `import sys,time,hashlib
from pathlib import Path
control,ack=map(Path,sys.argv[1:])
i=0
while True:
  try: n=int(control.read_text())
  except (ValueError,FileNotFoundError): n=i
  if n>i:
    for j in range(i,n):
      digest=hashlib.sha256(str(j).encode()).hexdigest()
      print(f'LAB-{j:05d} {digest[:9]} event={200+j%7} secs={j%97}',flush=True)
    i=n
    ack.write_text(str(i))
  time.sleep(.02)
`
  await writeFile(control,'42')
  terminal = spawn('xterm',['-title','Skydive synthetic terminal','-geometry','84x30+12+12',
    '-fa','DejaVu Sans Mono','-fs','11','-xrm','XTerm*cursorBlink: false',
    '-e','python3','-u','-c',fixture,control,ack],{env,stdio:'ignore'})
  const window = await deadline(async()=> (await isolatedExec('xdotool',['search','--onlyvisible','--name','^Skydive synthetic terminal$'],{timeout:2000})).stdout.trim().split(/\s+/)[0])
  const geometry = (await isolatedExec('xdotool',['getwindowgeometry','--shell',window],{timeout:2000})).stdout
  const field = label => Number(geometry.match(new RegExp('^'+label+'=(-?\\d+)$','m'))?.[1])
  const region={x:field('X')+2,y:field('Y')+2,width:field('WIDTH')-4,height:field('HEIGHT')-4}
  assert.ok(Object.values(region).every(Number.isSafeInteger))
  const timeline = []
  // One repeated observation and variable 1, 2, 4, 8-line bursts.
  for(const count of [42,42,43,45,49,57,58,59,63,64]){
    await writeFile(control,String(count))
    await deadline(async()=>Number(await readFile(ack,'utf8'))===count)
    await sleep(180)
    const captured={}
    for(const format of ['jpeg','png']){
      const start=performance.now()
      // Capture only this private Xvfb; the exec override above always forces its DISPLAY.
      const url=await captureNative(undefined,{platform:'linux',format,exec:isolatedExec})
      captured[format]={url,ms:performance.now()-start,decoded:await decode(url)}
    }
    timeline.push(captured)
  }
  terminal.kill()
  const modes=[['full-no-ocr',false,false,false],['full-ocr',false,false,true],
    ['full-png-no-ocr',false,false,false],['full-png-ocr',false,false,true],
    ['legacy-delta-ocr',true,false,true],['scroll-no-ocr',true,true,false],['scroll-ocr',true,true,true]]
  const modeArg=process.argv.find(arg=>arg.startsWith('--mode='))?.slice(7)
  const selected=modeArg?modes.filter(([label])=>label===modeArg):modes
  if(!selected.length)throw Error('Unknown benchmark mode '+modeArg)
  const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]
  const stats=[]
  const repetitions=process.argv.includes('--quick')?1:2
  for(let rep=0;rep<repetitions;rep++){
    for(const [label,delta,scroll,ocr] of rep%2?[...selected].reverse():selected){
      let index=0,base
      const seen=new Map(), obs=[]
      const server=createMcpServer({bridge:null,capture:async(_signal,options)=>timeline[index][options?.format==='png'||label.startsWith('full-png')?'png':'jpeg'].url})
      for(index=0;index<timeline.length;index++){
        const t=performance.now()
        const response=await server.runTool('skydive_observe',{
          include_ocr:ocr,frame_delta:delta,frame_delta_scroll:scroll,
          ...(scroll?{scroll_region:region}:{}),...(base?{base_frame_ids:[base]}:{}),
        })
        const ms=performance.now()-t
        const meta=JSON.parse(response.content.at(-1).text), d=meta.frame_delta
        const format=scroll||label.startsWith('full-png')?'png':'jpeg', target=timeline[index][format].decoded
        let out
        const read=im=>decode('data:'+im.mimeType+';base64,'+im.data)
        if(!d||d.kind==='full') out=(await read(response.content[0])).pixels
        else{
          const old=seen.get(d.baseFrameId)
          assert.ok(old)
          out=Buffer.from(old)
          if(d.move){
            const {source,x,y}=d.move
            for(let row=0;row<source.height;row++){
              const at=((source.y+row)*target.width+source.x)*4
              old.copy(out,((y+row)*target.width+x)*4,at,at+source.width*4)
            }
          }
          for(let i=0;i<d.rects.length;i++){
            const r=d.rects[i],p=await read(response.content[i])
            assert.equal(p.width,r.width);assert.equal(p.height,r.height)
            for(let row=0;row<r.height;row++) p.pixels.copy(out,((r.y+row)*target.width+r.x)*4,row*r.width*4,(row+1)*r.width*4)
          }
        }
        assert.equal(createHash('sha256').update(out).digest('hex'),createHash('sha256').update(target.pixels).digest('hex'),label+' frame '+index)
        if(d){base=d.frameId;seen.set(base,out)}
        if(scroll&&ocr&&d?.kind==='scroll') assert.equal(d.scannedPixels,target.width*target.height)
        obs.push({kind:d?.kind??'classic-full',wireBytes:Buffer.byteLength(JSON.stringify(response)),ms,
          captureMs:timeline[index][format].ms,scannedPixels:d?.scannedPixels??(ocr?target.width*target.height:0),
          ocrBoxes:meta.ocr?.length??0})
      }
      stats.push({rep,label,observations:obs.length,kinds:Object.fromEntries([...new Set(obs.map(a=>a.kind))].map(k=>[k,obs.filter(a=>a.kind===k).length])),
        wireBytes:obs.reduce((n,o)=>n+o.wireBytes,0),replayMs:obs.reduce((n,o)=>n+o.ms,0),
        p95Ms:percentile(obs.map(o=>o.ms),.95),captureMs:obs.reduce((n,o)=>n+o.captureMs,0),
        scannedPixels:obs.reduce((n,o)=>n+o.scannedPixels,0),hashMatches:obs.length,obs})
    }
  }
  console.log(JSON.stringify({fixture:'isolated Xvfb xterm synthetic log',region,stats},null,2))
}finally{
  terminal?.kill()
  xvfb?.kill()
  if(xvfb&&xvfb.exitCode===null)await Promise.race([once(xvfb,'exit'),sleep(1000)]).catch(()=>{})
  await rm(dir,{recursive:true,force:true})
  // MCP observation cache timers are unref'd. No host GUI process is touched.
}
