import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { typescript as ts } from './helpers/typescript.mjs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { hookRenderer, virtualClock } from './helpers/hook-renderer.mjs';
class ApiError extends Error {constructor(status,code,message,details){super(message);Object.assign(this,{status,code,details});}}
const owner='11111111-1111-4111-8111-111111111111',vendor='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333';
function load(relative,mocks,globals={}){const exports={};runInNewContext(ts.transpileModule(readFileSync(new URL('../mobile/'+relative,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,module:{exports},require:name=>{if(name in mocks)return mocks[name];throw Error('Missing '+name);},Date,Error,Number,Math,setTimeout,clearTimeout,...globals});return exports;}
function fixture({width=393,initialCart={},params={},fillRecipient=true,riderEnabled=false,pickupReady=true,catalogueSize=1,pickupPoints=[],riderDeliveryRange}={}){
 const host=hookRenderer(),time=virtualClock(),routes=[],requests=[],saves=[],alerts=[];let tree,checkout=false,stored=initialCart,failSaves=false,quoteError=null;
 const react={...host.react,useSyncExternalStore:(_subscribe,snapshot)=>snapshot()};
 const jsx={jsx:(type,props,key)=>({type,props,key}),jsxs:(type,props,key)=>({type,props,key}),Fragment:'Fragment'};
 const font=new Proxy({},{get:()=> 'Lato'}),theme=new Proxy({font,motion:{screen:0},border:'#E7E0D8',canvas:'#FBF7F2',surface:'#fff'},{get:(o,k)=>o[k]??'#8D4B35'});
 const device={getDeviceCacheRevision:()=>1,readOwnedDraft:async()=>stored,saveOwnedDraft:async(_key,items)=>{if(failSaves)throw Error('Cart storage is unavailable');stored=items;saves.push(items);return'device';}};
 const globals={setTimeout:time.schedule,clearTimeout:time.cancel};
 const commerceInput=load('../packages/contracts/src/commerce-input.ts',{});
 const checkoutValidation=load('src/lib/store-checkout-validation.ts',{'../../../packages/contracts/src/commerce-input':commerceInput});
 const cart=load('src/lib/marketplace-cart.ts',{'react':react,'./device-cache':device},globals);
 const product={id,vendor_profile_id:vendor,name:'Campus wireless headphones with a long full product name',description:'All details',category:'Phones & accessories',price_kobo:1000000,stock_quantity:5,image_url:null,vendor_name:'Campus Audio',pickup_enabled:true,pickup_location:'Store counter',rider_pickup_ready:pickupReady};
 product.pickup_locations=pickupPoints;
 const catalogue=Array.from({length:catalogueSize},(_,n)=>({...product,id:n===0?id:`40000000-0000-4000-8000-${String(n).padStart(12,'0')}`,name:n===0?product.name:`Campus item ${n+1}`,category:n%2?'Books':product.category}));
 const catalogueReads=[];
 const readCatalogue=async(path,apply)=>{catalogueReads.push(path);const url=new URL(path,'https://fixture.invalid'),page=Number(url.searchParams.get('page')??1),term=url.searchParams.get('q'),category=url.searchParams.get('category'),ids=(url.searchParams.get('includeIds')??'').split(',');const matching=catalogue.filter(p=>(!term||p.name.toLowerCase().includes(term))&&(!category||p.category===category));apply({brands:[{id:vendor,display_name:product.vendor_name,agent_type:"VENDOR",verified:true}],products:matching.slice((page-1)*24,page*24),includedProducts:catalogue.filter(p=>ids.includes(p.id)),categories:[...new Set(catalogue.map(p=>p.category))],pagination:{page,pageSize:24,total:matching.length,totalPages:Math.max(1,Math.ceil(matching.length/24))},deliveryZones:riderEnabled?[{id:vendor,name:'Ugbowo',base_fee_kobo:0}]:[],checkoutEnabled:true,riderDeliveryEnabled:riderEnabled,riderDeliveryKobo:riderDeliveryRange?null:100000,riderDeliveryRange,catalogueMode:'LIVE'});};
 const api=async(path,options)=>{if(path.endsWith('/pickup-hubs'))return{hubs:[]};requests.push({path,body:JSON.parse(options?.body??'{}')});if(path.endsWith('order-quotes')&&quoteError)throw quoteError;if(path.endsWith('order-quotes'))return{quote:{id:randomUUID(),expiresAt:new Date(Date.now()+60000).toISOString(),pricing:{listedItemsKobo:1000000,discountKobo:0,fareKobo:0,cashDueKobo:0,payableKobo:1000000,totalKobo:1000000},fare:null}};if(path.endsWith('/orders'))return{id:randomUUID(),totalKobo:1000000};return{};};
 const router={push:path=>routes.push(path),replace:path=>routes.push(path),back:()=>routes.push('back'),setParams:()=>{}};
 const modules={
  '@/src/components/creator-access':{WorkspaceButton:'WorkspaceButton'},
  '@/src/components/ongoing-orders-button': {OngoingOrdersButton:"OngoingOrdersButton"},
  'react':react,'react/jsx-runtime':jsx,
  "@/src/components/responsive-input":{ResponsiveInput:"TextInput"},
    'react-native':{View:'View',Text:'Text',Pressable:'Pressable',TextInput:'TextInput',FlatList:'FlatList',Image:'Image',KeyboardAvoidingView:'KeyboardAvoidingView',Keyboard:{dismiss(){}},Alert:{alert:(...args)=>alerts.push(args)},BackHandler:{addEventListener:()=>({remove(){}})},Platform:{OS:'android'},Animated:{Value:class{stopAnimation(){}setValue(){}interpolate(){return 0;}},timing:()=>({start(){},stop(){}}),View:'Animated.View'},Easing:{cubic:0,out:()=>0},StyleSheet:{create:s=>s,absoluteFill:{position:'absolute'},hairlineWidth:1},useWindowDimensions:()=>({width,height:800,fontScale:1.4})},
  'react-native-safe-area-context':{SafeAreaView:'SafeAreaView',useSafeAreaInsets:()=>({top:20,bottom:24})},
  'expo-router':{router,useLocalSearchParams:()=>params,useFocusEffect:fn=>host.react.useEffect(fn,[fn])},'expo-crypto':{randomUUID},
  '@/src/auth/auth-context':{useAuth:()=>({user:{id:owner,universityId:'A',roles:['STUDENT'],operatorRoles:[]}})},
  '@/src/lib/appearance':{useThemeStyles:styles=>({theme,styles:styles(theme)})},'@/src/lib/device-cache':device,'@/src/lib/marketplace-cart':cart,
  '@/src/lib/pagination':load('src/lib/pagination.ts',{}),'@/src/lib/request-policy':{cacheScopeForUser:()=> 'verified'},'@/src/lib/api':{api,ApiError},
  '@/src/lib/store-checkout-validation':checkoutValidation,
  '@/src/components/retry-icon-button':{RetryIconButton:'RetryIconButton'},
  '@/src/lib/screen-read':{refreshScreenRead:readCatalogue},
  '@/src/components/keyboard-viewport':{KeyboardScrollView:'ScrollView',KeyboardModal:'Modal'},'@expo/vector-icons':{Ionicons:'Ionicons'},
  '@/src/components/visual-system':{useReducedMotionPreference:()=>true},'@/src/components/toast':{useToast:()=>()=>{}},'@/src/theme':{theme},
 };
 for(const [name,member] of Object.entries({'popular-shops':'PopularShops','product-preview':'ProductPreview','media-image':'MediaImage','search-loading':'SearchLoading','sync-status':'SyncStatus','discount-code-field':'DiscountCodeField','campus-place-choice':'CampusPlaceChoice','catalogue-filter':'CatalogueFilter','verified-badge':'VerifiedBadge','create-action':'CreateAction','pagination':'Pagination'}))modules['@/src/components/'+name]={[member]:member};
 modules['@/src/components/skeleton']={InlineLoading:'InlineLoading'};
 const screen=load('app/(tabs)/store.tsx',modules,globals);
 const render=()=>host.render(()=>{let node=(checkout?screen.MarketplaceCheckoutScreen:screen.default)();while(typeof node.type==='function')node=node.type(node.props);tree=node;return tree;});
 const nodes=(value,parents=[])=>Array.isArray(value)?value.flatMap(v=>nodes(v,parents)):value&&typeof value==='object'?[{node:value,parents},...nodes([value.props?.children,value.props?.ListHeaderComponent,value.props?.ListFooterComponent],[...parents,value])]:[];
 const all=()=>nodes(tree);
 const by=(label)=>all().find(({node})=>node.props?.accessibilityLabel===label)?.node;
 const settle=async()=>{await time.advance(0);for(let i=0;i<5;i++){render();await time.advance(0);}};
 render();return{render,settle,all,by,routes,requests,saves,alerts,product,catalogueReads,
 openShop:async()=>{const list=all().find(({node})=>node.type==='FlatList').node;list.props.renderItem({item:list.props.data[0]}).props.onOpen();await settle();},advance:async n=>{render();await time.advance(n);await settle();},openCheckout:(buyNow)=>{checkout=true;params.buyNow=buyNow;render();if(fillRecipient){by('Recipient name')?.props.onChangeText('Ada Student');by('Recipient phone')?.props.onChangeText('08031234567');render();}},stored:()=>stored,setSaveFailure:value=>{failSaves=value;},setQuoteError:value=>{quoteError=value;}};
}

test('checkout identifies blank and invalid recipient fields before any quote or order request',async()=>{
 const f=fixture({initialCart:{[id]:1},fillRecipient:false});await f.settle();f.openCheckout();await f.settle();
 f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal(f.requests.length,0);assert.ok(f.all().some(({node})=>String(node.props?.children??'').includes('Enter a recipient name')));
 assert.ok(f.all().some(({node})=>node.props?.accessibilityRole==='alert'&&String(node.props.children).includes('Nigerian mobile number')));
 assert.equal(f.by('Recipient name').props.style.at(-1).borderWidth,2);assert.equal(f.by('Recipient phone').props.style.at(-1).borderWidth,2);
 f.by('Recipient name').props.onChangeText('Ada Student');f.by('Recipient phone').props.onChangeText('0803123456');f.render();
 f.by('Review route and checkout total').props.onPress();await f.settle();assert.equal(f.requests.length,0);
 f.by('Recipient phone').props.onChangeText('0803 123 4567');f.render();f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].body.recipientPhoneE164,'+2348031234567');
});

