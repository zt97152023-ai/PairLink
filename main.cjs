'use strict';
const { app, BrowserWindow, Menu, session, shell, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const pagePath = path.join(__dirname, 'ui', 'index.html');
const pageURL = pathToFileURL(pagePath).href;
const website = 'https://pairlink-transfer.blithedove512.chatgpt.site';
app.setName('PairLink');
app.setAppUserModelId('local.pairlink.desktop');
app.enableSandbox();

function newWindow() {
  const window = new BrowserWindow({
    width: 1180, height: 900, minWidth: 660, minHeight: 520,
    title: 'PairLink 文件直传', backgroundColor: '#f4f6f5',
    icon: path.join(__dirname, 'assets', 'icon.ico'), show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (url.split('#')[0] !== pageURL) event.preventDefault();
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  window.webContents.on('will-prevent-unload', event => {
    const response = dialog.showMessageBoxSync(window, {
      type: 'question', buttons: ['继续传输', '关闭窗口'], defaultId: 0, cancelId: 0,
      title: '文件正在传输', message: '关闭窗口会中断当前传输。是否关闭？'
    });
    if (response === 1) event.preventDefault();
  });
  window.loadFile(pagePath);
  return window;
}

app.whenReady().then(() => {
  const allowed = new Set(['clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(!!contents && contents.getURL().split('#')[0] === pageURL && allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission) =>
    !!contents && contents.getURL().split('#')[0] === pageURL && allowed.has(permission));
  session.defaultSession.on('will-download', (_event, item, contents) => {
    if (!contents || contents.getURL().split('#')[0] !== pageURL) { item.cancel(); return; }
    item.setSaveDialogOptions({ title: '保存收到的文件', defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename())) });
    const window = BrowserWindow.fromWebContents(contents);
    item.on('updated', () => window?.setProgressBar(item.getTotalBytes() ? item.getReceivedBytes() / item.getTotalBytes() : -1));
    item.once('done', (_e, status) => {
      if (window && !window.isDestroyed()) window.setProgressBar(-1);
      if (status === 'interrupted' && window && !window.isDestroyed()) dialog.showMessageBox(window, { type: 'error', message: '保存未完成，请重新点击下载文件。' });
    });
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '文件', submenu: [
      { label: '新建传输窗口', accelerator: 'CmdOrCtrl+N', click: newWindow },
      { label: '打开下载文件夹', click: () => shell.openPath(app.getPath('downloads')) },
      { type: 'separator' }, { label: '退出', role: 'quit' }
    ] },
    { label: '编辑', submenu: [{label:'撤销',role:'undo'}, {label:'重做',role:'redo'}, {type:'separator'}, {label:'剪切',role:'cut'}, {label:'复制',role:'copy'}, {label:'粘贴',role:'paste'}, {label:'全选',role:'selectAll'}] },
    { label: '视图', submenu: [{label:'放大',role:'zoomIn'}, {label:'缩小',role:'zoomOut'}, {label:'实际大小',role:'resetZoom'}, {type:'separator'}, {label:'全屏',role:'togglefullscreen'}] },
    { label: '帮助', submenu: [
      { label: '打开公开网页版', click: () => shell.openExternal(website) },
      { label: '使用说明', click: () => dialog.showMessageBox({title:'PairLink 使用说明', message:'两台电脑均打开 PairLink', detail:'A 创建连接码 → B 粘贴并生成回应 → A 粘贴回应并连接。\n连接后双方都能发送文件；接收后点击下载并选择保存位置。\n接收文件暂存在内存中，关闭前请保存。建议单文件不超过 256 MB。\n同一局域网优先；严格防火墙或 NAT 可能阻止直连。\n本程序未配置 TURN 中继，不支持断点续传。'}) },
      { label: '关于 PairLink', click: () => dialog.showMessageBox({title:'关于 PairLink', message:'PairLink 文件直传 1.0.0', detail:'Windows x64 免安装版\n本地内置页面 · WebRTC 双向文件直传\n无需账号；文件不会上传到 PairLink 站点。'}) }
    ] }
  ]));
  newWindow();
});
app.on('window-all-closed', () => app.quit());
