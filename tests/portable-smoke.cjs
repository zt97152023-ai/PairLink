const {chromium}=require('playwright-core');
const {spawn}=require('node:child_process');
const fs=require('node:fs'); const path=require('node:path'); const net=require('node:net'); const crypto=require('node:crypto'); const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const exe=path.resolve(root,'release/PairLink-1.0.0-Windows-x64.exe');
fs.mkdirSync(path.join(root,'test-results'),{recursive:true});
let browser,child;
(async()=>{
  const port=await new Promise(resolve=>{const server=net.createServer();server.listen(0,'127.0.0.1',()=>{const n=server.address().port;server.close(()=>resolve(n));});});
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  child=spawn(exe,[`--remote-debugging-port=${port}`,'--remote-debugging-address=127.0.0.1'],{windowsHide:true,stdio:'ignore',env});
  const endpoint=`http://127.0.0.1:${port}`;
  let ready=false;
  for(let i=0;i<120;i++) {try {const r=await fetch(endpoint+'/json/version',{signal:AbortSignal.timeout(500)});if(r.ok){ready=true;break;}}catch{} await new Promise(r=>setTimeout(r,500));}
  assert(ready,'portable launch did not expose test endpoint');
  browser=await chromium.connectOverCDP(endpoint);
  const context=browser.contexts()[0];const a=context.pages()[0];await a.waitForLoadState('domcontentloaded');
  assert((await a.title()).includes('桌面版'));
  assert.equal(await a.evaluate(()=>typeof require),'undefined');
  await a.locator('#createOfferBtn').click();await a.waitForFunction(()=>document.querySelector('#offerOutput').value.length>20);
  const signal=await a.locator('#offerOutput').inputValue();
  assert.equal(JSON.parse(Buffer.from(signal,'base64url').toString('utf8')).type,'offer');
  const result={testedAt:new Date().toISOString(),executable:path.basename(exe),sha256:crypto.createHash('sha256').update(fs.readFileSync(exe)).digest('hex'),passed:true,checks:['single-file self extraction and launch','Chinese window title','no Node.js in renderer','bundled page creates valid WebRTC offer']};
  fs.writeFileSync(path.join(root,'test-results/portable-smoke.json'),JSON.stringify(result,null,2)); console.log(JSON.stringify(result,null,2));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  if(browser){for(const p of (browser.contexts()[0]?.pages()||[]))await p.close().catch(()=>{});await browser.close().catch(()=>{});}
  if(child && child.exitCode===null)child.kill();
});
