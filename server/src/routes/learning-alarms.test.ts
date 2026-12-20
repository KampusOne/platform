import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { Hono, type Context, type Next } from "hono";
import type { Bindings, Variables } from "../types";
import { AppError } from "../lib/errors";

const fixtures = vi.hoisted(() => ({
  owner: "11111111-1111-4111-8111-111111111111",
  other: "22222222-2222-4222-8222-222222222222",
  campus: "33333333-3333-4333-8333-333333333333",
  transaction: vi.fn(),
}));
vi.mock("../middleware/auth", () => ({
  async requireAuth(c: Context<{Variables: Variables}>, next: Next) {
    const token = c.req.header("Authorization");
    if (token !== "Bearer owner" && token !== "Bearer other")
      throw new AppError(401,"UNAUTHENTICATED","Sign in.");
    c.set("user", {id: token === "Bearer owner" ? fixtures.owner : fixtures.other,
      email:"synthetic@example.invalid",universityId:fixtures.campus,roles:[],operatorRoles:[]});
    await next();
  },
  currentUser: (c: Context<{Variables: Variables}>) => c.get("user"),
}));
vi.mock("../lib/database", () => ({
  database: () => { throw Error("Unexpected standalone database query"); },
  firstRow: <T>(result: { rows: T[] }) => result.rows[0],
  sqlClient: () => Object.assign((strings: TemplateStringsArray,...values: unknown[]) => ({
    text: strings.reduce((result,part,i)=> result + (i ? "$" + i : "") + part),
    values,
  }),{transaction:fixtures.transaction}),
}));
import { learningRoutes } from "./learning";

describe("Kira one-time alarm endpoint",()=>{
  let db: PGlite;
  const app = new Hono<{Bindings: Bindings; Variables: Variables}>();
  app.onError((e,c)=>e instanceof AppError ? c.json({error:e.code},e.status) : c.json({error:String(e)},500));
  app.route("/learning",learningRoutes);
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const request = (who: string, extra: Record<string,unknown> = {}) => app.request("/learning/alarms",{
    method:"POST",headers:{Authorization:"Bearer "+who,"Content-Type":"application/json"},
    body:JSON.stringify({clientRequestId:key,label:"Market",time:"16:00",days:[],enabled:true,
      sound:"default",vibration:true,snoozeMinutes:5,firesAt:new Date(Date.now()+86_400_000).toISOString(),...extra}),
  },{} as Bindings);
  beforeAll(async()=>{
    db=new PGlite();
    await db.exec(`create table public.student_alarms(id uuid primary key,user_id uuid not null,institution_id uuid not null,
      label text not null,time time not null,days smallint[] not null,enabled boolean not null,sound text not null,
      vibration boolean not null,snooze_minutes int not null,fires_at timestamptz not null)`);
    fixtures.transaction.mockImplementation((statements:{text:string;values:unknown[]}[])=>db.transaction(async tx=>{
      const results=[];
      for(const statement of statements)results.push((await tx.query(statement.text,statement.values)).rows);
      return results;
    }));
  });
  afterAll(async()=>{await db?.close();});
  it("replays the same alarm without another insert and scopes the replay key to each user",async()=>{
    const first=await request("owner");
    expect(first.status).toBe(201);
    const persisted=await first.json() as {id:string;label:string};
    expect(persisted.label).toBe("Market");
    const replay=await request("owner");
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(persisted);
    const other=await request("other");
    expect(other.status).toBe(201);
    expect((await other.json() as {id:string}).id).not.toBe(persisted.id);
    expect((await db.query("select user_id,institution_id from public.student_alarms order by user_id")).rows)
      .toEqual([fixtures.owner,fixtures.other].map(user_id=>({user_id,institution_id:fixtures.campus})));
  });
  it("rejects unsigned requests, another account, non-UUID keys and repeating alarms before a write",async()=>{
    fixtures.transaction.mockClear();
    expect((await request("anonymous")).status).toBe(401);
    expect((await request("owner",{userId:fixtures.other})).status).toBe(400);
    expect((await request("owner",{clientRequestId:"not-a-uuid"})).status).toBe(400);
    expect((await request("owner",{days:[1]})).status).toBe(400);
    expect(fixtures.transaction).not.toHaveBeenCalled();
  });
});