test('a single product stays in two columns at phone widths and Add to cart is immediate',async()=>{
 for(const width of [320,393,430]){
  const f=fixture({width});await f.settle();await f.openShop();let list=f.all().find(({node})=>node.type==='FlatList').node;assert.equal(list.props.numColumns,2);
  const cell=list.props.renderItem({item:f.product});assert.ok(cell.props.width<width/2);cell.props.onAdd();f.render();
  list=f.all().find(({node})=>node.type==='FlatList').node;assert.equal(list.props.renderItem({item:f.product}).props.quantity,1);
  assert.equal(f.requests.length,0,'Adding to cart must not wait for a quote');
 }
});
test('Proceed to checkout is pinned outside the cart scroll view and navigates after a verified save',async()=>{
 const f=fixture({initialCart:{[id]:1}});await f.settle();f.by('Open cart with 1 item').props.onPress();f.render();assert.ok(f.all().some(({node})=>node.type==='Modal'&&node.props.visible));const action=f.all().find(({node})=>node.props?.accessibilityLabel==='Proceed to checkout');assert.ok(action);assert.equal(action.parents.some(node=>node.type==='ScrollView'),false);assert.equal(action.node.props.disabled,false);
 action.node.props.onPress();await f.settle();assert.ok(f.saves.length>0);assert.equal(f.routes.at(-1),'/marketplace-checkout');
});
test('Buy now checks out one chosen product while preserving the remaining cart quantity',async()=>{
 const f=fixture({initialCart:{[id]:3}});await f.settle();await f.openShop();const list=f.all().find(({node})=>node.type==='FlatList').node;list.props.renderItem({item:f.product}).props.onPreview();f.render();
 const preview=f.all().find(({node})=>node.type==='ProductPreview').node;assert.equal(typeof preview.props.onBuyNow,'function');preview.props.onBuyNow();await f.settle();assert.equal(f.routes.at(-1).pathname,'/marketplace-checkout');assert.equal(f.routes.at(-1).params.buyNow,id);
 f.openCheckout(id);await f.settle();f.by('Review route and checkout total').props.onPress();f.by('Review route and checkout total').props.onPress();await f.settle();assert.equal(f.requests.filter(r=>r.path.endsWith('order-quotes')).length,1);
 assert.equal(f.requests[0].body.items[0].quantity,1);const confirm=f.all().find(({node})=>String(node.props?.accessibilityLabel??'').startsWith('Confirm order and pay')).node;confirm.props.onPress();await f.settle();assert.equal((f.stored().items??f.stored())[id],3);assert.equal(f.routes.at(-1).pathname,'/payment-review');
});

