import {it,expect} from 'vitest';
import {sharedEntry} from '../src/routes/shared-entry';
it('preserves the selected content, limits redirects to KampusOne and never queries private content',async()=>{
  const id=crypto.randomUUID();
  const r=await sharedEntry.request('/event/'+id+'?to=https://evil.example',{headers:{'user-agent':'Android'}});
  const page=await r.text();
  expect(page).toContain('intent:///s/event/'+id+'#Intent;scheme=kampusone;package=app.kampusone.mobile;');
  expect(page).not.toContain('evil.example');
  expect((await sharedEntry.request('/arbitrary/'+id)).status).toBe(404);
  expect((await sharedEntry.request('/event/%3Cscript%3E')).status).toBe(404);
});
