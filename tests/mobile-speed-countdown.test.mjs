import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { hookRenderer, virtualClock } from './helpers/hook-renderer.mjs';
import { typescript as ts } from './helpers/typescript.mjs';
import { applyPostViewCounts } from '../mobile/src/lib/feed-view-state.ts';
import * as layout from '../mobile/src/lib/chat-layout.ts';
import * as exams from '../mobile/src/lib/exam-period.ts';

const jsx = (type, props) => ({ type, props });
function load(file, modules, globals = {}) {
  const source = process.env.MOBILE_PERFORMANCE_SOURCE_REF
    ? execFileSync('git', ['show', `${process.env.MOBILE_PERFORMANCE_SOURCE_REF}:${file}`], { cwd: new URL('../', import.meta.url), encoding: 'utf8' })
    : readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  runInNewContext(code, { exports, module: { exports }, require: name => {
    if (name in modules) return modules[name];
    if (name.startsWith('@/src/components/')) return new Proxy({}, { get: (_target, key) => String(key) });
    throw Error('Unmocked ' + name);
  }, setTimeout, clearTimeout, requestAnimationFrame: fn => fn(), ...globals });
  return exports;
}
const nodes = value => Array.isArray(value) ? value.flatMap(nodes) : value && typeof value === 'object' ? [value, ...nodes(value.props?.children)] : [];
const flush = () => new Promise(setImmediate);

// Exercise the installed React Native wrapper: stable screen callbacks alone
// are insufficient unless FlatList's own renderer memoization is enabled.
function nativeFlatList() {
  const require = createRequire(new URL('../mobile/package.json', import.meta.url));
  const babel = require('@babel/core');
  const source = readFileSync(new URL('../mobile/node_modules/react-native/Libraries/Lists/FlatList.js', import.meta.url), 'utf8');
  const code = babel.transformSync(source, { filename: 'FlatList.js', babelrc: false, configFile: false, presets: [require.resolve('@react-native/babel-preset')] }).code;
  const exports = {};
  runInNewContext(code, { exports, module: { exports }, __DEV__: false, require: name => {
    if (name === '@react-native/virtualized-lists') return { VirtualizedList: 'VirtualizedList', keyExtractor: item => item.id };
    if (name.includes('ReactNativeFeatureFlags')) return new Proxy({ __esModule: true }, { get: (target, key) => target[key] ?? (() => false) });
    if (name.includes('Components/View/View')) return 'View';
    if (name.includes('StyleSheet')) return { default: { create: value => value } };
    if (name.includes('deepDiffer')) return { default: () => false };
    if (name.includes('Utilities/Platform')) return { default: { OS: 'android' } };
    return require(name);
  } });
  return exports.default;
}

test('a batch of confirmed feed views preserves the list and untouched row identities', () => {
  const posts = Array.from({ length: 500 }, (_, i) => ({ id: String(i), view_count: 10 }));
  const unchanged = new Map(posts.slice(0, 20).map(post => [post.id, 10]));
  for (let callback = 0; callback < 100; callback++) assert.equal(applyPostViewCounts(posts, unchanged), posts);
  const next = applyPostViewCounts(posts, new Map([['1', 12], ['2', 2], ['3', NaN], ['4', -4]]));
  assert.notEqual(next, posts);
  assert.equal(next[1].view_count, 12);
  assert.equal(posts[1].view_count, 10);
  assert.equal(next[0], posts[0]);
  assert.equal(next[2], posts[2]);
  assert.equal(next[3], posts[3]);
  assert.equal(next[4], posts[4]);
});