test('checkout retains quantity and blocks a quote until the changed cart is verified on disk',async()=>{
 const f=fixture({initialCart:{[id]:1}});await f.settle();f.openCheckout();await f.settle();f.setSaveFailure(true);
 const stepper=f.all().find(({node})=>node.props?.product?.id===id&&typeof node.props.onChange==='function').node;
 stepper.props.onChange(1);await f.settle();f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal(f.requests.length,0);assert.equal((f.stored().items??f.stored())[id],1);assert.ok(f.all().some(({node})=>String(node.props?.children??'').includes('Cart storage is unavailable')));
 f.setSaveFailure(false);f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal((f.stored().items??f.stored())[id],2);assert.equal(f.requests.length,1);assert.equal(f.requests[0].body.items[0].quantity,2);
});

test('confirmation verifies the cart again and a failed save creates no order',async()=>{
 const f=fixture({initialCart:{[id]:1}});await f.settle();f.openCheckout();await f.settle();f.by('Review route and checkout total').props.onPress();await f.settle();
 const confirm=()=>f.all().find(({node})=>String(node.props?.accessibilityLabel??'').startsWith('Confirm order and pay')).node;
 f.setSaveFailure(true);confirm().props.onPress();await f.settle();
 assert.equal(f.requests.filter(r=>r.path.endsWith('/orders')).length,0);assert.equal(f.routes.length,0);assert.equal((f.stored().items??f.stored())[id],1);
 f.setSaveFailure(false);confirm().props.onPress();await f.settle();
 assert.equal(f.requests.filter(r=>r.path.endsWith('/orders')).length,1);assert.equal(f.routes.at(-1).pathname,'/payment-review');
});

