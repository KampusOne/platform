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
      method:"POST",body:JSON.stringify(page),redirect:"error",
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
