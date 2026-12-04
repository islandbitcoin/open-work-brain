import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import zlib from 'node:zlib'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import front from '../front/entry.js'
import worker from '../src/worker.js'
import {jobPreview,wrap,drawable,sats} from '../src/job-preview.js'
import {fonts} from '../src/job-preview-font.js'

const origin='https://brain.openwork.works',pub=new URL('../public/',import.meta.url)
const tags=html=>Object.fromEntries([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].map(m=>[m[1],m[2]]))
// Width and height from a JPEG's start-of-frame segment.
function jpegSize(b){
 assert.equal(b.readUInt16BE(0),0xffd8)
 for(let i=2;i<b.length;i+=2+b.readUInt16BE(i+2))if(b[i+1]>=0xc0&&b[i+1]<=0xc3)return [b.readUInt16BE(i+7),b.readUInt16BE(i+5)]
}
// The Brain serves the job board at /market and the League at /, as in production; anything else is a file in public/.
const brain=[],env={BRAIN:{fetch:async r=>{
 const p=new URL(r.url).pathname;brain.push(p)
 const page={'/market':'market.html','/':'index.html'}[p]
 if(page)return new Response(fs.readFileSync(new URL(page,pub)),{headers:{'content-type':'text/html; charset=utf-8','content-length':'1','etag':'"old"'}})
 return fs.existsSync(new URL('.'+p,pub))?new Response(fs.readFileSync(new URL('.'+p,pub)),{headers:{'content-type':'image/jpeg'}}):new Response('Not found',{status:404})
}}}
const invite={url:origin+'/join/venezuela',title:'Coloca un afiche por la libertad de los presos políticos',image:'/preview-venezuela.jpg',locale:'es_VE'}
const pages=[
 ['/',{url:origin+'/',title:'OpenWork · Freedom to earn.',image:'/preview-openwork.jpg',locale:'en_US'},'/market'],
 ['/league',{url:origin+'/league',title:'OpenWork · League',image:'/preview-league.jpg',locale:'en_US'},'/'],
 ['/join/venezuela',invite,'/market'],['/join/venezuela/',invite,'/market'],['/join/caracas',invite,'/market']]

test('the job board, the League and the Venezuela invite each have their own link preview, with a public 1200×630 image',async()=>{
 for(const [path,want,served] of pages){
  brain.length=0
  const r=await front.fetch(new Request(origin+path),env),html=await r.text(),t=tags(html)
  assert.equal(r.status,200,path);assert.deepEqual(brain,[served],path)
  assert.equal((html.match(/property="og:title"/g)||[]).length,1,path)
  assert.deepEqual({url:t['og:url'],title:t['og:title'],image:new URL(t['og:image']).pathname,locale:t['og:locale']},want,path)
  assert.equal(new URL(t['og:image']).origin,origin)
  assert.ok(t['og:description'].length>=80&&t['og:description']===t.description,path)
  assert.ok(t['og:image:alt'].length>20);assert.equal(t['twitter:card'],'summary_large_image')
  assert.deepEqual([t['og:image:width'],t['og:image:height'],t['og:image:type']],['1200','630','image/jpeg'])
  // Preview apps are not signed in: the image must load even while paid work is closed.
  const img=await front.fetch(new Request(t['og:image']),env),bytes=Buffer.from(await img.arrayBuffer())
  assert.equal(img.status,200,t['og:image']);assert.deepEqual(jpegSize(bytes),[1200,630]);assert.ok(bytes.length<300_000,'small enough for WhatsApp')
 }
})

test('the Venezuela invite is the job board itself, not a redirect, and keeps every other part of the page',async()=>{
 const board=await (await front.fetch(new Request(origin+'/'),env)).text()
 for(const method of ['GET','HEAD']){
  const r=await front.fetch(new Request(origin+'/join/venezuela',{method}),env)
  assert.equal(r.status,200);assert.equal(r.headers.get('location'),null);assert.match(r.headers.get('content-type'),/^text\/html/)
  // The Brain's length and validator describe the board, not this page.
  assert.equal(r.headers.get('content-length'),null);assert.equal(r.headers.get('etag'),null)
  if(method==='GET'){
   const page=await r.text(),strip=s=>s.replace(/<!-- preview -->[\s\S]*?<!-- \/preview -->/,'')
   assert.equal(strip(page),strip(board));assert.match(page,/US\$1 en bitcoin por Lightning, hasta US\$5 por persona/)
  }
 }
 // Other methods and responses that are not the page pass through unchanged.
 assert.equal((await front.fetch(new Request(origin+'/join/venezuela',{method:'POST'}),{BRAIN:{fetch:()=>new Response('{}',{headers:{'content-type':'application/json'}})}})).status,503)
 const missing=await front.fetch(new Request(origin+'/join/venezuela'),{BRAIN:{fetch:()=>new Response('Down',{status:500,headers:{'content-type':'text/html'}})}})
 assert.equal(missing.status,500);assert.equal(await missing.text(),'Down')
})