test('checkout visits reach both analytics and the first-party activity stream',async()=>{
 const host=hookRenderer(),time=virtualClock(),analytics=[],activity=[];
 const {ScreenVisitTracker}=load('src/components/screen-visit-tracker.tsx',{
  'react':host.react,'expo-router':{usePathname:()=>'/marketplace-checkout'},
  '@/src/auth/auth-context':{useAuth:()=>({user:{id:owner},state:'authenticated'})},
  '@/src/lib/analytics':{analyticsScreenName:path=>path.slice(1),trackScreenView:route=>analytics.push(route)},
  '@/src/lib/feed-video-playback':{isFeedRoutePath:()=>false,setFeedRoutePlaybackActive:()=>{}},
  '@/src/lib/telemetry':{recordActivity:(event,details)=>activity.push({event,details})},
 },{setTimeout:time.schedule,clearTimeout:time.cancel});
 host.render(()=>ScreenVisitTracker());await time.advance(1200);
 assert.deepEqual(analytics,['marketplace-checkout']);assert.equal(activity.length,1);assert.equal(activity[0].event,'screen_view');assert.equal(activity[0].details.screen,'marketplace-checkout');
});


test('checkout shows API field errors underneath the rejected recipient input',async()=>{
 const f=fixture({initialCart:{[id]:1}});await f.settle();f.openCheckout();await f.settle();
 f.setQuoteError(new ApiError(400,'BAD_REQUEST','Recipient phone: Check this phone number.',{fields:{recipientPhoneE164:['Check this phone number.']}}));
 f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal(f.requests.length,1);assert.equal(f.by('Recipient phone').props.style.at(-1).borderWidth,2);
 assert.ok(f.all().some(({node})=>node.props?.accessibilityRole==='alert'&&node.props.children==='Check this phone number.'));
});

