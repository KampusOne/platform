import { describe, expect, it, vi } from 'vitest';
import { aiMessages, assertAIConfiguration, completeAI, generateAI, providerConfiguration, type AIEnvironment, type AIInput } from '../src/lib/ai-provider';
import { KIRA_MODEL, KIRA_SPARE_MODEL } from '../src/lib/ai-workers';
const input: AIInput = {mode: 'study', prompt: 'Explain Ohm’s law'};
const native = (result: unknown = {response: 'Voltage equals current multiplied by resistance.'}) => vi.fn().mockResolvedValue(result);
const env = (run = native()): AIEnvironment => ({AI_ASSISTANT_ENABLED: 'true', AI_TEXT_PROVIDER: 'workers-ai', AI: {run}});
describe('Workers AI recovery', () => {
  it('activates the native binding without consuming new environment variable slots',async()=>{
    const run=native(),fetcher=vi.fn();
    expect((await generateAI({AI_ASSISTANT_ENABLED:'true',AI:{run},HF_TOKEN:'synthetic',HF_CHAT_MODEL:'test/chat'},input,fetcher)).provider).toBe('workers-ai');
    expect(fetcher).not.toHaveBeenCalled();expect(run).toHaveBeenCalledTimes(1);
  });
  it('serves both tiers with the same strong model and gives Pro longer answers, without a Hugging Face token', async () => {
    const run = native(), fetcher = vi.fn();
    expect((await generateAI(env(run), input, fetcher)).provider).toBe('workers-ai');
    await generateAI(env(run), {...input, tier: 'pro'}, fetcher);
    expect(run.mock.calls.map(call => call[0])).toEqual([KIRA_MODEL, KIRA_MODEL]);
    expect(run.mock.calls[0][1]).toMatchObject({chat_template_kwargs:{enable_thinking:false},stream:false});
    expect(run.mock.calls[1][1].max_tokens).toBeGreaterThan(run.mock.calls[0][1].max_tokens);
    expect(fetcher).not.toHaveBeenCalled();
    expect(run.mock.calls[0][2].signal).toBeInstanceOf(AbortSignal);
  });
  it('thinks about sums and lessons first, and answers a chat at once', async () => {
    const thought = async (extra: Partial<AIInput>, more: object = {}, messages?: Parameters<typeof completeAI>[2]) => { const run = native(), ask = {...input,...extra} as AIInput; await completeAI({...env(run),...more},ask,messages ?? aiMessages(ask)); return run.mock.calls[0][1] as {chat_template_kwargs:{enable_thinking:boolean};max_tokens:number}; };
    const chat = await thought({prompt:'how far, wetin dey sup'}), sum = await thought({prompt:'Calculate the current when V is 12 and R is 4'});
    expect(chat.chat_template_kwargs.enable_thinking).toBe(false);expect(sum.chat_template_kwargs.enable_thinking).toBe(true);
    // The thinking has room of its own, so it never eats the answer.
    expect(sum.max_tokens-chat.max_tokens).toBe(2500);
    expect((await thought({mode:'quiz',prompt:'x'})).chat_template_kwargs.enable_thinking).toBe(true);
    expect((await thought({prompt:'Solve 2x = 4'},{KIRA_THINKING:'off'})).chat_template_kwargs.enable_thinking).toBe(false);
    const told = {...input,prompt:'What is my GPA?'};
    expect((await thought(told,{},[...aiMessages(told),{role:'assistant',content:null,tool_calls:[{id:'a',type:'function',function:{name:'calculate',arguments:'{}'}}]},{role:'tool',tool_call_id:'a',content:'4.2'}])).chat_template_kwargs.enable_thinking).toBe(false);
  });
  it('asks the second model on the same account when the first is busy, and never when the allowance is gone', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('3040: Capacity temporarily exceeded, please try again.')).mockResolvedValueOnce({response:'V equals I times R.'});
    expect((await generateAI(env(run), input)).text).toBe('V equals I times R.');
    expect(run.mock.calls.map(call => call[0])).toEqual([KIRA_MODEL, KIRA_SPARE_MODEL]);
    expect(run.mock.calls[1][1]).toMatchObject({reasoning_effort:'low'});expect(run.mock.calls[1][1]).not.toHaveProperty('chat_template_kwargs');
    const empty = vi.fn().mockRejectedValue(new Error('4006: you have used up your daily free allocation of 10,000 neurons'));
    await expect(generateAI(env(empty), input)).rejects.toMatchObject({reason:'AI_PROVIDER_QUOTA'});expect(empty).toHaveBeenCalledTimes(1);
  });
  it('recovers from exhausted HF credit under the same request without retrying it', async () => {
    const run = native(), fetcher = vi.fn().mockResolvedValue(new Response('PRIVATE_PROVIDER_BODY', {status: 402}));
    const result = await generateAI({...env(run), AI_TEXT_PROVIDER: 'huggingface', HF_TOKEN: 'synthetic', HF_CHAT_MODEL: 'test/chat'}, input, fetcher);
    expect(result).toMatchObject({provider: 'workers-ai', text: expect.any(String)});
    expect(fetcher).toHaveBeenCalledTimes(1);expect(run).toHaveBeenCalledTimes(1);
  });
  it('honours the kill switch before any inference', async () => {
    const run = native();await expect(generateAI({...env(run),AI_ASSISTANT_ENABLED:'false'},input)).rejects.toMatchObject({reason:'AI_DISABLED'});expect(run).not.toHaveBeenCalled();
    expect(()=>assertAIConfiguration({...env(),AI:undefined},'study')).toThrow();
  });
  it('routes images to the working native vision adapter without HF credits', () => {
    expect(providerConfiguration({...env(), HF_TOKEN:'synthetic', HF_VISION_MODEL:'test/vision'},'study','image/png').provider).toBe('workers-ai');
  });
  it('normalizes native tool calls and transports tool results without executing them', async () => {
    const run = native({tool_calls:[{name:'get_my_timetable',arguments:{}}]});
    const tools = [{type:'function' as const,function:{name:'get_my_timetable',description:'Read my schedule',parameters:{type:'object'}}}];
    const older = {...env(run),WORKERS_AI_CHAT_MODEL:'@cf/meta/llama-3.1-8b-instruct-fast'};
    const first = await completeAI(older,input,aiMessages(input),tools);
    expect(first.calls).toEqual([{id:'call_cf_0',type:'function',function:{name:'get_my_timetable',arguments:'{}'}}]);
    run.mockResolvedValueOnce({response:'Your next class is at 10:00.'});
    const answered = [...aiMessages(input),{role:'assistant' as const,content:null,tool_calls:first.calls},{role:'tool' as const,tool_call_id:first.calls[0].id,content:'{"time":"10:00"}'}];
    await completeAI(older,input,answered);
    expect(run.mock.calls[1][1].messages.at(-2).content).toContain('get_my_timetable');
    expect(run.mock.calls[1][1].messages.at(-1)).toEqual({role:'tool',content:'{"time":"10:00"}'});
    // The current model reads the OpenAI message format as it is.
    run.mockResolvedValueOnce({response:'Your next class is at 10:00.'});
    await completeAI(env(run),input,answered,tools);
    expect(run.mock.calls[2][1].messages.at(-2).tool_calls).toEqual(first.calls);
    // Cloudflare answers 5006 for the whole request when the words of one message are null.
    expect(run.mock.calls[2][1].messages.map((message:{content:unknown})=>message.content)).not.toContain(null);
    expect(run.mock.calls[2][1].messages.at(-2).content).toBe('');
    expect(run.mock.calls[2][1].tools).toEqual(tools);
  });
  it('passes an answer on while it is written and still returns the whole of it', async () => {
    const line = (delta: object, finish: string | null = null) => 'data: ' + JSON.stringify({id:'x',choices:[{index:0,delta,logprobs:null,finish_reason:finish}],usage:{prompt_tokens:1}}) + '\n\n';
    const body = [line({role:'assistant',content:''}),line({reasoning:'thinking'}),line({content:'Voltage is '}),line({content:'the "push".\n'}),line({},'stop'),'data: {"response":"","usage":{"prompt_tokens":9,"completion_tokens":4}}\n\n','data: [DONE]\n\n'].join('');
    // Split in the middle of a line, as a real connection does.
    const bytes = new TextEncoder().encode(body), run = vi.fn().mockResolvedValue(new ReadableStream({start(controller){for(let at=0;at<bytes.length;at+=37)controller.enqueue(bytes.slice(at,at+37));controller.close();}}));
    const heard: string[] = [], result = await completeAI(env(run),{...input,onText:text=>{heard.push(text);}},aiMessages(input));
    expect(heard.join('')).toBe('Voltage is the "push".\n');expect(result).toMatchObject({text:'Voltage is the "push".',calls:[]});
    expect(run.mock.calls[0][1].stream).toBe(true);
  });
  it('joins a tool request that arrives in pieces', async () => {
    const line = (delta: object, finish: string | null = null) => 'data: ' + JSON.stringify({id:'x',choices:[{index:0,delta,logprobs:null,finish_reason:finish}]}) + '\n\n';
    const body = line({tool_calls:[{index:0,id:'call_9',type:'function',function:{name:'find_events',arguments:''}}]})+line({tool_calls:[{index:0,function:{arguments:'{"topic":'}}]})+line({tool_calls:[{index:0,function:{arguments:'"tech"}'}}]},'tool_calls')+'data: [DONE]\n\n';
    const run = vi.fn().mockResolvedValue(new Response(body).body);
    expect((await completeAI(env(run),{...input,onText:()=>undefined},aiMessages(input))).calls).toEqual([{id:'call_9',type:'function',function:{name:'find_events',arguments:'{"topic":"tech"}'}}]);
  });
  it('continues an answer that reached the length limit instead of losing it', async () => {
    const half='Photosynthesis stores light energy as sugar. '.repeat(12);
    const run=vi.fn().mockResolvedValueOnce({choices:[{finish_reason:'length',message:{content:half}}]}).mockResolvedValueOnce({choices:[{finish_reason:'stop',message:{content:'That is the whole process.'}}]});
    const result=await generateAI(env(run),{...input,mode:'explanation'});
    expect(result.text).toBe(half.trim()+' That is the whole process.');expect(run.mock.calls[1][1].messages.at(-1).content).toContain('Continue exactly where you stopped');
  });
  it.each([['3036','AI_PROVIDER_QUOTA'],['3040','AI_PROVIDER_BUSY'],['3007','AI_TIMEOUT'],['5016','AI_MODEL_ACCESS'],['5018','AI_MODEL_ACCESS']])('classifies %s without exposing provider data', async(code,reason)=>{
    const run=vi.fn().mockRejectedValue(new Error(`${code}: PRIVATE_PROVIDER_BODY`));
    await expect(generateAI(env(run),input)).rejects.toMatchObject({reason});
    await expect(generateAI(env(run),input)).rejects.not.toThrow('PRIVATE_PROVIDER_BODY');
  });
  it.each(['transport','invalid-json'])('keeps the primary quota failure when the alternative has a %s failure',async(fault)=>{
    const run=vi.fn().mockRejectedValue(new Error('3036: PRIVATE_PROVIDER_BODY'));
    const fetcher=fault==='transport'?vi.fn().mockRejectedValue(new TypeError('PRIVATE_NETWORK_DETAILS'))
      :vi.fn().mockResolvedValue(new Response('PRIVATE_INVALID_JSON',{status:200}));
    await expect(generateAI({...env(run),HF_TOKEN:'synthetic',HF_CHAT_MODEL:'test/chat'},input,fetcher)).rejects.toMatchObject({reason:'AI_PROVIDER_QUOTA'});
    expect(run).toHaveBeenCalledTimes(1);expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['4006: you have used up your daily free allocation of 10,000 neurons','AI_PROVIDER_QUOTA'],
    ['4006: Service temporarily at capacity','AI_PROVIDER_BUSY'],
    ['4006: PRIVATE_UNKNOWN_ERROR','AI_PROVIDER_UNAVAILABLE'],
  ])('classifies a binding rejection by its known meaning without guessing from the shared error code',async(message,reason)=>{
    await expect(generateAI(env(vi.fn().mockRejectedValue(new Error(message))),input)).rejects.toMatchObject({reason});
  });
  it('rejects empty and token-exhausted native output',async()=>{
    await expect(generateAI(env(native({response:''})),input)).rejects.toMatchObject({reason:'AI_EMPTY_OUTPUT'});
    await expect(generateAI(env(native({response:'Partial',usage:{completion_tokens:3072}})),input)).rejects.toMatchObject({reason:'AI_INCOMPLETE'});
  });
  it('retains the original private pixels when OCR supplies plausible timetable text', async () => {
    const run=native(), toMarkdown=vi.fn().mockResolvedValue([{format:'markdown',data:'Monday, MAT 101, 08:00–09:00, LT 1'}]);
    const result=await generateAI({...env(run),AI:{run,toMarkdown}}, {...input,tier:'pro',media:{mimeType:'image/png',data:btoa('PRIVATE_PIXELS')}});
    expect(result.provider).toBe('workers-ai');
    const files=toMarkdown.mock.calls[0][0]; expect(files[0].blob).toBeInstanceOf(Blob);
    expect(await files[0].blob.text()).toBe('PRIVATE_PIXELS');
    expect(run.mock.calls[0][0]).toBe('@cf/google/gemma-4-26b-a4b-it');
    expect(run.mock.calls[0][1].messages.at(-1).content).toEqual(expect.arrayContaining([
      expect.objectContaining({type:'image_url',image_url:{url:'data:image/png;base64,'+btoa('PRIVATE_PIXELS')}}),
      expect.objectContaining({type:'text',text:expect.stringContaining('MAT 101')}),
    ]));
    expect(run.mock.calls[0][1].image).toBeUndefined();
  });
  it('recovers visually when conversion cannot read a photo', async () => {
    const run=native(),toMarkdown=vi.fn().mockResolvedValue([{format:'error',data:'Unreadable'}]);
    await generateAI({...env(run),AI:{run,toMarkdown}},{...input,media:{mimeType:'image/png',data:btoa('PIXELS')}});
    expect(run.mock.calls[0][0]).toBe('@cf/google/gemma-4-26b-a4b-it');
    expect(run.mock.calls[0][1].messages.at(-1).content).toEqual(expect.arrayContaining([expect.objectContaining({type:'image_url',image_url:{url:'data:image/png;base64,'+btoa('PIXELS')}})]));
    expect(run.mock.calls[0][1].image).toBeUndefined();
  });

});

