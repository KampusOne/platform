import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase, testDatabaseAdapter } from './helpers/database';
import { liveRoutes } from '../src/routes/live';
import { AppError } from '../src/lib/errors';
import type { Bindings, Variables } from '../src/types';

let db:PGlite;
vi.mock('../src/lib/database',()=>({database:()=>testDatabaseAdapter(db),firstRow:(value:{rows:unknown[]})=>value.rows[0]}));
vi.mock('../src/middleware/auth',()=>({requireAuth:async(_c:unknown,next:()=>Promise<void>)=>next(),currentUser:(c:{get:(key:string)=>unknown})=>c.get('user')}));
const campus=crypto.randomUUID(),sender=crypto.randomUUID(),recipient=crypto.randomUUID(),outsider=crypto.randomUUID(),thread=crypto.randomUUID();
const app=new Hono<{Bindings:Bindings;Variables:Variables}>();
app.use('*',async(c,next)=>{c.set('user',{id:c.req.header('X-Test-User')??sender,email:'fixture@example.invalid',roles:['STUDENT'],operatorRoles:[],universityId:campus});await next();});
app.route('/live',liveRoutes);
app.onError((error,c)=>c.json({error:error.message},error instanceof AppError?error.status:500));
beforeAll(async()=>{
  db=await createTestDatabase();
  for (const migration of ['20261217183000_campus_tools','20261217224001_circle_threads','20261218150000_typing','20261218150001_announcement_threads','20261218150002_dm','20261219020000_chat_edits']) {
    await db.exec(readFileSync(new URL('../../database/neon/migrations/'+migration+'.sql',import.meta.url),'utf8'));
  }
  await db.query("insert into public.universities(id,name,slug,updated_at)values($1,'Synthetic confirmation campus',$1::uuid::text,now())",[campus]);
  for(const user of [sender,recipient,outsider]){
    await db.query("insert into public.users(id,email,password_hash,updated_at)values($1,$1::uuid::text||'@example.invalid','synthetic',now())",[user]);
    await db.query("insert into public.profiles(id,user_id,university_id,username,display_name,updated_at)values($1,$1,$2,'fixture_'||substring(replace($1::uuid::text,'-',''),1,20),'Synthetic',now())",[user,campus]);
  }
  await db.query("insert into public.direct_threads(id,institution_id,initiator_id,recipient_id,status)values($1,$2,$3,$4,'ACCEPTED')",[thread,campus,sender,recipient]);
},60000);
afterAll(async()=>{await db?.close();});
const pulse=(user:string,typing?:boolean,room=thread,kind='direct')=>app.request('/live/pulse',{method:'POST',headers:{'Content-Type':'application/json','X-Test-User':user},body:JSON.stringify({kind,room,typing})},{} as Bindings);
describe('bounded foreground updates',()=>{
  it('confines signals to participants and expires stale typing',async()=>{
    expect((await pulse(outsider,true)).status).toBe(404);
    expect(await (await pulse(sender,true)).json()).toMatchObject({typing:[]});
    expect(await (await pulse(recipient)).json()).toMatchObject({typing:[{display_name:'Synthetic'}]});
    await pulse(sender,false);
    expect(await (await pulse(recipient)).json()).toMatchObject({typing:[]});
    await pulse(sender,true);
    await db.exec("update app_private.chat_presence set expires_at=now()-interval '1 second'");
    expect(await (await pulse(recipient)).json()).toMatchObject({typing:[]});
    await db.query('insert into public.user_blocks(blocker_id,blocked_id) values($1,$2)',[recipient,sender]);
    expect((await pulse(sender,true)).status).toBe(404);
  });
  it.each(['legacy','circle'])('allows only admins to signal in %s announcements',async(kind)=>{
    const room=crypto.randomUUID();
    if(kind==='circle'){
      await db.query("insert into app_private.circles(id,institution_id,owner,kind,name,description,private,manual,request_id)values($1,$2,$3,'info','Test room','',false,false,gen_random_uuid())",[room,campus,sender]);
      await db.query("insert into app_private.circle_members(circle_id,user_id,state)values($1,$2,'joined'),($1,$3,'joined')",[room,sender,outsider]);
    }else{
      await db.query("insert into public.student_groups(id,institution_id,owner_user_id,kind,name,request_id)values($1,$2,$3,'COMMUNITY','Test room',gen_random_uuid())",[room,campus,sender]);
      await db.query("insert into public.student_group_members(group_id,user_id,role,institution_id)values($1,$2,'ADMIN',$4),($1,$3,'MEMBER',$4)",[room,sender,outsider,campus]);
    }
    if (kind === 'legacy') {
      const post = crypto.randomUUID();
      await db.query("insert into public.student_group_posts(id,group_id,institution_id,author_user_id,request_id,title,body,author_role) values($1,$2,$3,$4,gen_random_uuid(),'Lecture','Lecture starts at 9','ADMIN')",[post,room,campus,sender]);
      const readStamp = async () => (await (await pulse(outsider,undefined,room,kind)).json()).stamp;
      const initial = await readStamp();
      expect(initial).toContain(post);
      await db.query("update public.student_group_posts set edited_at=now(),body='Lecture starts at 10' where id=$1",[post]);
      const revised = await readStamp();
      expect(revised).not.toBe(initial);
      await db.query("insert into app_private.group_interactions(legacy,post_id,user_id,seen) values(true,$1,$2,true)",[post,outsider]);
      expect(await readStamp()).toBe(revised);
      await db.query("update app_private.group_interactions set emoji='🔥',reaction_at=now() where post_id=$1",[post]);
      expect(await readStamp()).not.toBe(revised);
    }
    expect((await pulse(recipient,true,room,kind)).status).toBe(404);
    expect((await pulse(outsider,true,room,kind)).status).toBe(200);
    expect(await (await pulse(sender,true,room,kind)).json()).toMatchObject({typing:[]});
    expect(await (await pulse(outsider,undefined,room,kind)).json()).toMatchObject({typing:[{display_name:'Synthetic'}]});
  });
});