function businessFixture(options={}){
 const {screen='brands',agent_type='VENDOR'}=options,verified=Object.hasOwn(options,'verified')?options.verified:true;
 const host=hookRenderer(),routes=[];let tree;
 const shop={id:vendor,agent_type,display_name:'Campus Audio',profile_image_url:'https://example.invalid/brand.jpg',verified};
 const business={service:{...shop,user_id:owner,owner_name:'Ada Owner',categories:[],follower_count:0,followed:false,product_count:0,tutorial_count:0,completed_trip_count:0,review_count:0,rating:0},products:[],tutorials:[],reviews:[],commerceAvailable:false,isOwner:false};
 const theme={font:{body:'Inter',medium:'InterMedium',semibold:'InterSemibold',display:'Lato',displayStrong:'LatoBold'}};
 const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:'Fragment'};
 const modules={react:host.react,'react/jsx-runtime':jsx,'react-native':{View:'View',Text:'Text',Pressable:'Pressable',Image:'Image',ScrollView:'ScrollView',RefreshControl:'RefreshControl'},'react-native-safe-area-context':{SafeAreaView:'SafeAreaView'},
  '@/src/components/creator-access':{WorkspaceButton:'WorkspaceButton'},
  'expo-router':{router:{push:path=>routes.push(path)},useFocusEffect:fn=>host.react.useEffect(fn,[fn]),useLocalSearchParams:()=>({id:vendor})},'@expo/vector-icons':{Ionicons:'Ionicons'},
  '@/src/lib/appearance':{useAppearance:()=>({theme})},'@/src/auth/auth-context':{useAuth:()=>({user:{id:owner}})},'@/src/lib/api':{api:async()=>screen==='brands'?{brands:Array.from({length:options.brandCount??1},(_,i)=>i?{...shop,id:'brand'+i}:shop)}:business,peekApiCache:()=>business},
  '@/src/lib/feed-posts':{validPostId:()=>true},'@/src/lib/share-content':{shareItem:async()=>{}},'@/src/components/toast':{useToast:()=>()=>{}},
 };
 for(const [file,name]of Object.entries({'verified-badge':'VerifiedBadge','profile-avatar':'ProfileAvatar','media-image':'MediaImage','skeleton':'ScreenSkeleton'}))modules['@/src/components/'+file]={[name]:name};
 modules['@/src/components/profile-rail']={ProfileRail:'ProfileRail',useProfileRail:()=>({collapsed:false})};
 modules['@/src/components/public-profile']={PublicProfileHeader:'PublicProfileHeader',PublicProfileSkeleton:'PublicProfileSkeleton'};
 const component=screen==='brands'?load('src/components/popular-shops.tsx',modules).PopularShops:load('app/student-service.tsx',modules).default;
 const render=()=>host.render(()=>tree=component());
 const nodes=value=>Array.isArray(value)?value.flatMap(nodes):value&&typeof value==='object'?[value,...nodes(value.props?.children)]:[];
 const settle=async()=>{for(let i=0;i<4;i++){await Promise.resolve();render();}};
 render();return{routes,settle,nodes:()=>nodes(tree),unmount:host.unmount};
}

