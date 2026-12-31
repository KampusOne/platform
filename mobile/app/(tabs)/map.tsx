import { useActiveScreen } from "@/src/lib/use-active-screen";
import {observeWalk,type WalkSample} from '@/src/lib/walk-preference';
import { KeyboardScrollView as ScrollView } from '@/src/components/keyboard-viewport';
import {Alert,FlatList} from 'react-native';
import { KeyboardModal as Modal } from '@/src/components/keyboard-viewport';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {Keyboard,Pressable,StyleSheet,Text,View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Ionicons} from '@expo/vector-icons';
import {useAuth} from '@/src/auth/auth-context';
import {api} from '@/src/lib/api';
import {useThemeStyles,type Theme} from '@/src/lib/appearance';
import {type CampusPlace} from '@/src/lib/campus-data';
import {insideCampusBoundary} from '@/src/lib/map-boundary';
import {useCampusLocation} from '@/src/lib/campus-location';
import {routeGpsProblem,usableRouteGpsFix} from '@/src/lib/campus-route-location';
import {atlasSchools,atlasSources,campusEntries,type School} from '@/src/lib/campus-atlas';
import {useCampusAtlas} from '@/src/lib/use-campus-atlas';
import {walkingRoute} from '../../../packages/contracts/src/campus-routing';
import {CampusMapSurface,type MapCoordinate,type MapPayload} from '@/src/components/campus-map-surface';
import {CampusMapDrawer} from '@/src/components/campus-map-drawer';
import {useReducedMotionPreference} from '@/src/components/visual-system';
import {routeProgress} from '@/src/lib/route-progress';
import {readCampusRoute,type CampusRouteResponse} from '@/src/lib/map-response';

