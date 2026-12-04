// Draws a job's link preview: a 1200×630 PNG with the job's title, reward and city, for apps that show a picture
// when someone shares /task/<id> (front/entry.js adds the tags). Workers have no canvas, so the text comes from
// glyphs that ops/job-preview-font.cjs rendered from Geist, and the PNG is compressed with CompressionStream.
import {fonts,images,data} from './job-preview-font.js'

const W=1200,H=630
const PINE=[0x19,0x3d,0x31],PAPER=[0xff,0xfe,0xf9],INK=[0x18,0x2e,0x25],MUTED=[0x49,0x62,0x54],LIME=[0xe1,0xfa,0x80],HOST=[0xb4,0xc9,0xba]
const CARD={x:40,y:124,w:1120,h:466,r:32},LEFT=96,TEXT_WIDTH=1008,PILL={h:104,r:52}

let bitmaps
const atlas=()=>bitmaps||=(async()=>{
 const zipped=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
 return new Uint8Array(await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
})()

// Keeps the characters the font can draw. Accented letters it lacks fall back to their base letter; emoji are left out.
export function drawable(text,font=fonts.title){
 let out=''
 for(const ch of String(text??'').normalize('NFC').replace(/\s+/g,' ')){
  if(font.glyphs[ch])out+=ch
  else{const base=ch.normalize('NFD')[0];if(font.glyphs[base])out+=base}
 }
 return out.replace(/ {2,}/g,' ').trim()
}
function width(font,text){
 let w=0,prev=''
 for(const ch of text){w+=(font.kern[prev+ch]||0)+font.glyphs[ch][0];prev=ch}
 return w
}
// Greedy word wrap into at most `max` lines; a word wider than a line is split, and text that does not fit ends in “…”.
export function wrap(font,text,lineWidth,max){
 const lines=[];let line=''
 for(const word of text.split(' ').filter(Boolean)){
  const joined=line?line+' '+word:word
  if(width(font,joined)<=lineWidth){line=joined;continue}
  if(line)lines.push(line)
  line=word
  while(width(font,line)>lineWidth){let i=line.length-1;while(i>1&&width(font,line.slice(0,i))>lineWidth)i--;lines.push(line.slice(0,i));line=line.slice(i)}
 }
 if(line)lines.push(line)
 if(lines.length<=max)return {lines,fits:true}
 const kept=lines.slice(0,max)
 let last=kept[max-1]
 while(last&&width(font,last+'…')>lineWidth)last=last.includes(' ')?last.slice(0,last.lastIndexOf(' ')):last.slice(0,-1)
 kept[max-1]=last.replace(/[\s,.;:–—-]+$/,'')+'…'
 return {lines:kept,fits:false}
}
export const sats=n=>{n=Math.max(0,Math.floor(Number(n)||0));return String(n).replace(/\B(?=(\d{3})+(?!\d))/g,',')+(n===1?' sat':' sats')}
const titleCase=s=>String(s||'').replace(/[-_]+/g,' ').replace(/(^|\s)\p{Ll}/gu,m=>m.toUpperCase()).trim()

function paint(px,i,c,a){if(a>=1){px[i]=c[0];px[i+1]=c[1];px[i+2]=c[2]}else if(a>0){px[i]+=(c[0]-px[i])*a;px[i+1]+=(c[1]-px[i+1])*a;px[i+2]+=(c[2]-px[i+2])*a}}
function roundRect(px,{x,y,w,h,r},c){
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const X=i+.5,Y=j+.5,cx=X<r?r:X>w-r?w-r:X,cy=Y<r?r:Y>h-r?h-r:Y
  paint(px,((y+j)*W+x+i)*3,c,cx===X||cy===Y?1:Math.min(1,Math.max(0,r-Math.hypot(X-cx,Y-cy)+.5)))
 }
}
function mask(px,bits,offset,w,h,x,y,c,channels=1){
 for(let j=0;j<h;j++){const Y=y+j;if(Y<0||Y>=H)continue
  for(let i=0;i<w;i++){const X=x+i;if(X<0||X>=W)continue
   const k=offset+(j*w+i)*channels
   if(channels===4)paint(px,(Y*W+X)*3,[bits[k],bits[k+1],bits[k+2]],bits[k+3]/255)
   else if(bits[k])paint(px,(Y*W+X)*3,c,bits[k]/255)
  }}
}
function text(px,bits,font,line,x,baseline,c){
 let pen=x,prev=''
 for(const ch of line){
  pen+=font.kern[prev+ch]||0
  const [advance,x0,y0,w,h,offset]=font.glyphs[ch]
  if(w)mask(px,bits,offset,w,h,Math.round(pen+x0),baseline+y0,c)
  pen+=advance;prev=ch
 }
}
function icon(px,bits,name,x,y,c){const i=images[name];mask(px,bits,i.offset,i.w,i.h,x,y,c,i.channels)}