test('each campus brand opens its own business profile from the combined photo and name target',async()=>{
 for(const agent_type of ['VENDOR','TUTOR','RIDER']){
  const f=businessFixture({agent_type});await f.settle();
  const button=f.nodes().find(node=>node.type==='Pressable'&&node.props.accessibilityLabel===`View Campus Audio's ${agent_type.toLowerCase()} profile, verified`);
  assert.ok(button);assert.ok(button.props.children.some(node=>node?.props?.children?.type==='Image'),'The photo belongs to the profile tap target');
  button.props.onPress();assert.equal(f.routes.length,1);assert.equal(f.routes[0].pathname,'/student-service');assert.equal(f.routes[0].params.id,vendor);f.unmount();
 }
});

test("a business opens its own public header and revalidates cached information without a pull-to-refresh spinner",async()=>{
 const f=businessFixture({screen:"profile"});
 await f.settle();
 const header=f.nodes().find(node=>node.type==="PublicProfileHeader");
 assert.equal(header.props.name,"Campus Audio");
 assert.equal(header.props.avatar,"https://example.invalid/brand.jpg");
 assert.equal(header.props.business,true);
 assert.equal(header.props.owner,false);
 const scroll=f.nodes().find(node=>node.type==="ScrollView");
 assert.equal(scroll.props.refreshControl.props.refreshing,false);
 header.props.byline.props.onPress();
 assert.equal(f.routes.at(-1).pathname,"/student-profile");
 assert.equal(f.routes.at(-1).params.id,owner);
 f.unmount();
});

test('brand tiles and business profiles show a badge only for explicitly verified accounts',async()=>{
 for(const screen of ['brands','profile'])for(const verified of [true,false,undefined]){
  const f=businessFixture({screen,verified});await f.settle();
  const badge=f.nodes().find(node=>node.type==='VerifiedBadge');
  assert.equal(Boolean(badge),verified===true,`${screen}: ${verified}`);
  if(badge)assert.equal(badge.props.label,'Verified vendor');f.unmount();
 }
});

function radioFor(f,label){
 const line=f.all().find(({node})=>node.type==='Text'&&node.props.children===label);
 const radio=line?.parents.find(node=>node.props?.accessibilityRole==='radio');
 assert.ok(radio,'Missing checkout radio for '+label);
 return radio.props;
}
async function chooseMethod(f,label){
 const radio=radioFor(f,label);
 assert.equal(radio.disabled,false);
 radio.onPress();await f.settle();
 assert.equal(radioFor(f,label).accessibilityState.selected,true);
}
test('rider checkout accepts the customer address without mandatory map or zone selection',async()=>{
 const f=fixture({initialCart:{[id]:1},riderEnabled:true,pickupReady:false});await f.settle();f.openCheckout();await f.settle();
 assert.equal(f.by('Rider delivery unavailable'),undefined);
 assert.equal(radioFor(f,'Store pickup').accessibilityState.selected,true);
 assert.equal(f.by('Delivery address'),undefined);
 await chooseMethod(f,'Rider delivery');
 f.by('Vendor note, optional').props.onChangeText('Check the cable');
 f.by('Delivery note, optional').props.onChangeText('Call before arrival');
 f.by('Delivery address').props.onChangeText('Hall 2, room B12, main entrance');await f.settle();
 f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal(f.requests[0].body.fulfilmentMode,'RIDER');assert.equal(f.requests[0].body.deliveryPaymentMethod,'IN_APP');
 assert.equal(f.requests[0].body.vendorNote,'Check the cable');
 assert.equal(f.requests[0].body.deliveryNote,'Call before arrival');
 assert.equal(f.requests[0].body.pickupPointName,null);
 assert.equal(f.requests[0].body.deliveryLocation,'Hall 2, room B12, main entrance');assert.equal(f.requests[0].body.deliveryPlaceId,null);assert.equal(f.requests[0].body.deliveryZoneId??null,null);
});

