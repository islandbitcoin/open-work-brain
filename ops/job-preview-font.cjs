// Builds src/job-preview-font.js: the letters, logo and icons that src/job-preview.js draws a job's link preview with.
// A Worker has no fonts or canvas, so Chromium renders each glyph of Geist (SIL OFL 1.1, public/about/media/Geist-OFL.txt)
// once, here, as an anti-aliased alpha mask with its advance width and kerning pairs.
// Run: PLAYWRIGHT_CORE=<path to playwright-core> CHROMIUM_BIN=<chromium> node ops/job-preview-font.cjs
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core')
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib')
const root=path.resolve(__dirname,'..')
const CHARS=[...Array(95)].map((_,i)=>String.fromCharCode(32+i)).join('')+'¡¿ÁÉÍÓÚÜÑáéíóúüñÀÈÌÒÙàèìòùÂÊÎÔÛâêîôûÄËÏÖäëïöçÇãõÃÕ’‘“”–—…·•€£°ºª×«»'
const FONTS={
 title:{weight:720,size:64,chars:CHARS,kern:true},
 titleSmall:{weight:720,size:52,chars:CHARS,kern:true},
 reward:{weight:800,size:84,chars:'0123456789, sat',kern:true},
 meta:{weight:560,size:30,chars:CHARS,kern:true}}
const LOGO='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="52" height="52"><rect width="36" height="36" rx="10" fill="#e1fa80"/><g stroke="#193d31" stroke-linecap="square" stroke-width="3" fill="none"><path d="M18 8v20M8 18h20M11 11l14 14m0-14L11 25"/></g></svg>'
const ICONS={
 bolt:{size:62,svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="62" height="62"><path d="M14.5 1 4 13.8h7.2L9.6 23 20 9.9h-7.1z" fill="#000"/></svg>'},
 pin:{size:30,svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="30" height="30"><path fill-rule="evenodd" d="M12 23s-8-8.3-8-13.5a8 8 0 0 1 16 0C20 14.7 12 23 12 23zm0-16.5a3 3 0 1 0 0 6 3 3 0 1 0 0-6z" fill="#000"/></svg>'}}

;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined})
 const page=await browser.newPage()
 await page.setContent('<!doctype html><meta charset="utf-8"><body>')
 const font=fs.readFileSync(path.join(root,'public/about/media/geist.woff2')).toString('base64')
 const out=await page.evaluate(async({font,FONTS,LOGO,ICONS})=>{
  const face=new FontFace('Geist',`url(data:font/woff2;base64,${font})`,{weight:'100 900'});await face.load();document.fonts.add(face)
  const crop=(ctx,w,h,channels)=>{
   const d=ctx.getImageData(0,0,w,h).data;let x0=w,y0=h,x1=-1,y1=-1
   for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(d[(y*w+x)*4+3]){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}
   if(x1<0)return {x0:0,y0:0,w:0,h:0,bytes:[]}
   const bytes=[];for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const i=(y*w+x)*4;if(channels===4)bytes.push(d[i],d[i+1],d[i+2],d[i+3]);else bytes.push(d[i+3])}
   return {x0,y0,w:x1-x0+1,h:y1-y0+1,bytes}
  }
  const fonts={}
  for(const [name,f] of Object.entries(FONTS)){
   const W=f.size*3,H=f.size*2,ox=f.size,base=Math.round(f.size*1.4),c=new OffscreenCanvas(W,H),ctx=c.getContext('2d',{willReadFrequently:true})
   ctx.font=`${f.weight} ${f.size}px Geist`;ctx.fontKerning='normal';ctx.textBaseline='alphabetic'
   const glyphs={},m=ctx.measureText('H')
   for(const ch of f.chars){ctx.clearRect(0,0,W,H);ctx.fillStyle='#000';ctx.fillText(ch,ox,base);const g=crop(ctx,W,H,1)
    glyphs[ch]={advance:Math.round(ctx.measureText(ch).width*100)/100,x0:g.x0-ox,y0:g.y0-base,w:g.w,h:g.h,bytes:g.bytes}}
   const kern={}
   if(f.kern)for(const a of f.chars)for(const b of f.chars){const k=ctx.measureText(a+b).width-ctx.measureText(a).width-ctx.measureText(b).width;if(Math.abs(k)>=1)kern[a+b]=Math.round(k*10)/10}
   fonts[name]={size:f.size,cap:Math.round(m.actualBoundingBoxAscent),glyphs,kern}
  }
  const raster=async(svg,w,h,channels,text)=>{
   const img=new Image();img.src='data:image/svg+xml;base64,'+btoa(svg);await img.decode()
   const c=new OffscreenCanvas(w,h),ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0)
   if(text){ctx.font=text.font;ctx.fillStyle=text.color;ctx.textBaseline='middle';ctx.fillText(text.value,text.x,h/2+1)}
   return crop(ctx,w,h,channels)}
  const images={brand:await raster(LOGO,280,52,4,{font:'760 36px Geist',color:'#fff',value:'OpenWork',x:66})}
  for(const [name,i] of Object.entries(ICONS))images[name]=await raster(i.svg,i.size,i.size,1)
  return {fonts,images}
 },{font,FONTS,LOGO,ICONS})
 await browser.close()
 // One byte array holds every bitmap; each glyph or image keeps its offset into it.
 const chunks=[];let at=0
 const take=bytes=>{const o=at;chunks.push(Buffer.from(bytes));at+=bytes.length;return o}
 const fonts={}
 for(const [name,f] of Object.entries(out.fonts)){const glyphs={}
  for(const [ch,g] of Object.entries(f.glyphs))glyphs[ch]=[g.advance,g.x0,g.y0,g.w,g.h,take(g.bytes)]
  fonts[name]={size:f.size,cap:f.cap,glyphs,kern:f.kern}}
 const images={};for(const [name,i] of Object.entries(out.images))images[name]={w:i.w,h:i.h,channels:i.bytes.length/(i.w*i.h),offset:take(i.bytes)}
 const data=zlib.deflateSync(Buffer.concat(chunks),{level:9}).toString('base64')
 const file=path.join(root,'src/job-preview-font.js')
 fs.writeFileSync(file,'// Generated by ops/job-preview-font.cjs from Geist (SIL Open Font License 1.1, public/about/media/Geist-OFL.txt). Do not edit.\n'+
  '// glyphs: character → [advance, x offset, y offset from the baseline, width, height, offset into data]\n'+
  'export const fonts='+JSON.stringify(fonts)+'\nexport const images='+JSON.stringify(images)+'\nexport const data='+JSON.stringify(data)+'\n')
 console.log('wrote',path.relative(root,file),Math.round(fs.statSync(file).size/1024)+' KB,',at,'bitmap bytes')
})().catch(e=>{console.error(e);process.exit(1)})
