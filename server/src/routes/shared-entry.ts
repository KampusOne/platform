import {Hono} from 'hono';
import type { Bindings, Variables } from '../types';

// Shared links are untrusted. Never fetch private content or accept a redirect target here.
const links = new Set(['post','profile','business','product','tutorial','material','community','study-group','class-community','message','circle','contribute','event']);
export const sharedEntry = new Hono<{Bindings:Bindings;Variables:Variables}>();
sharedEntry.get('/:kind/:id',c=>{
  const {kind,id}=c.req.param();
  const allowed=(links.has(kind) && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
    ||(kind==='ai'&&id==='kira')||(kind==='streak'&&id==='today')
    ||(kind==='exam-period'&&/^\d{4}-\d\d-\d\d_\d{4}-\d\d-\d\d$/.test(id));
  if(!allowed)return c.notFound();
  const path='/s/'+kind+'/'+id;
  const download='https://www.kampusone.app/download';
  const href=/android/i.test(c.req.header('user-agent')||'')
    ?'intent://'+path+'#Intent;scheme=kampusone;package=app.kampusone.mobile;S.browser_fallback_url='+encodeURIComponent(download)+';end'
    :'kampusone://'+path;
  c.header('Vary','User-Agent');
  c.header('Cache-Control','private, no-store');
  c.header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  c.header('Referrer-Policy','no-referrer');
  return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Open KampusOne</title>
<style>body{font:16px system-ui;background:linear-gradient(150deg,#ffdcbf,#fcf8f2 46%);margin:0;display:grid;min-height:100dvh;place-items:center;color:#32241e}main{max-width:25em;padding:28px;text-align:center}p{line-height:1.55;color:#694e41}a{display:block;padding:16px;color:#90371e;font-weight:600}a:first-of-type{margin-top:32px;background:#a84527;color:white;border-radius:16px;text-decoration:none}small{color:#8c3f29;font-weight:700;letter-spacing:.14em}h1{letter-spacing:-.03em;line-height:1.15}</style></head><body>
<main><small>KAMPUSONE</small><h1>Continue in the app</h1><p>Open this link on the phone where you use KampusOne. If prompted, allow your browser to open the app.</p><a href="${href}">Open KampusOne</a><a href="${download}">Get the app</a></main></body></html>`);
});
