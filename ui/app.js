(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const els = {
    statusDot: $('#statusDot'), statusText: $('#statusText'), statusDetail: $('#statusDetail'), resetBtn: $('#resetBtn'),
    createOfferBtn: $('#createOfferBtn'), offerOutput: $('#offerOutput'), copyOfferBtn: $('#copyOfferBtn'), answerInput: $('#answerInput'), connectBtn: $('#connectBtn'),
    offerInput: $('#offerInput'), answerBtn: $('#answerBtn'), answerOutput: $('#answerOutput'), copyAnswerBtn: $('#copyAnswerBtn'),
    transferPanel: $('#transferPanel'), transferLock: $('#transferLock'), dropZone: $('#dropZone'), fileInput: $('#fileInput'), queueCount: $('#queueCount'), queueList: $('#queueList'), sendBtn: $('#sendBtn'),
    transferActivity: $('#transferActivity'), activitySummary: $('#activitySummary'), activityList: $('#activityList'), receivedCount: $('#receivedCount'), receivedList: $('#receivedList'), toast: $('#toast')
  };
  const rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] };
  const state = { pc: null, dc: null, role: null, queue: [], sending: false, incoming: null, received: 0, toastTimer: null };

  function setStatus(kind, title, detail) {
    els.statusDot.className = `status-dot ${kind}`;
    els.statusText.textContent = title;
    els.statusDetail.textContent = detail;
  }
  function toast(message, error = false) {
    clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.className = `toast show${error ? ' error' : ''}`;
    state.toastTimer = setTimeout(() => { els.toast.className = 'toast'; }, 3200);
  }
  function setBusy(button, busy, busyLabel) {
    if (!button.dataset.label) button.dataset.label = button.querySelector('span')?.textContent || button.textContent;
    button.disabled = busy;
    if (busyLabel) button.querySelector('span') ? (button.querySelector('span').textContent = busyLabel) : (button.textContent = busyLabel);
    if (!busy && button.dataset.label) button.querySelector('span') ? (button.querySelector('span').textContent = button.dataset.label.trim()) : (button.textContent = button.dataset.label);
  }
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB']; const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / (1024 ** index)).toFixed(index ? 1 : 0)} ${units[index]}`;
  }
  function fileExtension(name) { const ext = name.split('.').pop(); return ext && ext !== name ? escapeHtml(ext.slice(0, 4).toUpperCase()) : 'FILE'; }
  function encodeSignal(description) {
    const bytes = new TextEncoder().encode(JSON.stringify(description)); let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decodeSignal(value) {
    const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/'); const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4); const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0)); return JSON.parse(new TextDecoder().decode(bytes));
  }
  function waitForIceGathering(pc) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => { const check = () => { if (pc.iceGatheringState === 'complete') { pc.removeEventListener('icegatheringstatechange', check); resolve(); } }; pc.addEventListener('icegatheringstatechange', check); setTimeout(() => { pc.removeEventListener('icegatheringstatechange', check); resolve(); }, 7000); });
  }
  function ensurePeerConnection() {
    if (state.pc) state.pc.close();
    state.dc = null; state.incoming = null; lockTransfer();
    const pc = new RTCPeerConnection(rtcConfig); state.pc = pc;
    pc.onconnectionstatechange = () => {
      const connectionState = pc.connectionState;
      if (state.pc !== pc) return;
      if (connectionState === 'connected' && requireChannelSilently()) { setStatus('connected', '已连接', '直连已建立，可以开始传文件'); unlockTransfer(); }
      else if (connectionState === 'connecting' || connectionState === 'new') setStatus('connecting', '正在连接', '浏览器正在建立点对点通道…');
      else if (connectionState === 'failed') { setStatus('error', '连接失败', '请重置后重新交换连接码'); lockTransfer(); }
      else if (connectionState === 'disconnected' || connectionState === 'closed') { setStatus('idle', '已断开', '连接已关闭，可以重新发起配对'); lockTransfer(); }
    };
    pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') setStatus('error', '网络受限', '当前网络无法打通直连，请换一个网络后重试'); };
    return pc;
  }
  function attachDataChannel(channel) {
    state.dc = channel; channel.binaryType = 'arraybuffer'; channel.bufferedAmountLowThreshold = 1024 * 1024;
    channel.onopen = () => { if (state.dc !== channel) return; setStatus('connected', '已连接', '直连已建立，可以开始传文件'); unlockTransfer(); toast('连接成功，可以传文件了'); };
    channel.onclose = () => { if (state.dc === channel) { state.incoming = null; setStatus('idle', '已断开', '数据通道已关闭，未完成的文件需要重新发送'); lockTransfer(); } };
    channel.onerror = () => toast('数据通道出现问题，请重置后重试', true);
    channel.onmessage = (event) => { if (state.dc === channel) receiveMessage(event.data); };
  }
  function unlockTransfer() { els.transferPanel.classList.remove('is-locked'); els.transferLock.textContent = '已准备好'; els.dropZone.setAttribute('aria-disabled', 'false'); renderQueue(); }
  function lockTransfer() { els.transferPanel.classList.add('is-locked'); els.transferLock.textContent = '等待连接'; els.dropZone.setAttribute('aria-disabled', 'true'); renderQueue(); }
  function requireChannel() { if (!state.dc || state.dc.readyState !== 'open') { toast('请先完成两台电脑的配对', true); return false; } return true; }
  async function createOffer() {
    if (!window.RTCPeerConnection) { toast('当前浏览器不支持 WebRTC，请使用新版 Chrome / Edge / Firefox', true); return; }
    setBusy(els.createOfferBtn, true, '正在创建…'); state.role = 'initiator'; setStatus('connecting', '正在生成连接码', '等待浏览器收集网络信息…');
    try { const pc = ensurePeerConnection(); attachDataChannel(pc.createDataChannel('pairlink-files', { ordered: true })); const offer = await pc.createOffer(); await pc.setLocalDescription(offer); await waitForIceGathering(pc); els.offerOutput.value = encodeSignal(pc.localDescription); els.copyOfferBtn.disabled = false; toast('连接码已生成，发给电脑 B'); setStatus('connecting', '等待回应', '把连接码发给电脑 B，再把回应码粘贴回来'); }
    catch (error) { console.error(error); setStatus('error', '生成失败', '请重试'); toast('生成连接码失败，请重试', true); }
    finally { setBusy(els.createOfferBtn, false); }
  }
  async function createAnswer() {
    if (!window.RTCPeerConnection) { toast('当前浏览器不支持 WebRTC，请使用新版浏览器', true); return; }
    const raw = els.offerInput.value.trim(); if (!raw) { toast('先粘贴电脑 A 的连接码', true); els.offerInput.focus(); return; }
    setBusy(els.answerBtn, true, '处理中…'); state.role = 'joiner'; setStatus('connecting', '正在生成回应', '等待浏览器收集网络信息…');
    try { const offer = decodeSignal(raw); const pc = ensurePeerConnection(); pc.ondatachannel = (event) => attachDataChannel(event.channel); await pc.setRemoteDescription(offer); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); await waitForIceGathering(pc); els.answerOutput.value = encodeSignal(pc.localDescription); els.copyAnswerBtn.disabled = false; toast('回应码已生成，发回电脑 A'); setStatus('connecting', '等待电脑 A', '把回应码发回电脑 A，连接会自动建立'); }
    catch (error) { console.error(error); setStatus('error', '连接码无效', '请确认复制完整后再试'); toast('无法识别这段连接码', true); }
    finally { setBusy(els.answerBtn, false); }
  }
  async function completeConnection() {
    const raw = els.answerInput.value.trim(); if (!raw) { toast('先粘贴电脑 B 的回应码', true); els.answerInput.focus(); return; }
    if (!state.pc || state.role !== 'initiator') { toast('请先点击“创建连接码”', true); return; }
    try { setBusy(els.connectBtn, true, '连接中…'); await state.pc.setRemoteDescription(decodeSignal(raw)); setStatus('connecting', '正在连接', '等待两台浏览器完成握手…'); }
    catch (error) { console.error(error); setStatus('error', '回应码无效', '请确认复制完整后再试'); toast('无法识别这段回应码', true); }
    finally { setBusy(els.connectBtn, false); }
  }
  async function copyValue(textarea, button) {
    if (!textarea.value) return; try { await navigator.clipboard.writeText(textarea.value); button.textContent = '已复制'; setTimeout(() => { button.textContent = '复制'; }, 1600); toast('连接码已复制'); } catch { textarea.focus(); textarea.select(); document.execCommand('copy'); toast('连接码已复制'); }
  }
  function addFiles(files) { if (!requireChannel()) return; state.queue = [...state.queue, ...Array.from(files)]; renderQueue(); }
  function renderQueue() { els.queueCount.textContent = `${state.queue.length} 个文件`; els.sendBtn.disabled = !state.queue.length || state.sending || !requireChannelSilently(); if (!state.queue.length) { els.queueList.className = 'queue-list empty-state'; els.queueList.innerHTML = '<span>还没有选择文件</span>'; return; } els.queueList.className = 'queue-list'; els.queueList.innerHTML = state.queue.map((file, index) => `<div class="queue-item"><span class="file-icon">${fileExtension(file.name)}</span><div class="file-meta"><div class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div><div class="file-size">${formatBytes(file.size)}</div></div><button class="remove-file" type="button" data-index="${index}" aria-label="移除 ${escapeHtml(file.name)}">×</button></div>`).join(''); }
  function requireChannelSilently() { return !!(state.dc && state.dc.readyState === 'open'); }
  function escapeHtml(value) { return value.replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]); }
  function waitForBuffer(channel, limit = 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const check = () => {
        if (state.dc !== channel || channel.readyState !== 'open') return reject(new Error('连接已关闭'));
        if (channel.bufferedAmount <= limit) return resolve();
        if (Date.now() - started > 30000) return reject(new Error('传输超时'));
        setTimeout(check, 25);
      };
      check();
    });
  }
  async function sendFiles() {
    if (!requireChannel() || state.sending || !state.queue.length) return; state.sending = true; els.sendBtn.disabled = true; els.transferActivity.hidden = false; els.activityList.innerHTML = ''; const files = [...state.queue]; state.queue = []; renderQueue();
    els.createOfferBtn.disabled = true; els.answerBtn.disabled = true; els.resetBtn.disabled = true;
    let completed = 0;
    try { for (const file of files) { await sendFile(file); completed++; } toast(`${files.length} 个文件已发出，请在对方窗口确认并保存`); }
    catch (error) { console.error(error); state.queue.unshift(...files.slice(completed)); state.dc?.close(); els.activitySummary.textContent = '传输中断，请重新配对后发送'; toast('传输中断，未完成文件已放回发送队列', true); }
    finally { state.sending = false; els.createOfferBtn.disabled = false; els.answerBtn.disabled = false; els.resetBtn.disabled = false; renderQueue(); }
  }
  async function sendFile(file) {
    const row = document.createElement('div'); row.className = 'activity-row'; row.innerHTML = `<span class="activity-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><span class="progress-track"><span class="progress-value"></span></span><span class="activity-percent">0%</span>`; els.activityList.appendChild(row); const bar = row.querySelector('.progress-value'); const percent = row.querySelector('.activity-percent'); els.activitySummary.textContent = `${formatBytes(file.size)} · 传输中`;
    const channel = state.dc;
    await waitForBuffer(channel);
    channel.send(JSON.stringify({ type: 'file-start', id: crypto.randomUUID(), name: file.name, size: file.size, mime: file.type || 'application/octet-stream' })); const chunkSize = 16 * 1024; let sent = 0;
    for (let offset = 0; offset < file.size; offset += chunkSize) { await waitForBuffer(channel); const chunk = await file.slice(offset, Math.min(offset + chunkSize, file.size)).arrayBuffer(); if (state.dc !== channel || channel.readyState !== 'open') throw new Error('连接已关闭'); channel.send(chunk); sent += chunk.byteLength; const progress = file.size ? Math.round(sent / file.size * 100) : 100; bar.style.width = `${progress}%`; percent.textContent = `${progress}%`; }
    channel.send(JSON.stringify({ type: 'file-end' })); await waitForBuffer(channel, 0); bar.style.width = '100%'; percent.textContent = '已发出'; els.activitySummary.textContent = '已发出，请在接收端确认并保存';
  }
  function receiveMessage(data) {
    if (typeof data === 'string') {
      let message; try { message = JSON.parse(data); } catch { return; }
      if (!message || typeof message !== 'object') return;
      if (message.type === 'file-start') {
        if (state.incoming || typeof message.name !== 'string' || message.name.length > 1024 || !Number.isSafeInteger(message.size) || message.size < 0) { toast('接收信息异常，请重新配对', true); state.dc?.close(); return; }
        state.incoming = { name: message.name, size: message.size, mime: typeof message.mime === 'string' ? message.mime : 'application/octet-stream', chunks: [], received: 0 };
      } else if (message.type === 'file-end' && state.incoming) {
        if (state.incoming.received !== state.incoming.size) { state.incoming = null; toast('文件不完整，请重新发送', true); return; }
        finishIncoming(); els.statusDetail.textContent = '接收完成，请点击下载保存；可以继续双向传输';
      }
      return;
    }
    if (!state.incoming || !(data instanceof ArrayBuffer)) return;
    if (state.incoming.received + data.byteLength > state.incoming.size) { state.incoming = null; toast('接收文件大小异常', true); state.dc?.close(); return; }
    state.incoming.chunks.push(data); state.incoming.received += data.byteLength;
    els.statusDetail.textContent = `正在接收 ${state.incoming.name} · ${formatBytes(state.incoming.received)} / ${formatBytes(state.incoming.size)}`;
  }
  function finishIncoming() { const incoming = state.incoming; state.incoming = null; const blob = new Blob(incoming.chunks, { type: incoming.mime }); const url = URL.createObjectURL(blob); state.received += 1; els.receivedCount.textContent = `${state.received} 个文件`; if (els.receivedList.classList.contains('empty-state')) { els.receivedList.className = 'received-list'; els.receivedList.innerHTML = ''; } const card = document.createElement('div'); card.className = 'received-card'; card.innerHTML = `<span class="file-icon">${fileExtension(incoming.name)}</span><div class="received-card-body"><div class="file-name" title="${escapeHtml(incoming.name)}">${escapeHtml(incoming.name)}</div><div class="file-size">${formatBytes(incoming.size)}</div><a class="download-link" href="${url}" download="${escapeHtml(incoming.name)}">下载文件 ↘</a></div>`; els.receivedList.prepend(card); toast(`收到文件：${incoming.name}`); }
  function reset() { state.pc?.close(); state.pc = null; state.dc = null; state.role = null; state.queue = []; state.sending = false; state.incoming = null; els.offerOutput.value = ''; els.answerInput.value = ''; els.offerInput.value = ''; els.answerOutput.value = ''; els.copyOfferBtn.disabled = true; els.copyAnswerBtn.disabled = true; els.activityList.innerHTML = ''; els.transferActivity.hidden = true; setStatus('idle', '尚未连接', '先在任意一台设备上创建连接'); lockTransfer(); renderQueue(); toast('已重置，可以重新配对'); }

  els.createOfferBtn.addEventListener('click', createOffer); els.answerBtn.addEventListener('click', createAnswer); els.connectBtn.addEventListener('click', completeConnection); els.copyOfferBtn.addEventListener('click', () => copyValue(els.offerOutput, els.copyOfferBtn)); els.copyAnswerBtn.addEventListener('click', () => copyValue(els.answerOutput, els.copyAnswerBtn)); els.resetBtn.addEventListener('click', reset); els.sendBtn.addEventListener('click', sendFiles);
  els.fileInput.addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
  els.dropZone.addEventListener('dragover', (event) => { if (requireChannelSilently()) { event.preventDefault(); els.dropZone.classList.add('dragover'); } }); els.dropZone.addEventListener('dragleave', () => els.dropZone.classList.remove('dragover')); els.dropZone.addEventListener('drop', (event) => { event.preventDefault(); els.dropZone.classList.remove('dragover'); if (requireChannelSilently()) addFiles(event.dataTransfer.files); });
  els.dropZone.addEventListener('keydown', (event) => { if ((event.key === 'Enter' || event.key === ' ') && requireChannelSilently()) els.fileInput.click(); });
  els.queueList.addEventListener('click', (event) => { const button = event.target.closest('.remove-file'); if (!button) return; state.queue.splice(Number(button.dataset.index), 1); renderQueue(); });
  document.addEventListener('dragover', event => event.preventDefault());
  document.addEventListener('drop', event => event.preventDefault());
  window.addEventListener('beforeunload', event => { if (state.sending || state.incoming) { event.preventDefault(); event.returnValue = ''; } });
  renderQueue();
})();
