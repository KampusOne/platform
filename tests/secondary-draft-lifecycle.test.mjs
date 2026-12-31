import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {randomUUID} from 'node:crypto';
import {hookRenderer,virtualClock} from './helpers/hook-renderer.mjs';
const ts=createRequire(new URL('../server/package.json',import.meta.url))('typescript');
const account='11111111-1111-4111-8111-111111111111',post='22222222-2222-4222-8222-222222222222',media='33333333-3333-4333-8333-333333333333';
function load(relative,modules,globals={}) {
  const exports={},code=ts.transpileModule(readFileSync(new URL('../mobile/'+relative,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  runInNewContext(code,{exports,module:{exports},require:key=>{if(key in modules)return modules[key];throw Error('Missing '+key);},Date,Error,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,process:{env:{}},...globals});return exports;
}
const fields=load('src/lib/draft-fields.ts',{}),photos=load('src/lib/listing-photos.ts',{'./draft-fields':fields}),editor=load('src/lib/calendar-editor.ts',{'./draft-fields':fields}),forms=load('src/lib/form-drafts.ts',{'./draft-fields':fields,'./listing-photos':photos,'./calendar-editor':editor});
const business=load('src/lib/business-draft.ts',{'./draft-fields':fields});
const reminderContract=load('../packages/contracts/src/reminder.ts',{});
const reminder=load('src/lib/kira-reminder.ts',{'../../../packages/contracts/src/reminder':reminderContract});
const personalActions=load('src/lib/kira-personal-actions.ts',{'../../../packages/contracts/src/reminder':reminderContract,'./kira-blocks':load('src/lib/kira-blocks.ts',{})});
const policy=load('src/lib/request-policy.ts',{});
function harness(screen,{initialDraft,readFails=false,persistFails=false,clearFails=false,commit,upload,refreshFails=false,params={},calendarRows=[],read,editorDraft,calendarCopyFails=false,calendarCopyHangs=false,uploadPhoto,pick,aiStatus,scheduleAlarms=async()=>true}={}) {
  const host=hookRenderer(),time=virtualClock(),records=new Map(),writes=[],clears=[],requests=[],routes=[],kept=[];let tree,reads=0,uploads=0,revision=1;
  const key=screen==='business-profile-edit'?'business-profile-draft.'+account+'.'+post:screen==='academic-calendar'?'calendar-local.'+account:screen==='ai'?'ai-workspace-v3.'+account+'.ask':screen==='publishing-create'?'publisher-draft.v2.'+account:'answer-draft.'+account+'.'+post;
  if(initialDraft)records.set(key,initialDraft);
  if(editorDraft)records.set("calendar-editor-draft."+account,editorDraft);
  const device={getDeviceCacheRevision:()=>revision,readOwnedDraft:async key=>{if(readFails)throw Error('The encrypted draft could not be read. Its saved copy has been kept.');return records.get(key)??null;},saveOwnedDraft:async(key,value)=>{writes.push({key,value});records.set(key,value);if(persistFails||(clearFails&&value===null))throw Error('Device storage full. Keep this screen open.');return'device';},writeCache:async(key,value)=>{records.set(key,value);if(screen==='academic-calendar'){writes.push({key,value});if(persistFails||calendarCopyFails)throw Error('Device storage full. Keep this screen open.');if(calendarCopyHangs)return new Promise(()=>{});}if(value===null)clears.push(key);}};
  const hookModules={'react':host.react,'./device-cache':device,'./request-policy':policy};
  const globals={setTimeout:time.schedule,clearTimeout:time.cancel,setInterval:time.schedule,clearInterval:time.cancel};
  const restore=load('src/lib/use-owned-draft-restore.ts',hookModules,globals),save=load('src/lib/use-owned-draft-save.ts',hookModules,globals);
  const theme={text:'#29231F',textMuted:'#9A8D84',deepBrand:'#A8462E',brand:'#A8462E',error:'#A8462E',font:{body:'Inter',semibold:'Inter',display:'Lato'}};
  class ApiError extends Error {}
  const api=async(path,init)=>{
    if(path==='/v1/student/publishing/capabilities')return{formats:['POLL','QA','ANONYMOUS_QA']};
    if(path==='/v1/ai/status'&&aiStatus)return aiStatus(init);
    if(path==='/v1/ai/status')return{enabled:true,tier:'standard',capabilities:{text:true,images:true,documents:true},study:{limit:3,remaining:3},subscription:{checkoutEnabled:false}};
    if(['POST','PATCH','PUT'].includes(init?.method)) {requests.push({path,method:init.method,body:JSON.parse(init.body),signal:init.signal,onLive:init.onLive});return commit?commit(requests.at(-1),requests.length,ApiError):screen==='ai'?{requestId:requests.at(-1).body.idempotencyKey,text:'A retained answer'}:{id:post,status:'PENDING'};}
    if(read)return read(path,init,ApiError);
    if(path.startsWith('/v1/calendar/requests/'))return{state:'missing',event:null};
    if(screen==='business-profile-edit')return{profile:businessProfile,editable:true};
    reads++;if(refreshFails&&reads>1)throw Error('Refresh unavailable; try again.');
    if(screen==='academic-calendar')return{events:calendarRows};
    return{post:{id:post,format:'QA',body:'Campus question',is_owner:false,closes_at:null},answers:[],options:[]};
  };
  const router={replace:value=>routes.push(value),push:value=>routes.push(value),canGoBack:()=>true,back(){routes.push("back");}};
  let reset=()=>{};
  device.hasDeviceCacheSession=()=>true;
  device.onDeviceCacheReset=fn=>{reset=fn};
  device.draftAcknowledgement=k=>{const owner=revision, value=records.get(k);return ()=>{
    if (owner===revision && value===records.get(k)) void device.writeCache(k,null);
  }};
  const publishing=load('src/lib/publishing.ts',hookModules,globals);
  const modules={
    '@/src/lib/publishing':publishing,
    'react':host.react,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:'Fragment'},
    "@/src/components/responsive-input":{ResponsiveInput:"TextInput"},
    'react-native':{Pressable:'Pressable',Text:'Text',View:'View',TextInput:'TextInput',KeyboardAvoidingView:'KeyboardAvoidingView',Image:'Image',Platform:{OS:'android'},StyleSheet:{create:value=>value,hairlineWidth:1},Linking:{openURL:async()=>true}},
    'react-native-safe-area-context':{SafeAreaView:'SafeAreaView'},'@/src/components/kira-mark':{KiraMark:'KiraMark'},'@expo/vector-icons':{Ionicons:'Ionicons'},'expo-crypto':{randomUUID},'expo-router':{router,useLocalSearchParams:()=>({id:post,...params}),useFocusEffect:fn=>host.react.useEffect(fn,[fn])},
    '@/src/auth/auth-context':{useAuth:()=>({user:{id:account,universityId:'A',roles:['STUDENT'],operatorRoles:[]},profile:{first_name:'Student'}})},
    '@/src/lib/appearance':{useAppearance:()=>({theme}),useThemeStyles:()=>({theme,styles:new Proxy({},{get:()=>({})})})},
    '@/src/lib/api':{api,ApiError,currentApiUrl:()=> 'https://api.example.invalid',clearApiCache(){}},'@/src/lib/calendar-editor':editor,'@/src/lib/calendar-sync':load('src/lib/calendar-sync.ts',{'./api':{api,ApiError},'./calendar-recovery':load('src/lib/calendar-recovery.ts',{})}),'@/src/lib/business-draft':business,'@/src/lib/feed-posts':{validPostId:value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value)},'@/src/components/profile-avatar':{ProfileAvatar:'ProfileAvatar'},'@/src/components/media-image':{MediaImage:'MediaImage'},'@/src/lib/screen-read':{refreshScreenRead:async(path,apply)=>{const result=await api(path);apply(result);return result;}},'@/src/lib/private-cache-migration':{readMigratedPrivateCache:async(_legacy,key)=>device.readOwnedDraft(key)},'@/src/lib/calendar-recovery':load('src/lib/calendar-recovery.ts',{}),'@/src/components/academic-import-usage':{AcademicImportUsage:'AcademicImportUsage'},'@/src/components/bulk-selection':{useBulkSelection:()=>({}),BulkMenu:'BulkMenu',BulkToolbar:'BulkToolbar',SelectionCheckbox:'SelectionCheckbox'},'@/src/lib/device-cache':device,'@/src/lib/request-policy':{cacheScopeForUser:()=> 'verified-scope'},
    '@/src/lib/use-owned-draft-restore':restore,'@/src/lib/use-owned-draft-save':save,'@/src/lib/form-drafts':forms,
    '@/src/components/draft-recovery':{DraftRecovery:'DraftRecovery'},'@/src/components/toolkit':{ToolPage:'ToolPage',ToolButton:'ToolButton',ToolField:'ToolField'},'@/src/components/skeleton':{ScreenSkeleton:'ScreenSkeleton',SkeletonBlock:'SkeletonBlock',ListSkeleton:'ListSkeleton'},
    '@/src/components/product-ui':{EmptyResult:'EmptyResult'},'@/src/components/keyboard-viewport':{KeyboardScrollView:'ScrollView',KeyboardModal:'Modal'},
    '@/src/lib/use-active-screen':{useActiveScreen:()=>true},'@/src/lib/digital-billing-policy':{isPlayDistribution:()=>false},'@/src/lib/shared-links':{},'@/src/lib/share-content':{},'expo-clipboard':{},
    '@/src/components/class-breaks':{BreakEditor:'BreakEditor'},
    '@/src/components/academic-roadmap':{AcademicRoadmap:'AcademicRoadmap'},
    '@/src/lib/alarm-refresh':{markTimetableChanged:async()=>{}},'@/src/lib/screen-read':{refreshScreenRead:async(path,publish)=>{const data=await api(path);publish(data);return data;}},
    '@/src/components/kira-design':{KiraSwitch:'KiraSwitch',TypingBubble:'TypingBubble',WorkStatus:'WorkStatus',HistoryCover:'HistoryCover',Bloom:'Bloom',Welcome:'Welcome',Reveal:'Reveal',useInk:()=>({ink:theme.text,paper:'#fff',clay:theme.brand})},
    '@/src/components/kira-narration':{Narration:'Narration'},'@/src/lib/browser-speech':{browserSpeaks:()=>false},
    '@/src/components/visual-system':{useReducedMotionPreference:()=>false},
    '@/src/components/kira-voice-input':{KiraVoiceInput:'KiraVoiceInput'},'@/src/components/kira-live-answer':{KiraLiveAnswer:'KiraLiveAnswer'},'@/src/components/kira-memory':{KiraMemory:'KiraMemory'},
    '@/src/lib/live-answer':load('src/lib/live-answer.ts',{}),'@/src/lib/offline-alarms':{isConnectionProblem:error=>error?.code==='NETWORK_UNAVAILABLE',keepAlarm:async(fields,id)=>{kept.push({...fields,id});return{id,alarms:[{id,label:fields.label,fires_at:fields.firesAt,days:fields.days,enabled:true}]};}},
    '@/src/components/import-progress':{ImportProgress:'ImportProgress',useImportProgress:()=>{const[stage,setStage]=host.react.useState(null);return{stage,setStage,failureStage:'uploading'};}},
    '@/src/components/attachment-preview':{AttachmentPreview:'AttachmentPreview'},'@/src/components/study-answer':{StudyAnswer:'StudyAnswer'},'@/src/components/ai-edge-glow':{AIEdgeGlow:'AIEdgeGlow'},'@/src/components/toast':{useToast:()=>()=>{}},'@/src/lib/alarms':{syncAlarms:scheduleAlarms},
    '@/src/lib/kira-reminder':reminder,
    '@/src/lib/kira-play-intent':load('src/lib/kira-play-intent.ts',{}),
    '@/src/lib/kira-personal-actions':personalActions,
    '@/src/lib/notebook-store':{notebookStore(){throw Error('Unexpected notebook access in the draft lifecycle fixture.');}},
    '@/src/lib/kira-allowances':load('src/lib/kira-allowances.ts',{}),
    '@/src/lib/plan-cards':load('src/lib/plan-cards.ts',{}),
    '@/src/lib/kira-request':{requestKiraResult:async args=>args.submit()},
    '@/src/lib/uploads':{pickPhoto:async kind=>pick?pick(kind):({uri:'file://'+kind+'.jpg',width:200,height:200,name:kind+'.jpg',type:'image/jpeg',ownerRevision:revision}),uploadPreparedPhoto:async(...args)=>{uploads++;return uploadPhoto?uploadPhoto(...args):{id:media,url:'https://api.example.invalid/v1/media/'+media,kind:'product',private:false};},pickAndUpload:async()=>null,pickAttachment:async()=>({name:'Lecture.pdf',type:'application/pdf',size:18*1024*1024,uri:'file://private-lecture.pdf'}),uploadAttachment:async(...args)=>{uploads++;return upload?upload(...args):{...args[0],mediaId:media};}},
  };
  const component=load('app/'+screen+'.tsx',modules,globals).default;
  const render=()=>host.render(()=>{let node=component();while(typeof node.type==='function')node=node.type(node.props);tree=node;return node;});
  const nodes=value=>Array.isArray(value)?value.flatMap(nodes):value&&typeof value==='object'?[value,...nodes(value.props?.children)]:[];
  const by=(type,label)=>nodes(tree).find(node=>node.type===type&&(label===undefined||node.props.label===label||node.props.accessibilityLabel===label));
  async function settle(delay=0){await time.advance(delay);for(let i=0;i<3;i++){render();await time.advance(0);}}
  function pressText(label){const button=nodes(tree).find(node=>node.type==='Pressable'&&nodes(node.props.children).some(child=>child.type==='Text'&&child.props.children===label));assert.ok(button,'Missing button '+label);button.props.onPress();}
  async function edit(value='My work'){
    if(screen==='publishing-create')by('TextInput','Poll title').props.onChangeText(value);
    else if(screen==='publishing-post')by('ToolField','Your answer').props.onChangeText(value);
    else if(screen==='academic-calendar')by('ToolField','Title').props.onChangeText(value);
    else if(screen==='business-profile-edit')by('ToolField','Business name').props.onChangeText(value);
    else by('TextInput','Message Kira').props.onChangeText(value);
    await settle();
  }
  function submit(){
    if(screen==='business-profile-edit')by('ToolButton','Save business profile').props.onPress();
    else if(screen==='academic-calendar')pressText('Add to calendar');
    else if(screen==='publishing-create')by('Pressable','Publish').props.onPress();
    else if(screen==='publishing-post'){
      const consent=nodes(tree).find(node=>node.props?.accessibilityRole==='checkbox');
      if(!consent.props.accessibilityState.checked&&!consent.props.disabled){consent.props.onPress();render();}
      by('ToolButton','Send private answer').props.onPress();
    }else by('KiraVoiceInput').props.onSend();
  }
  render();return{kept,host,time,publishing,render,settle,edit,submit,by,records,writes,clears,requests,routes,key,pressText,all:()=>nodes(tree),uploads:()=>uploads,setRevision:value=>{revision=value;reset();}};
}
test('Kira retries status automatically and keeps an exhausted chat draft without sending', async()=>{
  let calls=0;
  const h=harness('ai',{aiStatus:init=>{
    assert.equal(init.cache,'no-store');
    if(++calls===1)throw Error('Offline');
    return {enabled:true,tier:'standard',askSession:{windowMinutes:15,limit:12,remaining:0,resetsAt:new Date(Date.now()+60000).toISOString()},study:{limit:3,remaining:2},subscription:{paidTier:null}};
  }});
  await h.settle();await h.edit('Read my notes');await h.settle(5001);
  assert.equal(calls,2);
  assert.equal(h.by('KiraVoiceInput').props.sendDisabled,true);
  assert.ok(h.all().some(node=>node.type==='Text'&&JSON.stringify(node.props.children)?.includes('Chat limit reached')));
  assert.equal(h.by('Pressable','Check AI availability'),undefined);
  h.submit();await h.settle();assert.equal(h.requests.length,0);
  assert.equal(h.by('TextInput','Message Kira').props.value,'Read my notes');
  h.host.unmount();
});
test('Kira only blocks exhausted study tools and preserves an idempotent replay',async()=>{
  const aiStatus=()=>({enabled:true,tier:'pro',askSession:{windowMinutes:15,limit:60,remaining:1},study:{limit:100,remaining:0},subscription:{paidTier:'pro'}});
  const h=harness('ai',{params:{mode:'summary'},aiStatus});
  await h.settle();await h.edit('Summarize this');h.submit();await h.settle();
  assert.equal(h.requests.length,0);
  assert.ok(h.all().some(node=>node.type==='Text'&&JSON.stringify(node.props.children)?.includes('100 generations this month')));
  h.host.unmount();
  const replay=harness('ai',{initialDraft:{prompt:'Retry',mode:'study',tier:'pro',key:post,pending:true},aiStatus:()=>({...aiStatus(),askSession:{windowMinutes:15,limit:60,remaining:0}})});
  await replay.settle();replay.submit();await replay.settle();
  assert.equal(replay.requests[0].body.idempotencyKey,post);
  replay.host.unmount();
});
test('unreadable publishing and Kira drafts stay locked without empty autosaves or submit requests',async()=>{
  for(const screen of ['publishing-create','publishing-post','ai']){
    const h=harness(screen,{readFails:true});await h.settle(500);
    assert.match(h.by('DraftRecovery').props.error,/saved copy has been kept/);assert.equal(h.writes.length,0);assert.equal(h.requests.length,0);
    if(screen==='publishing-create')assert.equal(h.by('Pressable','Publish').props.disabled,true);
    else if(screen==='publishing-post')assert.equal(h.by('ToolField','Your answer').props.editable,false);
    else assert.equal(h.by('TextInput','Message Kira').props.editable,false);
    h.host.unmount();
  }
});
async function poll(h) {await h.settle();await h.edit('Which study room?');for(const[label,value]of [['Poll option 1','Library'],['Poll option 2','Department']])h.by('TextInput',label).props.onChangeText(value);await h.settle();}
test('publishing storage failure keeps the edited poll and sends no create request',async()=>{
  const h=harness('publishing-create',{persistFails:true});await poll(h);h.submit();await h.settle();
  assert.equal(h.requests.length,0);assert.equal(h.clears.length,0);assert.equal(h.by('TextInput','Poll title').props.value,'Which study room?');assert.equal(h.by('TextInput','Poll title').props.editable,true);h.host.unmount();
});
test('a failed poll submit retains its exact request and closing date while duplicate retry taps send one request',async()=>{
  let finish;const h=harness('publishing-create',{commit:(_request,n)=>n===1?Promise.reject(Error('Network interrupted')):new Promise(resolve=>{finish=resolve;})});
  await poll(h);h.submit();await h.settle();assert.deepEqual(h.routes,["back"]);
  const failed=h.publishing.publicationSnapshot()[0];assert.equal(failed.state,"failed");
  h.publishing.retryPublication(failed.id);h.publishing.retryPublication(failed.id);
  await h.settle();assert.equal(h.requests.length,2);
  assert.equal(h.requests[0].body.requestId,h.requests[1].body.requestId);assert.equal(h.requests[0].body.closesAt,h.requests[1].body.closesAt);
  finish({id:post});await h.settle(500);assert.equal(h.records.get(h.key),null);assert.equal(h.routes.length,1);h.host.unmount();
});
test('a poll receipt after leaving cannot clear a saved draft or navigate the next session',async()=>{
  let finish;const h=harness('publishing-create',{commit:()=>new Promise(resolve=>{finish=resolve;})});await poll(h);h.submit();await h.settle();assert.deepEqual(h.routes,['back']);h.host.unmount();
  h.setRevision(2);finish({id:post});await h.time.advance(0);assert.equal(h.clears.length,0);assert.deepEqual(h.routes,['back']);assert.equal(h.publishing.publicationSnapshot().length,0);
});
test('private answer storage failure retains text and fresh consent without posting',async()=>{
  const h=harness('publishing-post',{persistFails:true});await h.settle();await h.edit('My private answer');
  h.submit();await h.settle();assert.equal(h.requests.length,0);assert.equal(h.by('ToolField','Your answer').props.value,'My private answer');assert.equal(h.by('ToolField','Your answer').props.editable,true);h.host.unmount();
});
test('a confirmed private answer clears once, survives refresh failure, and permits a new draft',async()=>{
  const h=harness('publishing-post',{refreshFails:true});await h.settle();await h.edit('Private response');h.submit();h.submit();await h.settle(500);
  assert.equal(h.requests.length,1);assert.equal(h.clears.length,1);assert.equal(h.records.get(h.key),null);assert.equal(h.by('ToolField','Your answer').props.value,'');
  await h.edit('Another answer');await h.settle(400);assert.equal(h.records.get(h.key).body,'Another answer');assert.notEqual(h.requests[0].body.requestId,h.records.get(h.key).requestId);h.host.unmount();
});
test('an answer receipt after unmount does not clear primary work',async()=>{
  let finish;const h=harness('publishing-post',{commit:()=>new Promise(resolve=>{finish=resolve;})});await h.settle();await h.edit();h.submit();await h.settle();h.host.unmount();finish({status:'PENDING'});await h.time.advance(0);assert.equal(h.clears.length,0);
});
test('Kira refuses submission on save failure and retains the visible question',async()=>{
  const h=harness('ai',{persistFails:true});await h.settle();await h.edit('Explain my lecture');h.submit();await h.settle();
  assert.equal(h.requests.length,0);assert.equal(h.by('TextInput','Message Kira').props.value,'Explain my lecture');assert.equal(h.by('TextInput','Message Kira').props.editable,true);h.host.unmount();
});
test('an uploaded Kira file survives extraction failure without persisting signed URLs or local bytes',async()=>{
  const h=harness('ai',{upload:async(file,_user,_prompt,_tier,_progress,options)=>{options.onUploaded({...file,mediaId:media,sourceText:'Private extracted bytes'});throw Error('Extraction unavailable');}});
  await h.settle();await h.edit('Explain the lecture');h.by('KiraVoiceInput').props.onAttach();await h.settle();h.submit();await h.settle(400);
  assert.equal(h.requests.length,0);const saved=h.records.get(h.key);assert.equal(saved.prompt,'Explain the lecture');assert.equal(saved.attachment.mediaId,media);assert.equal(saved.attachment.uri,undefined);assert.equal(saved.attachment.sourceText,undefined);assert.ok(h.by('AttachmentPreview'));h.host.unmount();
});
test("Kira shows typing then opens campus suggestions and keeps feedback icons small", async()=>{
  let finish;
  const h=harness("ai",{commit:()=>new Promise(resolve=>{finish=resolve;})});
  await h.settle(); await h.edit("I'm struggling with GET205"); h.submit(); await h.settle();
  assert.ok(h.by("KiraLiveAnswer"));
  assert.equal(h.by("KiraLiveAnswer").props.notice,undefined,"a chat question is quick");
  const path="/learning-preview?id="+media;
  finish({requestId:post,text:"Try a worked example.",cards:[
    {id:media,title:"Signals",kind:"material",subtitle:"GET205",path},
    {id:account,title:"Blocked link",kind:"material",subtitle:"GET205",path:"https://example.invalid"},
  ]});
  await h.settle(500);
  assert.equal(h.by("KiraLiveAnswer"),undefined);
  h.by("Pressable","Signals").props.onPress();
  h.by("Pressable","Blocked link").props.onPress();
  assert.deepEqual(h.routes,[path]);
  assert.equal(h.by("Pressable","Copy answer").props.children.props.size,15);
  assert.equal(h.by("Pressable","Share answer").props.children.props.color,"#9A8D84");
  h.host.unmount();
});
test('an answer is shown while it is written, and the saved answer takes its place without moving',async()=>{
  let finish;const h=harness('ai',{commit:()=>new Promise(resolve=>{finish=resolve;})});
  await h.settle();await h.edit('Explain Thevenin');h.submit();await h.settle();
  const live=h.by('KiraLiveAnswer').props.feed,[request]=h.requests;
  request.onLive({t:'wait'});request.onLive({t:'note',v:'Working it out'});await new Promise(resolve=>setTimeout(resolve,80));
  assert.deepEqual({...live.get()},{text:'',note:'Working it out'});
  request.onLive({t:'text',v:'Think of a black box '});await new Promise(resolve=>setTimeout(resolve,80));
  assert.deepEqual({...live.get()},{text:'Think of a black box ',note:''});
  finish({requestId:request.body.idempotencyKey,text:'Think of a black box with two terminals.'});await h.settle(500);
  assert.equal(h.by('KiraLiveAnswer'),undefined);
  assert.equal(h.by('StudyAnswer').props.value,'Think of a black box with two terminals.');
  assert.equal(h.by('Reveal').props.still,true);
  assert.equal(live.get().text,'','nothing is left for the next question');
  request.onLive({t:'text',v:'late'});await new Promise(resolve=>setTimeout(resolve,80));
  h.host.unmount();
});
test('Study says how long an answer can take, in the words staff chose',async()=>{
  const aiStatus=()=>({enabled:true,tier:'standard',studyNotice:'This can take up to 5 minutes.',study:{limit:3,remaining:3},subscription:{paidTier:null}});
  const h=harness('ai',{params:{mode:'summary'},aiStatus,commit:()=>new Promise(()=>{})});
  await h.settle();await h.edit('Summarize this');h.submit();await h.settle();
  assert.equal(h.by('KiraLiveAnswer').props.notice,'This can take up to 5 minutes.');
  h.host.unmount();
});
test('an alarm asked for without a network is kept on the phone and set there',async()=>{
  const scheduled=[];
  const h=harness('ai',{commit:async(_request,_count,ApiError)=>{throw Object.assign(new ApiError('offline'),{code:'NETWORK_UNAVAILABLE'});},scheduleAlarms:async(records,_force,id)=>{scheduled.push([records.map(alarm=>alarm.id),id]);return true;}});
  await h.settle();
  await h.by('KiraVoiceInput').props.onSendTranscript("I'm going to the market, set an alarm for me in 15 minutes.");
  await h.settle();
  assert.equal(h.kept.length,1);assert.equal(h.kept[0].label,'Market');
  assert.equal(h.kept[0].id,h.requests[0].body.clientRequestId,'the account hears about the same alarm later');
  assert.deepEqual(scheduled,[[[h.kept[0].id],h.kept[0].id]]);
  assert.match(h.by('StudyAnswer').props.value,/Market alarm set for .*It rings even without a network/);
  h.host.unmount();
});
test('a completed Kira request cannot resurrect its old draft and the next typed question autosaves',async()=>{
  const h=harness('ai');await h.settle();await h.edit('First question');h.submit();h.submit();await h.settle(500);
  assert.equal(h.requests.length,1);assert.equal(h.records.get(h.key),null);assert.ok(h.by('StudyAnswer'));await h.edit('Next question');await h.settle(400);assert.equal(h.records.get(h.key).prompt,'Next question');h.host.unmount();
});
test('leaving Kira aborts its request and ignores the late answer without erasing the draft',async()=>{
  let finish;const h=harness('ai',{commit:()=>new Promise(resolve=>{finish=resolve;})});await h.settle();await h.edit();h.submit();await h.settle();h.host.unmount();assert.equal(h.requests[0].signal.aborted,true);finish({requestId:h.requests[0].body.idempotencyKey,text:'Late'});await h.time.advance(0);assert.equal(h.clears.length,0);
});
test('Kira restores existing work ahead of a link question and never trusts a cached Pro plan',async()=>{
  const h=harness('ai',{initialDraft:{prompt:'Existing draft',mode:'study',tier:'pro',key:post},params:{question:'Question from a link'}});await h.settle();assert.equal(h.by('TextInput','Message Kira').props.value,'Existing draft');await h.settle(400);assert.equal(h.records.get(h.key).tier,'standard');h.host.unmount();
});
test('a recovered Kira manual retry keeps the original thread and request identity after a failed response',async()=>{
  const h=harness('ai',{initialDraft:{prompt:'Follow-up question',mode:'study',tier:'standard',key:post,pending:true,replyTo:media},commit:()=>Promise.reject(Error('Network interrupted'))});
  await h.settle();h.submit();await h.settle(400);assert.equal(h.requests[0].body.idempotencyKey,post);assert.equal(h.requests[0].body.replyTo,media);assert.equal(h.records.get(h.key).pending,true);assert.equal(h.records.get(h.key).replyTo,media);
  await h.edit('A changed question');await h.settle(400);assert.notEqual(h.records.get(h.key).key,post);assert.equal(h.records.get(h.key).pending,undefined);h.host.unmount();
});
test('ordinary Kira composer recovery starts fresh even if obsolete thread metadata is present',async()=>{
  const h=harness('ai',{initialDraft:{prompt:'Unsubmitted question',mode:'study',tier:'standard',key:post,replyTo:media}});await h.settle();h.submit();await h.settle();assert.equal(h.requests[0].body.replyTo,undefined);h.host.unmount();
});
test('secondary draft decoders preserve IDs and partial input while rejecting malformed shapes',()=>{
  const publisher=forms.restorePublisherDraft({format:'POLL',anonymousPoll:true,body:'My question',options:['','unfinished'],hours:'24',requestId:post});assert.equal(publisher.requestId,post);assert.equal(publisher.options[0],'');
  assert.equal(forms.restoreAnswerDraft({body:'Draft',requestId:post}).body,'Draft');
  const kira=forms.restoreKiraDraft({prompt:'Lecture',mode:'summary',tier:'pro',key:post,attachment:{name:'Lecture.pdf',type:'application/pdf',mediaId:media,uri:'https://private.invalid/signed',sourceText:'Secret'}});assert.equal(kira.attachment.mediaId,media);assert.equal(kira.attachment.uri,undefined);assert.equal(kira.attachment.sourceText,undefined);
  for(const[parse,value]of [[forms.restorePublisherDraft,{format:'POLL',anonymousPoll:true,body:'',options:[1,2],hours:'24'}],[forms.restorePublisherDraft,{format:'POLL',anonymousPoll:true,options:['a','b'],hours:'9999'}],[forms.restoreAnswerDraft,{body:42}],[forms.restoreKiraDraft,{prompt:'Draft',mode:'admin',tier:'pro'}]])assert.throws(()=>parse(value));
});
const businessProfile={agentType:'VENDOR',displayName:'Campus kitchen',biography:'Fresh food',categories:['Food'],phone:null,whatsapp:null,pickupLocation:null,profileImageUrl:null,coverImageUrl:null,avatarMediaId:null,coverMediaId:null,revision:'2026-10-12 10:00:00.123456+00'};
const calendarEvent={id:media,title:'Saved semester date',starts_on:'2026-11-05',ends_on:'2026-11-05',semester:'First semester'};
test('calendar opens on school dates only, deduplicates and sorts without touching private drafts',async()=>{
 const h=harness('academic-calendar',{readFails:true,calendarRows:[calendarEvent,calendarEvent,{...calendarEvent,id:post,starts_on:'2026-10-01'},null]});await h.settle();
 const road=h.by("AcademicRoadmap");assert.equal(road.props.events.length,2);assert.equal(road.props.events[0].id,post);assert.equal(road.props.manage,undefined);
 assert.equal(h.by('ToolField'),undefined);assert.equal(h.by('Pressable','Add a date'),undefined);assert.equal(h.writes.length+h.clears.length+h.requests.length,0);
});
test('calendar empty and offline states only offer refresh, never a calendar editor',async()=>{
 for(const options of [{calendarRows:[]},{read:async()=>{throw Error("Offline")}}]){
 const h=harness('academic-calendar',options);await h.settle();
 assert.ok(h.by('ToolButton',options.read?'Try again':'Refresh'));assert.equal(h.by('ToolField'),undefined);assert.equal(h.requests.length,0);
 }
});
test('malformed archived personal date arrays are still rejected',()=>{
 assert.throws(()=>forms.restorePersonalCalendar(JSON.stringify([{...calendarEvent,id:'../account'}])));
 assert.throws(()=>forms.restorePersonalCalendar(JSON.stringify([calendarEvent,calendarEvent])));
 assert.throws(()=>forms.restorePersonalCalendar(JSON.stringify([calendarEvent,null])));
});
test('business drafts restore partial text, require fresh server access, and preserve native photo metadata',async()=>{
  const base=business.businessFields(businessProfile),saved={fields:{...base,displayName:'My unfinished name',phone:'080'},base,revision:businessProfile.revision,photos:{avatar:{uri:'file://private-avatar.jpg',width:200,height:200,name:'avatar.jpg',type:'image/jpeg',ownerRevision:999}}};
  const h=harness('business-profile-edit',{initialDraft:saved,read:async()=>{throw Error('Offline');}});await h.settle(400);await h.settle(400);assert.equal(h.by('ToolField','Business name').props.value,'My unfinished name');assert.equal(h.by('ToolField','Public phone number (optional)').props.value,'080');assert.equal(h.by('ToolButton','Save business profile').props.disabled,true);assert.equal(h.records.get(h.key).photos.avatar.ownerRevision,undefined);h.host.unmount();
});
test('business draft read failure blocks blank writes and profile mutations',async()=>{
  const h=harness('business-profile-edit',{readFails:true});await h.settle(400);assert.match(h.by('DraftRecovery').props.error,/saved copy has been kept/);assert.equal(h.writes.length,0);assert.equal(h.requests.length,0);h.host.unmount();
});
test('business draft storage failure keeps edits without uploads or profile mutation',async()=>{
  const h=harness('business-profile-edit',{persistFails:true});await h.settle();await h.edit('Edited kitchen');h.submit();await h.settle();assert.equal(h.by('ToolField','Business name').props.value,'Edited kitchen');assert.equal(h.requests.length,0);assert.equal(h.uploads(),0);h.host.unmount();
});
test('business photo receipts survive a failed profile request and are reused on a manual retry',async()=>{
  const h=harness('business-profile-edit',{commit:async(_request,n)=>{if(n===1)throw Error('Network interrupted');return{saved:true};}});await h.settle();await h.edit('Edited kitchen');h.by('Pressable','Choose business profile photo').props.onPress();await h.settle();h.submit();h.submit();await h.settle(400);
  assert.equal(h.uploads(),1);assert.equal(h.requests.length,1);assert.equal(h.records.get(h.key).fields.avatarMediaId,media);assert.equal(h.records.get(h.key).photos.avatar,undefined);h.submit();await h.settle(400);assert.equal(h.uploads(),1);assert.equal(h.requests.length,2);assert.equal(h.requests[1].body.avatarMediaId,media);assert.equal(h.records.get(h.key),null);assert.equal(h.routes.length,1);h.host.unmount();
});
test('business editing resolves conflicts before uploads and requires the displayed revision to overwrite',async()=>{
  let online=businessProfile;const h=harness('business-profile-edit',{read:async()=>({profile:online,editable:true})});await h.settle();await h.edit('My edits');online={...businessProfile,displayName:'Newer online kitchen',revision:'2026-10-12 11:00:00.123456+00'};h.submit();await h.settle();assert.equal(h.requests.length,0);assert.ok(h.by('ToolButton','Use online profile'));
  online={...online,displayName:'Changed again',revision:'2026-10-12 12:00:00.123456+00'};h.by('ToolButton','Save my edits').props.onPress();await h.settle();assert.equal(h.requests.length,0);assert.equal(h.by('ToolField','Business name').props.value,'My edits');h.by('ToolButton','Save my edits').props.onPress();await h.settle();assert.equal(h.requests.length,1);assert.equal(h.requests[0].body.expectedRevision,online.revision);h.host.unmount();
});
test('a late business picker or upload cannot cross an account or campus session change',async()=>{
  let finish;const h=harness('business-profile-edit',{pick:()=>new Promise(resolve=>{finish=resolve;})});await h.settle();h.by('Pressable','Choose business profile photo').props.onPress();await h.settle();h.setRevision(2);h.host.unmount();finish({uri:'file://old-owner.jpg',width:10,height:10,name:'avatar.jpg',type:'image/jpeg'});await h.time.advance(0);assert.equal(h.uploads(),0);assert.equal(h.requests.length,0);
  let uploaded;const u=harness('business-profile-edit',{uploadPhoto:()=>new Promise(resolve=>{uploaded=resolve;})});await u.settle();await u.edit('Edited');u.by('Pressable','Choose business profile photo').props.onPress();await u.settle();u.submit();await u.settle();u.setRevision(2);u.host.unmount();uploaded({id:media,url:'https://api.example.invalid/v1/media/'+media});await u.time.advance(0);assert.equal(u.requests.length,0);assert.equal(u.records.get(u.key).fields.avatarMediaId,null);
});
test('business draft decoding strips permissions and browser bytes, rejects malformed native references',()=>{
  const base=business.businessFields(businessProfile),draft=business.businessDraft(base,base,businessProfile.revision,{avatar:{uri:'data:image/jpeg;base64,PRIVATE',width:20,height:20,name:'a.jpg',type:'image/jpeg'}},[]);
  assert.equal(draft.photos.avatar,undefined);assert.equal(draft.missingPhotos[0],'avatar');const restored=business.restoreBusinessDraft({...draft,editable:true,roles:['ADMIN'],bankAccount:'secret'});assert.equal(restored.editable,undefined);assert.equal(restored.bankAccount,undefined);assert.equal(restored.roles,undefined);
  assert.throws(()=>business.restoreBusinessDraft({...draft,photos:{avatar:{uri:'https://private.invalid/signed',width:20,height:20,name:'a.jpg',type:'image/jpeg'}}}));
});
test('a failed business response confirmed by a fresh owner read does not issue another profile update',async()=>{
  let online=businessProfile;const h=harness('business-profile-edit',{read:async()=>({profile:online,editable:true}),commit:async request=>{online={...businessProfile,...request.body,revision:'2026-10-12 13:00:00.123456+00'};throw Error('Response interrupted');}});await h.settle();await h.edit('Saved despite interruption');h.submit();await h.settle();h.submit();await h.settle();assert.equal(h.requests.length,1);assert.equal(h.records.get(h.key),null);assert.equal(h.routes.length,1);h.host.unmount();
});
test('a late business update receipt cannot clear the draft or navigate after leaving',async()=>{
  let finish;const h=harness('business-profile-edit',{commit:()=>new Promise(resolve=>{finish=resolve;})});await h.settle();await h.edit('My pending business edits');h.submit();await h.settle();h.host.unmount();finish({saved:true});await h.time.advance(0);assert.equal(h.records.get(h.key).fields.displayName,'My pending business edits');assert.equal(h.routes.length,0);
});
test('business confirmation stays truthful when device cleanup fails and finishing retries never repeat the update',async()=>{
  const h=harness('business-profile-edit',{clearFails:true});await h.settle();await h.edit('Confirmed kitchen');h.submit();await h.settle();assert.equal(h.requests.length,1);assert.equal(h.by('ToolButton','Save business profile'),undefined);assert.ok(h.by('ToolButton','Retry finishing'));assert.equal(h.by('ToolField','Business name').props.editable,false);h.by('ToolButton','Retry finishing').props.onPress();await h.settle();assert.equal(h.requests.length,1);assert.equal(h.routes.length,0);h.host.unmount();
});

test('on a legacy Worker, dictated cooking reminders preview immediately and save once through Alarms',async()=>{
  let saved;
  const h=harness('ai',{
    read:async path=>{assert.equal(path,'/v1/learning/alarms'); return {alarms:saved?[saved]:[]};},
    commit:async({path,body})=>{assert.equal(path,'/v1/learning/alarms');saved={...body,id:post,fires_at:body.firesAt};return {id:post};}
  });
  await h.settle();
  await h.by('KiraVoiceInput').props.onSendTranscript("I'm cooking spaghetti. Remind me in 15 minutes.");
  await h.settle();
  assert.equal(h.requests.length,0);
  assert.ok(h.all().some(({props})=>props?.children==='Cooking spaghetti'));
  await h.edit('Yes, set it.');
  h.submit();h.submit();await h.settle();
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].path,'/v1/learning/alarms');
  assert.equal(h.requests[0].body.label,'Cooking spaghetti');
  assert.ok(h.all().some(({props})=>props?.children==='View alarms'));
  assert.equal(h.by('TextInput','Message Kira').props.value,'');
  h.host.unmount();
});

