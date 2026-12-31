import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { Hono } from "hono";
import { testDatabaseAdapter } from "./helpers/database";
import { AppError } from "../src/lib/errors";
import type { Bindings,Variables } from "../src/types";
import { websiteRoutes } from "../src/routes/website";

const owner="00000000-0000-4000-8000-000000000001";
let db:PGlite;
vi.mock("../src/lib/database",()=>({database:()=>testDatabaseAdapter(db),firstRow:(r:{rows:unknown[]})=>r.rows[0]}));
vi.mock("../src/lib/audit",()=>({recordAudit:vi.fn()}));
vi.mock("../src/lib/admin-access",()=>({resolveAdminScope:async()=>null}));
vi.mock("../src/middleware/auth",()=>({currentUser:()=>({id:owner}),requireAuth:async(_:unknown,next:()=>Promise<void>)=>next()}));
const app=new Hono<{Bindings:Bindings;Variables:Variables}>();
app.route("/v1/website",websiteRoutes);
app.onError((e,c)=>c.json({message:e.message},e instanceof AppError?e.status:500));
const env={ENVIRONMENT:"local"} as Bindings;
const get=(path:string)=>app.request("/v1/website/"+path,{},env);
const save=(path:string,payload:object)=>app.request("/v1/website/admin/"+path,{
  method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)
},env);
beforeAll(async()=>{
  db=new PGlite();
  await db.exec(`create schema app_private;create table public.users(id uuid primary key);insert into public.users values('${owner}')`);
  for(const name of ["20261006150000_public_website","20261222090007_article_galleries","20261228104000_article_search_fields"])
    await db.exec(readFileSync(new URL("../../database/neon/migrations/"+name+".sql",import.meta.url),"utf8"));
});
afterAll(async()=>{await db?.close();});

describe("public website controls",()=>{
  it("retires direct packages and saves only official store listings",async()=>{
    expect((await get("download/android")).headers.get("Location")).toBe("https://kampusone.app/download");
    const links={iosUrl:"https://apps.apple.com/ng/app/kampusone/id123456",playStoreUrl:"https://play.google.com/store/apps/details?id=app.kampusone.mobile",waitlistEnabled:false};
    expect((await save("settings",links)).status).toBe(200);
    expect(await (await get("config")).json()).toMatchObject({...links,android:null});
    for(const wrong of [{iosUrl:links.playStoreUrl},{iosUrl:"https://apps.apple.com.other.invalid/app/id2"},{playStoreUrl:"https://play.google.com/store/apps/details?id=other"}]){
      expect((await save("settings",{...links,...wrong})).status).toBe(400);
    }
    expect((await save("settings",{...links,iosUrl:"",playStoreUrl:""})).status).toBe(200);
  });
  it("creates, edits, removes covers, publishes and protects the next editor's revision",async()=>{
    const cover="https://example.org/cover.jpg";
    const draft={title:"New article",slug:"new-article",body:"This is the first paragraph.",excerpt:"",coverUrl:cover,
      coverUrls:[cover],authorName:"KampusOne team",status:"DRAFT",category:"Campus life",tags:["school","study tips"],videoUrl:"https://youtu.be/abcd12345"};
    const created=await (await save("articles",draft)).json() as {article:{id:string;revision:number}};
    expect(created).toHaveProperty("article.revision",1);
    const change={...draft,...created.article,coverUrls:[],coverUrl:"",videoUrl:"",status:"PUBLISHED"};
    expect(await (await save("articles",change)).json()).toMatchObject({article:{revision:2}});
    expect((await save("articles",change)).status).toBe(409);
    expect((await save("articles",draft)).status).toBe(409);
    const rows=await db.query("select status,cover_urls,video_url,tags from public.website_articles where slug='new-article'");
    expect(rows.rows).toEqual([{status:"PUBLISHED",cover_urls:[],video_url:"",tags:draft.tags}]);
  });
});
