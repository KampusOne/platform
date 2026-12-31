import {useEffect,useMemo,useState} from 'react';
import {api} from './api';
import {UNIBEN_UGBOWO_FALLBACK,type CampusPlace} from './campus-data';
import type {CampusBoundary} from './map-boundary';
import {combineCampuses,mergeFeatures,mergePlaces,openAtlas,type Campus} from './campus-atlas';
import {readCampusMapCache,writeCampusMapCache} from './campus-map-cache';
import {validMapCoordinate} from './map-response';

type MapInfo={
  boundary:CampusBoundary|null;
  capabilities:{satellite:boolean;threeD:boolean;walkingRoutes?:boolean};
  satellite:{url:string;attribution:string}|null;
};
type Overlay={key:string;places:CampusPlace[];info:MapInfo|null;features:unknown};
type Index={school:string;rows:Campus[]};

export function useCampusAtlas(school:string,own:string|undefined|null,selected:string,active:boolean,reload:number){
  const [index,setIndex]=useState<Index|null>(null);
  const [overlay,setOverlay]=useState<Overlay|null>(null);
  const [refresh,setRefresh]=useState(0);
  const [failed,setFailed]=useState('');
  const campuses=useMemo(()=>combineCampuses(school,index?.school===school?index.rows:[]),[school,index]);
  const campus=campuses.find(c=>c.id===selected)??campuses[0];
  const id=campus?.id??'';
  const atlas=useMemo(()=>openAtlas(school,campus?.slug),[school,campus?.slug]);
  // Published branch IDs can be browsed nationwide. Detailed live reads remain institution-scoped.
  const scoped=!!id&&!!school&&school===own;
  const exists=index?.school===school?index.rows.some(c=>c.id===id):undefined;
  const key=`k1.map.v5.${own}.${id}`;
  const revision=campus?.map_revision;
  useEffect(()=>{
    if(!school||!active)return;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>|undefined;
    const poll=async()=>{
      try{
        const response=await api<{campuses:Campus[]}>(`/v1/maps/campuses?universityId=${encodeURIComponent(school)}`,
          {cache:'no-store',signal:controller.signal,timeoutMs:12000});
        if(controller.signal.aborted||!Array.isArray(response?.campuses))return;
        const rows=response.campuses.filter(c=>c&&typeof c.id==='string'&&typeof c.name==='string'&&c.latitude!=null&&c.longitude!=null&&validMapCoordinate([Number(c.longitude),Number(c.latitude)]));
        setIndex(prev=>prev?.school===school&&JSON.stringify(prev.rows)===JSON.stringify(rows)?prev:{school,rows});
        setFailed('');
      }catch{if(!controller.signal.aborted)setFailed(school);}
      finally{if(!controller.signal.aborted)timer=setTimeout(poll,20000);}
    };
    void poll();
    return()=>{controller.abort();clearTimeout(timer);};
  },[school,active,reload]);

  useEffect(()=>{
    if(!scoped||!active||exists===false)return;
    const controller=new AbortController();
    const opts={signal:controller.signal,cache:'no-store' as const,timeoutMs:18000};
    let received=false, retry:ReturnType<typeof setTimeout>|undefined;
    if(overlay?.key!==key)void readCampusMapCache<MapInfo>(key).then(saved=>{
      if(!controller.signal.aborted&&!received&&saved)setOverlay({key,...saved});
    });
    if(exists)void Promise.all([
      api<{places:CampusPlace[]}>(`/v1/maps/campuses/${id}/places`,opts),
      api<MapInfo>(`/v1/maps/campuses/${id}`,opts),
      api<{type:string;features:unknown[]}>(`/v1/maps/campuses/${id}/features`,opts),
    ]).then(([directory,info,features])=>{
      if(controller.signal.aborted)return;
      // Never replace a complete snapshot with one successful endpoint and two empty arrays.
      if(!Array.isArray(directory?.places)||!info?.capabilities||features?.type!=='FeatureCollection'||!Array.isArray(features.features))throw Error('Incomplete campus snapshot');
      received=true;
      const places=directory.places.filter(p=>p&&typeof p.id==='string'&&typeof p.name==='string');
      setOverlay({key,places,info,features});
      void writeCampusMapCache(key,{places,info,features}).catch(()=>{});
    }).catch(()=>{
      if(!controller.signal.aborted)retry=setTimeout(()=>setRefresh(n=>n+1),30000);
    });
    return()=>{controller.abort();clearTimeout(retry);};
  },[scoped,key,id,revision,exists,active,reload,refresh]);

  const live=scoped&&exists!==false&&overlay?.key===key?overlay:null;
  const places=useMemo(()=>mergePlaces(live?.places??(campus?.slug==='ugbowo'?UNIBEN_UGBOWO_FALLBACK:[]),atlas.places),[live,atlas,campus?.slug]);
  const features=useMemo(()=>mergeFeatures(atlas,live?.features,live?.info?.boundary),[atlas,live]);
  const mapInfo=useMemo(()=>({
    boundary:live?.info?.boundary??atlas.entry?.boundary??null,
    satellite:live?.info?.satellite??null,
    capabilities:{satellite:!!live?.info?.capabilities.satellite,threeD:atlas.buildings||!!live?.info?.capabilities.threeD},
  }),[atlas,live]);
  return {campus,campuses,atlas,places,features,mapInfo,
    canRouteOnline:scoped&&!!exists&&live?.info?.capabilities.walkingRoutes!==false,
    loading:!campus && index?.school!==school && failed!==school && !!school};
}