export async function jobPreview(task){
 const bits=await atlas(),px=new Float32Array(W*H*3)
 for(let i=0;i<px.length;i+=3){px[i]=PINE[0];px[i+1]=PINE[1];px[i+2]=PINE[2]}
 icon(px,bits,'brand',64,44)
 const host='brain.openwork.works';text(px,bits,fonts.meta,host,1136-Math.round(width(fonts.meta,host)),80,HOST)
 roundRect(px,CARD,PAPER)
 // City (poster jobs), title and reward, centred on the card. The title is as large as fits.
 const city=drawable(titleCase(task.poster?.city),fonts.meta),metaH=city?56:0,gap=40,pad=46
 const titleHeight=(f,n)=>f.cap+(n-1)*Math.round(f.size*1.18)+Math.round(f.size*.24)
 let font=fonts.title,lines=[]
 for(const f of [fonts.title,fonts.titleSmall]){
  let max=1;while(titleHeight(f,max+1)<=CARD.h-2*pad-metaH-gap-PILL.h)max++
  const w=wrap(f,drawable(task.title,f),TEXT_WIDTH,max);font=f;lines=w.lines;if(w.fits)break
 }
 const titleH=lines.length?titleHeight(font,lines.length):0,content=metaH+titleH+(titleH?gap:0)+PILL.h
 let top=CARD.y+Math.max(pad,Math.round((CARD.h-content)/2))
 if(city){const pin=images.pin;icon(px,bits,'pin',LEFT,top,MUTED);text(px,bits,fonts.meta,city,LEFT+pin.w+12,top+Math.round((pin.h+fonts.meta.cap)/2),MUTED);top+=metaH}
 const lh=Math.round(font.size*1.18)
 lines.forEach((line,i)=>text(px,bits,font,line,LEFT,top+font.cap+i*lh,INK))
 const pillY=top+titleH+(titleH?gap:0)
 // Reward pill.
 const amount=sats(task.reward),bolt=images.bolt,amountWidth=Math.round(width(fonts.reward,amount))
 roundRect(px,{x:LEFT,y:pillY,w:34+bolt.w+16+amountWidth+40,h:PILL.h,r:PILL.r},LIME)
 icon(px,bits,'bolt',LEFT+34,pillY+Math.round((PILL.h-bolt.h)/2),PINE)
 text(px,bits,fonts.reward,amount,LEFT+34+bolt.w+16,pillY+Math.round((PILL.h+fonts.reward.cap)/2),PINE)
 return png(px)
}

const CRC=new Uint32Array(256).map((_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0})
function chunk(type,body){
 const out=new Uint8Array(12+body.length),v=new DataView(out.buffer)
 v.setUint32(0,body.length);out.set([...type].map(c=>c.charCodeAt(0)),4);out.set(body,8)
 let c=0xffffffff;for(let i=4;i<8+body.length;i++)c=CRC[(c^out[i])&255]^(c>>>8)
 v.setUint32(8+body.length,(c^0xffffffff)>>>0)
 return out
}
async function png(px){
 const row=W*3+1,raw=new Uint8Array(row*H)
 for(let y=0;y<H;y++)for(let x=0;x<W*3;x++)raw[y*row+1+x]=Math.round(px[y*W*3+x])
 const idat=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
 const head=new Uint8Array(13),v=new DataView(head.buffer);v.setUint32(0,W);v.setUint32(4,H);head.set([8,2,0,0,0],8)
 const parts=[new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',idat),chunk('IEND',new Uint8Array())]
 const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length}
 return out
}
