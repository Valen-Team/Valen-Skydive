import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMcpServer, captureNative } from '../desktop/mcp.mjs'
import { spawnSync } from 'node:child_process'
import { encode, decode } from '../desktop/frame-delta-codec.mjs'

const pillowAvailable = spawnSync('python3', ['-c','from PIL import Image'], {stdio:'ignore',timeout:5000}).status === 0
const W = 192, H = 256
function image(start = 0) {
  const pixels = Buffer.alloc(W * H * 4, 255)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const at = (y * W + x) * 4
    const n = ((y + start + 1) * 2654435761 ^ (x + 5) * 2246822519) >>> 0
    pixels[at] = n & 255; pixels[at+1] = (n >>> 8) & 255; pixels[at+2] = (n >>> 16) & 255
  }
  return {width:W,height:H,pixels}
}
const opts = { frame_delta:true, frame_delta_scroll:true }
const metadata = r => JSON.parse(r.content.at(-1).text)
const args = (include_ocr, base_frame_ids) => ({...opts,include_ocr,base_frame_ids})
function serverFor(frames) {
  let count=0, scans=0
  const server = createMcpServer({
    bridge:null, capture:async()=>encode(frames[Math.min(count++,frames.length-1)]),
    ocr:{scan:async()=>{scans++; return [{text:'fresh '+scans,x:500,y:500,width:100,height:40}]}},
  })
  return {server, scans:()=>scans}
}
test('scroll opt-in works with OCR off, exact reconstruction from move and PNG images',{skip:!pillowAvailable},async()=>{
  const original=image(), current=image(24)
  const {server,scans}=serverFor([original,current,current])
  const a=await server.runTool('skydive_observe',args(false))
  const id=metadata(a).frame_delta.frameId
  assert.equal(metadata(a).frame_delta.kind,'full')
  const b=await server.runTool('skydive_observe',args(false,[id]))
  const meta=metadata(b), d=meta.frame_delta
  assert.equal(d.kind,'scroll'); assert.equal(d.baseFrameId,id); assert.equal(d.ocrMode,'none')
  assert.equal(meta.ocr,undefined);assert.equal(d.scannedPixels,0);assert.equal(scans(),0)
  const out=Buffer.from(original.pixels)
  const { source, x, y } = d.move
  for(let j=0;j<source.height;j++){
    const at=((source.y+j)*W+source.x)*4
    original.pixels.copy(out,((y+j)*W+x)*4,at,at+source.width*4)
  }
  for(let i=0;i<d.rects.length;i++){
    const r=d.rects[i], im=b.content[i]
    const patch=await decode('data:'+im.mimeType+';base64,'+im.data)
    assert.equal(patch.width,r.width);assert.equal(patch.height,r.height)
    for(let j=0;j<patch.height;j++) patch.pixels.copy(out,((r.y+j)*W+r.x)*4,j*r.width*4,(j+1)*r.width*4)
  }
  assert.deepEqual(out,current.pixels)
  assert.ok(Buffer.byteLength(JSON.stringify(b))<Buffer.byteLength(JSON.stringify(a)))
  const c=metadata(await server.runTool('skydive_observe',args(false,[d.frameId]))).frame_delta
  assert.equal(c.kind,'unchanged');assert.equal(c.baseFrameId,d.frameId)
})
test('scroll with OCR on is a fresh full scan and never reuses moved old text boxes',{skip:!pillowAvailable},async()=>{
  const {server,scans}=serverFor([image(),image(24)])
  const a=metadata(await server.runTool('skydive_observe',args(true))).frame_delta
  const b=metadata(await server.runTool('skydive_observe',args(true,[a.frameId])))
  assert.equal(b.frame_delta.kind,'scroll');assert.equal(b.frame_delta.ocrMode,'full')
  assert.equal(b.frame_delta.scannedPixels,W*H);assert.equal(scans(),2)
  assert.equal(b.ocr[0].text,'fresh 2')
})
test('old clients, supplied image, bridge scope, lost ACK, invalid ROI and mode changes never get a move',{skip:!pillowAvailable},async()=>{
  const {server}=serverFor([image(),image(24),image(48),image(72),image(96)])
  const a=metadata(await server.runTool('skydive_observe',{include_ocr:true, frame_delta:true})).frame_delta
  const b=metadata(await server.runTool('skydive_observe',{include_ocr:true,frame_delta:true,base_frame_ids:[a.frameId]}))
  assert.equal(b.frame_delta.kind,'full');assert.equal(b.frame_delta.move,undefined)
  const c=metadata(await server.runTool('skydive_observe',args(false,[b.frame_delta.frameId])))
  assert.equal(c.frame_delta.kind,'full')
  const d=metadata(await server.runTool('skydive_observe',{...args(false,[c.frame_delta.frameId]),scroll_region:{x:1,y:0,width:W-1,height:H}}))
  assert.equal(d.frame_delta.kind,'full')
  const supplied=metadata(await server.runTool('skydive_observe',{...args(false,[d.frame_delta.frameId]),image_url:encode(image())}))
  assert.equal(supplied.frame_delta,undefined)
  const bridge=createMcpServer({bridge:{observe:async()=>encode(image())},deltaCodec:{decode:async()=>{throw Error('must not decode')}}})
  const br=metadata(await bridge.runTool('skydive_observe',args(false)))
  assert.equal(br.frame_delta,undefined)
  await assert.rejects(server.runTool('skydive_observe',{...opts,frame_delta_scroll:'true'}),/boolean/)
})

