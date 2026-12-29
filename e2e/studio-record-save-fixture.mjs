// Run with Vite serving the checkout on port 4199. Intercept every provider
// request; the storage fixture is ephemeral and contains only our own test tone.
import assert from 'node:assert/strict';
import { webkit, devices } from '@playwright/test';

const provider='http://127.0.0.1:4199',parent='http://127.0.0.1:4200';
const browser=await webkit.launch({headless:true});
try {
 for(const [name,profile] of [['iPhone',devices['iPhone 15']],['iPad',devices['iPad Pro 11']],['Mac',devices['Desktop Safari']]]) {
  assert.ok(profile,name+' profile');
  const context=await browser.newContext({...profile,serviceWorkers:'block'});
  const objects=new Map(),rows=new Map(),unexpected=[];
  const reply=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  try {
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    if(url.origin===parent)return route.fulfill({contentType:'text/html',body:'<!doctype html><iframe title="Studio" name="dahomey-glee-tools-v1" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" referrerpolicy="no-referrer" allow="microphone '+provider+'; autoplay '+provider+'" src="'+provider+'/e2e/fixtures/studio-capture.html" style="width:100%;height:600px"></iframe>'});
    if(url.origin!==provider){unexpected.push(url.origin);return route.abort()}
    if(!url.pathname.startsWith('/fixture-api/'))return route.continue();
    if(url.pathname==='/fixture-api/rest/v1/gw_studio_sessions'){
      if(method==='POST'){const row=req.postDataJSON();rows.set(row.id,row);return reply(route,{},201)}
      const id=url.searchParams.get('id')?.replace(/^eq\./,'');
      if(method==='PATCH'){const row=rows.get(id);assert.ok(row);Object.assign(row,req.postDataJSON());return reply(route,{})}
      if(method==='GET'){const row=rows.get(id);return reply(route,row?[{storage_prefix:row.storage_prefix}]:[])}
    }
    const match=url.pathname.match(/^\/fixture-api\/storage\/v1\/object\/(?:authenticated\/)?studio\/(.+)$/);
    if(match){
      const key=decodeURIComponent(match[1]);assert.match(key,/^10e3979f-ecdd-4d49-bb93-de8d4a148b27\/sessions\//);
      if(method==='POST'||method==='PUT'){
        const body=req.postDataBuffer(),type=req.headers()['content-type']||'';
        let bytes=body;
        if(type.startsWith('multipart/form-data')) {
          const form=await new Response(body,{headers:{'content-type':type}}).formData();
          const file=[...form.values()].find(x=>typeof x!=='string');
          assert.ok(file,'Expected multipart file');bytes=Buffer.from(await file.arrayBuffer());
        }
        assert.ok(bytes?.length);objects.set(key,bytes);return reply(route,{Key:'studio/'+key});
      }
      if(method==='GET'){const bytes=objects.get(key);assert.ok(bytes);return route.fulfill({status:200,contentType:'application/json',body:bytes})}
    }
    unexpected.push(method+' '+url.pathname);return reply(route,{error:'unhandled fixture request'},404);
   });
   const page=await context.newPage();
   await page.goto(parent);
   const frame=page.frameLocator('iframe');
   await frame.locator('#run').click({timeout:30000});
   await frame.locator('#result').filter({hasText:/^\{/}).waitFor({timeout:30000});
   const data=JSON.parse(await frame.locator('#result').innerText());
   assert.equal(data.ok,true,JSON.stringify(data));
   const row=rows.get(data.sessionId);assert.equal(row.title,'Saved embedded take');assert.equal(row.asset_count,1);
   const prefix=row.storage_prefix,recording=objects.get(prefix+'/audio/'+data.assetId+'.wav');
   assert.equal(recording.length,data.bytes);assert.equal(recording.subarray(0,4).toString(),'RIFF');
   const manifest=JSON.parse(objects.get(prefix+'/manifest.json').toString());
   assert.equal(manifest.assets[0].id,data.assetId);assert.equal(manifest.tracks[0].clips[0].asset_id,data.assetId);
   assert.deepEqual(unexpected,[]);
   console.log('PASS',name,'embedded WebKit PCM recording, nonzero WAV, stopped mic, upload, save, reopen', data.duration.toFixed(2)+'s');
  } finally {await context.close()}
 }
} finally {await browser.close()}