test('switching to a named pickup point clears rider details from the quote and preserves the vendor note',async()=>{
 const f=fixture({initialCart:{[id]:1},riderEnabled:true,pickupPoints:['Store counter','Main library','North gate','North gate']});
 await f.settle();f.openCheckout();await f.settle();
 await chooseMethod(f,'Rider delivery');
 f.by('Delivery address').props.onChangeText('Hall 2, room B12');
 f.by('Delivery note, optional').props.onChangeText('Meet on the left');
 f.by('Vendor note, optional').props.onChangeText('Please wrap');
 await f.settle();
 await chooseMethod(f,'Vendor pickup point');
 await chooseMethod(f,'North gate');
 assert.equal(f.by('Delivery note, optional'),undefined);
 assert.equal(f.by('Delivery address'),undefined);
 f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal(f.requests.length,1);
 const payload=f.requests[0].body;
 assert.equal(payload.fulfilmentMode,'PICKUP');
 assert.equal(payload.pickupPointName,'North gate');
 assert.equal(payload.vendorNote,'Please wrap');
 for(const key of ['deliveryLocation','deliveryNote','deliveryPlaceId','deliveryZoneId'])assert.equal(payload[key],null,key);
});

test('rider checkout preserves the chosen mode and shows a missing seller address error',async()=>{
 const f=fixture({initialCart:{[id]:1},riderEnabled:true});await f.settle();f.openCheckout();await f.settle();
 await chooseMethod(f,'Rider delivery');
 assert.equal(f.all().some(({node})=>String(node.props?.children??'').includes('Cash at delivery')),false);
 const place=f.all().find(({node})=>node.type==='CampusPlaceChoice').node;
 place.props.onChange(owner);place.props.onSelect({id:owner,name:'Main library entrance',delivery_zone_id:vendor});await f.settle();
 f.setQuoteError(new ApiError(409,'CONFLICT','Rider pickup is unavailable.',{reason:'PICKUP_POINT_UNAVAILABLE'}));
 f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal(radioFor(f,'Rider delivery').accessibilityState.selected,true);
 assert.equal(f.requests[0].body.deliveryPlaceId,owner);
 assert.equal(f.requests[0].body.fulfilmentMode,'RIDER');assert.equal(f.requests[0].body.deliveryPaymentMethod,'IN_APP');assert.ok(f.all().some(({node})=>node.props?.children==='Rider pickup is unavailable.'));
 f.setQuoteError(null);f.by('Review route and checkout total').props.onPress();await f.settle();
 assert.equal(f.requests.at(-1).body.fulfilmentMode,'RIDER');
});


test('marketplace pages stop at 24, preserve cart products from other pages, and reset all filters to page one',async()=>{
 const f=fixture({catalogueSize:55});await f.settle();await f.openShop();const list=()=>f.all().find(({node})=>node.type==='FlatList').node,pager=()=>f.all().find(({node})=>node.type==='Pagination').node;
 assert.equal(list().props.data.length,24);assert.equal(pager().props.total,55);assert.equal(pager().props.totalPages,3);
 list().props.renderItem({item:list().props.data[0]}).props.onAdd();await f.settle();assert.ok(f.by('Open cart with 1 item'));
 pager().props.onChange(2);await f.settle();assert.equal(list().props.data.length,24);assert.equal(list().props.data[0].name,'Campus item 25');assert.ok(f.by('Open cart with 1 item'),'Page 1 cart item remains available');
 list().props.renderItem({item:list().props.data[0]}).props.onAdd();await f.settle();assert.ok(f.by('Open cart with 2 items'));
 pager().props.onChange(3);await f.settle();assert.equal(list().props.data.length,7);assert.equal(pager().props.page,3);
 f.by('Search products or vendors').props.onChangeText('Campus item 55');await f.advance(220);assert.equal(pager().props.page,1);assert.equal(list().props.data.length,1);assert.equal(list().props.data[0].name,'Campus item 55');assert.ok(f.by('Open cart with 2 items'));
 f.openCheckout();await f.settle();assert.ok(f.all().filter(({node})=>node.props?.product?.id===id).length>0);assert.ok(f.all().filter(({node})=>node.props?.product?.name==='Campus item 25').length>0);
});