test('explicit alarm bypasses model and only confirms exact scheduling after the device accepts the saved alarm',async()=>{
  for(const accepted of [true,false]){
    let saved;
    const scheduleCalls=[];
    const h=harness('ai',{
      read:async path=>{assert.equal(path,'/v1/learning/alarms');return {alarms:saved?[saved]:[]};},
      commit:async({path,body})=>{assert.equal(path,'/v1/learning/alarms');saved={...body,id:post,fires_at:body.firesAt};return {id:post};},
      scheduleAlarms:async(records,force,alarmId,isCurrent)=>{scheduleCalls.push({records,force,alarmId,current:isCurrent()});return accepted;},
    });
    await h.settle();
    await h.by('KiraVoiceInput').props.onSendTranscript("I'm going to the market, set an alarm for me in 15 minutes.");
    await h.settle();
    assert.equal(h.requests.length,1);
    assert.equal(h.requests[0].body.label,'Market');
    assert.match(h.requests[0].body.clientRequestId,/^[0-9a-f-]{36}$/i);
    assert.deepEqual(scheduleCalls,[{records:[saved],force:true,alarmId:post,current:true}]);
    const copy=h.by('StudyAnswer').props.value;
    if(accepted)assert.match(copy,/Market alarm set for /);
    else {
      assert.doesNotMatch(copy,/Market alarm set for /);
      assert.match(copy,/couldn't verify an exact alarm/);
    }
    h.host.unmount();
  }
});
