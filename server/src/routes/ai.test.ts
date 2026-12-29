import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Hono, type Context, type Next } from "hono";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { Bindings, Variables } from "../types";
import { AppError } from "../lib/errors";
const mocks = vi.hoisted(() => ({ execute: vi.fn(), transaction: vi.fn(), fetch: vi.fn() }));
vi.mock("../lib/student-ai-policy",()=>({studentExperienceReady:async()=>true,isStudyGeneration:(mode:string)=>["summary","explanation","notes","quiz"].includes(mode),studentAIPolicy:async()=>({user:5,global:100,unlimited:false,pro:false,chat:15,study:5}),studentAIUsage:async()=>({total:0,study_used:0,chat_used:15,chat_resets_at:new Date(Date.now()+900000).toISOString()})}));
vi.mock("../lib/database", () => {
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values });
  return { database: () => ({ execute: mocks.execute }), firstRow: (r: { rows: unknown[] }) => r.rows[0], sqlClient: () => Object.assign(tag, { transaction: mocks.transaction }) };
});
vi.mock("../lib/security", () => ({ sha256: async () => "request-hash" }));
vi.mock("../middleware/auth", () => ({
  requireAuth: async (c: Context<{ Bindings: Bindings; Variables: Variables }>, next: Next) => {
    if (!c.req.header("Authorization")) throw new AppError(401, "UNAUTHENTICATED", "Sign in.");
    c.set("user", { id: "11111111-1111-4111-8111-111111111111", email: "test@example.invalid", roles: [], operatorRoles: [], universityId: null });
    await next();
  }, currentUser: (c: Context<{ Variables: Variables }>) => c.get("user"),
}));
import { aiRoutes } from "./ai";
const owner = "11111111-1111-4111-8111-111111111111", key = "22222222-2222-4222-8222-222222222222", mediaId = "33333333-3333-4333-8333-333333333333";
const env = {UNIFIED_SCHEMA_READY:"true",AI_ASSISTANT_ENABLED:"true",HF_TOKEN:"synthetic",HF_CHAT_MODEL:"test/chat",HF_VISION_MODEL:"test/vision",HF_TRANSCRIPTION_MODEL:"openai/whisper-large-v3"} as Bindings;
const app=new Hono<{Bindings:Bindings;Variables:Variables}>();
app.onError((e,c)=>e instanceof AppError?c.json({error:{code:e.code,message:e.message,details:e.details}},e.status):c.json({error:String(e)},500));app.route("/ai",aiRoutes);
const body={mode:"study",prompt:"Explain energy",idempotencyKey:key,consent:true};
const post=(extra={},bindings=env)=>app.request("/ai",{method:"POST",headers:{Authorization:"Bearer test","Content-Type":"application/json"},body:JSON.stringify({...body,...extra})},bindings);
const get=(path:string,method="GET")=>app.request(path,{method,headers:{Authorization:"Bearer test"}},env);
const query=(s:SQL)=>new PgDialect().sqlToQuery(s);
const queries=()=>mocks.execute.mock.calls.map(call=>query(call[0]));
function cached(status:string,result:unknown,request_hash="request-hash"){return {rows:[{idempotency_key:key,request_hash,status,result,created_at:new Date().toISOString()}]};}
beforeEach(()=>{vi.resetAllMocks();mocks.execute.mockImplementation(async(s:SQL)=>{
  const statement=query(s).sql;
  if(statement.includes("consume_request_rate_limit"))return {rows:[{allowed:true}]};
  if(statement.includes("to_regprocedure('app_private.reserve_academic_import"))return {rows:[{ready:true}]};
  if(statement.includes("select app_private.reserve_academic_import"))return {rows:[{status:"RESERVED"}]};
  return {rows:[]};
});mocks.transaction.mockImplementation(async statements=>statements[2]?.text.includes('reserve_academic_import')?[[],[],[{status:'RESERVED'}]]:[[],[],[{idempotency_key:key}]]);mocks.fetch.mockResolvedValue(Response.json({choices:[{finish_reason:"stop",message:{content:"Energy explanation"}}]}));vi.stubGlobal("fetch",mocks.fetch);});
afterEach(()=>vi.unstubAllGlobals());
describe("AI router security and idempotency",()=>{
  it('keeps a negotiated inference response active before the model finishes, then saves its normal receipt',async()=>{
    let complete!:(value:Response)=>void;
    mocks.fetch.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}));
    const response=await app.request('/ai',{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json',Accept:'application/vnd.kampusone.ai-result+json'},body:JSON.stringify(body)},env);
    expect(response.status).toBe(200);expect(response.headers.get('Content-Type')).toBe('application/vnd.kampusone.ai-result+json');
    const reader=response.body!.getReader(),first=await reader.read();expect(first.value!.byteLength).toBeGreaterThan(1024);
    // The response is already visible while the deferred inference is pending.
    for(let i=0;i<20&&!complete;i++)await Promise.resolve();
    expect(complete).toBeTypeOf('function');
    complete(Response.json({choices:[{finish_reason:'stop',message:{content:'Energy explanation'}}]}));
    let text=new TextDecoder().decode(first.value);
    for(;;){const next=await reader.read();if(next.done)break;text+=new TextDecoder().decode(next.value);}
    expect(JSON.parse(text)).toMatchObject({requestId:key,text:'Energy explanation'});
    expect(queries().some(q=>q.sql.includes("status='COMPLETED'"))).toBe(true);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it("reports plan-aware long-form voice input only when transcription is configured",async()=>{
    const longFormEnv={...env,GEMINI_API_KEY:"synthetic",GEMINI_TRANSCRIPTION_MODEL:"gemini-3.8-flash"};
    const r=await app.request("/ai/status",{headers:{Authorization:"Bearer test"}},longFormEnv);expect(r.status).toBe(200);expect(await r.json()).toMatchObject({voiceEnabled:true,voice:{maxSeconds:60,longFormReady:true},askSession:{windowMinutes:15,limit:15,remaining:0}});
    const shortOnly=await get("/ai/status");expect(await shortOnly.json()).toMatchObject({voiceEnabled:true,voice:{maxSeconds:30,longFormReady:false}});
    const off=await app.request("/ai/status",{headers:{Authorization:"Bearer test"}},{...env,HF_TRANSCRIPTION_MODEL:""});
    expect(await off.json()).toMatchObject({voiceEnabled:false});
  });
  it("enforces the Standard one-minute voice contract before provider I/O",async()=>{
    const longFormEnv={...env,GEMINI_API_KEY:"synthetic",GEMINI_TRANSCRIPTION_MODEL:"gemini-3.8-flash"};
    const r=await app.request(`/ai/transcribe?idempotencyKey=${key}&consent=true&durationMs=62000`,{method:"POST",headers:{Authorization:"Bearer test","Content-Type":"audio/mp4"},body:new Uint8Array([0,1,2,3,4])},longFormEnv);
    expect(r.status).toBe(413);
    expect(await r.json()).toMatchObject({error:{details:{reason:"AI_VOICE_DURATION",maxSeconds:60,upgrade:true}}});
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("transcribes authenticated audio through the server-side speech provider",async()=>{
    mocks.execute.mockImplementation(async(s:SQL)=>{const q=query(s);if(q.sql.includes("consume_request_rate_limit"))return {rows:[{allowed:true}]};if(q.sql.includes("insert into app_private.ai_requests")&&q.sql.includes("transcription"))return {rows:[{idempotency_key:key}]};return {rows:[]};});
    mocks.fetch.mockResolvedValueOnce(Response.json({text:"Explain Newton's second law."}));
    const r=await app.request(`/ai/transcribe?idempotencyKey=${key}&consent=true`,{method:"POST",headers:{Authorization:"Bearer test","Content-Type":"audio/mp4"},body:new Uint8Array([0,1,2,3,4])},env);
    expect(r.status).toBe(200);expect(await r.json()).toEqual({text:"Explain Newton's second law."});
    expect(String(mocks.fetch.mock.calls[0]?.[0])).toContain("router.huggingface.co/hf-inference/models/openai/whisper-large-v3");
    expect(queries().some(q=>q.sql.includes("'transcription'"))).toBe(true);
    expect(queries().some(q=>q.sql.includes("status='COMPLETED'"))).toBe(true);
  });
  it("accepts multipart audio as a proxy-safe transcription fallback",async()=>{
    mocks.execute.mockImplementation(async(s:SQL)=>{const q=query(s);if(q.sql.includes("consume_request_rate_limit"))return {rows:[{allowed:true}]};if(q.sql.includes("insert into app_private.ai_requests")&&q.sql.includes("transcription"))return {rows:[{idempotency_key:key}]};return {rows:[]};});
    mocks.fetch.mockResolvedValueOnce(Response.json({text:"Proxy-safe voice transcript."}));
    const form=new FormData();
    form.append("file",new Blob([new Uint8Array([0,1,2,3,4])],{type:"audio/mp4"}),"Kira-voice.m4a");
    const r=await app.request(`/ai/transcribe?idempotencyKey=${key}&consent=true`,{method:"POST",headers:{Authorization:"Bearer test"},body:form},env);
    expect(r.status).toBe(200);expect(await r.json()).toEqual({text:"Proxy-safe voice transcript."});
    const providerCall=mocks.fetch.mock.calls[0];
    expect(String(providerCall?.[0])).toContain("router.huggingface.co/hf-inference/models/openai/whisper-large-v3");
    expect(new Headers(providerCall?.[1]?.headers).get("Content-Type")).toBe("audio/mp4");
  });
  it("requires authentication on all private reads",async()=>{for(const path of ["/ai/status","/ai/history",`/ai/history/${key}`,`/ai/thread/${key}`])expect((await app.request(path,{},env)).status).toBe(401);expect(mocks.execute).not.toHaveBeenCalled();});
  it.each([{AI_ASSISTANT_ENABLED:"false"},{HF_TOKEN:""},{HF_CHAT_MODEL:""}])("rejects disabled/missing configuration before quota reservation",async fields=>{expect((await post({},{...env,...fields})).status).toBe(503);expect(mocks.transaction).not.toHaveBeenCalled();expect(mocks.fetch).not.toHaveBeenCalled();});
  it("locks separately before the fresh-snapshot quota claim",async()=>{const response=await post();expect(response.status).toBe(200);expect(await response.json()).toMatchObject({text:"Energy explanation",tier:"standard"});const [statements,options]=mocks.transaction.mock.calls[0]!;expect(options.isolationLevel).toBe("ReadCommitted");expect(statements[0].text).toContain("pg_advisory_xact_lock");expect(statements[2].text).toContain("on conflict do nothing");expect(statements[2].text).toContain("('summary','explanation','notes','quiz')");expect(statements[2].values).toContain(owner);expect(mocks.fetch).toHaveBeenCalledTimes(1);expect(response.headers.get("cache-control")).toContain("no-store");});
  it("replays completed requests without paid I/O",async()=>{mocks.execute.mockResolvedValueOnce(cached("COMPLETED",{text:"Saved"}));const r=await post();expect((await r.json() as {text:string}).text).toBe("Saved");expect(mocks.transaction).not.toHaveBeenCalled();expect(mocks.fetch).not.toHaveBeenCalled();});
  it("rejects mutated keys, deleted results and processing replays",async()=>{for(const [row,status] of [[cached("COMPLETED",{text:"Private"},"other-hash"),409],[cached("COMPLETED",{deleted:true}),410],[cached("PROCESSING",null),409]] as const){mocks.execute.mockResolvedValueOnce(row);const r=await post();expect(r.status).toBe(status);expect(JSON.stringify(await r.json())).not.toContain("Private");}expect(mocks.fetch).not.toHaveBeenCalled();});
  it("returns a persistent-limit reset without provider I/O",async()=>{mocks.transaction.mockResolvedValueOnce([[],[],[]]);const r=await post();expect(r.status).toBe(429);expect(r.headers.get("Retry-After")).toBeTruthy();expect((await r.json() as {error:{details:{reason:string}}}).error.details.reason).toBe("AI_CHAT_LIMIT");expect(mocks.fetch).not.toHaveBeenCalled();});
  it.each(["study", "explanation"])("sends ordered same-thread context through the %s route", async mode => {
    const stamp = "2026-12-19 21:00:00.123456+00";
    const older = { prompt: "Give me ways to calculate current.", text: "Option A uses power. Option B uses voltage and resistance." };
    const parent = { prompt: "Use option B with 12 V and 4 Ω.", text: "Current is 12 V divided by 4 Ω, or 3 A." };
    const followup = "wait y divide again abeg?";
    mocks.execute.mockImplementation(async (s: SQL) => {
      const { sql: statement } = query(s);
      if (statement.includes("consume_request_rate_limit")) return { rows: [{ allowed: true }] };
      if (statement.includes("select result,created_at::text as created_at")) return { rows: [{ result: { ...parent, provider: "huggingface", threadId: owner }, created_at: stamp }] };
      if (statement.includes("order by created_at desc,idempotency_key desc limit") && statement.includes("left(coalesce(result->>'prompt'")) return { rows: [parent, older] };
      return { rows: [] };
    });
    const response = await post({ mode, prompt: followup, replyTo: mediaId });
    expect(response.status).toBe(200);
    const init = mocks.fetch.mock.calls[0]?.[1] as RequestInit;
    const { messages } = JSON.parse(String(init.body));
    expect(messages.slice(-5)).toEqual([
      { role: "user", content: older.prompt }, { role: "assistant", content: older.text },
      { role: "user", content: parent.prompt }, { role: "assistant", content: parent.text },
      { role: "user", content: followup },
    ]);
    expect(messages[0].content).toContain("respond naturally in it");
    const scoped = queries().find(q => q.sql.includes("(created_at,idempotency_key) <="));
    expect(scoped?.params).toEqual(expect.arrayContaining([owner, stamp, mediaId]));
  });
  it("accepts timetable notes and forwards them as filtering preferences",async()=>{
    mocks.fetch.mockResolvedValueOnce(Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({documentType:'class_timetable',entries:[{title:'MTH 201',courseCode:'MTH 201',dayOfWeek:1,startsAt:'08:00',endsAt:'10:00'}],events:[],warnings:[],coverage:{complete:true,daysRead:[1],rowCount:1,uncertain:[]}})}}]}));
    const response=await post({mode:"timetable",prompt:"Monday MTH 201 08:00-10:00",notes:"I do not offer CSE 201. Include my other courses."});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({documentType:"class_timetable",entries:[{courseCode:'MTH 201'}]});
    const init=mocks.fetch.mock.calls[0]?.[1] as RequestInit;
    const providerBody=JSON.parse(String(init.body)) as {messages:{content:unknown}[]};
    const sent=String(providerBody.messages.at(-1)?.content ?? "");
    expect(sent).toContain("Student schedule preferences");
    expect(sent).toContain("I do not offer CSE 201");
    expect(mocks.transaction.mock.calls.some(([statements])=>statements[2]?.text.includes('select app_private.reserve_academic_import'))).toBe(true);
  });
  it("rejects an unowned private attachment before reservation",async()=>{expect((await post({mediaId})).status).toBe(404);const media=queries().find(q=>q.sql.includes("public.media_objects"))!;expect(media.sql).toContain("owner_user_id=");expect(media.params).toContain(owner);expect(mocks.transaction).not.toHaveBeenCalled();});
  it("records terminal provider failure without saving a successful answer",async()=>{mocks.fetch.mockResolvedValueOnce(new Response("confidential upstream detail",{status:403}));const r=await post();expect(r.status).toBe(503);expect(JSON.stringify(await r.json())).not.toContain("confidential");expect(queries().some(q=>q.sql.includes("status='FAILED'"))).toBe(true);expect(mocks.fetch).toHaveBeenCalledTimes(1);});
  it("scopes history searches and deletes to the verified account",async()=>{await get("/ai/history?q=physics");expect(queries()[0]?.params).toContain(owner);expect(queries()[0]?.params).toContain("physics");vi.clearAllMocks();await get(`/ai/history/${key}`,"DELETE");expect(queries()[0]?.params).toContain(owner);expect(queries()[0]?.sql).toContain('"deleted":true');expect(queries()[0]?.sql).not.toContain("delete from");});
  it("stores, clears and scopes Kira response feedback to the signed-in owner",async()=>{
    const request=(rating:"like"|"dislike"|null,authenticated=true)=>app.request("/ai/feedback",{method:"POST",headers:{...(authenticated?{Authorization:"Bearer test"}:{}),"Content-Type":"application/json"},body:JSON.stringify({requestId:key,rating})},env);
    expect((await request("like",false)).status).toBe(401);expect(mocks.execute).not.toHaveBeenCalled();
    mocks.execute.mockResolvedValueOnce({rows:[{result:{text:"Energy explanation",feedback:{rating:"like"}}}]});
    let r=await request("like");expect(r.status).toBe(200);expect(await r.json()).toEqual({feedback:{rating:"like"}});
    let q=queries()[0]!;expect(q.sql).toContain("update app_private.ai_requests");expect(q.sql).toContain("user_id=");expect(q.sql).toContain("status='COMPLETED'");expect(q.params).toContain(owner);expect(q.params).toContain(key);expect(q.params).toContain("like");
    vi.clearAllMocks();mocks.execute.mockResolvedValueOnce({rows:[{result:{text:"Energy explanation"}}]});
    r=await request(null);expect(r.status).toBe(200);expect(await r.json()).toEqual({feedback:null});q=queries()[0]!;expect(q.sql).toContain("result - 'feedback'");expect(q.params).toContain(owner);expect(q.params).toContain(key);
    vi.clearAllMocks();r=await request("dislike");expect(r.status).toBe(404);expect((await r.json() as {error:{code:string}}).error.code).toBe("NOT_FOUND");
  });
  it("rejects fabricated action payloads before any write",async()=>{const r=await app.request("/ai/actions/confirm",{method:"POST",headers:{Authorization:"Bearer test","Content-Type":"application/json"},body:JSON.stringify({requestId:key,actionId:mediaId,userId:owner,entry:{title:"Forged"}})},env);expect(r.status).toBe(400);expect(mocks.transaction).not.toHaveBeenCalled();});
});