test('discovery groups previews by seller and opens the selected shop before offering cart actions',async()=>{
 const f=fixture({catalogueSize:4});await f.settle();
 const list=()=>f.all().find(({node})=>node.type==='FlatList').node;
 assert.match(f.catalogueReads.at(-1),/view=shops/);
 assert.equal(list().props.numColumns,1);
 assert.equal(list().props.data.length,1);
 const tile=list().props.renderItem({item:list().props.data[0]});
 assert.equal(tile.props.shop.preview_products.length,2);
 assert.equal(tile.props.onAdd,undefined);
 assert.equal(f.by('Product categories'),undefined);
 await f.openShop();
 assert.match(f.catalogueReads.at(-1),new RegExp('vendor='+vendor));
 assert.equal(list().props.data.length,4);
 assert.ok(f.by('Product categories'));
});

test('changing shops leaves the first cart untouched until explicitly confirmed',async()=>{
 const f=fixture({initialCart:{[id]:1}});await f.settle();await f.openShop();
 const list=f.all().find(({node})=>node.type==='FlatList').node;
 const other={...f.product,id:owner,vendor_profile_id:owner,vendor_name:'Another shop'};
 list.props.renderItem({item:other}).props.onAdd();await f.settle();
 assert.equal(f.alerts.at(-1)[0],'Start a new cart?');
 assert.equal(f.stored()[id],1);
 f.alerts.at(-1)[2][1].onPress();await f.settle();
 assert.equal(f.stored().items[owner],1);
 assert.equal(f.stored().items[id],undefined);
});

test('the top three featured brands receive gold, silver and bronze in server order',async()=>{
 const f=businessFixture({brandCount:4});await f.settle();
 const labels=f.nodes().filter(n=>n.type==='Pressable').map(n=>n.props.accessibilityHint);
 assert.deepEqual(labels,['Gold · Rank 1','Silver · Rank 2','Bronze · Rank 3','Rank 4']);f.unmount();
});
test('checkout displays a single flat rider fare for multiple items without requiring a selected zone',async()=>{
 const f=fixture({initialCart:{[id]:3},riderEnabled:true});await f.settle();f.openCheckout();await f.settle();
 assert.equal(f.all().some(({node})=>node.type==='Text'&&/31,000/.test(String(node.props.children))),false);
 await chooseMethod(f,'Rider delivery');
 const labels=f.all().filter(({node})=>node.type==='Text').map(({node})=>String(node.props.children));
 assert.ok(labels.some(label=>/1,000 flat rate/.test(label)));
 assert.ok(labels.some(label=>/31,000/.test(label)));
 assert.equal(labels.some(label=>/Select a zone|service fee/i.test(label)),false);
 await chooseMethod(f,'Store pickup');
 assert.equal(f.all().some(({node})=>node.type==='Text'&&/31,000/.test(String(node.props.children))),false);
 assert.equal(f.requests.length,0);
});

test("the first store response paints ranked brands and shops without a second rail request",async()=>{
  const f=fixture();
  assert.equal(f.all().some(({node})=>node.type==="PopularShops"),false);
  await f.settle();
  const rail=f.all().find(({node})=>node.type==="PopularShops")?.node;
  assert.ok(rail);
  assert.equal(rail.props.brands[0].id,vendor);
  assert.equal(f.catalogueReads.length,1);
  assert.equal(f.catalogueReads[0],"/v1/student/store?page=1&view=shops");
  await f.openShop();
  assert.equal(f.all().some(({node})=>node.type==="PopularShops"),false);
});

test('a distance-based rider estimate appears without replacing store pickup or creating a charge',async()=>{
 const f=fixture({initialCart:{[id]:1},riderEnabled:true,riderDeliveryRange:{fromKobo:50000,toKobo:500000}});
 await f.settle();f.openCheckout();await f.settle();
 assert.equal(radioFor(f,"Store pickup").accessibilityState.selected,true);
 const labels=f.all().filter(({node})=>node.type==="Text").map(({node})=>String(node.props.children));
 assert.ok(labels.some(label=>/500.*to.*5,000/.test(label)));
 assert.ok(!labels.some(label=>label.includes("flat rate")));
 assert.equal(f.requests.length,0);
});
