import json,subprocess,sys,time,os,tempfile,pathlib,re,concurrent.futures
root=pathlib.Path(sys.argv[1]).resolve()
truth=json.loads((root/'truth.json').read_text())
frames=json.loads((root/'frames.json').read_text())
modes=['full','normal','auto']
model=sys.argv[2]
prompt_task='''Inspect current terminal screenshot only; not previous offscreen content. The entire represented screen is 1024x768. Answer strict JSON object only, no markdown, no tools or guessing: {"first":"three digit visible first log ID or unknown","last":"three digit visible last log ID or unknown","errors":["ID:code" for every visible ERROR row, ordered],"removed_004":true if log ID 004 is absent else false,"cursor":"three digit ID of visible row with green cursor block or unknown"}.'''
baseprompt='''The attached synthetic image is complete acknowledged frame BASE. Memorize its pixels/log rows for future updates. Acknowledge exactly BASE. Do not run tools.'''
def spec(mode,step,old):
 if mode=='full':
  return [step+'.png'], f'Frame {step}: attachment is full current frame, supersedes previous frame.'
 x=frames[step][mode]
 if x['kind']=='full':return x['images'],f'Frame {step}: full current independent frame.'
 desc={k:v for k,v in x.items() if k!='images'}
 return x['images'], f'Frame {step}: immutable acknowledged base is {old}. Patch images attached in order, listed rects are exact pixel coordinates; first apply optional move by copying original base rectangle to destination, then apply patch images to respective rects. Pixels outside operations stay unchanged.\nMetadata: '+json.dumps(desc,separators=(',',':'))
def run(mode,phase,imgs,prompt,session=None):
 # Keep completely isolated cwd, no real data or model-side tools.
 cmd=['codex','exec']
 if session:cmd+=['resume',session]
 cmd+=['--json','--skip-git-repo-check','--ignore-user-config','--web-search','disabled','-m',model,'--effort','low']
 if not session:cmd+=['-s','read-only','--no-read-memories','--no-subagents']
 for p in imgs:cmd+=['-i',str(root/p)]
 cmd+=['-']
 t=time.monotonic()
 with tempfile.TemporaryDirectory(prefix='skydive-model-eval-') as cwd:
  # Resume requires original cwd to match; use --all? explicit session id should find global.
  p=subprocess.run(cmd,cwd=cwd,input=prompt,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=150)
 elapsed=time.monotonic()-t
 records=[]
 for line in p.stdout.splitlines():
  try:records.append(json.loads(line))
  except:pass
 (root/f'{mode}-{phase}.jsonl').write_text(p.stdout)
 (root/f'{mode}-{phase}.stderr').write_text(p.stderr)
 ids=[j.get('thread_id') for j in records if j.get('type')=='thread.started']
 usage=[j.get('usage') for j in records if j.get('type')=='turn.completed']
 texts=[j.get('item',{}).get('text') for j in records if j.get('type')=='item.completed' and j.get('item',{}).get('type')=='agent_message']
 tools=[j.get('item',{}).get('type') for j in records if j.get('type')=='item.started' and j.get('item',{}).get('type') in ['command_execution','mcp_tool_call','web_search','file_change','collab_tool_call']]
 out={'mode':mode,'phase':phase,'exit':p.returncode,'session':ids[-1] if ids else session,'usage':usage[-1] if usage else None,'text':texts[-1] if texts else None,'seconds':elapsed,'tools':tools,'image_count':len(imgs)}
 if phase!='base' and out['text']:
  try:
   answer=json.loads(out['text'])
   correct=next(x for x in truth['steps'] if x['file']==phase.split('-')[-1])
   out['score']=sum(answer.get(k)==correct[k] for k in ('first','last','errors','removed_004','cursor'))
  except (ValueError,TypeError,StopIteration):out['score']=0
 # Keep raw session identifiers internal; reports contain only test results.
 print(json.dumps({k:v for k,v in out.items() if k!='session'}),flush=True)
 if p.returncode or not out['usage'] or tools:raise RuntimeError(f'evaluation invalid {mode} {phase}')
 return out
def worker(mode):
 # history-bearing trial: same initial base for all modes, two updates.
 first=run(mode,'base',['base.png'],baseprompt)
 session=first['session']
 old='BASE'
 for step in ['up','down']:
  imgs,desc=spec(mode,step,old)
  run(mode,'warm-'+step,imgs,desc+'\n'+prompt_task,session=session)
  old=step
 # cold trial supplies same base image and update explicitly in one turn.
 imgs,desc=spec(mode,'up','BASE')
 run(mode,'cold-up',['base.png']+imgs,'First attached image is immutable acknowledged BASE. Subsequent attachment(s) represent update. '+desc+'\n'+prompt_task)
if __name__=='__main__':
 with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
  futures=[pool.submit(worker,m) for m in modes]
  failed=False
  for fut in futures:
   try:fut.result()
   except Exception as e:
    failed=True;print(json.dumps({'failure':str(e)}),flush=True)
  if failed:sys.exit(1)
