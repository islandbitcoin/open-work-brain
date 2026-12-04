// Private review integration for the loopback Mobile Safari/Chrome fixture. All funds, accounts and media are synthetic.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {lockedDeposit} from '../../src/market-pay.js'

const route='/#testimonial-reviews',endpoint='/api/impressions/review',media='/api/impressions/video'
const ids=['41000000-0000-4000-8000-000000000001','41000000-0000-4000-8000-000000000002']
const unit=1925
const bytes=await fs.readFile(new URL('../fixtures/first-impression.mp4',import.meta.url))
const publicClip=id=>media+'?id='+encodeURIComponent(id)

export async function seedTestimonialReview(env,d,mint,options){
 const fund=()=>lockedDeposit(env,'leo-impressions-v1',5*unit,{...options,create:true,unitSats:unit})
 d.prepare('INSERT INTO impression_price VALUES(1,?,1)').run(unit)
 const {invoice}=await fund(),quote=[...mint.quotes.values()].find(q=>q.request===invoice)
 assert(quote);quote.state='PAID';assert.equal((await fund()).status,'funded')
 const objects=new Map()
 for(const [i,id] of ids.entries()){
  const who='local-testimonial-'+i
  d.prepare('INSERT INTO workers(id,token_hash,created) VALUES(?,?,1)').run(who,who)
  d.prepare("INSERT INTO impression_answers(id,worker,answer,at) VALUES(?,?,'video:v1',?)").run(id,who,Date.now()+i)
  if(i===0)d.prepare('INSERT INTO worker_profiles(worker,handle,show_name,updated) VALUES(?,?,1,1)').run(who,'Mar_Azul')
  objects.set(id,bytes)
 }
 const captionsKey=id=>'testimonial-captions/v1/'+id+'.json'
 const spoken={version:1,language:'es',cues:[{start:0,end:0.95,text:'Gracias por escuchar.'}]}
 objects.set(captionsKey(ids[0]),Buffer.from(JSON.stringify(spoken)))
 objects.set(captionsKey(ids[1]),Buffer.from(JSON.stringify({version:1,language:'und',cues:[]})))
 env.IMPRESSION_VIDEOS={
  async head(key){const b=objects.get(key);return b?{size:b.length,httpMetadata:{contentType:'video/mp4'}}:null},
  async get(key,{range}={}){
   const b=objects.get(key)
   if(!b)return null
   return range?{body:b.subarray(range.offset,range.offset+range.length)}:{size:b.length,json:async()=>JSON.parse(b.toString())}
  },
  async delete(key){assert(key.startsWith('testimonial-captions/v1/'),'decline only removes captions');objects.delete(key)}
 }
}

export async function checkOtherTestimonialRole(ctx,page,origin){
 assert.equal(await page.locator('.profile-links a[href="/#testimonial-reviews"]').count(),0)
 const r=await ctx.request.get(origin+endpoint)
 assert.equal(r.status(),403);assert.equal('queue' in await r.json(),false)
 const history=await ctx.request.get(origin+'/api/impressions/approved');assert.equal(history.status(),403);assert.equal('approved' in await history.json(),false)
 assert.equal((await ctx.request.get(origin+publicClip(ids[0]),{headers:{range:'bytes=0-31'}})).status(),404)
}

async function checkCaptions(video){
 const track=video.locator('track[kind=captions][default]')
 assert.equal(await track.getAttribute('srclang'),'es')
 await video.evaluate(v=>{v.pause();v.currentTime=0.4})
 await track.evaluate(t=>new Promise((resolve,reject)=>{
  const deadline=performance.now()+4500
  function check(){
   if(t.track.activeCues?.length===1)return resolve()
   if(performance.now()>deadline)return reject(Error('No active cue at 0.4 s, mode='+t.track.mode+' readyState='+t.readyState))
   setTimeout(check,30)
  }
  check()
 }))
 const info=await track.evaluate(t=>{
  const tr=t.track,c=tr.activeCues[0],on=tr.mode
  tr.mode='disabled';const off=tr.mode
  tr.mode='showing'
  return {on,off,text:c.text,startMs:Math.round(c.startTime*1000),endMs:Math.round(c.endTime*1000)}
 })
 assert.deepEqual(info,{on:'showing',off:'disabled',text:'Gracias por escuchar.',startMs:0,endMs:950})
}

