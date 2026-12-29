from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
import json,hashlib,sys
out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
w,h=1024,768
fontdir=next((p for p in (Path("/usr/share/fonts/TTF"),Path("/usr/share/fonts/truetype/dejavu")) if (p/"DejaVuSansMono.ttf").is_file()),None)
if fontdir is None:raise SystemExit("Install DejaVu Sans Mono font or adjust its directory.")
font=ImageFont.truetype(str(fontdir/"DejaVuSansMono.ttf"),17)
bold=ImageFont.truetype(str(fontdir/"DejaVuSansMono-Bold.ttf"),17)
# Static chrome with fixed text rows, deliberately not part of log movement.
viewport=(200,140,710,400); line_height=25; n=16
lines=[]
for i in range(1,26):
 d=hashlib.sha256(str(i).encode()).hexdigest()[:7]
 level='ERROR' if i in (4,12,19,20) else 'INFO'
 code={4:'E404',12:'E512',19:'E8703',20:'E503'}.get(i,'OK')
 lines.append(f'#{i:03d} {level:<5} {code:5} ID={d} node={i%7:02d}')
def make(name,start,cursorrow):
 im=Image.new('RGB',(w,h),'#1c2330');d=ImageDraw.Draw(im)
 d.rectangle((0,0,w,96),fill='#293746')
 d.text((20,20),'SYNTHETIC TERMINAL - LAB TEST - NO REAL DATA',font=bold,fill='#ffffff')
 d.text((20,54),'STATIC MENU  File  View  Help',font=font,fill='#f7f7f7')
 for j in range(16):
  d.text((10,140+j*25),f'MENU {j:02d} fixed',font=font,fill='#ccd9e5')
  d.text((915,140+j*25),f'P{j:02d} static',font=font,fill='#ccd9e5')
 d.rectangle((192,112,913,550),fill='#121c22',outline='#b0bccc',width=2)
 d.text((207,119),'TERMINAL LOG VIEW',font=bold,fill='#ffffff')
 d.rectangle((200,140,909,539),fill='#091015')
 for j in range(n):
  line=lines[start+j-1]
  d.text((211,143+j*line_height),line,font=font,fill='#ff8a88' if 'ERROR' in line else '#dceafa')
  if j==cursorrow:d.rectangle((835,145+j*line_height,845,163+j*line_height),fill='#7cf5ba')
 d.text((10,620),'STATIC STATUS: local generated fixture',font=font,fill='#ccd9e5')
 im.save(out/(name+'.png'))
make('base',1,15);make('up',5,15);make('down',3,4)
meta={'viewport':{'x':200,'y':140,'width':710,'height':400},'dims':[w,h],
'base':'base','steps':[{'file':'up','first':'005','last':'020','errors':['012:E512','019:E8703','020:E503'],'removed_004':True,'cursor':'020'},{'file':'down','first':'003','last':'018','errors':['004:E404','012:E512'],'removed_004':False,'cursor':'007'}]}
(out/'truth.json').write_text(json.dumps(meta))
