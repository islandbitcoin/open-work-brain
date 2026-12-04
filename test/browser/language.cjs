// Read-only on production. In fixture mode, every API response is local.
const {chromium,webkit}=require(process.env.PLAYWRIGHT_CORE||'playwright-core')
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path')
const live=process.argv.includes('--live'),pub=path.resolve(__dirname,'../../public')
const es='Coloca un afiche por la libertad de los presos políticos',en='Put up a poster calling for the release of political prisoners'
;(async()=>{
 const fixture={state:'published',title:es,city:'venezuela',count:250,approved:0,fundedCount:50,unitSats:1900,areas:[],participantCount:180};
 let campaign;
 const server=live?null:http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost'),f=path.resolve(pub,'.'+(['/','/join/venezuela'].includes(url.pathname)||/^\/task\/[0-9a-f-]{36}$/.test(url.pathname)?'/market.html':url.pathname))
  if(url.pathname.startsWith('/api/')){res.setHeader('content-type','application/json');return res.end(JSON.stringify(url.pathname==='/api/caracas'?campaign:{tasks:[],paidOpen:true}))}
  if(!f.startsWith(pub+'/')||!fs.existsSync(f)){res.statusCode=404;return res.end()}
  res.setHeader('content-type',({'.js':'application/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.jpg':'image/jpeg'})[path.extname(f)]||'application/octet-stream');fs.createReadStream(f).pipe(res)
 })
 if(server)await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 const base=live?'https://brain.openwork.works':'http://127.0.0.1:'+server.address().port
 try{for(const [name,engine] of Object.entries({chromium,webkit})){
  campaign={...fixture,placementsRemaining:50};
  const browser=await engine.launch({executablePath:process.env[name.toUpperCase()+'_BIN']})
  try{
   const p=await browser.newPage({locale:'es-VE',isMobile:true,viewport:{width:375,height:700}}),writes=[],errors=[]
   p.on('pageerror',e=>errors.push(e.message));await p.route('**/api/**',r=>{if(r.request().method()!=='GET'){writes.push(r.request().method());return r.abort()}return r.continue()})
   await p.goto(base+'/join/venezuela');await p.getByRole('heading',{name:es,exact:true}).waitFor()
   assert.equal(new URL(p.url()).pathname+new URL(p.url()).hash,'/#caracas-posters')
   // A shared job link (/task/<id>) opens that job on the board.
   if(!live){const job='5f1c2d3e-0000-4000-8000-0000000000aa';await p.goto(base+'/task/'+job);await p.waitForFunction(j=>location.hash==='#task/'+j,job);assert.equal(new URL(p.url()).pathname,'/');await p.goto(base+'/join/venezuela');await p.getByRole('heading',{name:es,exact:true}).waitFor()}
   assert.equal(await p.locator('a[href="#caracas-demo"]').count(),0);assert.equal(await p.getByRole('link',{name:'Descargar ejemplo (opcional)'}).getAttribute('href'),'/afiche-libertad.jpg');
   await p.getByText(/^Afiches financiados: \d+\. Aprobados: \d+\.$/).waitFor()
   if(!live)await p.getByText('Quedan 50 afiches financiados',{exact:true}).waitFor()
   await p.getByText('Compartir invitación',{exact:true}).click()
   await p.getByRole('button',{name:'Switch to English'}).click()
   await p.getByRole('heading',{name:en,exact:true}).waitFor()
   await p.getByText(/^Funded posters: \d+\. Approved: \d+\.$/).waitFor()
   if(!live)await p.getByText('50 funded posters left',{exact:true}).waitFor()
   assert.equal(await p.getByText('Download QR code').isVisible(),true)
   await p.reload();await p.getByRole('heading',{name:en,exact:true}).waitFor()
   await p.getByText('← Jobs',{exact:true}).click()
   await p.getByRole('heading',{name:en,exact:true}).waitFor()
   await p.getByRole('button',{name:'Add',exact:true}).click()
   await p.getByRole('menuitem',{name:'Add a Task',exact:true}).click()
   await p.getByRole('link',{name:/Create your own/}).click()
   await p.getByLabel('Task title',{exact:true}).fill('Keep my draft intact')
   await p.getByRole('button',{name:'Cambiar a español'}).click()
   assert.equal(await p.getByLabel('Título de la tarea',{exact:true}).inputValue(),'Keep my draft intact')
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
   if(!live){
    // Many people have joined. Only the last funded poster determines whether another can join.
    const accept=p.getByRole('button',{name:'Aceptar trabajo',exact:true}),camera=p.getByRole('button',{name:'Abrir cámara',exact:true});
    campaign.placementsRemaining=1;
    await p.goto(base+'/#home');await p.getByText('Queda 1 afiche financiado',{exact:true}).waitFor();
    await p.goto(base+'/join/venezuela');await accept.waitFor();
    await p.getByText('Puedes aceptar el trabajo mientras queden afiches financiados. Aceptarlo no reserva un afiche.').waitFor();
    await p.getByRole('button',{name:'Switch to English'}).click();
    await p.getByText('1 funded poster left',{exact:true}).waitFor();
    await p.getByText('You can join while funded posters remain. Joining does not reserve a poster.').waitFor();
    campaign.placementsRemaining=0;
    await p.reload();await p.getByText('No funded posters left',{exact:true}).waitFor();
    assert.equal(await p.getByRole('button',{name:'Accept job',exact:true}).count(),0);
    await p.goto(base+'/#home');await p.getByRole('heading',{name:'Task 2 · Record a video testimonial'}).waitFor();
    assert.equal(await p.getByRole('heading',{name:en,exact:true}).count(),0);
    campaign.claimed=true;campaign.myPlacementsUsed=4;
    await p.goto(base+'/join/venezuela');await p.getByText('You’ve submitted 4 of the 5 posters allowed per person.').waitFor();
    assert.equal(await p.getByRole('button',{name:'Open camera'}).count(),0);
    await p.getByRole('button',{name:'Cambiar a español'}).click();await p.getByText('No quedan afiches financiados',{exact:true}).waitFor();
    campaign.placementsRemaining=1;
    await p.reload();await camera.waitFor();await p.getByText('Has enviado 4 de los 5 afiches permitidos por persona.').waitFor();
    campaign.myPlacementsUsed=5;
    await p.reload();await p.getByText('Has enviado 5 de los 5 afiches permitidos por persona.').waitFor();
    assert.equal(await camera.count(),0);assert.equal(await accept.count(),0);
    assert.doesNotMatch(await p.locator('main').innerText(),/cupos disponibles|cupo está reservado/);
   }
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
   console.log(name+': bilingual job card, invitation, title and funding, saved language, share panel and draft verified.'+(!live?' Also verified joining, camera access and progress at campaign and personal limits.':''))
  }finally{await browser.close()}
 }}finally{if(server){server.closeAllConnections();server.close()}}
})().catch(e=>{console.error(e.message);process.exitCode=1})