// A job as GET /api/market/<id> returns it, served next to the board.
const id='5f1c2d3e-0000-4000-8000-0000000000aa',job={id,title:'Pega 50 afiches <b>"aquí"</b> & allá',details:'Corta las tiras.\nPega cada afiche en una pared que dé a la calle y toma una foto.',reward:1872,state:'published',poster:{requester:'ISMOS.xyz',count:50,areas:[],city:'caracas'}}
const jobEnv=(task,seen=[])=>({BRAIN:{fetch:async r=>{const p=new URL(r.url).pathname;seen.push(p)
 if(p==='/api/market/'+id)return task?Response.json({task}):Response.json({error:'Task not found.'},{status:404})
 return env.BRAIN.fetch(r)}}})

test('a shared job has its own preview: its title, reward and city, and a picture of them',async()=>{
 const seen=[],r=await front.fetch(new Request(origin+'/task/'+id),jobEnv(job,seen)),html=await r.text(),t=tags(html)
 assert.equal(r.status,200);assert.deepEqual(seen.sort(),['/api/market/'+id,'/market'])
 // Job text is the requester's: it is escaped, never markup.
 assert.ok(!html.includes('<b>"aquí"</b>'));assert.match(html,/content="Pega 50 afiches &#60;b&#62;&#34;aquí&#34;&#60;\/b&#62; &#38; allá"/)
 assert.equal(t['og:url'],origin+'/task/'+id);assert.equal(t['og:title'],'Pega 50 afiches &#60;b&#62;&#34;aquí&#34;&#60;/b&#62; &#38; allá')
 assert.equal(t['og:description'],'1,872 sats · Caracas · Corta las tiras. Pega cada afiche en una pared que dé a la calle y toma una foto.')
 assert.equal(t.description,t['og:description']);assert.equal(t['twitter:card'],'summary_large_image')
 assert.match(t['og:image'],new RegExp('^'+origin+'/api/market/'+id+'/preview\\?v=[0-9a-f]{12}$'))
 assert.deepEqual([t['og:image:type'],t['og:image:width'],t['og:image:height']],['image/png','1200','630'])
 assert.equal((html.match(/property="og:title"/g)||[]).length,1)
 // A new reward is a new picture address, so apps fetch it again.
 const again=tags(await (await front.fetch(new Request(origin+'/task/'+id),jobEnv({...job,reward:2000}))).text())
 assert.notEqual(again['og:image'],t['og:image']);assert.match(again['og:description'],/^2,000 sats · /)
 // The picture loads while paid work is closed, as preview apps are never signed in.
 const img=await front.fetch(new Request(t['og:image']),{BRAIN:{fetch:r=>new Response(new URL(r.url).pathname,{headers:{'content-type':'image/png'}})}})
 assert.equal(img.status,200);assert.equal(await img.text(),'/api/market/'+id+'/preview')
 // Long details are cut at a word.
 const long=tags(await (await front.fetch(new Request(origin+'/task/'+id),jobEnv({...job,poster:undefined,details:'palabra '.repeat(60)}))).text())['og:description']
 assert.match(long,/^1,872 sats · (palabra ){20,}palabra…$/);assert.ok(long.length<=200)
})

test('drafts, removed or finished jobs, and errors, keep the job board’s own preview',async()=>{
 for(const task of [null,{...job,state:'draft'},{...job,state:'removed',removed:true},{...job,state:'completed'}]){
  const r=await front.fetch(new Request(origin+'/task/'+id),jobEnv(task)),t=tags(await r.text())
  assert.equal(r.status,200);assert.equal(t['og:title'],'OpenWork · Freedom to earn.');assert.equal(t['og:url'],origin+'/')
 }
 const broken=await front.fetch(new Request(origin+'/task/'+id),{BRAIN:{fetch:async r=>{if(new URL(r.url).pathname.startsWith('/api/'))throw Error('down');return env.BRAIN.fetch(r)}}})
 assert.equal(broken.status,200);assert.equal(tags(await broken.text())['og:title'],'OpenWork · Freedom to earn.')
 // HEAD never asks for the job.
 const seen=[];assert.equal((await front.fetch(new Request(origin+'/task/'+id,{method:'HEAD'}),jobEnv(job,seen))).status,200);assert.deepEqual(seen,['/market'])
})

