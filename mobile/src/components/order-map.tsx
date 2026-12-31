import {useEffect,useMemo,useState,useCallback} from 'react';
import {Pressable,Text,View,ScrollView,useWindowDimensions} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {router} from 'expo-router';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import {CampusMapSurface,type MapCoordinate as Point,type MapPayload} from './campus-map-surface';
import {ToolButton} from './toolkit';
import {api} from '../lib/api';
import {useActiveScreen} from '../lib/use-active-screen';
import {shareAgentLocation} from '../lib/agent-location';
import {useAppearance} from '../lib/appearance';
import {readCampusRoute} from '../lib/map-response';

type Route={distanceMetres:number;geometry:{type:'LineString';coordinates:Point[]};notice:string|null};
type OrderView={
  buyer:boolean;store:boolean;campusId:string;shop:Point;shopName:string;shopAccuracy:number|null;
  riderId:string|null;rider:Point|null;riderName:string|null;riderAt:string|null;riderAccuracy:number|null;
  destination:Point|null;customerAt:string|null;customerAccuracy:number|null;
  job:'RESERVED'|'PICKED_UP'|null;route:Route|null;
};
type Scene={data:OrderView;start:Point|null;end:Point|null;path:Route|null;accuracy:number|null};
const straight=(a:Point,b:Point)=>111200*Math.hypot(a[1]-b[1],(a[0]-b[0])*Math.cos(a[1]*Math.PI/180));
const distance=(m:number)=>m<1000?Math.round(m)+' m':(m/1000).toFixed(2)+' km';
const time=(timestamp:string)=>new Date(timestamp).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
async function locate(){
  if(!(await Location.getForegroundPermissionsAsync()).granted)return;
  const p=await Location.getLastKnownPositionAsync({maxAge:10000,requiredAccuracy:50})??
    await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.High});
  if(p.coords.accuracy==null||p.coords.accuracy>50||Math.abs(Date.now()-p.timestamp)>40000)return;
  return {latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,capturedAt:new Date(p.timestamp).toISOString()};
}

