// Local synthetic queue only. The phone-to-Worker flow is covered by the separate integration test.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path')
const pw=require(process.env.PLAYWRIGHT_CORE||'playwright-core'),base='http://127.0.0.1',assets=path.join(__dirname,'../../public')
async function run(name){
 const browser=await pw[name].launch(name==='chromium'?{channel:'chrome'}:{executablePath:process.env.WEBKIT_BIN})
 const ctx=await browser.newContext({viewport:{width:320,height:690},locale:'es-VE',serviceWorkers:'block'})
 try{
  const page=await ctx.newPage(),errors=[],decisions=[]
  const first={id:'one',captions:{state:'pending'},answer:'video:v1',at:Date.now(),canReview:true},own={...first,id:'two',captions:{state:'no-speech'},canReview:false}
  let pending=[first,own],readStatus=503,behavior='uncertain',release
  let approved=[],historyReads=0,historyStatus=200,holdHistory=false,releaseHistory
  const named={id:'credited',submittedAt:first.at-2000,creditedAt:first.at,workerHandle:'Pending',workerAlias:'ABCDEF01',creditedSats:2100}
  const anonymous={...named,id:'anonymous',workerHandle:null,workerAlias:'ABCDEF02',creditedSats:1750}
  const unmatched={id:'unmatched',submittedAt:first.at,creditedAt:null,workerHandle:null,workerAlias:null,creditedSats:null}
  const snapshot=()=>({reviewer:true,reward:1900,queue:pending})
  await ctx.route('**/*',async r=>{
   const {protocol,origin,pathname:p}=new URL(r.request().url())
   if(protocol==='blob:'&&origin===base)return r.continue()
   if(origin!==base)return r.abort()
   if(p==='/api/nostr/status')return r.fulfill({json:{signedIn:true,campaignMap:true,testimonialReview:true}})
   if(p==='/api/impressions/approved'){
    assert.equal(r.request().method(),'GET');historyReads++
    if(holdHistory)await new Promise(done=>releaseHistory=done)
    return r.fulfill({status:historyStatus,json:historyStatus===200?{approved}:{error:'Unavailable'}})
   }
   if(p==='/api/impressions/review'){
    if(r.request().method()==='GET')return r.fulfill({status:readStatus,json:readStatus===200?snapshot():{error:'Unavailable'}})
    decisions.push(r.request().postDataJSON())
    if(behavior==='uncertain')return r.abort('failed')
    if(behavior==='stale'){pending=pending.filter(x=>x.id!==first.id);return r.fulfill({status:409,json:{error:'Already reviewed.'}})}
    if(behavior==='approve'){await new Promise(r=>release=r);pending=[];return r.fulfill({json:snapshot()})}
   }
   if(p.startsWith('/api/')){errors.push('Unexpected API '+p);return r.abort()}
   const file=path.join(assets,p==='/'?'market.html':p)
   const mime={html:'text/html',js:'application/javascript',css:'text/css'}[file.split('.').pop()]
   return r.fulfill({body:await fs.readFile(file),contentType:mime})
  })
  page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000)
  await page.goto(base+'/#testimonial-reviews');await page.getByText('No se pudieron cargar los envíos pendientes.').waitFor()
  readStatus=200;await page.getByRole('button',{name:'Volver a intentar'}).click()
  await page.getByRole('heading',{name:'2 envíos por revisar'}).waitFor()
  assert.equal(await page.locator('main video').count(),2);assert.equal(await page.locator('main .tr-reward').innerText(),'1.900 sats al aprobar')
  assert(await page.getByText('No puedes revisar tu propio envío.').isVisible())
  assert(await page.getByText('Los subtítulos aún no están listos.').isVisible());assert(await page.getByText('No se detectaron voces en este video.').isVisible())
  const pendTab=page.getByRole('tab',{name:'Pendientes',exact:true}),histTab=page.getByRole('tab',{name:'Aprobados',exact:true})
  const history=page.locator('#tr-panel-approved'),pendingPanel=page.locator('#tr-panel-pending')
  assert.equal(await pendTab.getAttribute('aria-selected'),'true');assert.equal(historyReads,0);assert(await history.isHidden())
  for(const tab of [pendTab,histTab]){const box=await tab.boundingBox();assert(box.width>=44&&box.height>=44)}
  await pendTab.focus();await page.keyboard.press('ArrowRight');assert(await histTab.evaluate(t=>t===document.activeElement))
  await page.keyboard.press('Enter');await history.locator('.tr-empty').waitFor()
  assert.match(await history.innerText(),/Aún no hay videos aprobados/);assert.equal(await page.locator('main video').count(),0)
  approved=[named,anonymous,unmatched];historyStatus=503
  await history.getByRole('button',{name:'Actualizar'}).click();await history.getByText('No se pudieron cargar los videos aprobados.').waitFor()
  assert.equal(await page.locator('main video').count(),0)
  historyStatus=200;await history.getByRole('button',{name:'Volver a intentar'}).click()
  await history.getByRole('heading',{name:'3 videos aprobados'}).waitFor()
  const historyRows=history.locator('.tr-item'),firstClip=historyRows.first().locator('video')
  assert.deepEqual(await history.locator('.tr-credit-worker').allTextContents(),['Pending','#ABCDEF02'])
  assert.deepEqual(await history.locator('.tr-credit-amount').allTextContents(),['2.100 sats','1.750 sats'])
  assert.equal(await history.getByText('Persona que recibió la recompensa',{exact:true}).count(),2)
  assert.equal(await historyRows.last().locator('video').getAttribute('src'),'/api/impressions/video?id=unmatched')
  assert.equal(await history.locator('video').count(),3);assert(await firstClip.evaluate(v=>v.controls&&v.playsInline&&v.preload==='none'))
  assert.equal(await firstClip.getAttribute('src'),'/api/impressions/video?id=credited')
  // Each video can be saved under its own name and extension, not just "video".
  const save=historyRows.first().getByRole('link',{name:'Descargar vídeo',exact:true})
  assert.equal(await save.getAttribute('href'),'/api/impressions/video?id=credited&download=1');assert.equal(await save.getAttribute('download'),'');assert.equal(await history.getByRole('link',{name:'Descargar vídeo',exact:true}).count(),3)
  assert.equal(await history.locator('.tr-actions,.tr-confirm').count(),0);assert.equal(await history.getByRole('button').count(),1)
  assert(await historyRows.last().getByText('Los datos de la recompensa de este video no están disponibles.').isVisible())
  assert.equal(await historyRows.last().locator('.tr-credit').count(),0)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.locator('#language-switch').click();await page.getByRole('tab',{name:'Approved',exact:true,selected:true}).waitFor()
  assert.equal(await history.getByText('Credited worker',{exact:true}).count(),2)
  assert.deepEqual(await history.locator('.tr-credit-amount').allTextContents(),['2,100 sats','1,750 sats'])
  await page.locator('#language-switch').click();await histTab.waitFor()
  holdHistory=true
  const slowStart=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/impressions/approved')
  await history.getByRole('button',{name:'Actualizar'}).click();await slowStart
  await pendTab.click();await pendingPanel.getByRole('heading',{name:'2 envíos por revisar'}).waitFor()
  const slowFinish=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/impressions/approved')
  holdHistory=false;releaseHistory();await (await slowFinish).finished()
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  assert.equal(await pendTab.getAttribute('aria-selected'),'true');assert(await history.isHidden())
  assert.equal(await history.locator('.tr-item').count(),0);assert.equal(await pendingPanel.locator('.tr-item').count(),2)
  assert.equal(decisions.length,0)
  const b=n=>page.getByRole('button',{name:n,exact:true}),approve=b('Aprobar y acreditar'),decline=b('Rechazar'),confirm=b('Confirmar rechazo')
  for(const control of [approve,decline,b('Actualizar')]){const box=await control.boundingBox();assert(box.width>=44&&box.height>=44)}
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await decline.click();await confirm.waitFor();await b('Cancelar').click();assert.equal(decisions.length,0)
  await approve.click();await page.getByText('No se pudo confirmar tu decisión.',{exact:false}).waitFor();await approve.waitFor();assert.equal(decisions.length,1)
  behavior='stale';await approve.click();await page.getByText('Este envío ya se revisó.').waitFor();await page.getByRole('heading',{name:'1 envío por revisar'}).waitFor()
  assert.equal(await approve.count(),0)
  pending=[first];behavior='approve';await b('Actualizar').click();await approve.click();assert(await approve.isDisabled());assert(await b('Actualizar').isDisabled());assert(await histTab.isDisabled())
  release();await page.getByText('Aprobado. La recompensa ya está en las Ganancias', {exact:false}).waitFor();await page.getByText('No quedan vídeos por revisar.', {exact:false}).waitFor()
  assert.equal(decisions.length,3);assert.deepEqual(decisions.at(-1),{id:'one',state:'accepted'})
  const confirmed=approved;approved=[{...named,id:first.id}];await histTab.click();await history.getByRole('heading',{name:'1 video aprobado'}).waitFor()
  assert.equal(await history.locator('video').getAttribute('src'),'/api/impressions/video?id=one')
  assert.equal(decisions.length,3);approved=confirmed
  historyStatus=403;await history.getByRole('button',{name:'Actualizar'}).click()
  await page.locator('main').getByRole('link',{name:'Iniciar sesión con otra cuenta'}).waitFor();assert.equal(await page.locator('main video, main .tr-credit').count(),0);assert.equal(await page.getByRole('tab').count(),0)
  for(const status of [401,403]){readStatus=status;await page.reload();await page.getByRole('link',{name:status===401?'Iniciar sesión con Nostr':'Iniciar sesión con otra cuenta',exact:true}).last().waitFor();assert.equal(await page.locator('main video,main .tr-item').count(),0);assert.equal(await page.locator('main a[href*="from=testimonial-reviews"]').count(),1)}
  assert.deepEqual(errors,[]);console.log(name+': Spanish 320px queue, self-review blocked, cancelled decline, lost response, conflict, credit confirmation; bilingual read-only approved history, private replay URL, alias, unmatched credit, empty/error/authorization states and tab race passed')
 }finally{await browser.close()}
}
(async()=>{for(const name of ['chromium','webkit'])await run(name)})().catch(e=>{console.error(e);process.exitCode=1})
