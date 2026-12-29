import {sql} from "drizzle-orm";
import type {Bindings,AuthenticatedUser} from "../types";
import {database,firstRow} from "../lib/database";
import {AppError} from "../lib/errors";
import {sha256} from "../lib/security";
import {inferenceRequest,inferenceEndpoint} from "../lib/kira-inference";
import {cloudSpeech,encoded,noteVoice,voiceService} from "./kira-studio";
import {expressivePaused,expressiveVoice,noteFault,pauseExpressive,reportFault,reserveVoice,savedVoice,VoiceRefused,type Spoken} from "./kira-voice";
import {setting} from "../lib/platform-settings";
import {studentExperienceReady,studentAIPolicy} from "../lib/student-ai-policy";

type Speech = {text:string; voice:"marius"|"alba"};
const pending = new Map<string,Promise<Spoken>>();

async function synthesize(env:Bindings, user:AuthenticatedUser, request:Speech, scope:string): Promise<Spoken> {
  const saved=await savedVoice(env,request.text,request.voice), ready=await saved.read();
  if(ready)return ready;
  const policy=await studentAIPolicy(env,user);
  const allowed=firstRow(await database(env).execute<{ok:boolean}>(sql`
    select app_private.consume_request_rate_limit('KIRA_SPEECH',${scope},${policy.pro?240:120},3600,3600) as ok`));
  if(!allowed?.ok)throw new AppError(429,"RATE_LIMITED","Audio generation is paused. Your transcript is saved.");
  if(env.GEMINI_API_KEY && !expressivePaused() && (await setting(env,"kira")).voice==="expressive") {
    try {const spoken=await expressiveVoice(env,request.text,request.voice);await Promise.all([saved.keep(spoken),noteVoice(env,true)]);return spoken;}
    catch(error) {pauseExpressive();const reason=error instanceof Error?error.message.slice(0,300):"unknown";console.warn(JSON.stringify({event:"kira.voice.fallback",reason}));await noteFault(env,reason);if(error instanceof VoiceRefused)await reportFault(env,reason);}
  }
  const own=!inferenceEndpoint(env,"speech") && voiceService(env);
  if(own && !await reserveVoice(env,request.text.length)) {
    await noteVoice(env,false);
    throw new AppError(503,"PROVIDER_UNAVAILABLE","The voice has reached today’s limit. Use your phone’s voice now, or come back tomorrow.");
  }
  try {
    if(own) {const spoken:Spoken={audio:encoded((await cloudSpeech(env,request.text,request.voice==="marius")).bytes),type:"audio/mpeg"};await Promise.all([saved.keep(spoken),noteVoice(env,true)]);return spoken;}
    const response=await inferenceRequest(env,"speech",{...request,scope},70_000);
    const size=Number(response.headers.get("Content-Length"));
    if(!response.headers.get("Content-Type")?.startsWith("audio/mpeg") || !Number.isSafeInteger(size) || size<128 || size>1_400_000)
      throw new Error("Invalid audio response");
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes.length!==size)throw new Error("Incomplete voice");
    let binary="";
    for(let n=0;n<size;n+=8192)binary+=String.fromCharCode(...bytes.subarray(n,n+8192));
    const spoken:Spoken={audio:btoa(binary),type:"audio/mpeg"};await saved.keep(spoken);return spoken;
  } catch {
    await noteVoice(env,false);
    throw new AppError(503,"PROVIDER_UNAVAILABLE","Studio couldn’t generate this part. Retry or use your Android voice.");
  }
}

// The account-scoped digest coalesces concurrent requests in this isolate.
// The private inference service also caches completed segments across retries.
export async function narrate(env:Bindings,user:AuthenticatedUser,request:Speech) {
  if((!inferenceEndpoint(env,"speech") && !voiceService(env) && !env.GEMINI_API_KEY) || !await studentExperienceReady(env))
    throw new AppError(503,"PROVIDER_UNAVAILABLE","Studio voice is unavailable.");
  const scope=await sha256(JSON.stringify([user.id,user.universityId]));
  const hash=await sha256(JSON.stringify([scope,request.text,request.voice]));
  const running=pending.get(hash);
  if(running)return running;
  const work=synthesize(env,user,request,scope).finally(()=>pending.delete(hash));
  pending.set(hash,work);
  return work;
}