test('scroll admission is isolated by privacy revision, stop and overlap',{skip:!pillowAvailable},async()=>{
  let rev=1
  const frames=[image(),image(24),image(48),image(72),image(96)]
  let index=0
  const server=createMcpServer({bridge:null,privacy:()=>({revision:rev}),capture:async()=>encode(frames[Math.min(index++,frames.length-1)])})
  const a=metadata(await server.runTool('skydive_observe',args(false))).frame_delta
  rev++
  const b=metadata(await server.runTool('skydive_observe',args(false,[a.frameId])))
  assert.equal(b.frame_delta.kind,'full'); assert.equal(b.frame_delta.baseFrameId,undefined)
  const c=metadata(await server.runTool('skydive_observe',args(false,[a.frameId])))
  assert.equal(c.frame_delta.kind,'full')
  await server.runTool('skydive_stop')
  assert.equal(metadata(await server.runTool('skydive_observe',args(false,[c.frame_delta.frameId]))).frame_delta.kind,'full')
})

test('larger scroll patches fall back to independent full and still provide a fresh base',async()=>{
  const old=image(), next=image(24)
  let index=0
  const tiny='data:image/png;base64,AAAA'
  const server=createMcpServer({bridge:null,capture:async()=>tiny,deltaCodec:{
    decode:async()=>index++===0?old:next, encode:()=> 'data:image/png;base64,'+'A'.repeat(8000),
  }})
  const a=metadata(await server.runTool('skydive_observe',args(false))).frame_delta
  const b=metadata(await server.runTool('skydive_observe',args(false,[a.frameId]))).frame_delta
  assert.equal(b.kind,'full');assert.equal(b.move,undefined);assert.equal(b.baseFrameId,undefined)
  const c=metadata(await server.runTool('skydive_observe',args(false,[b.frameId]))).frame_delta
  assert.equal(c.kind,'unchanged')
})

test('concurrent scroll observation invalidates both generations',{skip:!pillowAvailable},async()=>{
  const old=image(), next=image(24)
  let release, entered, index=0
  const ready=new Promise(resolve=>{entered=resolve})
  const gate=new Promise(resolve=>{release=resolve})
  const server=createMcpServer({bridge:null,capture:async()=>{
    if(index++===1){entered();await gate}
    return encode(index===1?old:next)
  }})
  const a=metadata(await server.runTool('skydive_observe',args(false))).frame_delta
  const delayed=server.runTool('skydive_observe',args(false,[a.frameId]))
  await ready
  const b=metadata(await server.runTool('skydive_observe',args(false,[a.frameId])))
  assert.equal(b.frame_delta,undefined)
  release()
  assert.equal(metadata(await delayed).frame_delta,undefined)
  assert.equal(metadata(await server.runTool('skydive_observe',args(false,[a.frameId]))).frame_delta.kind,'full')
})

test('native capture PNG opt-in keeps the same screen target on Linux, macOS and Windows',async()=>{
  for(const platform of ['linux','darwin','win32']){
    const commands=[]
    const result=await captureNative(undefined,{platform,format:'png',file:'/tmp/synthetic.png',
      exec:async(command,args)=>{commands.push([command,args]);return{stdout:Buffer.from('test-png')}},
      read:async()=>Buffer.from('test-png'),remove:async()=>{},
    })
    assert.match(result,/^data:image\/png;base64,/)
    if(platform==='linux')assert.deepEqual(commands,[['import',['-window','root','png:-']]])
    if(platform==='darwin')assert.deepEqual(commands,[['screencapture',['-x','-t','png','/tmp/synthetic.png']]])
    if(platform==='win32'){
      assert.match(commands[0][1][3],/PrimaryScreen.Bounds/)
      assert.match(commands[0][1][3],/ImageFormat]::Png/)
    }
  }
})

test('omitted ROI auto-detects inset scroll; explicit ROI mode resets base',{skip:!pillowAvailable},async()=>{
 const W=704,H=528, old={width:W,height:H,pixels:Buffer.alloc(W*H*4,255)}
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const n=((y+13)*2654435761^(x+5)*2246822519)>>>0, at=(y*W+x)*4
  old.pixels[at]=n&255;old.pixels[at+1]=n>>>8&255;old.pixels[at+2]=n>>>16&255
 }
 const current={...old,pixels:Buffer.from(old.pixels)}, roi={x:143,y:89,width:417,height:342}
 for(let y=roi.y;y<roi.y+roi.height;y++){
  const at=(y*W+roi.x)*4
  if(y+21<roi.y+roi.height)old.pixels.copy(current.pixels,at,at+21*W*4,at+21*W*4+roi.width*4)
  else current.pixels.fill(123,at,at+roi.width*4)
 }
 const {server,scans}=serverFor([old,current,current])
 const a=metadata(await server.runTool('skydive_observe',args(false))).frame_delta
 const result=await server.runTool('skydive_observe',args(false,[a.frameId]))
 const d=metadata(result).frame_delta
 assert.equal(d.kind,'scroll');assert.equal(d.move.y-d.move.source.y,-21)
 const out=Buffer.from(old.pixels)
 const {source,x,y}=d.move
 for(let j=0;j<source.height;j++){
  const at=((source.y+j)*W+source.x)*4
  old.pixels.copy(out,((y+j)*W+x)*4,at,at+source.width*4)
 }
 for(let i=0;i<d.rects.length;i++){
  const r=d.rects[i],im=result.content[i],p=await decode('data:'+im.mimeType+';base64,'+im.data)
  for(let j=0;j<p.height;j++)p.pixels.copy(out,((r.y+j)*W+r.x)*4,j*r.width*4,(j+1)*r.width*4)
 }
 assert.deepEqual(out,current.pixels)
 assert.equal(scans(),0)
 const switched=metadata(await server.runTool('skydive_observe',{...args(false,[d.frameId]),scroll_region:roi})).frame_delta
 assert.equal(switched.kind,'full')
})
