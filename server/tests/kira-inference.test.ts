import {describe, expect, it, vi, afterEach} from "vitest";
import {inferenceEndpoint, paddleText} from "../src/lib/kira-inference";

const env={AI_ASSISTANT_ENABLED:"true",KIRA_PADDLE_ENABLED:"true",KIRA_INFERENCE_SECRET:"x".repeat(32),
  KIRA_INFERENCE_URL:"https://models.example.org"};
const page={mimeType:"image/jpeg",data:"example-data"};
afterEach(()=>{vi.unstubAllGlobals();});
describe("Kira private inference",()=>{
  it("requires an independent switch per model, a private credential and TLS",()=>{
    expect(inferenceEndpoint(env,"ocr")).toEqual("https://models.example.org/v1/ocr");
    expect(inferenceEndpoint(env,"speech")).toBeUndefined();
    expect(inferenceEndpoint({...env,KIRA_INFERENCE_SECRET:""},"ocr")).toBeUndefined();
    expect(inferenceEndpoint({...env,KIRA_INFERENCE_URL:"http://models.example.org"},"ocr")).toBeUndefined();
    expect(inferenceEndpoint({...env,AI_ASSISTANT_ENABLED:"false"},"ocr")).toBeUndefined();
  });
  it("reads a bounded page without redirects or leaking the student identity",async()=>{
    const post=vi.fn().mockResolvedValue(Response.json({text:" Chapter one "}));
    vi.stubGlobal("fetch",post);
    expect(await paddleText(env,page,Date.now()+15000)).toBe("Chapter one");
    expect(post).toHaveBeenCalledWith("https://models.example.org/v1/ocr",expect.objectContaining({
      method:"POST",body:JSON.stringify(page),redirect:"manual",
    }));
  });
  it("falls back on expiring, unsupported or illegible requests",async()=>{
    const post=vi.fn().mockResolvedValue(new Response(null,{status:422}));
    vi.stubGlobal("fetch",post);
    expect(await paddleText(env,page,Date.now()+1000)).toBeUndefined();
    expect(await paddleText(env,{...page,mimeType:"application/pdf"},Date.now()+10000)).toBeUndefined();
    expect(await paddleText(env,page,Date.now()+10000)).toBeUndefined();
    expect(post).toHaveBeenCalledTimes(1);
  });
});
it("only routes text to an enabled private Ollama host and preserves the configured fallback",async()=>{
  const {completeAI}=await import("../src/lib/ai-provider");
  const settings={...env,KIRA_OLLAMA_ENABLED:"true",AI:{run:vi.fn().mockResolvedValue({response:"fallback"})}};
  const chat=[{role:"system" as const,content:"Kira"},{role:"user" as const,content:"Explain recursion"}];
  const input={mode:"study" as const,prompt:"Explain recursion",localAssist:true};
  const post=vi.fn().mockResolvedValueOnce(Response.json({text:"A function calls itself."})).mockRejectedValue(new Error("offline"));
  expect((await completeAI(settings,input,chat,undefined,post)).provider).toBe("ollama");
  expect(post.mock.calls[0][0]).toBe("https://models.example.org/v1/chat");
  expect((await completeAI(settings,input,chat,undefined,post)).text).toBe("fallback");
  expect(inferenceEndpoint(env,"chat")).toBeUndefined();
});

it("keeps tool-backed tasks, campus records, and private source documents on the configured API",async()=>{
  const {completeAI}=await import("../src/lib/ai-provider");
  const cloud=vi.fn().mockResolvedValue({response:"cloud"});
  const settings={...env,KIRA_OLLAMA_ENABLED:"true",AI:{run:cloud}};
  const post=vi.fn();
  const messages=[{role:"user" as const,content:"Synthetic question"}];
  const input={mode:"study" as const,prompt:"Synthetic question"};
  for(const flags of [{localAssist:false},{sourceDocument:true}]){
    expect((await completeAI(settings,{...input,...flags},messages,undefined,post)).provider).toBe("workers-ai");
  }
  expect((await completeAI(settings,input,messages,[{type:"function",function:{
    name:"read_student_data",description:"Synthetic read",parameters:{type:"object"},
  }}],post)).provider).toBe("workers-ai");
  expect(post).not.toHaveBeenCalled();
  expect(cloud).toHaveBeenCalledTimes(3);
});
it("applies the same student-facing output filter to an Ollama response",async()=>{
  const {completeAI}=await import("../src/lib/ai-provider");
  const settings={...env,KIRA_OLLAMA_ENABLED:"true",AI:{run:vi.fn()}};
  const post=vi.fn().mockResolvedValue(Response.json({text:"Read https://admin.kampusone.app/admin."}));
  const messages=[{role:"user" as const,content:"Synthetic question"}];
  const response=await completeAI(settings,{mode:"study",prompt:"Synthetic question",localAssist:true},messages,undefined,post);
  expect(response).toEqual({text:"Read [restricted link]",provider:"ollama",calls:[]});
});
