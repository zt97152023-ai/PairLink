const { _electron: electron } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const testDir = path.join(root, 'test-results');
fs.mkdirSync(testDir, { recursive: true });
const digest = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const results = [];
let application;
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;

async function pair(a, b) {
  await a.locator('#createOfferBtn').click();
  await a.waitForFunction(() => document.querySelector('#offerOutput').value.length > 20);
  await b.locator('#offerInput').fill(await a.locator('#offerOutput').inputValue());
  await b.locator('#answerBtn').click();
  await b.waitForFunction(() => document.querySelector('#answerOutput').value.length > 20);
  await a.locator('#answerInput').fill(await b.locator('#answerOutput').inputValue());
  await a.locator('#connectBtn').click();
  await Promise.all([a,b].map(page => page.waitForFunction(() => !document.querySelector('#transferPanel').classList.contains('is-locked'), {timeout:30000})));
}
async function checkReceived(page, files, count) {
  await page.waitForFunction(n => document.querySelectorAll('.download-link').length === n, count, {timeout:60000});
  const actual = await page.locator('.received-card').evaluateAll(async cards => Promise.all(cards.map(async card => {
    const link = card.querySelector('.download-link');
    const buffer = await (await fetch(link.href)).arrayBuffer();
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(v=>v.toString(16).padStart(2,'0')).join('');
    return { name: link.download, size: buffer.byteLength, hash };
  })));
  for (const file of files) assert(actual.some(item => item.name === file.name && item.size === file.buffer.length && item.hash === digest(file.buffer)), `hash/size/name mismatch: ${file.name}`);
  return actual;
}
async function send(a,b,files,count) {
  await a.locator('#fileInput').setInputFiles(files);
  await a.locator('#sendBtn').click();
  await checkReceived(b,files,count);
  await a.waitForFunction(() => !document.querySelector('#resetBtn').disabled);
}
(async()=>{
  const packaged = process.env.PAIRLINK_TEST_EXE;
  application = await electron.launch({
    ...(packaged ? {executablePath:packaged,args:[]} : {args:[root]}),
    env, timeout:60000
  });
  const a=await application.firstWindow(); await a.waitForLoadState('domcontentloaded');
  const errors=[]; a.on('pageerror', e=>errors.push(e.message));
  assert.equal(await a.evaluate(()=>typeof require), 'undefined');
  const prefs = await application.evaluate(({BrowserWindow})=>{
    const p=BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return {sandbox:p.sandbox,nodeIntegration:p.nodeIntegration,contextIsolation:p.contextIsolation};
  });
  assert.deepEqual(prefs,{sandbox:true,nodeIntegration:false,contextIsolation:true});
  results.push({case:'sandbox and local page',pass:true});
  const next = application.waitForEvent('window');
  await application.evaluate(({Menu})=>Menu.getApplicationMenu().items[0].submenu.items[0].click());
  const b=await next; await b.waitForLoadState('domcontentloaded'); b.on('pageerror', e=>errors.push(e.message));
  await pair(a,b); results.push({case:'two desktop windows WebRTC pairing',pass:true});
  const files=[
    {name:'双向传输-test.bin',mimeType:'application/octet-stream',buffer:crypto.randomBytes(5*1024*1024+137)},
    {name:'空文件.txt',mimeType:'text/plain',buffer:Buffer.alloc(0)},
    {name:'报告.<svg',mimeType:'text/plain',buffer:Buffer.from('文件名按文本显示，不能作为 HTML 执行。')}
  ];
  await send(a,b,files,3); results.push({case:'A to B binary, unicode, empty and special name SHA-256',pass:true});
  assert.equal(await b.locator('.received-card svg').count(),0);
  const reverse=[{name:'来自电脑B.txt',mimeType:'text/plain',buffer:Buffer.from('PairLink 反向测试\n第二行\n')}];
  await send(b,a,reverse,1); results.push({case:'B to A SHA-256',pass:true});
  const simultaneousA=[{name:'同时发送A.bin',mimeType:'application/octet-stream',buffer:crypto.randomBytes(1024*1024)}];
  const simultaneousB=[{name:'同时发送B.bin',mimeType:'application/octet-stream',buffer:crypto.randomBytes(1024*1024)}];
  await Promise.all([send(a,b,simultaneousA,4),send(b,a,simultaneousB,2)]);
  results.push({case:'simultaneous bidirectional transfer SHA-256',pass:true});
  const savePath=path.join(testDir,`native-save-${packaged?'packaged':'source'}-${Date.now()}.bin`);
  await application.evaluate(({session},file)=>{
    globalThis.pairlinkTestDownload='waiting';
    session.defaultSession.once('will-download',(_event,item)=>{
      item.setSavePath(file);
      item.once('done',(_e,state)=>{globalThis.pairlinkTestDownload=state;});
    });
  },savePath);
  await b.locator('.download-link').filter({hasText:'下载文件'}).last().click();
  for(let i=0;i<100;i++) {
    if(await application.evaluate(()=>globalThis.pairlinkTestDownload)==='completed') break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(await application.evaluate(()=>globalThis.pairlinkTestDownload),'completed');
  assert.equal(digest(fs.readFileSync(savePath)),digest(files[0].buffer));
  results.push({case:'native download to disk SHA-256',pass:true});
  await a.screenshot({path:path.join(testDir,'desktop.png'),fullPage:true});
  await Promise.all([a.locator('#resetBtn').click(),b.locator('#resetBtn').click()]);
  await pair(a,b);
  await a.locator('#fileInput').setInputFiles([{name:'interruption.bin',mimeType:'application/octet-stream',buffer:crypto.randomBytes(32*1024*1024)}]);
  await a.locator('#sendBtn').click();
  await b.waitForFunction(()=>document.querySelector('#statusDetail').textContent.includes('正在接收'));
  await b.locator('#resetBtn').click();
  await a.waitForFunction(()=>!document.querySelector('#resetBtn').disabled, {timeout:40000});
  assert.equal(await b.locator('.download-link').count(),4);
  assert.equal(await a.locator('.queue-item').count(),1);
  results.push({case:'mid-transfer disconnect: no partial download, file returned to queue',pass:true});
  if (!packaged) {
    await a.locator('#resetBtn').click();
    const legacyWindow = application.waitForEvent('window');
    await application.evaluate(async ({BrowserWindow},file) => {
      const window = new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}});
      await window.loadFile(file);
    },path.resolve(root,'web/index.html'));
    const legacy = await legacyWindow; await legacy.waitForLoadState('domcontentloaded');
    await pair(a,legacy);
    const compatA=[{name:'desktop-to-browser.txt',mimeType:'text/plain',buffer:Buffer.from('桌面与原有网页版互通')}];
    await send(a,legacy,compatA,1);
    const compatB=[{name:'browser-to-desktop.txt',mimeType:'text/plain',buffer:Buffer.from('原有网页版发回桌面程序')}];
    await send(legacy,a,compatB,3);
    results.push({case:'legacy webpage protocol compatible in both directions SHA-256',pass:true});
  }
  assert.deepEqual(errors,[]);
  results.push({case:'no renderer exceptions',pass:true});
  fs.writeFileSync(path.join(testDir, packaged ? 'packaged-results.json':'results.json'),JSON.stringify({testedAt:new Date().toISOString(),packaged:!!packaged,results},null,2));
  console.log(JSON.stringify(results,null,2));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(application) await application.close();});