export async function testTestimonialReview({browser,engine,device,locale,origin,d,sign}){
 const ctx=await browser.newContext({...device,locale,ignoreHTTPSErrors:true,reducedMotion:'reduce',serviceWorkers:'block'})
 let signatures=0
 const errors=[]
 try{
  await ctx.exposeBinding('fixtureSign',(_source,event)=>{signatures++;return sign(event)})
  await ctx.addInitScript(()=>{window.nostr={signEvent:e=>window.fixtureSign(e)}})
  await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();errors.push('Unexpected external request');return r.abort()})
  const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message))
  const gate=p.waitForResponse(r=>new URL(r.url()).pathname===endpoint)
  await p.goto(origin+route);assert.equal((await gate).status(),401)
  assert.equal(await p.locator('main video').count(),0)
  assert.equal((await ctx.request.get(origin+publicClip(ids[0]),{headers:{range:'bytes=0-1'}})).status(),404)
  const afterSign=p.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.status()===200)
  await p.locator('main a[href*="from=testimonial-reviews"]').click();await afterSign;await p.waitForURL('**/#testimonial-reviews')
  const rows=p.locator('main .tr-item'),video=rows.first().locator('video');await video.waitFor()
  assert.equal(await rows.count(),2)
  assert.equal(await video.getAttribute('src'),publicClip(ids[0]))
  assert(await video.evaluate(v=>v.playsInline&&v.controls),'reviewer has native inline player controls')
  const events=p.waitForResponse(r=>new URL(r.url()).pathname===media&&[200,206].includes(r.status()))
  // Start native playback with a browser user gesture. Wait for actual frame decoding and clock advance.
  await video.evaluate(v=>v.play())
  await events
  await p.waitForFunction(()=>{const v=document.querySelector('main video');if(v?.error)throw Error(v.error.message);return v?.currentTime>0.05&&v.videoWidth>0&&v.videoHeight>0})
  const decoded=await video.evaluate(v=>({width:v.videoWidth,height:v.videoHeight,duration:v.duration,currentTime:v.currentTime}))
  assert.deepEqual([decoded.width,decoded.height,decoded.duration],[48,48,1])
  await checkCaptions(video)
 assert.match(await rows.nth(1).innerText(),/No speech was detected|No se detectaron voces/)
 assert.equal(await rows.nth(1).locator('track').count(),0)
 const playback=await ctx.request.get(origin+publicClip(ids[0]),{headers:{range:'bytes=8-31'}})
  assert.equal(playback.status(),206)
  assert.equal(playback.headers()['content-type'],'video/mp4');assert.match(playback.headers()['cache-control'],/private.*no-store/)
  assert.equal(playback.headers()['content-range'],`bytes 8-31/${bytes.length}`);assert.deepEqual(await playback.body(),bytes.subarray(8,32))
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'testimonial page overflows the viewport')
  async function shot(label){
   if(process.env.MAP_SHOTS){await fs.mkdir(process.env.MAP_SHOTS,{recursive:true});await p.screenshot({path:path.join(process.env.MAP_SHOTS,engine+'-leo-testimonials-'+label+'.png'),scale:'css',animations:'disabled'})}
  }
  await p.evaluate(()=>window.scrollTo(0,0));await shot('queue')
  const post=()=>p.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST')
  const ledger=id=>d.prepare("SELECT amount,state,worker FROM submissions WHERE id=? AND mission='leo:impressions'").all('impression:'+id).map(x=>({...x}))
  const balance=worker=>d.prepare('SELECT sats FROM wallet_available WHERE worker=?').get(worker)?.sats??0
  const state=id=>d.prepare('SELECT state FROM impression_answers WHERE id=?').get(id).state
  const [approved,declined]=ids,first='local-testimonial-0',second='local-testimonial-1'
  const before=balance(first),otherBefore=balance(second),credit=[{amount:unit,state:'accepted',worker:first}]
  const approveResponse=post();await rows.first().getByRole('button',{name:/Approve and credit|Aprobar y acreditar/i}).click()
  const accepted=await approveResponse;assert.deepEqual(accepted.request().postDataJSON(),{id:approved,state:'accepted'});assert.equal(accepted.status(),200)
  await p.waitForFunction(()=>document.querySelectorAll('main .tr-item').length===1)
  assert.equal(state(approved),'accepted');assert.deepEqual(ledger(approved),credit);assert.equal(balance(first),before+unit)
  const replay=await ctx.request.post(origin+endpoint,{headers:{origin},data:{id:approved,state:'accepted'}})
  assert.equal(replay.status(),200);assert.deepEqual(ledger(approved),credit);assert.equal(balance(first),before+unit)
  const decline=rows.first().getByRole('button',{name:/^Decline$|^Rechazar$/i})
  await decline.click();await rows.first().getByRole('button',{name:/Cancel|Cancelar/i}).click()
  assert.equal(state(declined),'pending');await decline.click()
  const declineResponse=post();await rows.first().getByRole('button',{name:/Confirm decline|Confirmar rechazo/i}).click()
  const rejected=await declineResponse;assert.deepEqual(rejected.request().postDataJSON(),{id:declined,state:'declined'});assert.equal(rejected.status(),200)
  await p.locator('main .tr-empty').waitFor()
  assert.equal(state(declined),'declined');assert.equal(balance(second),otherBefore);assert.deepEqual(ledger(declined),[])
  await shot('completed')
  // Once both decisions have been recorded, browse history using the real reviewer cookie.
  // A history view or video replay must never enqueue another financial write.
  const mutations=[]
  const watch=req=>{if(!['GET','HEAD'].includes(req.method()))mutations.push(req.method()+' '+new URL(req.url()).pathname)}
  p.on('request',watch)
  const approvedTab=p.locator('#tr-tab-approved')
  await approvedTab.click()
  const clip=p.locator('main video');await clip.waitFor()
  assert.equal(await clip.count(),1,'only the approved video is replayable in history')
  assert.equal(await clip.getAttribute('src'),publicClip(approved))
  assert.match(await p.locator('main').innerText(),/Mar_Azul/)
  assert.match(await p.locator('main').innerText(),/1[.,\s]?925\s+sats/i)
  assert.equal(await p.getByRole('button',{name:/Approve and credit|Aprobar y acreditar|^Decline$|^Rechazar$/i}).count(),0)
  await clip.evaluate(v=>v.play())
  await p.waitForFunction(()=>{const v=document.querySelector('main video');return v&&v.currentTime>0.05&&v.videoWidth>0})
  await checkCaptions(clip)
 const rerange=await ctx.request.get(origin+publicClip(approved),{headers:{range:'bytes=8-31'}})
  assert.equal(rerange.status(),206);assert.deepEqual(await rerange.body(),bytes.subarray(8,32))
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await shot('approved')
  p.off('request',watch);assert.deepEqual(mutations,[])
  assert.deepEqual(ledger(approved),credit);assert.equal(balance(first),before+unit)
  assert.deepEqual(ledger(declined),[]);assert.equal(balance(second),otherBefore)

  await p.locator('main a[href="/league#you"]').click()
  await p.locator('.profile-links a[href="/#testimonial-reviews"]').click();await p.locator('main .tr-empty').waitFor()
  assert.equal(signatures,1);assert.deepEqual(errors,[])
  console.log(engine,'testimonial review PASS: active Spanish WebVTT at 0.4 s in pending and approved, switchable native CC',JSON.stringify({device:device.defaultBrowserType==='webkit'?'iPhone 13':'Pixel 7',locale,decoded,range:playback.status(),rewardSats:unit,creditsAfterReplay:ledger(approved).length,declineCredits:ledger(declined).length,signatures}))
 }finally{await ctx.close()}
}