export function OrderMap({orderId,profileId}:{orderId:string;profileId?:string|undefined}){
  const {theme}=useAppearance(),active=useActiveScreen(),insets=useSafeAreaInsets(),{height}=useWindowDimensions();
  const [scene,setScene]=useState<Scene|null>(null),[error,setError]=useState(''),[gps,setGps]=useState('');
  const [attempt,retry]=useState(0),[share,setShare]=useState(false),[overview,fit]=useState(1),[card,setCard]=useState(210);
  const endpoint='/v1/maps/delivery/'+encodeURIComponent(orderId);
  const onError=useCallback((message:string)=>setError(message),[]);
  useEffect(()=>{
    if(!active){setScene(null);setShare(false);return;}
    const ctrl=new AbortController(),signal=ctrl.signal;
    let busy=false,verified=false,first=true;
    async function tick(){
      if(busy||signal.aborted)return;
      busy=true;
      try{
        let fix:Awaited<ReturnType<typeof locate>>,warning='';
        // Never initiate a rider position update based on an untrusted deep link.
        if(verified&&profileId){
          try{await shareAgentLocation(profileId,false);}
          catch(e){warning=e instanceof Error?e.message:'Waiting for your GPS signal.';}
        }else if(!profileId){
          // A blocked GPS provider must not prevent loading the rider or store pin.
          fix=await Promise.race([locate().catch(()=>undefined),new Promise<undefined>(resolve=>setTimeout(()=>resolve(undefined),5000))]);
          if(!fix)warning='Allow precise location to see your distance.';
        }
        if(signal.aborted)return;
        const data=await api<OrderView>(endpoint,{method:'POST',signal,
          body:JSON.stringify({directions:true,...(share&&fix?{action:'share',fix}:{})})});
        if(signal.aborted)return;
        verified=!data.buyer&&data.riderId===profileId;
        if(!data.buyer&&!verified)throw new Error('Open this ride from your own dashboard.');
        const own:Point|null=fix?[fix.longitude,fix.latitude]:null;
        const start=data.store?own:data.rider,end=data.store?data.shop:data.buyer?own??data.destination:data.destination;
        let path=data.route;
        if(data.store&&start&&end){
          try{path=readCampusRoute(await api('/v1/maps/route',{method:'POST',signal,
            body:JSON.stringify({campusId:data.campusId,origin:start,destination:end})}));}
          catch{path=null;}
        }
        if(!data.store&&data.buyer&&own&&(!data.destination||straight(own,data.destination)>10))path=null;
        if(signal.aborted)return;
        setScene({data,start,end,path,accuracy:fix?.accuracy??data.riderAccuracy});
        setError('');setGps(warning);
        if(verified&&first)setTimeout(()=>void tick(),250);first=false;
      }catch(e){if(!signal.aborted){setScene(null);setShare(false);setError(e instanceof Error?e.message:'Unable to refresh your map.');}}
      finally{busy=false;}
    }
    void tick();const timer=setInterval(()=>void tick(),15000);
    return ()=>{
      clearInterval(timer);ctrl.abort();
      if(share)void api(endpoint,{method:'POST',body:JSON.stringify({action:'stop'})}).catch(()=>{});
    };
  },[active,endpoint,profileId,share,attempt]);
  const payload=useMemo<MapPayload|null>(()=>{
    if(!scene)return null;
    const {data,start,end,path}=scene;
    const toStore=data.store||(!data.buyer&&data.job==='RESERVED');
    const store={id:'pickup',name:data.shopName,category:'SERVICE',latitude:data.shop[1],longitude:data.shop[0]};
    return {campusId:data.campusId,centre:start??end??data.shop,places:toStore?[store]:[],selectedId:toStore?'pickup':null,features:{type:'FeatureCollection',features:[]},
      location:data.buyer?data.store?start:gps?null:end:start,origin:start,originIsLive:Boolean(start&&end),destination:end,
      route:path?.geometry??(start&&end?{type:'LineString',coordinates:[start,end]}:null),proximity:!path,
      preserveZoom:true,overviewRequest:overview*2+(start&&end?1:0),padding:{top:insets.top+84,bottom:card+insets.bottom+42,left:38,right:38},layer:'osm',focus:null};
  },[scene,overview,insets.top,insets.bottom,card,gps]);
  async function permit(sharing:boolean){
    try{
      if(!(await Location.requestForegroundPermissionsAsync()).granted){setGps('Location access is off. Enable it in Settings to continue.');return;}
      if(sharing)setShare(true);
      retry(n=>n+1);
    }catch{setGps('Location unavailable. Check your device settings.');}
  }
  const d=scene?.data,dist=scene?.start&&scene?.end?scene.path?.distanceMetres??straight(scene.start,scene.end):null;
  const short={fontFamily:theme.font.body,fontSize:13,lineHeight:18,color:theme.textMuted};
  return <View style={{flex:1,backgroundColor:theme.surfaceTint}}>
    {active&&payload&&<CampusMapSurface payload={payload} onPick={()=>{}} onError={onError}/>}
    <View style={{position:'absolute',top:insets.top+10,left:16,right:16,flexDirection:'row',justifyContent:'space-between'}}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={()=>router.back()} style={{backgroundColor:theme.surface,borderRadius:24,padding:12}}>
        <Ionicons name="arrow-back" size={22} color={theme.text}/>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Fit route" onPress={()=>fit(v=>v+1)} style={{backgroundColor:theme.surface,borderRadius:24,padding:12}}>
        <Ionicons name="scan-outline" size={22} color={theme.brandPressed}/>
      </Pressable>
    </View>
    <View onLayout={e=>setCard(e.nativeEvent.layout.height)} style={{position:'absolute',bottom:insets.bottom+12,left:14,right:14,maxHeight:height*.49,
      maxWidth:520,backgroundColor:theme.surface,borderRadius:24,borderColor:theme.border,borderWidth:1,elevation:6}}>
      <ScrollView contentContainerStyle={{padding:18,gap:9}}>
        <Text style={{color:theme.brandPressed,fontFamily:theme.font.semibold,fontSize:12,letterSpacing:1}}>
          {d?.store?'STORE PICKUP':d?.job==='RESERVED'?'RIDER ACCEPTED':d?'ON THE WAY':'ORDER MAP'}</Text>
        {d&&scene?<><Text style={{fontFamily:theme.font.displayStrong,color:theme.text,fontSize:23}}>{d.store?d.shopName:d.buyer?d.riderName||'Your rider':d.job==='RESERVED'?d.shopName:'Meet your customer'}</Text>
          <Text style={{fontFamily:theme.font.semibold,color:theme.text,fontSize:15}}>
            {dist!=null?distance(dist)+(scene.path?d.store?' walking':' by road':' apart · direct distance'):!d.store&&!d.rider?'Waiting for rider location':d.store?'Store pin':'Waiting for the meeting point'}</Text>
          {dist!=null&&<Text style={short}>{d.store?'A  You   ·   B  Store':d.buyer?'A  Rider   ·   B  '+(scene.accuracy!=null&&!gps?'You':'Delivery point'):'A  You   ·   B  '+(d.job==='RESERVED'?'Store':'Customer')}
            {scene.path?scene.path.notice?'\n'+scene.path.notice:'':'\nThe dotted line shows proximity only.'}</Text>}
          <Text style={short}>{d.store?d.shopAccuracy==null?'Approximate campus pickup point':'Store pin ±'+Math.ceil(d.shopAccuracy)+' m':
            d.riderAt?'Rider fix at '+time(d.riderAt)+'  ·  ±'+Math.ceil(d.riderAccuracy??0)+' m':'The rider’s GPS updates while their map is open.'}</Text>
          {d.buyer&&!d.store&&<>
            <Text style={short}>{share?'Your latest position expires within 60 seconds after leaving.':'Let your assigned rider see your location while this map is open.'}</Text>
            <ToolButton label={share?'Stop sharing':'Share with rider'} secondary={share} onPress={()=>share?setShare(false):void permit(true)}/>
          </>}
          {gps?<><Text style={short}>{gps}</Text><ToolButton secondary label="Refresh location" onPress={()=>void permit(false)}/></>:null}
        </>:!error?<Text style={short}>Finding your order…</Text>:null}
        {!!error&&<><Text accessibilityRole="alert" style={{...short,color:theme.error}}>{error}</Text>
          <ToolButton secondary label="Retry" onPress={()=>{setScene(null);setError('');setShare(false);retry(n=>n+1);}}/></>}
      </ScrollView>
    </View>
  </View>;
}