describe('academic document extraction deadlines', () => {
  it('transcribes isolated timetable pixels with high detail and no flattened OCR',async()=>{
    const run=native(),toMarkdown=vi.fn();
    await generateAI({...env(run),AI:{run,toMarkdown}},{mode:'timetable',prompt:'Read the selected cells',media:{mimeType:'image/jpeg',data:btoa('PRIVATE_PIXELS')}});
    expect(run.mock.calls[0][0]).toBe('@cf/google/gemma-4-26b-a4b-it');
    expect(run.mock.calls[0][1].chat_template_kwargs).toEqual({enable_thinking:false});
    expect(run.mock.calls[0][1].messages.at(-1).content).toEqual(expect.arrayContaining([expect.objectContaining({type:'image_url',image_url:{url:'data:image/jpeg;base64,'+btoa('PRIVATE_PIXELS'),detail:'high'}})]));
    expect(toMarkdown).not.toHaveBeenCalled();
  });
  it('reads a dense image beyond the old 45-second limit and still returns reviewable JSON', async () => {
    vi.useFakeTimers();
    try {
      const output=JSON.stringify({documentType:'class_timetable',entries:[{title:'Mathematics',courseCode:'MAT 101',dayOfWeek:1,startsAt:'08:00',endsAt:'09:00',venue:'LT 1',lecturer:''}],events:[],warnings:[]});
      const run=vi.fn().mockImplementation(()=>new Promise(resolve=>setTimeout(()=>resolve({choices:[{finish_reason:'stop',message:{content:output}}]}),55000)));
      const toMarkdown=vi.fn().mockImplementation(()=>new Promise(resolve=>setTimeout(()=>resolve([{format:'markdown',data:'Monday MAT 101 08:00–09:00 LT 1'}]),15000)));
      const pending=generateAI({AI_ASSISTANT_ENABLED:'true',AI:{run,toMarkdown}},{mode:'timetable',prompt:'',media:{mimeType:'image/jpeg',data:btoa('PRIVATE_PIXELS')}});
      await vi.advanceTimersByTimeAsync(70000);
      expect(JSON.parse((await pending).text).entries[0]).toMatchObject({courseCode:'MAT 101',startsAt:'08:00'});
      expect(run.mock.calls[0][1].chat_template_kwargs).toEqual({enable_thinking:false});
      expect(toMarkdown).not.toHaveBeenCalled();
      expect(run.mock.calls[0][1].temperature).toBe(0);
      expect(run.mock.calls[0][1].messages.at(-1).content.some((part:{type:string})=>part.type==='image_url')).toBe(true);
    } finally {vi.useRealTimers();}
  });
  it('leaves time for the configured alternative after native extraction stalls',async()=>{
    vi.useFakeTimers();
    try{
      const run=vi.fn().mockImplementation(()=>new Promise(()=>{}));
      const fetcher=vi.fn().mockResolvedValue(Response.json({choices:[{finish_reason:'stop',message:{content:'{"entries":[],"events":[],"warnings":[]}'}}]}));
      const pending=generateAI({AI_ASSISTANT_ENABLED:'true',AI:{run},HF_TOKEN:'synthetic',HF_CHAT_MODEL:'test/chat'},{mode:'timetable',prompt:'Monday MAT 101 08:00–09:00'},fetcher);
      await vi.advanceTimersByTimeAsync(120000);
      expect((await pending).provider).toBe('huggingface');expect(fetcher).toHaveBeenCalledTimes(1);expect(run).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it('does not let an unavailable fallback cut off a dense vision response at 60 seconds',async()=>{
    vi.useFakeTimers();
    try {
      const run=vi.fn().mockImplementation(()=>new Promise(resolve=>setTimeout(()=>resolve({choices:[{finish_reason:'stop',message:{content:'{"entries":[],"events":[],"warnings":[]}'}}]}),105000)));
      const fetcher=vi.fn().mockResolvedValue(new Response('provider unavailable',{status:402}));
      const pending=generateAI({AI_ASSISTANT_ENABLED:'true',AI:{run},HF_TOKEN:'synthetic',HF_VISION_MODEL:'test/vision'},{mode:'timetable',prompt:'',media:{mimeType:'image/jpeg',data:btoa('PRIVATE_PIXELS')}},fetcher);
      await vi.advanceTimersByTimeAsync(105000);
      expect((await pending).provider).toBe('workers-ai');expect(fetcher).not.toHaveBeenCalled();expect(run).toHaveBeenCalledTimes(1);
    } finally {vi.useRealTimers();}
  });
});
