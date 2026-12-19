import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { parseCampusDiscovery, lookupCampusDiscovery } from "../src/lib/kira-discovery";
import { campusSearch } from "../src/lib/kira-intent";
import type { AuthenticatedUser, Bindings } from "../src/types";
import { createTestDatabase, testDatabaseAdapter } from "./helpers/database";

let pg: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(pg) }));
const uuid = () => crypto.randomUUID();
const campus = uuid(), other = uuid(), me = uuid(), owner = uuid(), foreignOwner = uuid(), blockedOwner = uuid();
const env = {} as Bindings;
const student = { id: me, universityId: campus, roles: ["STUDENT"] } as AuthenticatedUser;

beforeAll(async () => {
  pg = await createTestDatabase();
  for (const migration of ["20261217183000_campus_tools.sql", "20261217224005_events.sql"]) {
    await pg.exec(readFileSync(new URL("../../database/neon/migrations/" + migration, import.meta.url), "utf8"));
  }
  for (const [index, university] of [campus, other].entries()) {
    await pg.query("insert into public.universities(id,name,slug,updated_at) values($1,$2,$2,now())", [university, "test-campus-" + index]);
  }
  for (const [index, person] of [me, owner, foreignOwner, blockedOwner].entries()) {
    const slug = "testuser" + index;
    await pg.query("insert into users(id,email,password_hash,updated_at) values($1,$2,'synthetic',now())", [person, slug + "@example.invalid"]);
    await pg.query("insert into profiles(id,user_id,university_id,username,display_name,updated_at) values(gen_random_uuid(),$1,$2,$3,$3,now())", [person, person === foreignOwner ? other : campus, slug]);
  }
  await pg.query("insert into user_blocks(blocker_id,blocked_id) values($1,$2)", [blockedOwner, me]);
}, 60_000);
afterAll(async () => { await pg?.close(); });

it("parses known product categories in a single request and normalizes a Wednesday to the campus day", () => {
  expect(campusSearch("Go on campus store, look for laptops, perfumes and clothes")).toMatchObject({
    kind: "products", query: "laptop", additionalQueries: ["perfume", "clothing"],
  });
  expect(campusSearch("Look for soldering irons and perfumes on the campus store")).toMatchObject({
    kind:"products",query:"soldering irons",additionalQueries:["perfume"],
  });
  expect(parseCampusDiscovery("Any events on Wednesday with tech vibes?", Date.parse("2026-12-19T23:30:00Z")))
    .toEqual({ kind: "event", date: "2026-12-23", topic: "technology" });
  expect(parseCampusDiscovery("Find campus events on 2026-02-30", Date.parse("2026-12-19T23:30:00Z")))
    .toMatchObject({kind:"event",dateIssue:"invalid"});
  expect(parseCampusDiscovery("Find campus events on 2026-02-19", Date.parse("2026-12-19T23:30:00Z")))
    .toMatchObject({kind:"event",dateIssue:"past"});
  expect(parseCampusDiscovery("Find me feed posts from private communities")).toBeUndefined();
});
it("returns only upcoming topic matches in the requested campus day, excluding blocks and other campuses", async () => {
  const id = uuid();
  for (const [item, title, person, uni, time] of [
    [id, "Hackathon day", owner, campus, "11:00:00+01:00"],
    [uuid(), "Football training", owner, campus, "12:00:00+01:00"],
    [uuid(), "Software late arrival", owner, campus, "23:30:00-01:00"],
    [uuid(), "Technology abroad", foreignOwner, other, "12:00:00+01:00"],
    [uuid(), "Coding blocked", blockedOwner, campus, "12:00:00+01:00"],
  ]) {
    await pg.query("insert into app_private.campus_events(id,institution_id,owner,request_id,request_hash,title,description,venue,starts_at,photos) values($1,$2,$3,gen_random_uuid(),repeat('a',64),$4,'Event details','Hall',$5,'[]')", [item, uni, person, title, "2090-01-01T" + time]);
  }
  const result = await lookupCampusDiscovery(env, student, { kind:"event", date:"2090-01-01", topic:"technology" });
  expect(result).toMatchObject({state:"found",cards:[{ id, title:"Hackathon day", path:"/events?id=" + id }]});
  expect(result.cards).toHaveLength(1);
  const empty = await lookupCampusDiscovery(env, student, { kind:"event", date:"2090-01-03", topic:"technology" });
  expect(empty).toMatchObject({state:"no_matches",cards:[]});
});
it("recommends only explicitly public circles on this campus, never private circles or chats", async () => {
  const id = uuid();
  for (const [item,name,person,uni,isPrivate,kind] of [
    [id,"Tech community",owner,campus,false,"info"],
    [uuid(),"Private tech",owner,campus,true,"info"],
    [uuid(),"Private tech chat",owner,campus,true,"chat"],
    [uuid(),"Tech outside campus",foreignOwner,other,false,"info"],
    [uuid(),"Tech blocked",blockedOwner,campus,false,"info"],
  ]) {
    await pg.query("insert into app_private.circles(id,institution_id,owner,request_id,name,description,private,kind,manual) values($1,$2,$3,gen_random_uuid(),$4,'Test group',$5,$6,false)", [item,uni,person,name,isPrivate,kind]);
  }
  const result = await lookupCampusDiscovery(env, student, { kind:"community",topic:"technology" });
  expect(result).toMatchObject({state:"found",cards:[{id,title:"Tech community",path:"/circle?id=" + id}]});
  expect(result.cards).toHaveLength(1);
});
it("matches practical roommate fields without returning intro, photos, owner ID, exact address or making requests", async () => {
  const id = uuid();
  for (const [item,person,uni,price] of [[id,owner,campus,80000],[uuid(),me,campus,1000],[uuid(),foreignOwner,other,1000],[uuid(),blockedOwner,campus,1000]]) {
    await pg.query("insert into app_private.padi_rooms(id,institution_id,owner,area,description,price,intro,photos) values($1,$2,$3,'Ekosodin','Quiet; exact door hidden',$4,'{\"name\":\"Private intro\"}','[1,2,3,4,5]')",[item,uni,person,price]);
  }
  const parsed = parseCampusDiscovery("I need a roommate near Ekosodin under ₦100k and preferably quiet");
  expect(parsed).toMatchObject({kind:"room",area:"Ekosodin",budget:100000,trait:"quiet"});
  const result = await lookupCampusDiscovery(env,student,parsed!);
  expect(result).toMatchObject({state:"found",cards:[{id,path:"/padi?id=" + id}]});
  expect(result.cards).toHaveLength(1);
  expect(JSON.stringify(result)).not.toMatch(/Private intro|exact door|photos|Ekosodin/i);
  expect(JSON.stringify(result)).not.toContain(owner);
  expect((await pg.query("select id from app_private.padi_requests")).rows).toHaveLength(0);
  const sensitive = parseCampusDiscovery("Find me a Christian roommate");
  expect(await lookupCampusDiscovery(env,student,sensitive!)).toMatchObject({state:"needs_preferences",cards:[]});
});