// Decodes the PNG this repo writes: 8-bit RGB, one IDAT, filter 0 on every row.
function pixels(png){
 assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10])
 const b=Buffer.from(png);let at=8,w,h,idat
 while(at<b.length){const n=b.readUInt32BE(at),type=b.toString('latin1',at+4,at+8),body=b.subarray(at+8,at+8+n)
  assert.equal(b.readUInt32BE(at+8+n),zlib.crc32(b.subarray(at+4,at+8+n)),type+' CRC')
  if(type==='IHDR'){w=body.readUInt32BE(0);h=body.readUInt32BE(4);assert.deepEqual([...body.subarray(8)],[8,2,0,0,0])}
  if(type==='IDAT')idat=body
  at+=12+n}
 const raw=zlib.inflateSync(idat),row=w*3+1
 return {w,h,at:(x,y)=>{assert.equal(raw[y*row],0);return [...raw.subarray(y*row+1+x*3,y*row+4+x*3)]}}
}

test('the picture is a 1200×630 PNG with the title on the card and the reward in a lime pill',async()=>{
 const png=await jobPreview(job),img=pixels(png)
 assert.deepEqual([img.w,img.h],[1200,630]);assert.ok(png.length<120_000)
 assert.deepEqual(img.at(5,5),[0x19,0x3d,0x31]);assert.deepEqual(img.at(600,140),[0xff,0xfe,0xf9])
 // Dark ink on the card where the title is, and the lime pill under it.
 let ink=0,lime=0
 for(let y=124;y<590;y++)for(let x=96;x<1104;x+=2){const [r,g,b]=img.at(x,y);if(r<0x40&&g<0x50&&b<0x40)ink++;if(r===0xe1&&g===0xfa&&b===0x80)lime++}
 assert.ok(ink>3000,'title drawn');assert.ok(lime>15000,'reward pill drawn')
 // Different jobs, different pictures; the same job, the same picture.
 assert.notDeepEqual(await jobPreview({...job,reward:9}),png);assert.deepEqual(await jobPreview(job),png)
 // Text the font cannot draw is left out, not drawn as boxes, and nothing breaks on odd input.
 assert.equal(drawable('📸 Foto  del\tmenú ✓ — Ăbc'),'Foto del menú — Abc')
 for(const odd of [{title:'',reward:0},{title:'🎥🎥🎥',reward:4000},{title:'x'.repeat(500),reward:1,poster:{city:'los-teques'}},{reward:'12'}])pixels(await jobPreview(odd))
 assert.deepEqual([sats(1),sats(1872),sats(4000000)],['1 sat','1,872 sats','4,000,000 sats'])
 // Wrapping keeps to the line count, ends a cut title with “…”, and splits a word too long for a line.
 const w=wrap(fonts.title,'uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete',500,2)
 assert.equal(w.lines.length,2);assert.equal(w.fits,false);assert.ok(w.lines[1].endsWith('…'))
 assert.ok(wrap(fonts.title,'x'.repeat(80),500,9).lines.length>1)
})

test('the Brain draws the picture only for a published job that has not been removed',async()=>{
 const d=new DatabaseSync(':memory:')
 for(const f of fs.readdirSync(new URL('../migrations',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())d.exec(fs.readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'))
 const db={async batch(q){const out=[];for(const s of q)out.push(await s.run());return out},prepare(sql){const s=d.prepare(sql);const b=(...v)=>({bind:b,first:async k=>{const row=s.get(...v);return k?(row?.[k]??null):row||null},all:async()=>({results:s.all(...v)}),run:async()=>({meta:{changes:s.run(...v).changes}})});return b()}}
 const owner=randomUUID();d.prepare("INSERT INTO workers(id,token_hash,created) VALUES(?,?,0)").run(owner,randomUUID())
 const task=state=>{const t=randomUUID();d.prepare("INSERT INTO market_tasks(id,owner,title,details,reward,state,created,published,request_key,poster) VALUES(?,?,?,?,?,?,0,1,?,?)").run(t,owner,job.title,job.details,job.reward,state,t,JSON.stringify(job.poster));return t}
 const get=t=>worker.fetch(new Request(origin+'/api/market/'+t+'/preview?v=1'),{DB:db})
 const live=task('published'),r=await get(live)
 assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.match(r.headers.get('cache-control'),/public/)
 assert.deepEqual(Buffer.from(await r.arrayBuffer()),Buffer.from(await jobPreview({...job,id:live})))
 const removed=task('published');d.prepare("INSERT INTO market_removals(task,at,admin) VALUES(?,0,?)").run(removed,owner)
 for(const t of [task('draft'),removed,randomUUID()])assert.equal((await get(t)).status,404)
 assert.equal((await worker.fetch(new Request(origin+'/api/market/'+live+'/preview',{method:'POST',headers:{origin}}),{DB:db})).status<300,false)
})
