import { getDocument } from 'unpdf/pdfjs';
if (!Promise.withResolvers) Promise.withResolvers = function () { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };
const hostOrigin = new URL(document.baseURI).origin;
const send = data => { const message = JSON.stringify(data); if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(message); else window.parent.postMessage(message, hostOrigin); };
let active = false, sequence = 0, lastRequest = -1;
const scans = new Map();
window.completeCampusScan = data => { const pending = scans.get(data.scanId); if (!pending) return; scans.delete(data.scanId); clearTimeout(pending.timer); data.error ? pending.reject(new Error(data.error)) : pending.resolve(data.text); };
const readScan = (id,page,image) => new Promise((resolve,reject) => { const scanId=++sequence, timer=setTimeout(()=>{scans.delete(scanId);reject(new Error('This scanned page is taking too long. Your file is kept.'));},86000); scans.set(scanId,{resolve,reject,timer}); send({type:'scan',id,scanId,page,image}); });
// Ask for a single bounded range at a time. Only the native host has access
// to the selected cache file. No document path is ever given to this frame.
let chunk;
window.completeCampusChunk = data => {
  if (!chunk || data.id !== chunk.id || data.offset !== chunk.offset) return;
  const pending = chunk;
  chunk = undefined;
  clearTimeout(pending.timer);
  pending.resolve(data.bytes);
};
async function localBytes(input) {
  if (!window.ReactNativeWebView || !Number.isInteger(input.localSize) || input.localSize < 1 ||
      input.localSize > 24 * 1024 * 1024 || input.mediaId || input.url || input.type !== 'application/pdf')
    throw new Error('Choose a PDF up to 24 MB on your device.');
  const bytes = new Uint8Array(input.localSize);
  for (let offset = 0; offset < bytes.length; offset += 192 * 1024) {
    const data = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        chunk = undefined;
        reject(new Error('Reading stalled. Choose the PDF again.'));
      }, 15000);
      chunk = { id: input.id, offset, resolve, timer };
      send({ type: 'chunk', id: input.id, offset });
    });
    const decoded = atob(data);
    if (decoded.length !== Math.min(192 * 1024, bytes.length - offset))
      throw new Error('Incomplete file. Choose the PDF again.');
    for (let n = 0; n < decoded.length; n++) bytes[offset + n] = decoded.charCodeAt(n);
  }
  if (!String.fromCharCode(...bytes.subarray(0, 1024)).includes('%PDF-'))
    throw new Error('Choose a valid PDF file.');
  return bytes;
}
window.readCampusDocument = async input => {
  if (active || lastRequest===input.id) return;
  lastRequest=input.id;
  active = true;
  let task;
  try {
    const local = input.localSize !== undefined ? await localBytes(input) : null;
    const url = new URL(input.url,document.baseURI);
    if (!local && (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !['platformp.divine-haze-54eb.workers.dev','mobile.kampusone.app','kampusone-mobile-preview.vercel.app'].includes(url.hostname) ||
        !/^\/(?:api\/)?v1\/media\/[0-9a-f-]{36}$/i.test(url.pathname) ||
        url.pathname.split('/').pop() !== input.mediaId || !url.searchParams.get('access'))) throw new Error('This file link is invalid. Reattach your document.');
    const pages = [];
    let totalPages = 1, scanned = 0, reviewLength = 0;
    const missing = [];
    if (input.type === 'text/plain') {
      const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok || !response.body) throw new Error('Your saved document could not load. Retry your attachment.');
      const reader = response.body.getReader(), decoder = new TextDecoder('utf-8');
      let text = '', bytes = 0;
      while (true) { const next = await reader.read(); if (next.done) break; bytes += next.value.length; if (bytes > 104857600) { await reader.cancel(); throw new Error('Compress this document to 100 MB or less.'); } text += decoder.decode(next.value, { stream: true }); if (text.length >= 1500000) { await reader.cancel(); break; } }
      text += decoder.decode();
      for (let i = 0; i < text.length; i += 7000) pages.push({ page: pages.length + 1, text: text.slice(i, i + 7000) });
      totalPages = pages.length;
    } else {
      task = getDocument({ ...(local ? { data: local } : { url: url.href }), maxImageSize: 24000000, useSystemFonts: false, disableFontFace: true, isEvalSupported: false, stopAtErrors: true, disableAutoFetch: true, rangeChunkSize: 262144 });
      const pdf = await task.promise;
      totalPages = pdf.numPages;
      const maxPages = Math.min(input.maxPages, 300);
      if (local && input.review && totalPages > maxPages)
        throw new Error('Split the PDF into chapters of 120 pages or fewer for a full review.');
      const indexes = totalPages <= maxPages ? Array.from({ length: totalPages }, (_, i) => i + 1) : [...new Set(Array.from({ length: maxPages }, (_, i) => 1 + Math.floor(i * (totalPages - 1) / (maxPages - 1))))];
      for (const [slot,n] of indexes.entries()) {
        send({type:'progress', id:input.id, page:slot+1, total:indexes.length});
        let page;
        try { page = await pdf.getPage(n); }
        catch (error) {
          if (!local) throw error;
          missing.push(n);
          continue;
        }
        let text = '';
        try {
          const content = await page.getTextContent();
          text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
        } catch (error) {
          if (!local) throw error;
          // Try a rendered scan if this page has a broken text layer.
        }
        if (local && input.review && reviewLength + text.length + (pages.length ? 2 : 0) > 160000)
          throw new Error('Import a chapter under 160,000 characters.');
        if (text.replace(/\s/g, '').length < 80) {
          const canvas = document.createElement('canvas');
          try {
            const original = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: Math.min(2, 1600 / original.width, 2200 / original.height) });
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext('2d', { alpha: false });
            await page.render({ canvasContext: context, canvas, viewport }).promise;
            let image = canvas.toDataURL('image/jpeg', 0.80);
            if (image.length > 2_500_000) image = canvas.toDataURL('image/jpeg', 0.55);
            if (image.length > 2_500_000) image = canvas.toDataURL('image/jpeg', 0.35);
            if (image.length > 2_500_000) throw new Error('Choose a smaller page image.');
            // Server extraction slots are 1–300. Keep the actual page number in citations.
            const transcript = await readScan(input.id, slot + 1, image);
            if (transcript?.trim() && transcript.trim().length >= text.length) text = transcript.trim();
          } catch (error) {
            if (!local) throw error;
            // Preserve sparse readable text, even if the scan failed. Ask for review.
          } finally { canvas.width = 0; canvas.height = 0; }
          if (text) scanned++;
        }
        page.cleanup();
        if (text) {
          reviewLength += text.length + (pages.length ? 2 : 0);
          if (local && input.review && reviewLength > 160000)
            throw new Error('Import a chapter under 160,000 characters.');
          pages.push({ page: n, text: local && input.review ? text : text.slice(0, 30000) });
        } else missing.push(n);
      }
    }
    if (!pages.length) throw new Error('This PDF contains scanned pages without readable text. Attach the pages you need as clear images, or an OCR text export.');
    // Reviews cannot use sampled or truncated excerpts as a complete document.
    if (local && input.review) {
      let text = '';
      const offsets = [];
      for (const entry of pages) {
        if (text) text += '\n\n';
        offsets.push({ page: entry.page, start: text.length });
        text += entry.text;
      }
      send({ type: 'result', id: input.id, text, pages: offsets, skipped: missing.length, scanned });
      return;
    }
    const limit = local ? 155000 : 43000;
    const tokens = [...new Set((input.query.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(t => !['the', 'and', 'this', 'that', 'explain', 'summary', 'summarize', 'document', 'please', 'from'].includes(t)))].slice(0, 20);
    const ordered = tokens.length ? [...pages].sort((a, b) => tokens.reduce((s, t) => s + (b.text.toLowerCase().split(t).length - a.text.toLowerCase().split(t).length), 0) || a.page - b.page) : [...pages];
    // Cover the whole course when no query is specified. The notebook
    // still labels selections and keeps page references for verification.
    if (!tokens.length && ordered.length) {
      const budget=Math.max(60,Math.floor(limit/ordered.length)-32);
      let extra=ordered.reduce((n,p)=>n+Math.max(0,budget-p.text.length),0);
      let long=ordered.filter(p=>p.text.length>budget).length;
      for (const [i,p] of ordered.entries()) if (p.text.length>budget) {
        const share=Math.min(p.text.length-budget,Math.floor(extra/long--));
        extra-=share;
        ordered[i]={...p,text:p.text.slice(0,budget+share)};
      }
    }
    const selected = []; let length = 0;
    for (const p of ordered) { if (length >= limit) break; const text = p.text.slice(0, limit - length); selected.push({ ...p, text }); length += text.length + 30; }
    selected.sort((a, b) => a.page - b.page);
    const complete = pages.length === totalPages && selected.length === pages.length && pages.every((p,i) => p.text.length < 30000 && p.text.length === selected[i]?.text.length) && length < limit;
    const gaps = missing.length ? ' No readable text on pages ' + missing.join(', ') + '.' : '';
    const ocr = scanned ? ' Scanned pages to check: ' + scanned + '. Verify against the original.' : '';
    const text = `[Document source: ${totalPages} ${input.type === 'text/plain' ? 'sections' : 'pages'}. ${complete ? (scanned ? 'All pages represented.' : 'Complete readable text.') : 'Selected source excerpts; omitted material is not available. Do not claim to have read the entire document.'}${gaps}${ocr}]\n` + selected.map(p => `[Page ${p.page}]\n${p.text}`).join('\n\n');
    send({ type: 'result', id: input.id, text });
  } catch (error) { send({ type: 'error', id: input.id, message: error.message || 'The document could not be read. Remove password protection or attach a clear page image.' }); }
  finally { await task?.destroy().catch(() => undefined); active = false; }
};
window.addEventListener('message', event => { if (event.source === window.parent && event.origin === hostOrigin && event.data && typeof event.data === 'object') { if(event.data.type==='scan-result')window.completeCampusScan(event.data); else void window.readCampusDocument(event.data); } });
send({ type: 'ready' });
