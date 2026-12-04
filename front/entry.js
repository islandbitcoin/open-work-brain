const host='brain.openwork.works'
const headers={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-robots-tag':'noindex','content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}
const res=(body,status,type,extra={})=>new Response(body,{status,headers:{...headers,'content-type':type,...extra}})
const valid=(v,key)=>typeof key==='string'&&key.length===64&&v===key
const landingAssets=new Set(['/about','/about/','/about/landing.css','/about/landing.js','/about/media/fieldwork.webp','/about/media/geist.woff2','/about/media/Geist-OFL.txt'])
// The Venezuela invite is the job board under the campaign's own link preview. Apps that show a preview read only the
// page at this path (they never see a #fragment), so its tags replace the board's; public/market.js then opens the campaign.
const invitePreview=`<!-- preview --><meta name="description" content="Haz un afiche, pégalo en una pared que dé a la calle y envía una foto desde OpenWork. Por cada afiche aprobado recibes el equivalente a US$1 en bitcoin por Lightning, hasta US$5 por persona."><meta property="og:site_name" content="OpenWork"><meta property="og:type" content="website"><meta property="og:locale" content="es_VE"><meta property="og:url" content="https://brain.openwork.works/join/venezuela"><meta property="og:title" content="Coloca un afiche por la libertad de los presos políticos"><meta property="og:description" content="Haz un afiche, pégalo en una pared que dé a la calle y envía una foto desde OpenWork. Por cada afiche aprobado recibes el equivalente a US$1 en bitcoin por Lightning, hasta US$5 por persona."><meta property="og:image" content="https://brain.openwork.works/preview-venezuela.jpg?v=1"><meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Un afiche escrito a mano que dice «Libertad para presos políticos», junto al título de la campaña."><meta name="twitter:card" content="summary_large_image"><!-- /preview -->`
async function withPreview(r,tags){
 if(!tags||!r.ok||!(r.headers.get('content-type')||'').startsWith('text/html'))return r
 const page=(await r.text()).replace(/<!-- preview -->[\s\S]*?<!-- \/preview -->/,()=>tags),h=new Headers(r.headers)
 for(const k of ['content-length','content-encoding','etag'])h.delete(k)
 return new Response(page,{status:r.status,headers:h})
}
// A shared job (/task/<id>, from the Share button) is the board under that job's own preview: its title, reward and
// city, with a picture of them drawn by the Brain (src/job-preview.js). public/market.js then opens the job.
const jobPath=/^\/task\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const clip=(s,n)=>{s=String(s??'').replace(/\s+/g,' ').trim();if(s.length<=n)return s;const cut=s.lastIndexOf(' ',n-1);return s.slice(0,cut>n/2?cut:n-1).replace(/[\s,.;:–—-]+$/,'')+'…'}
const sats=n=>Number(n).toLocaleString('en-US')+(Number(n)===1?' sat':' sats')
async function jobPreview(env,origin,id,paid){
 try{
  const r=await env.BRAIN.fetch(new Request(origin+'/api/market/'+id,{headers:{'x-ow-work-enabled':paid?'yes':'no'}}))
  const task=r.ok?(await r.json()).task:null
  // Drafts, removed and finished jobs keep the board's own preview.
  if(!task||task.state!=='published')return null
  const title=clip(task.title,110)||'OpenWork',city=String(task.poster?.city||'').replace(/[-_]+/g,' ').replace(/(^|\s)\p{Ll}/gu,m=>m.toUpperCase()).trim()
  const description=[sats(task.reward),city,clip(task.details,180)].filter(Boolean).join(' · ')
  // The picture's address changes whenever what it shows does, so apps never keep an old one.
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([task.title,task.reward,task.poster?.city||''])))
  const v=[...new Uint8Array(digest).slice(0,6)].map(b=>b.toString(16).padStart(2,'0')).join('')
  return '<!-- preview -->'+[['name','description',description],['property','og:site_name','OpenWork'],['property','og:type','website'],
   ['property','og:url',origin+'/task/'+id],['property','og:title',title],['property','og:description',description],
   ['property','og:image',origin+'/api/market/'+id+'/preview?v='+v],['property','og:image:type','image/png'],['property','og:image:width','1200'],['property','og:image:height','630'],
   ['property','og:image:alt',title+' · '+sats(task.reward)],['name','twitter:card','summary_large_image']].map(([k,n,c])=>`<meta ${k}="${n}" content="${esc(c)}">`).join('')+'<!-- /preview -->'
 }catch{return null}
}
const readInvite=p=>p==='/join/caracas'||p==='/join/caracas/'||p==='/join/venezuela'||p==='/join/venezuela/'
export default {async fetch(request,env) {
 const u=new URL(request.url)
 if(u.hostname!==host)return res('Not found',404,'text/plain')
 if((u.pathname==='/landing'||u.pathname==='/landing/')&&['GET','HEAD'].includes(request.method))u.pathname='/about/'
 if(['/single-player','/single-player/'].includes(u.pathname))return res('',302,'text/plain',{location:'/league'})
 if(u.pathname==='/api/submit'&&request.method==='POST')return res(JSON.stringify({error:'Single-player is paused.'}),410,'application/json')
 if(/^\/replay(?:\/|\.html)?$/.test(u.pathname))return new Response(null,{status:302,headers:{location:'/#home','cache-control':'no-store'}});
 if(u.pathname==='/pilot'&&request.method==='GET')return res('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Open Work Brain pilot</title><h1>Private pilot</h1><p id="info">Opening your invitation…</p><script src="/pilot-entry.js"></script></html>',200,'text/html')
 if(u.pathname==='/pilot-entry.js'&&request.method==='GET')return res(`(async()=>{const info=document.getElementById('info'),token=location.hash.slice(1);try{if(!/^[a-f0-9]{64}$/.test(token)){info.textContent='Scan the private pilot QR again to open the complete invitation.';return}const r=await fetch('/pilot',{method:'POST',headers:{'Content-Type':'text/plain'},body:token,signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error('invite');history.replaceState(null,'','/pilot');location.replace('/')}catch{info.textContent='The invitation could not open. Scan the private pilot QR again or try your browser.'}})()`,200,'text/javascript')
 if(u.pathname==='/pilot'&&request.method==='POST'){
   if(request.headers.get('origin')!==u.origin||(request.headers.has('content-length')&&Number(request.headers.get('content-length'))!==64)||!valid(await request.text(),env.PILOT_TOKEN))return res('Invalid invite',403,'text/plain')
   return res('Ready',200,'text/plain',{'set-cookie':'__Host-ow_pilot='+env.PILOT_TOKEN+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400'})
 }
 const invite=readInvite(u.pathname)&&['GET','HEAD'].includes(request.method),job=['GET','HEAD'].includes(request.method)&&u.pathname.match(jobPath)?.[1]
 if(invite||job)u.pathname='/'
 const pilot=valid((request.headers.get('cookie')||'').match(/(?:^|;\s*)__Host-ow_pilot=([a-f\d]{64})(?:;|$)/)?.[1],env.PILOT_TOKEN)||valid(request.headers.get('x-ow-pilot'),env.PILOT_TOKEN)
 const paid=pilot||env.OPEN_FOR_WORK==='yes',read=['GET','HEAD'].includes(request.method);
 const publicAssets=new Set(['/','/league','/league/','/poster-ui.js','/presentation.js','/job-admin.js','/poster-map.js','/campaign-ui.js','/language.js','/poster-geo.js','/poster-map.css','/vendor/leaflet/map.js','/vendor/leaflet/leaflet.css','/vendor/leaflet/LICENSE.txt','/caracas-roads.json','/caracas-poster.png','/afiche-libertad.jpg','/caracas-brief.mp4','/caracas-brief.jpg','/testimonial-selfie.webp','/venezuela-data.js','/caracas-invite.png','/preview-openwork.jpg','/preview-league.jpg','/preview-venezuela.jpg','/poster-map-sources.txt','/caracas-boundary-data.js','/caracas-boundary-license.txt','/market.js','/market.css','/header.css','/header-menu.js','/planner','/planner/','/planner.css','/planner.js','/account.js','/dashboard','/task-map.css','/task-map.js','/task-bounds.js','/world-outline.js','/venezuela-map.js','/vendor/primal/primal.js','/market-qr.js','/market-qr-LICENSE.txt','/app.js','/invoice.js','/withdraw.js','/vendor/jsqr/jsQR.js','/style.css','/location.js','/venue.js','/quality.js']);
 const privateOps=/^\/api\/(?:review|place-review)(?:\/|$)|^\/api\/wallet\/(?:fund|sync|check)$/.test(u.pathname);
 if(privateOps&&!pilot)return res('Not found',404,'text/plain');
 const browse=(['/api/task-map','/api/caracas/completed-map','/api/caracas/dashboard'].includes(u.pathname)&&request.method==='GET')||read&&(landingAssets.has(u.pathname)||publicAssets.has(u.pathname)||['/api/planner/availability','/api/nostr/status','/api/status','/api/ranks','/api/league','/api/me','/api/admin/jobs','/api/market','/api/caracas','/api/caracas/demo-status','/api/caracas/room'].includes(u.pathname)||/^\/api\/market\/[a-f0-9-]{36}(?:\/(?:media|work|preview|proof\/[a-f0-9-]{36}))?$/.test(u.pathname)||/^\/api\/caracas\/gallery(?:\/[a-f0-9-]{36})?$/.test(u.pathname)||/^\/api\/caracas\/proof\/[a-f0-9-]{36}$/.test(u.pathname));
 if(!paid&&!browse)return res(JSON.stringify({error:'Paid work is not open yet.'}),503,'application/json',{'retry-after':'60'})
 if(u.pathname==='/')u.pathname='/market';else if(['/league','/league/'].includes(u.pathname))u.pathname='/';
 const pass=new Request(u,request);pass.headers.delete('x-ow-pilot');pass.headers.set('x-ow-work-enabled',paid?'yes':'no');pass.headers.set('cookie',(pass.headers.get('cookie')||'').split(';').filter(x=>!x.trim().startsWith('__Host-ow_pilot=')).join(';'))
 const r=await env.BRAIN.fetch(pass)
 if(invite)return withPreview(r,invitePreview)
 if(job&&request.method==='GET')return withPreview(r,await jobPreview(env,u.origin,job,paid))
 return r
}};