test('session restoration starts while the native connectivity check is unresolved', async () => {
  const host = hookRenderer(); let finishNetwork, networkChanged, offlineReads = 0, validations = 0;
  const states = [];
  const modules = {
    react: { ...host.react, createContext: () => ({ Provider: 'AuthContext' }) },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Alert: {}, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'expo-network': { getNetworkStateAsync: () => new Promise(resolve => { finishNetwork = resolve; }), addNetworkStateListener: callback => { networkChanged = callback; return { remove() {} }; } },
    '../lib/screen-read': { clearScreenSync() {} },
    '../lib/network-state': { setNetworkOffline: value => states.push(value) },
    '../lib/offline-session': { readOfflineSession: async () => { offlineReads++; return null; }, saveOfflineSession: async () => {}, removeOfflineSession: async () => {} },
    '../lib/request-policy': { cacheScopeForUser: () => 'account' },
    '@/src/lib/build-version': { checkBuildVersion() {} },
    '@/src/lib/api': { onSessionChange: () => () => {}, authApi: { refresh: async () => { validations++; return null; } } },
    '@/src/lib/device-cache': { readCache: async () => null },
    '@/src/lib/alarms': {}, '@/src/lib/preferences': {}, '@/src/lib/push-registration': {}, '@/src/lib/session-storage': {},
  };
  const { AuthProvider } = load('mobile/src/auth/auth-context.tsx', modules);
  host.render(() => AuthProvider({ children: null }));
  await flush();
  assert.equal(offlineReads, 1);
  assert.equal(validations, 1);
  networkChanged({ isConnected: false });
  finishNetwork({ isConnected: true, isInternetReachable: true });
  await flush();
  assert.deepEqual(states, [true], 'a late connectivity snapshot must not replace a newer event');
  host.unmount();
});

