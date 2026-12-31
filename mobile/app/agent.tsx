import { WorkspaceAccess } from "@/src/components/creator-access";
import { CatalogueFilter } from "@/src/components/catalogue-filter";
import { AgentBalance } from "@/src/components/agent-balance";
import {VendorAnalytics} from "@/src/components/vendor-analytics";
import { useLiveRefresh } from "@/src/lib/live-updates";
import {shareAgentLocation} from '@/src/lib/agent-location';
import { BrandSwitch } from "@/src/components/brand-switch";
import { useCallback, useEffect, useRef, useState } from "react";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { Alert, AppState, Image, Linking, Pressable, Text, View } from "react-native";
import { Ionicons } from '@expo/vector-icons';
import { MediaImage } from '@/src/components/media-image';
import { RetryIconButton } from '@/src/components/retry-icon-button';
import { cacheScopeForUser } from '@/src/lib/request-policy';
import {
  ToolPage,
  ToolButton,
  ToolField,
} from "@/src/components/toolkit";
import { EmptyResult } from "@/src/components/product-ui";
import { useToast } from "@/src/components/toast";
import { useAppearance } from "@/src/lib/appearance";
import { useCapabilities } from "@/src/components/agent-shortcuts";
import { api } from "@/src/lib/api";
import { useAuth } from "@/src/auth/auth-context";
import { HeaderMenu } from "@/src/components/header-menu";
import { ScreenSkeleton } from "@/src/components/skeleton";
type Item = {
  order_id?: string;
  id: string;
  title?: string;resource_type?:string; course_code?:string; subject?:string; updated_at?:string;
  name?: string;
  zone_name?: string;
  store_name?: string;
  vendor_name?: string;
  vendor_user_id?: string;
  vendor_phone?: string | null;
  vendor_whatsapp?: string | null;
  delivery_location?: string | null;
  pickup_location?: string;
  delivery_note?: string;
  price_kobo?: number;
  stock_quantity?: number;
  category?: string;
  image_url?: string | null;
  image_urls?: string[];
  cover_url?: string | null;
  access_model?: string;
  rider_earning_kobo?: number;
  commission_kobo?: number;
  fare_kobo?: number;
  fare_payment_method?: "IN_APP" | "CASH";
  pickups?:{vendor_name:string;address:string;phone:string|null;whatsapp:string|null;items:{name:string;quantity:number}[]}[];
  status: string;
};
const money = (value: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(
    value / 100,
  );
export default function AgentDashboard() {
  const { user } = useAuth();
  const {role}=useLocalSearchParams<{role?:string}>();
  return <AccountAgentDashboard key={(user?cacheScopeForUser(user):'anonymous')+':'+(role??'default')} />;
}
function AccountAgentDashboard() {
  const { role: requested } = useLocalSearchParams<{ role?: string }>();
  const caps = useCapabilities();
  const profile =
    requested ? caps.profiles.find((p) => p.agent_type === requested) : caps.profiles[0];
  const role = profile?.agent_type;
  const temporarilySuspended=profile?.status==='PAUSED';
  const seller = role === "VENDOR" || requested === "VENDOR";
  const { theme } = useAppearance();
  const toast = useToast();
  const [items, setItems] = useState<Item[]>([]);
  const [productQuery, setProductQuery] = useState("");
  const [productCategory, setProductCategory] = useState("All");
  const [productStatus, setProductStatus] = useState("All");
  const [productLimit, setProductLimit] = useState(12);
  const [tutorQuery,setTutorQuery]=useState("");
  const [tutorKind,setTutorKind]=useState("All");
  const [tutorStatus,setTutorStatus]=useState("All");
  const [tutorLimit,setTutorLimit]=useState(12);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [rideTab, setRideTab] = useState<"AVAILABLE" | "ACTIVE" | "HISTORY">(
    "AVAILABLE",
  );
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locationStatus,setLocationStatus]=useState("Share your current location for delivery routes.");
  const [code, setCode] = useState("");
  const [selected, setSelected] = useState<Item | null>(null);
  const [ridesSuspended, setRidesSuspended] = useState(false);
  const mounted=useRef(true),readVersion=useRef(0),deleteLock=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;readVersion.current++;};},[]);
  const load = useCallback(async () => {
    if (!role) return;
    const version=++readVersion.current;
    const r = await api<{
      products?: Item[];
      listings?: Item[];
      resources?: Item[];
      jobs?: Item[];
      presence?: { online: boolean };
      finance?: { rides_suspended: boolean } | null;
    }>(
      "/v1/agents/" +
        (role === "VENDOR"
          ? "products"
          : role === "TUTOR"
            ? "tutorials?view=dashboard"
            : "deliveries"),
      {cache:'reload'},
    );
    if(!mounted.current||version!==readVersion.current)return;
    setItems(role==='TUTOR'?[...(r.resources??[]),...(r.listings??[])].sort((a,b)=>(b.updated_at??'').localeCompare(a.updated_at??'')):r.products??r.jobs??[]);
    setOnline(r.presence?.online ?? false);
    setRidesSuspended(r.finance?.rides_suspended ?? false);
    setReady(true);
    setLoadError("");
  }, [role]);
  async function deleteListing(item:Item){
    if(!mounted.current||busy||deleteLock.current||temporarilySuspended||!['VENDOR','TUTOR'].includes(role??''))return;
    deleteLock.current=true;
    setBusy(true);
    const product=role==='VENDOR',noun=product?'Product':item.resource_type?'Material':'Tutorial';
    try{
      try{
        await api('/v1/agents/'+(product?'products/':item.resource_type?'tutorial-resources/':'tutorials/')+encodeURIComponent(item.id)+(product?'/status':''),
          product?{method:'PATCH',body:JSON.stringify({status:'ARCHIVED'})}:{method:'DELETE'});
      }
      catch(error){
        const fresh=await api<{products?:Item[];resources?:Item[];listings?:Item[]}>('/v1/agents/'+(product?'products':'tutorials?view=dashboard'),{cache:'reload'}).catch(()=>null);
        if(!mounted.current)return;
        const remaining=product?fresh?.products:item.resource_type?fresh?.resources:fresh?.listings;
        if(!Array.isArray(remaining)||remaining.some(p=>p.id===item.id))throw error;
      }
      if(!mounted.current)return;
      readVersion.current++;setItems(current=>current.filter(p=>p.id!==item.id||p.resource_type!==item.resource_type));toast(noun+' deleted','success');
    }catch(error){if(mounted.current)toast(error instanceof Error?error.message:noun+' could not be deleted.','error');}
    finally{deleteLock.current=false;if(mounted.current)setBusy(false);}
  }
  function confirmDelete(item:Item){
    const product=role==='VENDOR',noun=product?'product':item.resource_type?'material':'tutorial';
    Alert.alert(`Delete ${noun}?`,`Remove “${item.name??item.title??'this '+noun}” from your listings? Existing purchases and bookings are kept.`,[
      {text:'Cancel',style:'cancel'},{text:'Delete',style:'destructive',onPress:()=>void deleteListing(item)},
    ]);
  }
  function editListing(item: Item) {
    if (role === 'VENDOR') router.push({ pathname: '/agent-create', params: { role: 'VENDOR', id: item.id } });
    else router.push({ pathname: '/tutor-edit', params: { id: item.id, kind: item.resource_type ? 'resource' : 'tutorial' } });
  }
  function openListing(item: Item) {
    if (role === 'VENDOR') {
      if (item.status === 'PUBLISHED' && item.stock_quantity!==0) router.push({ pathname: '/(tabs)/store', params: { product: item.id } });
      else editListing(item);
    } else if (item.resource_type) {
      if (item.status === 'PUBLISHED') router.push({ pathname: '/learning-preview', params: { id: item.id } });
      else editListing(item);
    } else router.push({ pathname: '/tutorial-manage', params: { id: item.id } });
  }
  useFocusEffect(
    useCallback(() => {
      const refresh = () =>
        void load().catch((e) => {
          setLoadError(e.message);
          setReady(true);
        });
      refresh();
      return () => undefined;
    }, [load, role]),
  );
  useFocusEffect(useCallback(()=>{
    if(role!=='RIDER'||!online||!profile?.id)return;
    let active=true,pending=false;
    const refresh=async()=>{if(!active||pending||AppState.currentState!=='active')return;pending=true;try{await shareAgentLocation(profile.id,false);if(active)setLocationStatus('Current location shared while this screen is open.');}catch(e){if(active)setLocationStatus(e instanceof Error?e.message:'Refresh your location for rider routes.');}finally{pending=false;}};
    void refresh();const timer=setInterval(()=>void refresh(),15000);return()=>{active=false;clearInterval(timer);};
  },[role,online,profile?.id]));
  useLiveRefresh("/v1/agents", () => load().catch(e => { setLoadError(e.message); setReady(true); }), 90_000, role === "RIDER");
  async function refreshPosition(){if(!profile)return;setBusy(true);try{await shareAgentLocation(profile.id);setLocationStatus('Current location shared for delivery routes.');}catch(e){toast(e instanceof Error?e.message:'Location could not refresh.','error');}finally{setBusy(false);}}
  async function reviewPickup(item:Item){setBusy(true);try{if(!profile)return;await shareAgentLocation(profile.id);router.push({pathname:'/delivery-route',params:{jobId:item.id}});}catch(e){toast(e instanceof Error?e.message:'Pickup route could not be reviewed.','error');}finally{setBusy(false);}}

  async function action(item: Item, type: string) {
    setBusy(true);
    try {
      if(type==="reserve"&&profile)await shareAgentLocation(profile.id);
      await api("/v1/agents/deliveries/" + item.id + "/" + type, {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setSelected(null);
      setCode("");
      setRideTab(type === "complete" ? "HISTORY" : "ACTIVE");
      if(type==="reserve"&&profile)void shareAgentLocation(profile.id,false,true).catch(()=>setLocationStatus("Refresh your location to start live tracking."));
      toast("Delivery updated", "success");
      await load().catch(error=>setLoadError(error instanceof Error ? error.message : "Refresh to see the updated delivery."));
    } catch (e) {
      toast(
        e instanceof Error ? e.message : "Could not update delivery",
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  async function availability(value: boolean) {
    setBusy(true);
    try {
      if(value&&profile)await shareAgentLocation(profile.id);
      await api("/v1/agents/rider-presence", {
        method: "PUT",
        body: JSON.stringify({ online: value, capacityStatus: "AVAILABLE" }),
      });
      setOnline(value);
    } catch (e) {
      toast(
        e instanceof Error ? e.message : "Could not update availability",
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  const statusLabel=(status:string)=>status.replaceAll('_',' ').toLowerCase().replace(/^./,value=>value.toUpperCase());
  const matches=role==='TUTOR' ? items.filter(item=>{
    const kinds:Record<string,string>={VIDEO:'Videos',AUDIOBOOK:'Audiobooks',PDF:'PDFs',NOTE:'Notes',PAST_QUESTION:'Past questions'};
    if (tutorKind!=='All' && (item.resource_type?'Materials':'Sessions')!==tutorKind && kinds[item.resource_type??'']!==tutorKind) return false;
    if (tutorStatus!=='All' && statusLabel(item.status)!==tutorStatus) return false;
    return [item.title,item.course_code,item.subject,item.resource_type].filter(Boolean).join(" ").toLowerCase().includes(tutorQuery.trim().toLowerCase());
  }) : items;
  const productMatches = role !== "VENDOR" ? [] : items.filter(item => {
    if(productCategory !== "All" && productCategory !== item.category) return false;
    if(productStatus === "Sold out" ? item.stock_quantity !== 0 : productStatus !== "All" && productStatus !== statusLabel(item.status)) return false;
    return [item.name,item.category].join(" ").toLowerCase().includes(productQuery.trim().toLowerCase());
  });
  const rideMatches = role !== "RIDER" ? [] : items.filter(item => {
    const tab = item.status === "AVAILABLE" ? "AVAILABLE" : ["RESERVED","PICKED_UP"].includes(item.status) ? "ACTIVE" : "HISTORY";
    return tab === rideTab;
  });
  const withdraw = profile && !temporarilySuspended ? <Pressable accessibilityRole="button" accessibilityLabel="Withdraw earnings"
    onPress={()=>router.push({pathname:"/earnings",params:{profileId:profile.id}})}
    style={({pressed})=>({minHeight:42,alignItems:"center",justifyContent:"center",paddingHorizontal:14,borderRadius:14,backgroundColor:pressed?"#FFE4D5":"#FFF9F1"})}>
    <Text style={{color:"#642F1D",fontFamily:theme.font.bold,fontSize:13}}>Withdraw</Text>
  </Pressable> : null;
  const tutorMaterials=items.filter(item=>!!item.resource_type).length;
  return (
    <ToolPage
      title={
        seller
          ? "Seller dashboard"
          : role === "TUTOR" || requested === "TUTOR"
            ? "Tutor dashboard"
            : role === "RIDER" || requested === "RIDER"
              ? "Rider dashboard"
              : "Your workspaces"
      }
      action={role==='RIDER'?<HeaderMenu label="Rider options" items={[
        {label:online?'Go offline':'Go online for deliveries',icon:'bicycle-outline',disabled:busy||temporarilySuspended,onPress:()=>void availability(!online)},
        {label:'Refresh delivery location',icon:'locate-outline',disabled:busy||temporarilySuspended,onPress:()=>void refreshPosition()},
        {label:'Refresh available rides',icon:'refresh-outline',onPress:()=>void load().catch(e=>setLoadError(e.message))},
      ]}/>:seller && profile ? <HeaderMenu label="Seller dashboard options" items={[
        { label: "Refresh dashboard", icon: "refresh-outline", onPress: () => void load().catch(e => setLoadError(e.message)), disabled: !profile || busy },
        { label: "Store settings", icon: "storefront-outline", onPress: () => router.push("/store-settings"), disabled: !profile || temporarilySuspended },
        { label: "Edit business profile", icon: "create-outline", onPress: () => router.push({ pathname:"/business-profile-edit",params:{id:profile!.id} }), disabled: !profile || temporarilySuspended },
        { label: "Refresh delivery location", icon: "locate-outline", onPress: () => void refreshPosition(), disabled: !profile || busy },
        { label: "Campus capture missions", icon: "map-outline", onPress: () => router.push("/map-capture"), disabled: !profile },
      ]} /> : role === 'TUTOR' ? <HeaderMenu label="Tutor dashboard options" items={[
        { label: "Refresh dashboard", icon: "refresh-outline", onPress: () => void load().catch(e => setLoadError(e.message)), disabled: busy },
        { label: "Edit tutor profile", icon: "create-outline", disabled: temporarilySuspended, onPress: () => router.push({ pathname: '/business-profile-edit', params: { id: profile!.id } }) },
        { label: "Bank account", icon: "card-outline", onPress: () => router.push({ pathname: '/bank-account', params: { profileId: profile!.id } }) },
        { label: "View tutor profile", icon: "person-circle-outline", onPress: () => router.push({ pathname: '/student-service', params: { id: profile!.id } }) },
        { label: "Set up booking times & fee", icon: "calendar-outline", disabled: temporarilySuspended, onPress: () => router.push({ pathname: '/agent-create', params: { role: 'TUTOR' } }) },
        { label: "Free trial", icon: "gift-outline", onPress: () => router.push('/trial') },
        ...caps.profiles.filter(p => p.id !== profile?.id).map(p => ({ label: `Open ${p.agent_type.toLowerCase()} dashboard`, icon: 'swap-horizontal-outline' as const, onPress: () => router.setParams({ role: p.agent_type }) })),
      ]} /> : undefined}
    >
      {!caps.ready ? <ScreenSkeleton variant="list" compact /> : <>
      {role==="TUTOR" && profile ? <View style={{marginTop:8,marginBottom:14,backgroundColor:'#233B3E',borderRadius:22,overflow:'hidden'}}>
        <View style={{paddingHorizontal:18,paddingVertical:20,gap:14}}>
          <View style={{flexDirection:"row",alignItems:"center",gap:10}}>
            <Text style={{flex:1,color:"#FFF9F1",fontFamily:theme.font.displayStrong,fontSize:23}}>{profile.display_name}</Text>
            {withdraw}
          </View>
          <AgentBalance key={profile.id} role={role}/>
          {ready && !loadError ? <View style={{flexDirection:'row'}}>
            {([
              ['Materials',tutorMaterials],['Sessions',items.length-tutorMaterials],['Published',items.filter(item=>item.status==='PUBLISHED').length]
            ] as const).map(([name,value],n)=>
              <Pressable key={name} accessibilityRole="button" accessibilityLabel={'Show '+value+' '+name.toLowerCase()} onPress={()=>{
                setTutorStatus(name==='Published'?'Published':'All');setTutorKind(name==='Published'?'All':name);setTutorQuery('');setTutorLimit(12);
              }} style={{flex:1,minHeight:48,gap:3,borderLeftWidth:n?1:0,borderColor:'#567174',paddingLeft:n?12:0}}>
                <Text style={{color:'white',fontFamily:theme.font.displayStrong,fontSize:22}}>{value}</Text>
                <Text style={{color:'#D7E8E4',fontFamily:theme.font.medium,fontSize:12}}>{name}</Text>
              </Pressable>)}
          </View> : null}
        </View>
        <View style={{flexDirection:'row',paddingHorizontal:6,paddingVertical:8,backgroundColor:'#182D30'}}>
          {[
            {label:'Learners',icon:'people-outline',onPress:()=>router.push('/tutor-learners')},
            {label:'Earnings',icon:'wallet-outline',onPress:()=>router.push({pathname:"/earnings",params:{profileId:profile?.id??""}})},
            {label:'New session',icon:'calendar-outline',onPress:()=>router.push({pathname:'/agent-create',params:{role:'TUTOR'}})},
          ].map((action,index)=>
            <Pressable key={action.label} accessibilityRole="button" disabled={index===2&&temporarilySuspended} onPress={action.onPress}
              style={({pressed})=>({flex:1,alignItems:'center',gap:5,paddingVertical:7,opacity:pressed||index===2&&temporarilySuspended?.55:1})}>
              <Ionicons name={action.icon as keyof typeof Ionicons.glyphMap} color="#FFBA91" size={21}/>
              <Text style={{color:'white',textAlign:'center',fontFamily:theme.font.medium,fontSize:12}}>{action.label}</Text>
            </Pressable>)}
        </View>
      </View> : profile ? (
        <View style={{marginTop:8,marginBottom:16,borderRadius:20,overflow:"hidden",borderColor:theme.border,borderWidth:1,backgroundColor:theme.surface}}>
          <View style={{padding:17,gap:6,backgroundColor:seller?"#542B20":"#203936"}}>
            <View style={{flexDirection:"row",alignItems:"center",gap:12}}>
              <View style={{flex:1,gap:5}}>
                <Text style={{fontFamily:theme.font.displayStrong,color:"white",fontSize:22}}>{profile.display_name}</Text>
                {ready && !loadError && <Text style={{color:seller?"#FFDBCB":"#CAF1E6",fontFamily:theme.font.medium,fontSize:13}}>
                  {seller ? items.filter(i=>i.status==="PUBLISHED" && i.stock_quantity!==0).length + " live  ·  " + items.length + " listings" :
                    online ? "Online for deliveries" : "Offline"}
                </Text>}
              </View>
              {seller && withdraw}
              {seller ? <Pressable accessibilityRole="button" accessibilityLabel="View public store profile" onPress={()=>router.push({pathname:"/student-service",params:{id:profile.id}})}
                style={{minWidth:44,minHeight:44,borderRadius:22,backgroundColor:"rgba(255,255,255,.14)",alignItems:"center",justifyContent:"center"}}>
                <Ionicons name="storefront-outline" size={22} color="white"/>
              </Pressable> : ready ? <BrandSwitch label="Online for deliveries" value={online} onValueChange={value=>void availability(value)}
                disabled={busy || temporarilySuspended || (!online && ridesSuspended)} /> : null}
            </View>
            <AgentBalance key={profile.id} role={profile.agent_type}/>
            {!seller && ready && <View style={{flexDirection:"row",alignItems:"center",gap:12}}>{withdraw}<Text style={{fontFamily:theme.font.body,color:"#E2F2EA",fontSize:12,lineHeight:18,flex:1}}>
              {online ? locationStatus : "Go online to share your location and accept rides."}
            </Text></View>}
          </View>
          <View style={{flexDirection:"row",paddingVertical:7,paddingHorizontal:4}}>
            {[
              seller ? {label:"Orders",icon:"receipt-outline",go:()=>router.push("/vendor-orders")} :
                {label:"Location",icon:"locate-outline",go:()=>void refreshPosition(),disabled:busy||temporarilySuspended},
              {label:"Earnings",icon:"wallet-outline",go:()=>router.push({pathname:"/earnings",params:{profileId:profile?.id??""}})},
              {label:"Profile",icon:"person-outline",go:()=>router.push({pathname:"/business-profile-edit",params:{id:profile.id}}),disabled:temporarilySuspended},
              {label:"Bank",icon:"card-outline",go:()=>router.push({pathname:"/bank-account",params:{profileId:profile.id}})},
            ].map(action=><Pressable key={action.label} accessibilityRole="button" accessibilityLabel={action.label} onPress={action.go} disabled={action.disabled}
              style={({pressed})=>({flex:1,gap:5,paddingVertical:8,alignItems:"center",opacity:pressed || action.disabled ? 0.55 : 1})}>
              <Ionicons name={action.icon as keyof typeof Ionicons.glyphMap} size={20} color={theme.brandPressed}/>
              <Text style={{fontFamily:theme.font.medium,color:theme.text,fontSize:12}}>{action.label}</Text>
            </Pressable>)}
          </View>
        </View>
      ) : null}
      {temporarilySuspended ? <View accessibilityRole="alert" style={{padding:18,marginBottom:18,borderRadius:16,backgroundColor:theme.surfaceTint,gap:8}}><Text style={{color:theme.deepBrand,fontFamily:theme.font.semibold}}>Temporarily suspended until {new Date(profile.suspension_ends_at!).toLocaleDateString('en-NG')}</Text><Text style={{color:theme.text}}>{profile.suspension_reason} You can view your account. Uploads, changes and withdrawals resume after the suspension.</Text></View> : null}
      {role === "VENDOR" && caps.profiles.length > 1 && (
        <View style={{ flexDirection: "row", gap: 8, marginBottom: 18 }}>
          {caps.profiles.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: role === p.agent_type }}
              onPress={() => router.setParams({ role: p.agent_type })}
              style={{
                padding: 12,
                borderBottomWidth: 2,
                borderColor:
                  role === p.agent_type ? theme.brand : "transparent",
              }}
            >
              <Text style={{ color: theme.text }}>
                {p.agent_type.toLowerCase()}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {(loadError || caps.error) && (
        <View style={{ marginVertical: 14 }}>
          <Text style={{ color: theme.text }}>{loadError || caps.error}</Text>
          <RetryIconButton label="Refresh dashboard" onPress={() => void load().catch((e) => setLoadError(e.message))}/>
        </View>
      )}
      {caps.ready && !role && !caps.error && (
        <View style={{gap:16,paddingTop:8}}>
          <Image source={requested==="TUTOR" ? require("../assets/brand-scenes/tutorials.png") : requested==="RIDER" ? require("../assets/brand-scenes/rider.png") : require("../assets/brand-scenes/campus-life.png")}
            resizeMode="cover" style={{width:"100%",height:185,borderRadius:22,backgroundColor:theme.surfaceTint}}/>
          <Text style={{color:theme.accentText,fontFamily:theme.font.semibold,fontSize:13}}>{requested==="TUTOR"?"Teaching profile":requested==="RIDER"?"Rider application":"Business profile"}</Text>
          <Text style={{fontFamily:theme.font.displayStrong,fontSize:30,color:theme.text}}>{requested==="TUTOR"?"Make a lesson your own.":requested==="RIDER"?"Deliver on campus.":"Open your campus shop."}</Text>
          <Text style={{fontFamily:theme.font.body,color:theme.textMuted,fontSize:16,lineHeight:24}}>{requested==="RIDER"?"Send in an application and track its review.":"Choose a name and photo just for this profile. Start with five "+(requested==="TUTOR"?"lessons or materials":"products")+", then verify your identity to publish more."}</Text>
          <ToolButton label="Get started" onPress={()=>router.push({pathname:"/agent-join",params:{role:requested??"VENDOR"}})} />
        </View>
      )}
      {(role==="VENDOR"||role==="TUTOR") && profile && !temporarilySuspended && <WorkspaceAccess role={role}/> }
      {profile && <VendorAnalytics key={profile.id} tutor={role==="TUTOR"} rider={role==="RIDER"}/>}
      {role === "RIDER" && ridesSuspended ? (
        <View style={{ paddingVertical: 16 }}>
          <Text style={{ color: theme.text, fontFamily: theme.font.semibold }}>
            Four ride commissions are unpaid. Pay your commission to accept
            another ride.
          </Text>
          <ToolButton
            label="Pay your commission"
            onPress={() => router.push({pathname:"/earnings",params:{profileId:profile?.id??""}})}
          />
        </View>
      ) : null}
      {role && role !== "RIDER" && !temporarilySuspended ? (
        <ToolButton
          label={role === "VENDOR" ? "Create product" : "Upload"}
          onPress={() =>
            role==='TUTOR' ? router.push('/learning-publish' as '/agent-create') : router.push({ pathname: "/agent-create", params: { role } })
          }
        />
      ) : null}
      {role === "RIDER" && (
        <View style={{flexDirection:"row",gap:8,marginVertical:12}}>
          {(["AVAILABLE","ACTIVE","HISTORY"] as const).map(tab=>
            <Pressable key={tab} accessibilityLabel={tab==="AVAILABLE"?"Available rides":tab==="ACTIVE"?"Active rides":"Ride history"} accessibilityRole="tab" accessibilityState={{selected:rideTab===tab}}
              onPress={()=>{setSelected(null);setCode("");setRideTab(tab);}}
              style={{flex:1,minHeight:46,borderBottomWidth:2,borderColor:tab===rideTab?theme.brand:theme.border,alignItems:"center",justifyContent:"center"}}>
              <Text style={{fontFamily:theme.font.semibold,color:tab===rideTab?theme.brandPressed:theme.textMuted,fontSize:13}}>
                {tab==="AVAILABLE"?"Available":tab==="ACTIVE"?"Active":"History"}
              </Text>
            </Pressable>)}
        </View>
      )}
      {role==="VENDOR" && ready && items.length>0 && <View style={{gap:10,marginTop:16}}>
        <Text accessibilityRole="header" style={{color:theme.text,fontFamily:theme.font.displayStrong,fontSize:19}}>Products · {productMatches.length}</Text>
        <View style={{flexDirection:"row",gap:8,alignItems:"center"}}>
          <CatalogueFilter label="Filter products" groups={[
            {key:"category",label:"Category",value:productCategory,options:Array.from(new Set(["All",...items.flatMap(i=>i.category?[i.category]:[]),productCategory]))},
            {key:"status",label:"Status",value:productStatus,options:Array.from(new Set(["All",...items.map(i=>statusLabel(i.status)),"Sold out",productStatus]))},
          ]} onApply={values=>{setProductCategory(values.category??"All");setProductStatus(values.status??"All");setProductLimit(12);}}/>
          <TextInput accessibilityLabel="Search your products" value={productQuery} onChangeText={value=>{setProductQuery(value);setProductLimit(12);}}
            placeholder="Search your products" placeholderTextColor={theme.textMuted} returnKeyType="search"
            style={{flex:1,backgroundColor:theme.surface,borderRadius:14,borderWidth:1,borderColor:theme.border,color:theme.text,fontFamily:theme.font.body,minHeight:48,paddingHorizontal:13}}/>
        </View>
        {!productMatches.length && <ToolButton secondary label="Clear search and filters" onPress={()=>{setProductQuery("");setProductCategory("All");setProductStatus("All");}}/>}
      </View>}
      {profile&&!ready&&!loadError?<ScreenSkeleton variant="list" compact/>:null}
      {ready && (role==="RIDER" ? !rideMatches.length : !items.length) && !loadError ? (
        <EmptyResult
          title={
            role === "RIDER"
              ? rideTab==="ACTIVE" ? "No active deliveries" : rideTab==="HISTORY" ? "No past deliveries" : "No delivery requests"
              : role === "TUTOR"
                ? "No tutorials yet"
                : "No products yet"
          }
        />
      ) : null}
      {role==='TUTOR' && ready && items.length>0 ? <View style={{gap:12,marginTop:16}}>
        <Text accessibilityRole="header" style={{color:theme.text,fontFamily:theme.font.displayStrong,fontSize:20}}>Your teaching · {matches.length}</Text>
        <View style={{flexDirection:'row',gap:10,alignItems:'center'}}>
          <CatalogueFilter label="Filter your teaching" groups={[
            {key:"kind",label:"Show",value:tutorKind,options:["All","Materials","Sessions","Videos","Audiobooks","PDFs","Notes","Past questions"]},
            {key:"status",label:"Status",value:tutorStatus,options:[...new Set(["All",...items.map(item=>statusLabel(item.status)),tutorStatus])]},
          ]} onApply={values=>{setTutorKind(values.kind??'All');setTutorStatus(values.status??'All');setTutorLimit(12);}}/>
          <TextInput accessibilityLabel="Search your teaching" value={tutorQuery} onChangeText={value=>{setTutorQuery(value);setTutorLimit(12);}}
            returnKeyType="search" placeholder="Search by title or course" placeholderTextColor={theme.textMuted}
            style={{flex:1,minWidth:0,color:theme.text,fontFamily:theme.font.body,paddingHorizontal:14,borderWidth:1,borderColor:theme.border,borderRadius:14,backgroundColor:theme.surface,height:52}}/>
        </View>
        {!matches.length ? <Pressable accessibilityRole="button" style={{paddingVertical:14}} onPress={()=>{setTutorQuery('');setTutorKind('All');setTutorStatus('All');}}>
          <Text style={{color:theme.accentText,fontFamily:theme.font.semibold}}>No matches. Clear search and filters</Text>
        </Pressable> : null}
      </View> : null}
      {(role==="TUTOR" ? matches.slice(0,tutorLimit) : role==="VENDOR" ? productMatches.slice(0,productLimit) : rideMatches)
        .map((item) => (
          <View
            key={(item.resource_type?'resource:':'listing:')+item.id}
            style={{
              paddingVertical: 12, paddingHorizontal:12,backgroundColor:theme.surface,
              marginTop:10,borderRadius:17,borderWidth:1,
              borderColor: theme.border,
              ...(role === "RIDER" ? {paddingHorizontal:15,backgroundColor:theme.surface,marginBottom:14,borderRadius:18,borderWidth:1} : {}),
            }}
          >
            {role==='VENDOR'||role==='TUTOR'?<View style={{flexDirection:'row',alignItems:'center',gap:4}}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Open ${item.name??item.title??'listing'}`} disabled={Boolean(item.resource_type)&&!['PUBLISHED','DRAFT','REJECTED'].includes(item.status)} onPress={()=>openListing(item)} style={{flex:1,minWidth:0,flexDirection:'row',alignItems:'center',gap:12,paddingVertical:2}}>
              {item.cover_url||item.image_urls?.[0]||item.image_url?<MediaImage uri={item.cover_url||item.image_urls?.[0]||item.image_url!} accessibilityLabel={`${item.name??item.title??'Listing'} cover photo`} resizeMode="cover" style={{width:78,height:role==="TUTOR"&&item.resource_type?96:78,borderRadius:13}}/>:
                <View accessibilityLabel={role==='VENDOR'?'No product photo':'No cover photo'} style={{width:78,height:role==="TUTOR"&&item.resource_type?96:78,borderRadius:13,backgroundColor:theme.surfaceMuted,alignItems:'center',justifyContent:'center'}}><Ionicons name={role==='VENDOR'?'image-outline':item.resource_type==='VIDEO'?'play-circle-outline':item.resource_type==='AUDIOBOOK'?'headset-outline':item.resource_type?'document-text-outline':'school-outline'} size={25} color={theme.textMuted}/></View>}
              <View style={{flex:1,minWidth:0,gap:6}}>
                <Text numberOfLines={2} style={{fontFamily:theme.font.semibold,color:theme.text,fontSize:16}}>{item.name??item.title}</Text>
                <Text numberOfLines={1} style={{fontFamily:theme.font.body,color:theme.textMuted,fontSize:12}}>{statusLabel(item.status)}{item.resource_type?' · '+(item.resource_type==='PAST_QUESTION'?'Past questions':item.resource_type==='AUDIOBOOK'?'Audiobook':item.resource_type==='NOTE'?'Notes':item.resource_type==='VIDEO'?'Video':item.resource_type):role==='TUTOR'?' · Session':item.stock_quantity!=null?' · '+(item.stock_quantity===0?'Sold out':item.stock_quantity+' in stock'):''}</Text>
                <Text style={{fontFamily:theme.font.semibold,color:theme.brandPressed,fontSize:13}}>{item.access_model==='BOOKING_INCLUDED'?'Included with booking':role==='TUTOR'&&Number(item.price_kobo??0)===0?'Free':money(Number(item.price_kobo??0))}</Text>
              </View>
              </Pressable>
              <HeaderMenu label={`Options for ${item.name??item.title??'listing'}`} items={[
                {label:role==='VENDOR'?'Edit product':item.resource_type?'Edit material':'Edit tutorial',icon:'create-outline',disabled:busy||temporarilySuspended||!['DRAFT','REJECTED','PAUSED','PUBLISHED'].includes(item.status),onPress:()=>editListing(item)},
                ...(role==='TUTOR'&&!item.resource_type?[{label:'Manage sessions & bookings',icon:'calendar-outline' as const,onPress:()=>router.push({pathname:'/tutorial-manage',params:{id:item.id}})}]:[]),
                {label:role==='VENDOR'?'Delete product':item.resource_type?'Delete material':'Delete tutorial',icon:'trash-outline',destructive:true,disabled:busy||temporarilySuspended,onPress:()=>confirmDelete(item)},
              ]}/>
            </View>:<View style={{gap:6}}>
              <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
                <Text numberOfLines={2} style={{flex:1,fontFamily:theme.font.displayStrong,fontSize:18,color:theme.text}}>
                  {item.vendor_name ?? item.store_name ?? item.zone_name ?? "Campus delivery"}
                </Text>
                {item.rider_earning_kobo!=null && <Text style={{color:theme.success,fontFamily:theme.font.bold,fontSize:16}}>{money(item.rider_earning_kobo)}</Text>}
              </View>
              <Text style={{fontFamily:theme.font.medium,color:theme.textMuted,fontSize:12}}>
                {statusLabel(item.status)}{item.fare_payment_method ? item.fare_payment_method==="CASH" ? " · Collect cash" : " · Paid in app" : ""}
              </Text>
            </View>}
            {role === 'RIDER' && (item.pickups?.length??0)>1 && item.pickups?.map((stop,index)=><View key={index} style={{padding:14,gap:7,marginTop:10,borderWidth:1,borderColor:theme.border,borderRadius:12}}><Text style={{color:theme.text,fontFamily:theme.font.semibold}}>{index+1}. {stop.vendor_name}</Text><Text style={{color:theme.textMuted}}>{stop.address}</Text>{stop.items?.map((line,n)=><Text key={n} style={{color:theme.text}}>{line.quantity} × {line.name}</Text>)}{stop.phone?<ToolButton secondary label="Call vendor" onPress={()=>void Linking.openURL('tel:'+stop.phone)}/>:null}{stop.whatsapp?<ToolButton secondary label="WhatsApp vendor" onPress={()=>void Linking.openURL('https://wa.me/'+stop.whatsapp!.replace(/\D/g,''))}/>:null}</View>)}
            {role === "RIDER" && (
              <View style={{ gap: 6, marginVertical: 8 }}>
                {(item.pickups?.length??0)<=1 && <>
                  <Text style={{ color: theme.textMuted, fontFamily:theme.font.body }}>
                    Pickup · {item.pickup_location || item.pickups?.[0]?.address || item.zone_name || "Campus store"}
                  </Text>
                  {item.pickups?.[0]?.items?.map((line,n)=><Text key={n} style={{color:theme.text,fontFamily:theme.font.medium}}>{line.quantity} × {line.name}</Text>)}
                </>}
                {item.delivery_note && (
                  <Text style={{ color: theme.text }}>
                    Delivery · {item.delivery_note}
                  </Text>
                )}
              </View>
            )}
            {role === "RIDER" && item.delivery_location ? (
              <Text style={{ color: theme.text, marginBottom: 12 }}>
                Drop-off · {item.delivery_location}
              </Text>
            ) : null}
            {role === "RIDER" &&
            ["RESERVED", "PICKED_UP"].includes(item.status) ? (
              <View style={{ gap: 8, marginVertical: 10 }}>
                {item.vendor_user_id ? (
                  <ToolButton
                    secondary
                    label="Message vendor"
                    disabled={busy}
                    onPress={() => {
                      void api<{ thread: { id: string } }>(
                        "/v1/messages/threads",
                        {
                          method: "POST",
                          body: JSON.stringify({ userId: item.vendor_user_id }),
                        },
                      )
                        .then((result) =>
                          router.push({
                            pathname: "/conversation",
                            params: { id: result.thread.id },
                          }),
                        )
                        .catch((e) =>
                          toast(
                            e instanceof Error
                              ? e.message
                              : "Messaging could not open.",
                            "error",
                          ),
                        );
                    }}
                  />
                ) : null}
                {item.vendor_phone ? (
                  <ToolButton
                    secondary
                    label="Call vendor"
                    onPress={() => {
                      void Linking.openURL(`tel:${item.vendor_phone}`).catch(
                        () => toast("Calling could not open.", "error"),
                      );
                    }}
                  />
                ) : null}
                {item.vendor_whatsapp ? (
                  <ToolButton
                    secondary
                    label="WhatsApp vendor"
                    onPress={() => {
                      void Linking.openURL(
                        `https://wa.me/${item.vendor_whatsapp!.replace(/\D/g, "")}`,
                      ).catch(() => toast("WhatsApp could not open.", "error"));
                    }}
                  />
                ) : null}
              </View>
            ) : null}
            {role==="RIDER"&&item.status==="AVAILABLE"&&<Text style={{fontFamily:theme.font.body,fontSize:13,color:theme.textMuted}}>When you accept, your customer can see your location while you use the rider dashboard or map.</Text>}
            {role==="RIDER"&&profile&&item.order_id&&["RESERVED","PICKED_UP"].includes(item.status)&&<ToolButton label="Open delivery map" onPress={()=>router.push({pathname:'/delivery-route',params:{orderId:item.order_id!,profileId:profile.id}})}/>}
            {role==="RIDER" && ["AVAILABLE","RESERVED"].includes(item.status) && <Pressable accessibilityRole="button"
              accessibilityLabel={"Review pickup route for " + (item.vendor_name??item.zone_name??"delivery")}
              onPress={()=>void reviewPickup(item)} disabled={busy||temporarilySuspended}
              style={{flexDirection:"row",alignItems:"center",gap:7,minHeight:44}}>
              <Ionicons name="navigate-outline" size={17} color={theme.brandPressed}/>
              <Text style={{color:theme.brandPressed,fontFamily:theme.font.semibold,fontSize:13}}>Review pickup route</Text>
            </Pressable>}
            {role === "RIDER" && ["RESERVED", "PICKED_UP"].includes(item.status) ? (
              <ToolButton secondary label="Customer location" disabled={busy || temporarilySuspended}
                onPress={() => router.push({pathname:"/customer-pin",params:{jobId:item.id}})} />
            ) : null}
            {role === "RIDER" && item.commission_kobo != null ? (
              <Text style={{ color: theme.textMuted }}>
                Fare {money(item.fare_kobo ?? 0)} ·{" "}
                {item.fare_payment_method === "CASH"
                  ? "Collect cash"
                  : "Paid in app"}{" "}
                · Commission {money(item.commission_kobo)} · You receive{" "}
                {money(item.rider_earning_kobo ?? 0)}
              </Text>
            ) : null}
            {role === "RIDER" && item.status === "AVAILABLE" ? (
              <ToolButton
                label="Accept delivery"
                disabled={busy || !online || ridesSuspended || temporarilySuspended}
                onPress={() => void action(item, "reserve")}
              />
            ) : null}
            {role === "RIDER" &&
            ["RESERVED", "PICKED_UP"].includes(item.status) ? (
              <ToolButton
                secondary
                label={
                  item.status === "RESERVED"
                    ? "Confirm pickup"
                    : "Complete delivery"
                }
                disabled={busy}
                onPress={() => {setCode("");setSelected(item);}}
              />
            ) : null}
      {selected?.id === item.id && selected.status === item.status ? (
        <View style={{ marginVertical: 20 }}>
          <ToolField
            label={
              selected.status === "RESERVED" ? "Pickup code" : "Delivery code"
            }
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            maxLength={6}
          />
          <ToolButton
            label="Confirm"
            disabled={busy || code.length !== 6}
            onPress={() =>
              void action(
                selected,
                selected.status === "RESERVED" ? "pickup" : "complete",
              )
            }
          />
        </View>
      ) : null}
          </View>
        ))}
      {role==="VENDOR" && productMatches.length>productLimit && <ToolButton secondary label="Show more products" onPress={()=>setProductLimit(value=>value+12)}/>}
      {role==='TUTOR'&&matches.length>tutorLimit ? <ToolButton secondary label="Show more" onPress={()=>setTutorLimit(value=>value+12)}/> : null}
      </>}
    </ToolPage>
  );
}
