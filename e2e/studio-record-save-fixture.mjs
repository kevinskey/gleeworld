// Run with Vite serving the checkout on port 4199. The loopback HTTP proxy
// receives actual browser request bytes (WebKit does not expose Blob uploads
// through Playwright's route.postDataBuffer). No live provider is accessed.
import assert from 'node:assert/strict';
import http from 'node:http';
import { webkit, devices } from '@playwright/test';

const provider='http://127.0.0.1:4201',parent='http://127.0.0.1:4200';
const browser=await webkit.launch({headless:true});
try {
 for(const [name,profile] of [['iPhone',devices['iPhone 15']],['iPad',devices['iPad Pro 11']],['Mac',devices['Desktop Safari']]]) {
  assert.ok(profile,name+' profile');
  const context=await browser.newContext({...profile,serviceWorkers:'block'});
  const objects=new Map(),rows=new Map(),unexpected=[];
  const reply=(res,data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))};
  const read=async req=>{const chunks=[];for await(const part of req)chunks.push(part);return Buffer.concat(chunks)};
  const server=http.createServer(async(req,res)=>{
   try{
    const url=new URL(req.url,provider),method=req.method;
    if(!url.pathname.startsWith('/fixture-api/')){
     // Only static modules from our local Vite server; never a live origin.
     if(method!=='GET'&&method!=='HEAD')throw Error('Unexpected Vite method '+method);
     const proxy=http.request({host:'127.0.0.1',port:4199,path:req.url,method,headers:{...req.headers,host:'127.0.0.1:4199'}},upstream=>{
      res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);
     });
     proxy.on('error',e=>{unexpected.push(e.message);res.destroy(e)});req.pipe(proxy);return;
    }
    if(url.pathname==='/fixture-api/rest/v1/gw_studio_sessions'){
      if(method==='POST'){const row=JSON.parse(await read(req));rows.set(row.id,row);return reply(res,{},201)}
      const id=url.searchParams.get('id')?.replace(/^eq\./,'');
      if(method==='PATCH'){const row=rows.get(id);assert.ok(row);Object.assign(row,JSON.parse(await read(req)));return reply(res,{})}
      if(method==='GET'){const row=rows.get(id);return reply(res,row?[{storage_prefix:row.storage_prefix}]:[])}
    }
    const match=url.pathname.match(/^\/fixture-api\/storage\/v1\/object\/(?:authenticated\/)?studio\/(.+)$/);
    if(match){
      const key=decodeURIComponent(match[1]);assert.match(key,/^10e3979f-ecdd-4d49-bb93-de8d4a148b27\/sessions\//);
      if(method==='POST'||method==='PUT'){
        const body=await read(req),type=req.headers['content-type']||'';
        let bytes=body;
        if(type.startsWith('multipart/form-data')) {
          const form=await new Response(body,{headers:{'content-type':type}}).formData();
          const file=[...form.values()].find(x=>typeof x!=='string');
          assert.ok(file,'Expected multipart file');bytes=Buffer.from(await file.arrayBuffer());
        }
        assert.ok(bytes.length,'Actual HTTP upload must have bytes');objects.set(key,bytes);return reply(res,{Key:'studio/'+key});
      }
      if(method==='GET'){const bytes=objects.get(key);assert.ok(bytes);res.writeHead(200,{'Content-Type':key.endsWith('.wav')?'audio/wav':'application/json'});res.end(bytes);return}
    }
    throw Error('Unhandled fixture request '+method+' '+url.pathname);
   }catch(e){unexpected.push(String(e));if(!res.headersSent)reply(res,{error:String(e)},500);else res.destroy()}
  });
  try {
   await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(4201,'127.0.0.1',resolve)});
   // Leave provider requests entirely unintercepted so WebKit sends binary
   // Blob bodies on the wire. All non-fixture network requests are blocked.
   await context.route(url=>url.origin!==provider&&url.origin!==parent,route=>{unexpected.push(new URL(route.request().url()).origin);return route.abort()});
   await context.route(url=>url.origin===parent,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><iframe title="Studio" name="dahomey-glee-tools-v1" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" referrerpolicy="no-referrer" allow="microphone '+provider+'; autoplay '+provider+'" src="'+provider+'/e2e/fixtures/studio-capture.html" style="width:100%;height:600px"></iframe>'}));
   const page=await context.newPage();
   await page.goto(parent);
   const frame=page.frameLocator('iframe');
   await frame.locator('#run').click({timeout:30000});
   await frame.locator('#result').filter({hasText:/^\{/}).waitFor({timeout:30000});
   const data=JSON.parse(await frame.locator('#result').innerText());
   assert.equal(data.ok,true,JSON.stringify({name,data,unexpected}));
   const row=rows.get(data.sessionId);assert.equal(row.title,'Saved embedded take');assert.equal(row.asset_count,1);
   const prefix=row.storage_prefix,recording=objects.get(prefix+'/audio/'+data.assetId+'.wav');
   assert.equal(recording.length,data.bytes);assert.equal(recording.subarray(0,4).toString(),'RIFF');
   const manifest=JSON.parse(objects.get(prefix+'/manifest.json').toString());
   assert.equal(manifest.assets[0].id,data.assetId);assert.equal(manifest.tracks[0].clips[0].asset_id,data.assetId);
   assert.deepEqual(unexpected,[]);
   console.log('PASS',name,'embedded WebKit PCM recording, nonzero WAV, stopped mic, upload, save, reopen', data.duration.toFixed(2)+'s');
  } finally {await context.close();if(server.listening){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}}
 }
} finally {await browser.close()}