type Route=CampusRouteResponse;
type Endpoint={coordinate:MapCoordinate;name:string;placeId?:string};
type Detail={media:{id:string;url:string;media_id?:string|null;attribution:string}[]};
const databasePlace=(id?:string)=>!!id&&!/^(osm|overture)-/.test(id);
function distance(a:MapCoordinate,b:MapCoordinate){const rad=Math.PI/180,h=Math.sin((a[1]-b[1])*rad/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin((a[0]-b[0])*rad/2)**2;return 12742000*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));}
function coordinates(place:CampusPlace):MapCoordinate|null{
  if(place.latitude===null||place.longitude===null)return null;
  const point:MapCoordinate=[Number(place.longitude),Number(place.latitude)];
  return point.every(Number.isFinite)&&Math.abs(point[0])<=180&&Math.abs(point[1])<=90?point:null;
}
export default function CampusMap(){
  const activeScreen=useActiveScreen();
  const {profile,user}=useAuth(),{theme,styles}=useThemeStyles(makeStyles),insets=useSafeAreaInsets(),location=useCampusLocation(),reducedMotion=useReducedMotionPreference();
  const [selection,setUniversityId]=useState(''),[schools,setSchools]=useState<School[]>(atlasSchools),[schoolPicker,setSchoolPicker]=useState(false),[schoolQuery,setSchoolQuery]=useState('');
  const universityId=selection||profile?.university_id||'';
  const [selected,setCampusId]=useState('');
  const [sources,setSources]=useState(false);
  useEffect(()=>{
    let current=true;
    void api<{universities:School[]}>('/v1/student/catalog?institutionsOnly=true').then(r=>{
      if(!current||!Array.isArray(r.universities))return;
      const all=new Map(atlasSchools.map(u=>[u.id,u]));
      for(const u of r.universities)all.set(u.id,{...all.get(u.id),...u});
      setSchools([...all.values()].sort((a,b)=>a.name.localeCompare(b.name)));
    }).catch(()=>{});
    return()=>{current=false;};
  },[]);
  const filtered=useMemo(()=>{
    const q=schoolQuery.trim().toLowerCase();
    return schools.filter(s=>s.name.toLowerCase().includes(q)||s.shortName?.toLowerCase().includes(q)||campusEntries(s.id).some(c=>c.name.toLowerCase().includes(q)));
  },[schoolQuery,schools]);
  const [start,setStart]=useState<Endpoint|null>(null),[destination,setDestination]=useState<Endpoint|null>(null),[useCurrent,setUseCurrent]=useState(false),[picker,setPicker]=useState<'origin'|'destination'|null>(null),[query,setQuery]=useState('');
  const [dataError,setDataError]=useState(''),[routeError,setRouteError]=useState(''),[route,setRoute]=useState<Route|null>(null),[routeBusy,setRouteBusy]=useState(false),[detail,setDetail]=useState<Detail|null>(null);
  const [preference,setLayer]=useState('auto'),[focus,setFocus]=useState<MapPayload['focus']>(null),[offCampusDismissed,setOffCampusDismissed]=useState(false),[attempt,setAttempt]=useState(0),[reload,setReload]=useState(0),[sheetHeight,setSheetHeight]=useState(166),[topHeight,setTopHeight]=useState(48);
  const activePath=useRef<Route|null>(null),activeOrigin=useRef<MapCoordinate|null>(null),progress=useRef(0),offPathTicks=useRef(0),lastReroute=useRef(0);
  const latestGps=useRef<{position:MapCoordinate|null;ready:boolean}>({position:null,ready:false});
  const locationSelection=useRef(0);
  const [overviewRequest,showRoute]=useState(0);
  const [layerMenu,setLayerMenu]=useState(false);
  const [routeRevision,setRouteRevision]=useState(0);
  const [routeChoices,setRouteChoices]=useState<Route[]>([]),[routeChoice,setRouteChoice]=useState(0);
  const {campuses,campus,atlas,places,features,mapInfo,canRouteOnline,loading}=useCampusAtlas(universityId,profile?.university_id,selected,activeScreen,reload);
  const campusId=campus?.id??'';
  const area=atlas.entry?.precision==='area';
  const initialZoom=area?12.8:15.5;
  const centre=useMemo<MapCoordinate>(()=>campus?[Number(campus.longitude),Number(campus.latitude)]:[5.618838,6.398255],[campus]);
  const current=location.position;
  const live=useMemo<MapCoordinate|null>(()=>current?[current.longitude,current.latitude]:null,[current]);
  // A previously good fix can expire while the phone is stationary; invalidate its route even without new GPS events.
  const [locationClock,setLocationClock]=useState(Date.now());
  useEffect(()=>{if(!useCurrent||!activeScreen)return;setLocationClock(Date.now());const interval=setInterval(()=>setLocationClock(Date.now()),10000);return()=>clearInterval(interval);},[useCurrent,activeScreen]);
  const locationReady=location.permission==='granted'&&location.servicesEnabled&&location.preciseAllowed&&usableRouteGpsFix(current,Math.max(locationClock,Date.now()));
  latestGps.current={position:live,ready:locationReady};
  const origin=useMemo<Endpoint|null>(()=>useCurrent?(live?{coordinate:live,name:'My current location'}:null):start,[useCurrent,live,start]);
  const outside=Boolean(!area&&locationReady&&live&&(mapInfo?.boundary?!insideCampusBoundary(live,mapInfo.boundary):distance(live,centre)>1800));
  const bottomInset=Math.max(insets.bottom,8)+80;
  const onHeightChange=useCallback((height:number)=>setSheetHeight(height),[]);
  useEffect(()=>{
    locationSelection.current++;
    setDataError('');setLayerMenu(false);setStart(null);setDestination(null);setUseCurrent(false);setPicker(null);setQuery('');setRoute(null);setRouteError('');setLayer('auto');setFocus(null);setOffCampusDismissed(false);
  },[campusId]);
  useEffect(()=>{
    let active=true;setDetail(null);
    if(destination?.placeId&&databasePlace(destination.placeId)&&universityId===profile?.university_id)void api<Detail>(`/v1/maps/places/${destination.placeId}`).then(async result=>{
      const media=await Promise.all((Array.isArray(result?.media)?result.media:[]).map(async item=>item.media_id?{...item,url:(await api<{url:string}>(`/v1/media/${item.media_id}/access`,{method:'POST'})).url}:item));
      if(active)setDetail({media});
    }).catch(()=>{});
    return()=>{active=false;};
  },[destination?.placeId]);
  // Ignore tiny GPS changes. Selecting a campus start never depends on GPS permission.
  const originBucket=useCurrent?'current':origin?`${origin.coordinate[0].toFixed(4)},${origin.coordinate[1].toFixed(4)}`:'';
  const walked=useRef<WalkSample|null>(null);
  useEffect(()=>{walked.current=null;},[campusId,destination?.placeId,useCurrent,user?.id]);
  useEffect(()=>{
    const sample=walked.current;
    if(!sample||!activeScreen||!useCurrent||!live||!locationReady||!current)return;
    const voteFor=observeWalk(sample,live,current.accuracy??999);
    if(!voteFor)return;
    Alert.alert('Recommend your walk?', 'Help others find the mapped alternative you followed. KampusOne counts one choice per account for 30 days. Your GPS trail stays on this phone.',[
      {text:'No thanks',style:'cancel'},
      {text:'Recommend',onPress:()=>{
        if(walked.current!==sample)return;
        void api('/v1/maps/route',{method:'POST',body:JSON.stringify({campusId,origin:sample.origin,destinationId:sample.destinationId,voteFor})})
          .catch(()=>Alert.alert('Could not recommend this walk','The route may have changed or your connection was interrupted.'));
      }},
    ]);
  },[live,activeScreen,locationReady,useCurrent,current,campusId]);
  const destinationBucket=destination?`${destination.coordinate[0]},${destination.coordinate[1]},${destination.placeId??''}`:'';
  useEffect(()=>{
    let active=true;
    // Never leave a route or A/B markers visible after a start, campus, GPS-validity or destination change.
    activePath.current=null;activeOrigin.current=null;progress.current=0;offPathTicks.current=0;
    setRoute(null);setRouteChoices([]);setRouteChoice(0);setRouteBusy(false);setRouteError('');
    if(!destination||(!origin&&!useCurrent))return()=>{active=false;};
    if(useCurrent&&!locationReady)return()=>{active=false;};
    if(!origin)return()=>{active=false;};
    if(useCurrent&&outside){
      setRouteError('Your current location is outside this campus. Choose a campus starting point.');
      return()=>{active=false;};
    }
    const requestedOrigin=origin.coordinate;
    setRouteBusy(true);
    const controller=new AbortController();
    const localRoute=()=>{
      const path=walkingRoute(atlas.paths,requestedOrigin,destination.coordinate);
      if(!path)throw Error('No connected walking path is mapped here. Choose a nearby entrance or another starting point.');
      const gap=Math.max(path.originSnapMetres,path.destinationSnapMetres);
      return readCampusRoute({...path,notice:'OpenStreetMap walking paths · Check access and signs on site.'+(gap>15?' An endpoint is '+gap+' m from the path.':'')});
    };
    const directions=async()=>{
      if(!canRouteOnline)return localRoute();
      try{
        return readCampusRoute(await api<unknown>('/v1/maps/route',{method:'POST',timeoutMs:6500,signal:controller.signal,
          body:JSON.stringify({campusId,origin:requestedOrigin,...(databasePlace(start?.placeId)&&!useCurrent?{originPlaceId:start?.placeId}:{}),
            ...(databasePlace(destination.placeId)?{destinationId:destination.placeId}:{destination:destination.coordinate})})}));
      }catch(error){
        // A live network that explicitly rejects a route may reflect a closure or a moved entrance.
        const status=(error as {status?:number})?.status;
        if(!active||!atlas.paths.length||(status&&status<500))throw error;
        return localRoute();
      }
    };
    void directions().then(result=>{
      if(!active)return;
      // A slow response must not revive directions calculated from an older device position.
      const gps=latestGps.current;
      if(useCurrent&&(!gps.ready||!gps.position||distance(requestedOrigin,gps.position)>70)){
        setRouteError('Your GPS position changed while directions were loading. Recalculating…');
        setAttempt(value=>value+1);
        return;
      }
      if(canRouteOnline&&useCurrent&&databasePlace(destination.placeId)&&destination.placeId&&!walked.current&&result.alternatives?.some(r=>r.voteKey)){
        walked.current={routes:[result,...result.alternatives],origin:requestedOrigin,destinationId:destination.placeId,
          furthest:[],hits:[],done:false};
      }
      setRouteChoices([result,...(result.alternatives??[])]);
      setRouteChoice(0);activePath.current=result;activeOrigin.current=requestedOrigin;
      progress.current=0;offPathTicks.current=0;setRoute(result);setRouteRevision(v=>v+1);setRouteError('');
    }).catch(error=>{if(active)setRouteError(error instanceof Error?error.message:'Directions could not load. Try another mapped point.');}).finally(()=>{if(active)setRouteBusy(false);});
    return()=>{active=false;controller.abort();};
  },[campusId,atlas,canRouteOnline,originBucket,start?.placeId,destinationBucket,useCurrent,locationReady,outside,attempt]);
  // A stationary device may stop delivering measurements. Refresh once instead of leaving an expired fix stranded.
  useEffect(()=>{
    if(useCurrent&&destinationBucket&&!locationReady&&!location.loading&&!location.error&&current?.source==='live')void location.retryLocation();
  },[useCurrent,destinationBucket,locationReady,location.loading,location.error,current?.source,location.retryLocation]);
  useEffect(()=>{
    if(!useCurrent||!live||!activePath.current||!current||!locationReady)return;
    const update=routeProgress(activePath.current,live,progress.current),accuracy=current.accuracy??999;
    // Ignore GPS jitter around the original path snap. Re-route only after real displacement and repeated off-path fixes.
    const displacement=activeOrigin.current?distance(activeOrigin.current,live):0;
    if(update.offPathMetres>Math.max(45,accuracy*2.5)&&displacement>Math.max(60,accuracy*2.5)){
      // A single confirmed relocation hundreds of metres away must clear the old A/B route immediately.
      if(displacement>180&&update.offPathMetres>150||++offPathTicks.current>=2){
        activePath.current=null;activeOrigin.current=null;offPathTicks.current=0;
        setRoute(null);setRouteChoices([]);setRouteChoice(0);
        if(Date.now()-lastReroute.current>10000){
          lastReroute.current=Date.now();setRouteError('Recalculating directions from your new position…');setAttempt(v=>v+1);
        }else setRouteError('Your location changed. Tap Retry to recalculate directions.');
      }
      return;
    }
    offPathTicks.current=0;
    if(update.route&&update.progressMetres>=progress.current){progress.current=update.progressMetres;setRoute(update.route);}
  },[live,useCurrent,locationReady]);
  const choose=useCallback((kind:'origin'|'destination')=>{setPicker(kind);setQuery('');setRouteError('');},[]);
  const setEndpoint=useCallback((endpoint:Endpoint)=>{
    if(picker==='origin'){locationSelection.current++;setStart(endpoint);setUseCurrent(false);}else setDestination(endpoint);
    setPicker(null);setQuery('');setAttempt(value=>value+1);
    setFocus({coordinate:endpoint.coordinate,nonce:Date.now(),zoom:17.7});
  },[picker]);
  const pick=useCallback((id:string)=>{
    const place=places.find(item=>item.id===id);if(!place)return;
    const coordinate=coordinates(place);if(!coordinate){setRouteError('This place has not had its position mapped yet. Try a nearby mapped entrance.');return;}
    setEndpoint({coordinate,name:place.name,placeId:place.id});
  },[places,setEndpoint]);
  const pickPoint=useCallback((coordinate:MapCoordinate)=>{
    if(!picker)return;
    if(mapInfo?.boundary?!insideCampusBoundary(coordinate,mapInfo.boundary):distance(coordinate,centre)>4000){setRouteError('Choose a point within this campus, or switch campuses above.');return;}
    setEndpoint({coordinate,name:picker==='origin'?'Map starting point':'Destination pin'});
  },[picker,mapInfo,centre,setEndpoint]);
  const locate=async()=>{
    const selection=++locationSelection.current;
    setPicker(null);setQuery('');setUseCurrent(true);setStart(null);
    const position=await location.requestLocation();
    if(selection!==locationSelection.current)return;
    if(position&&usableRouteGpsFix(position,Date.now())){
      setFocus({coordinate:[position.longitude,position.latitude],nonce:Date.now(),zoom:18});
    }
  };
  const clear=()=>{locationSelection.current++;activePath.current=null;activeOrigin.current=null;setRoute(null);setDestination(null);setStart(null);setUseCurrent(false);setPicker(null);setQuery('');setRouteError('');setFocus(null);};
  const swap=()=>{if(!origin||!destination)return;locationSelection.current++;setStart(destination);setDestination(origin);setUseCurrent(false);setPicker(null);setAttempt(value=>value+1);};
  const retry=()=>{
    if(useCurrent&&!locationReady){if(!location.loading)void locate();return;}
    setAttempt(value=>value+1);
    if(dataError)setReload(value=>value+1);
  };
  const mapError=useCallback((message:string)=>setDataError(message),[]);
  const visibleRoute=useCurrent&&(!locationReady||outside)?null:route;
  const needsLocation=useCurrent&&Boolean(destination)&&!locationReady;
  const gpsBusy=needsLocation&&location.loading&&!location.error;
  const directionsError=needsLocation?(location.error||(!location.loading?routeGpsProblem(current):'')):routeError||dataError;
  const locationSettingsNeeded=location.permission==='denied'||!location.servicesEnabled||!location.preciseAllowed;
  const imagery = Boolean(mapInfo?.capabilities.satellite && mapInfo?.satellite?.url && mapInfo.satellite.attribution);
  const layer=preference==='auto'||preference==='satellite' ? (imagery?'satellite':'osm') : preference;
  const universityName=schools.find(s=>s.id===universityId)?.name??profile?.university_name??'Choose university';
  const institution = /^university of benin$/i.test(universityName.trim()) ? 'UNIBEN' : universityName;
  const campusLabel=area?'':campus&&!campus.name.startsWith('Campus ')?institution+' · '+campus.name:institution;
  const payload=useMemo<MapPayload>(()=>({preserveZoom:true,overviewRequest,campusId,campusLabel,initialZoom,centre,places,features,selectedId:destination?.placeId??null,originId:start?.placeId??null,origin:useCurrent?(visibleRoute?live:null):origin?.coordinate??null,originIsLive:useCurrent,destination:destination?.coordinate??null,location:live,route:visibleRoute?.geometry??null,routeKey:String(routeRevision),layer,focus,pickMode:picker,satellite:mapInfo?.satellite??null,reducedMotion,padding:{top:topHeight+24,bottom:bottomInset+(destination?214:164)-insets.bottom,left:24,right:58}}),[campusId,campusLabel,initialZoom,centre,places,features,destination,start,origin,live,useCurrent,visibleRoute,routeRevision,layer,focus,picker,mapInfo,reducedMotion,insets.bottom,topHeight,bottomInset,sheetHeight,outside,offCampusDismissed]);
  const layers=[{id:'osm',label:'Map',icon:'map-outline',enabled:true},{id:'satellite',label:'Satellite',icon:'planet-outline',enabled:mapInfo?.capabilities.satellite},{id:'3d',label:'Buildings',icon:'cube-outline',enabled:mapInfo?.capabilities.threeD}].filter(item=>item.enabled);
  const expanded=sheetHeight>300;
  return <View style={styles.page}>
    <Modal visible={sources} onRequestClose={()=>{setSources(false);setSchoolPicker(true);}} animationType={reducedMotion?'none':'slide'}>
      <View style={{flex:1,padding:22,paddingTop:insets.top+18,backgroundColor:theme.canvas}}>
        <Pressable accessibilityLabel="Return to campus picker" onPress={()=>{setSources(false);setSchoolPicker(true);}} style={styles.icon}>
          <Ionicons name="arrow-back" size={24} color={theme.text}/>
        </Pressable>
        <ScrollView><Text selectable style={{paddingVertical:20,color:theme.text,fontFamily:theme.font.body,lineHeight:22}}>{atlasSources}</Text></ScrollView>
      </View>
    </Modal>
    <Modal visible={schoolPicker} animationType={reducedMotion?"none":"slide"} onRequestClose={()=>setSchoolPicker(false)}><View style={{flex:1,padding:22,paddingTop:insets.top+22,backgroundColor:theme.canvas}}><View style={{flexDirection:'row',alignItems:'center',marginBottom:20}}><Text style={{flex:1,fontFamily:theme.font.displayStrong,fontSize:25,color:theme.text}}>Choose campus</Text><Pressable accessibilityLabel="Close university picker" onPress={()=>setSchoolPicker(false)} style={styles.icon}><Ionicons name="close" size={24} color={theme.text}/></Pressable></View>{campuses.length>0&&<View style={{marginBottom:22,gap:12}}>
      <Text style={{fontFamily:theme.font.semibold,color:theme.text}}>{universityName}</Text>
      <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
       {campuses.map(item=><Pressable accessibilityRole="button" accessibilityState={{selected:item.id===campusId}} key={item.id}
         style={[styles.campus,{backgroundColor:theme.surface},item.id===campusId&&styles.campusSelected]}
         onPress={()=>{setCampusId(item.id);setSchoolPicker(false);setSchoolQuery("")}}>
        <Text style={[styles.campusText,item.id===campusId&&styles.selectedText]}>{item.name.replace(/ campus$/i,'')}</Text>
       </Pressable>)}
      </View>
    </View>}
    <TextInput accessibilityLabel="Find a university" value={schoolQuery} onChangeText={setSchoolQuery} placeholder="Find a university" placeholderTextColor={theme.textMuted} style={{padding:16,borderRadius:16,backgroundColor:theme.surfaceMuted,fontFamily:theme.font.body,color:theme.text}}/>
    <FlatList keyboardShouldPersistTaps="handled" data={filtered} keyExtractor={s=>s.id}
      ListEmptyComponent={<Text style={[styles.subtitle,{paddingVertical:20}]}>No matching school or branch.</Text>}
      renderItem={({item:s})=>{
        const sites=campusEntries(s.id);
        const status=sites.length>1?sites.length+' branches':sites[0]?.precision==='area'?'Area preview':sites[0]?.precision==='outline'?'Mapped outline':sites.length?'Campus area':'View campuses';
        return <Pressable accessibilityRole="button" onPress={()=>{
          const term=schoolQuery.trim().toLowerCase();
          const match=term?sites.find(site=>site.name.toLowerCase().includes(term)):undefined;
          if(s.id!==universityId||match)setCampusId(match?.id??'');
          setUniversityId(s.id);setSchoolQuery('');setSchoolPicker(!match&&sites.length>1);
        }} style={{paddingVertical:14,gap:5,borderBottomWidth:1,borderColor:theme.border}}>
          <Text style={{fontFamily:theme.font.medium,color:theme.text}}>{s.name}</Text>
          <Text style={styles.subtitle}>{sites.length>1?sites.map(site=>site.name).join('  ·  '):status}</Text>
        </Pressable>;
      }}/>
    <Pressable accessibilityRole="button" accessibilityLabel="Map sources and licences" onPress={()=>{setSchoolPicker(false);setSources(true);}} style={{paddingVertical:8}}>
      <Text style={styles.subtitle}>© OpenStreetMap contributors · Wikidata · GeoNames · Overture Maps</Text>
    </Pressable>
    </View></Modal>

    {campus?<CampusMapSurface key={reload} payload={payload} safeInsets={insets} onPick={pick} onPoint={pickPoint} onError={mapError}/>:<View style={styles.empty}><Text style={styles.emptyText}>{loading?'Loading your campus…':'Your campus map is awaiting publication'}</Text><Pressable onPress={retry}><Text style={styles.link}>Try again</Text></Pressable></View>}

    <View onLayout={event=>setTopHeight(event.nativeEvent.layout.height)} style={[styles.top,{top:insets.top+8}]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Choose university map" onPress={()=>{Keyboard.dismiss();setLayerMenu(false);setSchoolPicker(true)}} style={styles.selector}>
       <Ionicons name="school-outline" size={22} color={theme.accentText}/>
       <View style={{flex:1,gap:2}}>
        <Text numberOfLines={1} style={styles.campusTitle}>{campus?.name.replace(/ campus$/i,'')||'Choose campus'}</Text>
        <Text style={styles.subtitle} numberOfLines={1}>{universityName}</Text>
       </View>
       <Ionicons name="chevron-down" size={17} color={theme.textMuted}/>
      </Pressable>
      {layers.length>1&&<Pressable accessibilityRole="button" accessibilityLabel="Map layers" accessibilityState={{expanded:layerMenu}} onPress={()=>setLayerMenu(v=>!v)} style={styles.icon}><Ionicons name="layers-outline" size={22} color={theme.accentText}/></Pressable>}
    </View>
    {layer==='3d'&&!picker&&!expanded&&!outside?<View pointerEvents="none" style={[styles.notice,{top:insets.top+topHeight+16}]}><Text style={styles.noticeText}>Building footprints are sourced; missing heights are approximate.</Text></View>:null}
    {picker&&!expanded?<View style={[styles.notice,{top:insets.top+topHeight+16}]}><Ionicons name="pin-outline" size={18} color={theme.deepBrand}/><Text style={styles.noticeText}>Tap a place or path for your {picker==='origin'?'starting point':'destination'}.</Text><Pressable accessibilityLabel="Cancel map point selection" onPress={()=>setPicker(null)} style={styles.cancel}><Ionicons name="close" size={19} color={theme.text}/></Pressable></View>:outside&&!offCampusDismissed?<View style={[styles.notice,{top:insets.top+topHeight+16}]}><Text style={styles.noticeText}>Outside campus? Plan your walk using From and To below.</Text><Pressable accessibilityLabel="Dismiss campus notice" onPress={()=>setOffCampusDismissed(true)} style={styles.cancel}><Ionicons name="close" size={19} color={theme.text}/></Pressable></View>:null}
    {!expanded&&<View style={[styles.controls,{bottom:bottomInset+sheetHeight+14}]}>
      {visibleRoute?<Pressable accessibilityRole="button" accessibilityLabel="Show full walking route" style={styles.icon} onPress={()=>showRoute(n=>n+1)}><Ionicons name="expand-outline" size={21} color={theme.accentText}/></Pressable>:null}
      <Pressable accessibilityRole="button" accessibilityLabel="Return to campus overview" style={styles.icon} onPress={()=>setFocus({coordinate:centre,nonce:Date.now(),zoom:initialZoom})}><Ionicons name="school-outline" size={21} color={theme.deepBrand}/></Pressable>
      {!area&&<Pressable accessibilityRole="button" accessibilityLabel="Use my current location as a starting point" disabled={location.loading} style={[styles.icon,location.loading&&{opacity:.5}]} onPress={()=>void locate()}><Ionicons name="locate-outline" size={21} color={theme.deepBrand}/></Pressable>}
    </View>}
    {area?<View style={[styles.preview,{bottom:bottomInset+8}]}>
      <Text style={styles.campusTitle}>Area preview · {campus?.name}</Text>
      <Text style={[styles.subtitle,{lineHeight:19}]}>The campus entrance and paths still need confirmation. Directions are unavailable here.</Text>
    </View>:<CampusMapDrawer onCancel={()=>{setPicker(null);setQuery('')}} campusId={campusId} bottomInset={bottomInset} topInset={insets.top} picker={picker} originName={useCurrent?'My current location':origin?.name??null} destinationName={destination?.name??null} destinationApproximate={Boolean(destination?.placeId&&places.find(place=>place.id===destination.placeId)?.verified_at===null)} error={directionsError} loading={loading} routeBusy={routeBusy||gpsBusy} busyMessage={gpsBusy?'Getting your current location…':''} locationRecovery={needsLocation&&!gpsBusy} locationSettingsNeeded={locationSettingsNeeded} onLocationSettings={()=>void location.openLocationSettings()} places={places} query={query} route={visibleRoute} alternatives={visibleRoute?routeChoices:[]} selectedRoute={routeChoice} onSelectRoute={index=>{const chosen=routeChoices[index];if(chosen){activePath.current=chosen;progress.current=0;offPathTicks.current=0;setRouteChoice(index);setRoute(chosen);setRouteRevision(v=>v+1);}}} photo={detail?.media[0]??null} locationError={location.error} locationLoading={location.loading} onClearRoute={clear} onPickPlace={pick} onChoose={choose} onPickOnMap={()=>{if(!picker)setPicker('destination');setQuery('');}} onQueryChange={setQuery} onUseCurrentLocation={()=>void locate()} onSwap={swap} onRetry={retry} onHeightChange={onHeightChange}/>}
    {layerMenu&&<View style={StyleSheet.absoluteFill}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close map layers" onPress={()=>setLayerMenu(false)} style={StyleSheet.absoluteFill}/>
      <View style={[styles.layers,{top:insets.top+topHeight+16}]}>{layers.map(item=><Pressable key={item.id} accessibilityRole="button" accessibilityState={{selected:item.id===layer}} onPress={()=>{setLayer(item.id);setLayerMenu(false)}} style={styles.layer}>
        <Ionicons name={item.icon as keyof typeof Ionicons.glyphMap} size={19} color={theme.accentText}/>
        <Text style={styles.campusText}>{item.label}</Text>
        {item.id===layer&&<Ionicons name="checkmark" size={16} color={theme.accentText}/>}
       </Pressable>)}
      </View>
    </View>}
  </View>;
}
const makeStyles=(theme:Theme)=>StyleSheet.create({
  preview:{position:'absolute',left:16,right:16,padding:18,borderRadius:22,backgroundColor:theme.surface,gap:6},
  page:{flex:1,backgroundColor:theme.surfaceMuted},top:{position:'absolute',left:14,right:14,flexDirection:'row',gap:10,alignItems:'center'},
  selector:{minHeight:56,paddingHorizontal:16,paddingVertical:8,borderRadius:21,backgroundColor:theme.surface,...theme.floatingShadow,flexDirection:'row',flex:1,gap:12,alignItems:'center'},
  campusTitle:{fontFamily:theme.font.bold,color:theme.text,fontSize:15},
  subtitle:{fontFamily:theme.font.body,color:theme.textMuted,fontSize:11.5},
  campus:{minHeight:44,paddingVertical:12,paddingHorizontal:16,borderRadius:14},campusSelected:{backgroundColor:theme.deepBrand},campusText:{fontFamily:theme.font.semibold,color:theme.text,fontSize:14},selectedText:{color:'#fff'},
  layers:{position:'absolute',right:14,minWidth:164,padding:8,borderRadius:20,backgroundColor:theme.surface,...theme.floatingShadow},
  layer:{minHeight:46,paddingHorizontal:10,flexDirection:'row',alignItems:'center',gap:10},
  icon:{width:46,height:46,borderRadius:18,backgroundColor:theme.surface,alignItems:'center',justifyContent:'center',...theme.floatingShadow},controls:{position:'absolute',right:12,gap:8},notice:{position:'absolute',left:10,right:10,backgroundColor:theme.surface,borderRadius:12,paddingHorizontal:12,minHeight:44,flexDirection:'row',gap:8,alignItems:'center',elevation:3},noticeText:{flex:1,fontFamily:theme.font.body,fontSize:11.5,lineHeight:17,color:theme.textMuted},cancel:{minHeight:40,width:30,alignItems:'center',justifyContent:'center'},link:{fontFamily:theme.font.semibold,fontSize:13,color:theme.deepBrand,padding:12},empty:{flex:1,alignItems:'center',justifyContent:'center',padding:24},emptyText:{fontFamily:theme.font.semibold,color:theme.text,fontSize:14},
});