test('typing 60 characters keeps the conversation cell renderer and message array stable', async () => {
  const host = hookRenderer(), time = virtualClock();
  const theme = { font: {}, deepBrand: '#A8462E' }, styles = new Proxy({}, { get: (_target, key) => key });
  let signal, lastTyping, peerTyping=[], reads=0, requests=0;
  const account = { id: 'self' }, messages = Array.from({ length: 50 }, (_, i) => ({ id: String(i), sender_id: i % 2 ? 'self' : 'peer', body: 'Message ' + i, created_at: '2026-10-17T17:00:00Z', reactions: [] }));
  const data = { thread: { status: 'ACCEPTED', initiator_id: 'self', recipient_id: 'peer' }, profile: { user_id: 'peer', display_name: 'Student' }, messages };
  let response = data;
  const modules = {
    '@/src/lib/open-conversation': {focusConversation:()=>()=>{}},
    '@/src/lib/conversation-warmth': {previewHeader:()=>undefined, rememberThreadMute:()=>{}},
    '@/src/components/message-delete': {MessageDelete:'MessageDelete'},
    '@/src/lib/inbox-session': {inboxPreview:{stage(){},settle(){}},invalidateDirect:()=>{},purgeInboxCopies:async()=>{}},
    '@/src/lib/inbox-projection': {removedText:()=>'',saveNotificationPreference:async()=>{}},
    '@/src/lib/chat-nicknames': {useNickname:()=>({name:null})},
    '@/src/components/chat-ballot': {BallotResults:'BallotResults',DirectBallotDraft:'DirectBallotDraft',readBallot:()=>null},
    '@/src/components/circle-settings': {CirclePanel:'CirclePanel'},
    '@/src/components/keyboard-viewport': {useKeyboardViewport:()=>({keyboardVisible:false})},
    '@/src/components/chat-cards': {Receipt:'Receipt',ReplyCard:'ReplyCard'},
    react: host.react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { FlatList: 'FlatList', TextInput: 'TextInput', Text: 'Text', View: 'View', Pressable: 'Pressable', Image: 'Image', Keyboard: { dismiss() {} }, Platform: { OS: 'android' }, StyleSheet: { create: value => value }, AppState: { currentState:'active', addEventListener: () => ({ remove() {} }) }, useWindowDimensions: () => ({ width: 393, height: 850 }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' }, '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-blur': { BlurTargetView: 'BlurTargetView' },
    'expo-router': { useLocalSearchParams: () => ({ id: 'thread' }), useFocusEffect: fn => host.react.useEffect(fn, [fn]), router: {} },
    '@/src/auth/auth-context': { useAuth: () => ({ user: account }) },
    '@/src/lib/appearance': { useThemeStyles: () => ({ theme, styles }) },
    '@/src/lib/live-updates': { useLiveRefresh() {} }, '@/src/lib/message-read': { markConversationRead: async () => {reads++;} },
    '@/src/lib/screen-read': { refreshScreenRead: async (_path, publish) => { publish(data); return data; } },
    '@/src/components/direct-header': { DirectHeader:'DirectHeader',DirectTyping:'DirectTyping',useAgentNotice:()=>true },
    '@/src/lib/group-typing': { useTypingPulse:(_id,_kind,_enabled,fn)=>{ signal=fn;return {onTyping:text=>{lastTyping=text;},typing:peerTyping}; } },
    '@/src/lib/secure-snapshots.native-adapter': { secureSnapshots: { write:async()=>{} } },
    '@/src/lib/message-drafts': { readConversationDraft: async () => null, onPendingTextChange: () => () => {}, onTextDelivered: () => () => {}, saveConversationDraft: async () => {} },
    '@/src/lib/request-policy': { cacheScopeForUser: () => 'scope' }, '@/src/lib/device-cache': { getDeviceCacheRevision: () => 0 },
    '@/src/lib/private-media-cache': {warmMediaUri:()=>''},
    '@/src/components/direct-reactions': {findSticker:()=>undefined},
    '@/src/lib/chat-layout': layout, '@/src/components/visual-system':{useReducedMotionPreference:()=>false}, '@/src/lib/message-links': {}, '@/src/lib/share-content': {}, '@/src/lib/message-upload': {}, '@/src/lib/private-media-download': {}, '@/src/lib/text-retry-coordinator': {}, '@/src/lib/text-transfer': {}, '@/src/lib/api': {peekApiCache:()=>undefined,api:async()=>{requests++;return response;}},
    'expo-crypto': {}, 'expo-document-picker': {}, 'expo-image-picker': {}, '@/src/lib/chat-media-editor': {},
  };
  const { default: Screen } = load('mobile/app/conversation.tsx', modules, { setTimeout: time.schedule, clearTimeout: time.cancel });
  // ConversationScreen now keys the actual thread by account and cache generation.
  const render = () => host.render(()=>{
    const root=Screen();
    return typeof root.type==='function'?root.type(root.props):root;
  });
  render(); await flush(); let tree = render();
  const list = nodes(tree).find(node => node.type === 'FlatList');
  assert.equal(list.props.data.length, 50);
  assert.equal(list.props.inverted, true);
  const composer = nodes(tree).find(node => node.type === 'TextInput');
  assert.equal(composer.props.submitBehavior,'newline');
  composer.props.onContentSizeChange({ nativeEvent: { contentSize: { height: 180 } } });
  const renderer = list.props.renderItem, rows = list.props.data;
  const NativeList = nativeFlatList(), native = new NativeList(list.props);
  const cell = renderer({ item:rows[0], index:0 });
  const hold = nodes(cell).find(node=>node.type==="SwipeReplyMessage");
  hold.props.onLongPress({ nativeEvent:{pageY:244} });
  const menu = nodes(render()).find(node=>node.type==="MessageActionOverlay");
  assert.equal(menu.props.target.id, rows[0].id);
  assert.equal(menu.props.target.pageY, 244);
  assert.equal(typeof menu.props.onReaction, "function");
  assert.equal(typeof menu.props.onEdit, "function");
  menu.props.onClose();
  tree=render();
  const nativeRenderer = native.render().props.renderItem;
  for (let i = 0; i < 60; i++) {
    nodes(tree).find(node => node.type === 'TextInput').props.onChangeText('a'.repeat(i + 1));
    tree = render();
    const current = nodes(tree).find(node => node.type === 'FlatList');
    assert.equal(current.props.renderItem, renderer);
    assert.equal(current.props.data, rows);
    native.props = current.props;
    assert.equal(native.render().props.renderItem, nativeRenderer, 'React Native must keep its cell renderer stable too');
  }
  const grown = nodes(tree).find(node => node.type === 'TextInput');
  assert.equal(grown.props.scrollEnabled, true);
  assert.equal(grown.props.style[1].height,132);
  assert.equal(list.props.windowSize, 7);
  assert.equal(list.props.strictMode, true);
  assert.equal(lastTyping,'a'.repeat(60));
  assert.equal(reads,1);
  assert.equal(nodes(tree).find(node=>node.type==='DirectHeader').props.compact,false);
  list.props.onTouchStart({nativeEvent:{pageX:40,pageY:100}});
  list.props.onTouchMove({nativeEvent:{pageX:40,pageY:65}});
  peerTyping=[{display_name:'Student',avatar_url:'portrait'}];
  tree=render();
  assert.equal(nodes(tree).find(node=>node.type==='DirectHeader').props.compact,true);
  assert.equal(nodes(tree).find(node=>node.type==='DirectTyping').props.imageUrl,'portrait');
  peerTyping=[];
  response={...data,messages:[...messages,{id:'incoming',sender_id:'peer',body:'Hello again',created_at:'2026-10-17T17:00:01Z'}]};
  await signal();
  tree=render();
  assert.equal(nodes(tree).find(node=>node.type==='FlatList').props.data[0].body,'Hello again');
  assert.equal(reads,2);
  const delivered = nodes(tree).find(node=>node.type==='FlatList').props.data;
  await signal();
  assert.equal(nodes(render()).find(node=>node.type==='FlatList').props.data, delivered, 'identical refresh preserves list');
  assert.equal(reads,2,'No second receipt for unchanged unread boundary');
  response={...response,thread:{...data.thread,padi_waiting:true}};
  await signal();
  tree=render();
  assert.ok(!nodes(tree).some(node=>node.type==='TextInput'),'accepting a Padi request alone cannot unlock the sender');
  assert.equal(requests,3);
  // Consecutive batches must not swallow images after the first ten or create
  // empty virtualized cells. A pinned image keeps its own visible row.
  const pics=Array.from({length:12},(_,i)=>({id:'pic'+String(i).padStart(2,'0'),sender_id:'peer',
    media_id:'photo'+i,media_type:'image/jpeg',body:'',created_at:'2026-10-17T17:01:00Z'}));
  response={...data,messages:pics};
  await signal();
  let gallery=nodes(render()).find(node=>node.type==='FlatList').props;
  assert.equal(gallery.data.length,53);
  assert.equal(gallery.data[0].id,'pic10');
  assert.equal(gallery.data[1].id,'pic00');
  response={...data,messages:[{...pics[8],pinned:true}]};
  await signal();
  gallery=nodes(render()).find(node=>node.type==='FlatList').props;
  assert.equal(gallery.data[0].id,'pic08');
  assert.equal(requests,5);
  host.unmount();
  await signal();
  assert.equal(requests,5,'background thread must not poll');
});

test('exam countdown advances from upcoming through ongoing to completed in Nigeria time', () => {
  const period = { semester: 'First semester', startsOn: '2027-02-08', endsOn: '2027-02-26', status: 'upcoming' };
  assert.equal(exams.examCountdown(period, Date.parse('2027-02-07T23:59:59+01:00')).daysRemaining, 1);
  const ongoing = exams.examCountdown(period, Date.parse('2027-02-08T00:00:00+01:00'));
  assert.equal(ongoing.phase, 'ongoing'); assert.equal(ongoing.daysRemaining, 19);
  assert.equal(exams.examCountdown(period, Date.parse('2027-02-26T23:59:59+01:00')).phase, 'ongoing');
  const completed = exams.examCountdown(period, Date.parse('2027-02-27T00:00:00+01:00'));
  assert.equal(completed.phase, 'completed'); assert.equal(completed.daysRemaining, 0);
});

test('profile countdown stays inset, switches to days left, and pauses offscreen without leaking another account', async () => {
  const host = hookRenderer(), clock = virtualClock();
  let now = Date.parse('2027-02-07T23:59:30+01:00'), change;
  let user = { id: 'one', universityId: 'campus' };
  const app = { currentState: 'active', addEventListener: (_event, callback) => { change = callback; return { remove() {} }; } };
  const period = { semester: 'First', startsOn: '2027-02-08', endsOn: '2027-02-26', status: 'upcoming' };
  const theme = { font: {} };
  const modules = {
    react: host.react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { AppState: app, Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: value => value } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useFocusEffect: fn => host.react.useEffect(fn, [fn]), router: { push() {} } },
    '@/src/auth/auth-context': { useAuth: () => ({ user }) },
    '@/src/lib/api': { api: async () => ({ examPeriods: [period] }) },
    '@/src/lib/appearance': { useThemeStyles: factory => ({ theme, styles: factory(theme) }) },
    '@/src/lib/exam-period': exams,
  };
  class Clock extends Date { static now() { return now; } }
  const { AcademicExamStatus } = load('mobile/src/components/academic-exam-status.tsx', modules, { Date: Clock, setTimeout: clock.schedule, clearTimeout: clock.cancel });
  const render = () => host.render(AcademicExamStatus);
  render(); await flush(); let tree = render();
  assert.match(tree.props.accessibilityLabel, /1 day to go/);
  assert.equal(tree.props.style({ pressed: false })[0].marginHorizontal, 20);
  assert.equal(tree.props.style({ pressed: false })[0].width, undefined);
  now += 31_000; await clock.advance(31_000); tree = render();
  assert.match(tree.props.accessibilityLabel, /Exams in progress, 19 days left/);
  app.currentState = 'background'; change();
  assert.equal(clock.timers.size, 0);
  user = { id: 'two', universityId: 'another-campus' };
  assert.equal(render(), null);
  host.unmount();
});

test('agent notice gates the first composer once per account and conversation', async()=>{
  const host=hookRenderer(), notices=[], values=new Map();
  const modules={
    react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
    'react-native':{Modal:'Modal',View:'View',ScrollView:'ScrollView',Text:'Text',Pressable:'Pressable'},
    'expo-router':{useFocusEffect:fn=>host.react.useEffect(fn,[fn])},
    '@expo/vector-icons':{},'@/src/lib/appearance':{},
    './chat-profile':{},'./skeleton':{},'@/src/components/voice-calls':{},'expo-linear-gradient':{},'./profile-avatar':{},'./profile-actions':{},'./visual-system':{},
    '@/src/lib/secure-snapshots.native-adapter':{secureSnapshots:{
      read:async key=>values.get(key),write:async(key,data)=>values.set(key,{data}),
    }},
  };
  const {useAgentNotice}=load('mobile/src/components/direct-header.tsx',modules);
  const present=notice=>{if(notice) notices.push(notice)};
  const render=(account,thread,restricted=true)=>host.render(()=>useAgentNotice(account,thread,restricted,present));
  assert.equal(render('one','thread',false),true);
  await flush();
  assert.equal(notices.length,0);
  assert.equal(render('one','thread'),false);
  await flush();
  assert.match(notices[0].body,/bank account/);
  notices[0].accept();
  assert.equal(render('one','thread'),true);
  assert.equal(render('two','thread'),false);
  await flush();
  assert.equal(notices.length,2);
  notices[1].accept();
  render('two','thread');
  render('one','thread'); await flush();
  assert.equal(render('one','thread'),true);
  assert.equal(notices.length,2);
  assert.equal(render('one','other'),false); await flush();
  assert.equal(notices.length,3);
  host.unmount();
});
