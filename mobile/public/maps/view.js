import * as maplibregl from './maplibre-gl.mjs';
import {createDefaultMapSources} from './providers.js';
maplibregl.setWorkerUrl(new URL('./maplibre-gl-worker.mjs',import.meta.url).href);
const post=value=>{const text=JSON.stringify(value);if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(text);else parent.postMessage(text,location.origin);};
const empty={type:'FeatureCollection',features:[]};
const collection=features=>({type:'FeatureCollection',features});
const point=(coordinate,properties)=>({type:'Feature',geometry:{type:'Point',coordinates:coordinate},properties});
const validPoint=coordinate=>Array.isArray(coordinate)&&coordinate.length===2&&coordinate.every(Number.isFinite)&&Math.abs(coordinate[0])<=180&&Math.abs(coordinate[1])<=90;
const pointDistanceMetres=(a,b)=>{const rad=Math.PI/180,dy=(a[1]-b[1])*rad,dx=(a[0]-b[0])*rad*Math.cos((a[1]+b[1])*rad/2);return 6371000*Math.hypot(dx,dy);};
let lastOverview=0,unavailableTiles='',lastCampusMarker='';
function imageryStyle(aerial){
  // Keep route lines and labels above imagery without covering the real roofs and trees.
  for(const id of ['campus-land','land-texture','parkland','building-shadows','buildings']){
    map.setLayoutProperty(id,'visibility',aerial?'none':'visible');
  }
  map.setPaintProperty('mapped-paths','line-opacity',aerial?.55:1);
  map.setPaintProperty('mapped-path-casing','line-opacity',aerial?.22:1);
  map.setPaintProperty('campus-walkways','line-opacity',aerial?.72:1);
  map.setPaintProperty('base','raster-saturation',aerial?.08:.21);
}

// Some browsers and old phones have no WebGL, which draws the map. They are told so instead of waiting for ever.
const canDraw=()=>{try{const canvas=document.createElement('canvas');return Boolean(canvas.getContext('webgl2')||canvas.getContext('webgl'));}catch{return true;}};
if(!canDraw())post({type:'error',message:'This browser cannot draw the map. You can still search for places.'});
let catalog=createDefaultMapSources(),campusId='',focusNonce=0,lastLayer='osm',failures=0,loaded=false,lastRoute='',latest=null,lastTiles=JSON.stringify(catalog.sources[0].tiles),renderedFeatures=null,lastPlaces=null,lastSelection='',lastPadding='',lastThreeD=false;
const map=new maplibregl.Map({container:'map',style:{version:8,sources:{base:{type:'raster',tiles:catalog.sources[0].tiles,tileSize:256,attribution:catalog.sources[0].attribution}},layers:[{id:'base',type:'raster',source:'base',paint:{'raster-saturation':.18,'raster-contrast':.04,'raster-fade-duration':220}}]},center:[5.618838,6.398255],zoom:15,minZoom:2,maxZoom:20,dragRotate:true,touchZoomRotate:true,attributionControl:false});
map.addControl(new maplibregl.AttributionControl({compact:true}),'top-left');
map.addControl(new maplibregl.NavigationControl({showCompass:true}),'top-right');
const colours=['match',['get','category'],'ACADEMIC','#4b6599','HOSTEL','#8d6042','FOOD','#cc8449','HEALTH','#428872','TRANSPORT','#605694','SPORT','#4a827a','#6f6253'];
const buildingFilter=['all',['==',['geometry-type'],'Polygon'],['any',['has','building'],['==',['get','kind'],'BUILDING']]];
const walkFilter=['all',['==',['geometry-type'],'LineString'],['match',['get','highway'],['footway','path','steps'],true,false]];
const roadFilter=['all',['==',['geometry-type'],'LineString'],['!',walkFilter]];
// More important layers are added last so they win label collisions. At a
// distance the campus is a single point. Close up, details use their actual
// directory coordinates and remain individually searchable at every zoom.
const levels = [
  {id:'local', minzoom:18, size:12},
  {id:'venue', minzoom:17.3, size:12},
  {id:'department', minzoom:16.6, size:12.5},
  {id:'landmark', minzoom:15.9, size:12.5},
  {id:'faculty', minzoom:15, size:13},
];
function placeDisplay(place) {
  const name=String(place.name??'').trim().replace(/\s+/g,' ');
  const academic=place.category==='ACADEMIC'||!place.category;
  const faculty=name.match(/^(?:(Old|New) )?(?:Faculty|School|College) of (.+)$/i);
  if (academic && faculty && !place.parent_place_id &&
      !/\b(?:office|annex|car park|shop|mall|theatre|library|department|laboratory|site|hostel)\b/i.test(name)) {
    return {level:'faculty',label:faculty[1]?faculty[2]+' ('+faculty[1]+')':faculty[2]};
  }
  if (/\b(?:main gate|central administration|main auditorium|sports complex|hospital|health cent(?:re|er)|library)$/i.test(name)) {
    return {level:'landmark',label:name};
  }
  if (academic && /\b(?:department|engineering|lab|laborator(?:y|ies))\b/i.test(name)) {
    return {level:'department',label:name.replace(/^department of | department$/ig,'').replace(/\blaboratory\b/ig,'Lab')};
  }
  const venue=!place.room_label && ['ACADEMIC','HOSTEL','HEALTH','TRANSPORT','SPORT'].includes(place.category);
  return {level:venue?'venue':'local',label:name};
}

// Signed-distance dot. Its icon and text share a single collision box decision,
// so dense areas never fill with unnamed dots. MapLibre draws glyphs locally.
function placeDot() {
  const size=16,data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const distance=Math.hypot(x+.5-size/2,y+.5-size/2);
    data[(y*size+x)*4+3]=Math.max(0,Math.min(255,Math.round(255*(.75+(4.5-distance)/8))));
  }
  return {width:size,height:size,data};
}
function addPlaceLabels() {
  map.addImage('place-dot',placeDot(),{sdf:true});
  const style={
    'icon-image':'place-dot','icon-optional':false,'icon-allow-overlap':false,
    'text-font':['Inter Medium','Inter','Roboto','Arial','sans-serif'],
    'text-field':['get','label'],'text-variable-anchor':['top','bottom','right','left'],
    'text-radial-offset':.85,'text-max-width':9,'text-padding':5,
    'text-allow-overlap':false,'text-optional':false,
  };
  const ink={
    'icon-halo-color':'#fff','icon-halo-width':1.8,
    'text-color':'#34271e','text-halo-color':'#fffaf4','text-halo-width':2,
  };
  for(const {id,minzoom,size} of levels){
    map.addLayer({
      id:'place-'+id, type:'symbol', source:'places', minzoom,
      filter:['==',['get','level'],id],
      layout:{...style,'text-size':size,'icon-size':id==='faculty'?1.2:1},
      paint:{...ink,'icon-color':colours},
    });
  }
  map.addLayer({
    id:'campus-label', type:'symbol', source:'campus-marker', maxzoom:15,
    layout:{...style,'text-size':15,'icon-size':1.5,'text-max-width':12},
    paint:{...ink,'icon-color':'#ad482b','text-color':'#692f1c'},
  });
}
function routeArrow(){
  const size=24,data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const diagonal=Math.abs(y-11.5);
    if(x>=14-diagonal*.7&&x<=18-diagonal*.7){const i=(y*size+x)*4;data[i]=data[i+1]=data[i+2]=data[i+3]=255;}
  }
  return {width:size,height:size,data};
}
const duration=()=>latest?.reducedMotion?0:420;
function safePadding(padding={top:110,bottom:260,left:24,right:50}){
  const height=map.getContainer().clientHeight,width=map.getContainer().clientWidth;
  const top=Math.min(Math.max(padding.top??110,8),height*.3),bottom=Math.min(Math.max(padding.bottom??260,8),Math.max(8,height-top-140));
  return {top,bottom,left:Math.min(padding.left??24,width*.15),right:Math.min(padding.right??50,width*.2)};
}
// Waiting for the raster tiles here would block the offline vectors on a slow network.
function loadVectors(){
  if(loaded)return;
  loaded=true;
  map.addImage('walking-direction',routeArrow(),{sdf:true});
  for(const name of ['campus-marker','places','chosen','features','route','approach','position','endpoints','pins'])map.addSource(name,{type:'geojson',data:empty});
  const campus=['all',['==',['geometry-type'],'Polygon'],['==',['get','kind'],'BOUNDARY']];
  map.addLayer({id:'campus-land',type:'fill',source:'features',filter:campus,paint:{'fill-color':'#8ec58c','fill-opacity':.19}});
  // Seamless, low contrast grain, clipped to the actual campus boundary.
  const size=64,data=new Uint8Array(size*size*4);
  let seed=451;
  for(let i=0;i<data.length;i+=4){
    seed=seed*16807%2147483647;
    data.set(seed%2?[54,116,66,seed%65]:[190,213,136,seed%58],i);
  }
  map.addImage('meadow-grain',{width:size,height:size,data});
  map.addLayer({id:'land-texture',type:'fill',source:'features',filter:campus,paint:{'fill-pattern':'meadow-grain','fill-opacity':.32}});
  map.addLayer({id:'parkland',type:'fill',source:'features',filter:['all',['==',['geometry-type'],'Polygon'],['any',['in',['get','leisure'],['literal',['park','garden','pitch']]],['in',['get','landuse'],['literal',['grass','forest','meadow']]],['==',['get','natural'],'wood']]],paint:{'fill-color':'#70a774','fill-opacity':.48}});
  map.addLayer({id:'building-shadows',type:'fill',source:'features',filter:buildingFilter,minzoom:15,paint:{'fill-color':'#304b37','fill-opacity':.29,'fill-translate':['interpolate',['linear'],['zoom'],15,['literal',[1,1]],19,['literal',[5,7]]]}});
  map.addLayer({id:'buildings',type:'fill',source:'features',filter:buildingFilter,paint:{'fill-color':['match',['get','amenity'],'hospital','#c8e4db','clinic','#c8e4db','university','#e7c6aa','school','#e7c6aa','#ede0cd'],'fill-opacity':.94,'fill-outline-color':'#ae9881'}});
  map.addLayer({id:'mapped-path-casing',type:'line',source:'features',filter:roadFilter,paint:{'line-color':'#fffaf4','line-width':['interpolate',['linear'],['zoom'],13,2.5,16,6,19,15]},layout:{'line-cap':'round','line-join':'round'}});
  map.addLayer({id:'mapped-paths',type:'line',source:'features',filter:roadFilter,paint:{'line-color':'#cdc7b5','line-width':['interpolate',['linear'],['zoom'],13,1,16,3.5,19,9]},layout:{'line-cap':'round','line-join':'round'}});
  map.addLayer({id:'campus-walkways',type:'line',source:'features',filter:walkFilter,minzoom:15,paint:{'line-color':['case',['==',['get','highway'],'steps'],'#9c846b','#ac9a7e'],'line-width':['interpolate',['linear'],['zoom'],15,1.2,18,2.5],'line-dasharray':[2,1.5]},layout:{'line-cap':'round','line-join':'round'}});
  map.addLayer({id:'building-height',type:'fill-extrusion',source:'features',filter:buildingFilter,minzoom:15,layout:{visibility:'none'},paint:{'fill-extrusion-color':'#decbb3','fill-extrusion-height':['to-number',['get','heightMetres'],0],'fill-extrusion-base':0,'fill-extrusion-opacity':.8}});
  map.addLayer({id:'route-casing',type:'line',source:'route',paint:{'line-color':'#fffaf4','line-width':['interpolate',['linear'],['zoom'],13,8,18,11],'line-opacity':.95},layout:{'line-cap':'round','line-join':'round'}});
  map.addLayer({id:'route-line',type:'line',source:'route',paint:{'line-color':'#af421e','line-width':['interpolate',['linear'],['zoom'],13,4,18,6]},layout:{'line-cap':'round','line-join':'round'}});
  map.addLayer({id:'walking-direction',type:'symbol',source:'route',minzoom:14,layout:{'symbol-placement':'line','symbol-spacing':64,'icon-image':'walking-direction','icon-size':.6,'icon-rotation-alignment':'map','icon-keep-upright':false,'icon-allow-overlap':true},paint:{'icon-color':'#fffaf4','icon-opacity':.9}});
  // Dashed approach is not a verified campus walkway: it links the actual GPS fix to the closest mapped path.
  map.addLayer({id:'route-approach',type:'line',source:'approach',paint:{'line-color':'#428872','line-width':3,'line-dasharray':[1.5,1.5]},layout:{'line-cap':'round','line-join':'round'}});
  addPlaceLabels();
  map.addLayer({id:'chosen-poi',type:'circle',source:'chosen',paint:{'circle-radius':8,'circle-color':colours,'circle-stroke-width':3,'circle-stroke-color':'#fffaf4'}});
  map.addLayer({id:'chosen-label',type:'symbol',source:'chosen',layout:{'text-field':['get','name'],'text-size':12,'text-anchor':'top','text-offset':[0,1.1],'text-max-width':10,'text-padding':8,'text-allow-overlap':false,'text-ignore-placement':false,'symbol-sort-key':['case',['get','selected'],0,1]},paint:{'text-color':'#332821','text-halo-color':'#fffaf4','text-halo-width':2.5}});
  map.addLayer({id:'manual-pins',type:'circle',source:'pins',paint:{'circle-radius':6,'circle-color':'#fffaf4','circle-stroke-color':['match',['get','role'],'origin','#428872','#825533'],'circle-stroke-width':2}});
  map.addLayer({id:'my-position-halo',type:'circle',source:'position',paint:{'circle-radius':15,'circle-color':'#367cca','circle-opacity':.15}});
  map.addLayer({id:'my-position',type:'circle',source:'position',paint:{'circle-radius':6,'circle-color':'#367cca','circle-stroke-width':2.5,'circle-stroke-color':'#fff'}});
  map.addLayer({id:'route-endpoints',type:'circle',source:'endpoints',paint:{'circle-radius':11,'circle-color':['match',['get','role'],'origin','#428872','#825533'],'circle-stroke-width':3,'circle-stroke-color':'#fffaf4'}});
  map.addLayer({id:'route-endpoint-labels',type:'symbol',source:'endpoints',layout:{'text-field':['get','label'],'text-size':10,'text-allow-overlap':true},paint:{'text-color':'#fff'}});
  const placeLayers=[...levels.map(({id})=>'place-'+id),'chosen-poi','chosen-label','campus-label'];
  for(const layer of placeLayers){
    map.on('mouseenter',layer,()=>{map.getCanvas().style.cursor='pointer';});
    map.on('mouseleave',layer,()=>{map.getCanvas().style.cursor=latest?.pickMode?'crosshair':'';});
  }
  // A single tap can hit both a selected dot and its label. Only send one pick.
  map.on('click',event=>{
    const feature=map.queryRenderedFeatures(event.point,{layers:placeLayers})[0];
    if(feature?.layer?.id==='campus-label'){
      map.easeTo({center:latest.centre,zoom:15.5,duration:duration()});
    }else if(feature?.properties?.id){
      post({type:'pick',id:String(feature.properties.id)});
    }else if(latest?.pickMode){
      post({type:'point',coordinate:[event.lngLat.lng,event.lngLat.lat]});
    }
  });
  post({type:'ready'});
  if(latest)apply(latest);
}
map.on('style.load',loadVectors);
map.on('load',loadVectors);
function apply(incoming){
  const payload={...latest,...incoming};latest=payload;if(!loaded)return;
  catalog=createDefaultMapSources(payload.satellite);
  if(payload.preview)document.documentElement.classList.add('preview');
  const padding=safePadding(payload.padding??(payload.preview?{top:16,bottom:16,left:16,right:16}:undefined));
  document.documentElement.style.setProperty('--map-controls-top',`${Math.max(padding.top+42,90)}px`);
  document.documentElement.style.setProperty('--map-attribution-top',`${padding.top}px`);
  // setPadding stops an in-flight camera animation. Unchanged bridge updates
  // must leave it running; a drawer resize must restore the intended framing.
  const paddingKey=JSON.stringify(padding),paddingChanged=paddingKey!==lastPadding;
  if(paddingChanged && (!payload.preserveZoom || campusId!==payload.campusId)){
    map.setPadding(padding);
  }
  lastPadding=paddingKey;
  if(campusId!==payload.campusId){
    const firstLoad=!campusId;
    campusId=payload.campusId;lastRoute='';focusNonce=0;
    const initial={center:payload.centre,zoom:payload.initialZoom??15.5,pitch:0,bearing:0};
    if(firstLoad)map.jumpTo(initial);
    else map.easeTo({...initial,duration:duration()});
  }
  const markerKey=JSON.stringify([campusId,payload.centre,payload.campusLabel]);
  if(lastCampusMarker!==markerKey){
    const show=validPoint(payload.centre)&&typeof payload.campusLabel==='string'&&payload.campusLabel.trim();
    map.getSource('campus-marker').setData(show?collection([point(payload.centre,{label:payload.campusLabel})]):empty);
    lastCampusMarker=markerKey;
  }
  const selection=`${payload.selectedId??''}.${payload.originId??''}`;
  if(lastPlaces!==payload.places||lastSelection!==selection){
    const places=(Array.isArray(payload.places)?payload.places:[]).filter(place=>place&&place.latitude!==null&&place.longitude!==null&&validPoint([Number(place.longitude),Number(place.latitude)])).map(place=>point([Number(place.longitude),Number(place.latitude)],{id:place.id,name:place.name,...placeDisplay(place),category:place.category,selected:place.id===payload.selectedId,chosen:place.id===payload.selectedId||place.id===payload.originId}));
    map.getSource('places').setData(collection(places.filter(place=>!place.properties.chosen)));
    map.getSource('chosen').setData(collection(places.filter(place=>place.properties.chosen)));
    lastPlaces=payload.places;lastSelection=selection;
  }
  if(renderedFeatures!==payload.features){
    map.getSource('features').setData(payload.features?.type==='FeatureCollection'?payload.features:empty);
    renderedFeatures=payload.features;
  }
  const route=payload.route?.type==='LineString'&&Array.isArray(payload.route.coordinates)?payload.route:null;
  const coords=route?route.coordinates.filter(validPoint):[];
  if(payload.proximity!==undefined){
    map.setLayoutProperty('walking-direction','visibility',payload.proximity?'none':'visible');
    map.setPaintProperty('route-line','line-dasharray',payload.proximity?[1,2]:null);
    map.setPaintProperty('route-casing','line-opacity',payload.proximity?0:.95);
  }
  map.getSource('route').setData(coords.length>=2?collection([{type:'Feature',geometry:{type:'LineString',coordinates:coords},properties:{}}]):empty);
  map.getSource('position').setData(validPoint(payload.location)?collection([point(payload.location,{})]):empty);
  const liveOrigin=coords.length>=2&&payload.originIsLive&&validPoint(payload.origin);
  const exactPin=coords.length>=2&&payload.proximity!==undefined&&validPoint(payload.destination);
  const endpointFeatures=coords.length>=2?[point(liveOrigin?payload.origin:coords[0],{role:'origin',label:'A'}),point(exactPin?payload.destination:coords.at(-1),{role:'destination',label:'B'})]:[];
  map.getSource('endpoints').setData(collection(endpointFeatures));
  const approach=liveOrigin&&pointDistanceMetres(payload.origin,coords[0])>8?collection([{type:'Feature',geometry:{type:'LineString',coordinates:[payload.origin,coords[0]]},properties:{}}]):empty;
  const finalGap=exactPin&&pointDistanceMetres(coords.at(-1),payload.destination)>8;
  map.getSource('approach').setData(finalGap?collection([...approach.features,{type:'Feature',geometry:{type:'LineString',coordinates:[coords.at(-1),payload.destination]},properties:{}}]):approach);
  const pins=[];
  if(validPoint(payload.origin)&&!payload.originId&&!payload.originIsLive)pins.push(point(payload.origin,{role:'origin'}));
  if(validPoint(payload.destination)&&!payload.selectedId)pins.push(point(payload.destination,{role:'destination'}));
  map.getSource('pins').setData(collection(pins));
  const routeKey=payload.routeKey??JSON.stringify(route??null);
  // A walking route loads after a place is selected. It must not override
  // the user's magnification or reframe while typing, panning or receiving GPS.
  const overview=payload.overviewRequest??0;
  const frameRoute=coords.length>=2&&(payload.preserveZoom
    ? overview!==lastOverview
    : (routeKey!==lastRoute||paddingChanged));
  lastOverview=overview;
  lastRoute=routeKey;
  if(payload.layer!=='satellite')unavailableTiles='';
  const layer=payload.layer==='satellite'&&payload.satellite?.url!==unavailableTiles&&catalog.sources.some(source=>source.id==='satellite')?'satellite':'osm';
  const provider=catalog.sources.find(source=>source.id===layer),tiles=JSON.stringify(provider.tiles);
  if(lastLayer!==layer||lastTiles!==tiles){
    map.getSource('base').setTiles(provider.tiles);map.getSource('base').attribution=provider.attribution;
    map.fire('sourcedata',{sourceId:'base',sourceDataType:'metadata',isSourceLoaded:true});lastLayer=layer;lastTiles=tiles;failures=0;imageryStyle(layer==='satellite');
  }
  const threeD=payload.layer==='3d',pitchChanged=threeD!==lastThreeD;lastThreeD=threeD;
  map.setLayoutProperty('building-height','visibility',threeD?'visible':'none');
  map.getCanvas().style.cursor=payload.pickMode?'crosshair':'';
  // One camera intent per bridge patch: an explicit selection, route framing,
  // then a layer change. Pitch updates must not interrupt a pending place pan.
  if(payload.focus&&(payload.focus.nonce!==focusNonce||(!payload.preserveZoom&&paddingChanged&&coords.length<2))&&validPoint(payload.focus.coordinate)){
    focusNonce=payload.focus.nonce;
    const target=payload.focus.zoom??17;
    // A deliberate campus overview can zoom out. A search result only moves closer.
    const zoom=payload.preserveZoom && target>=17 ? Math.max(map.getZoom(),target) : target;
    map.easeTo({center:payload.focus.coordinate,zoom,padding,pitch:threeD?55:0,duration:duration()});
  }else if(frameRoute){
    const bounds=coords.reduce((bounds,coordinate)=>bounds.extend(coordinate),new maplibregl.LngLatBounds(coords[0],coords[0]));
    if(liveOrigin)bounds.extend(payload.origin);
    if(exactPin)bounds.extend(payload.destination);
    // MapLibre adds fit padding to the insets already applied to the camera.
    map.fitBounds(bounds,{padding:16,maxZoom:18,linear:true,pitch:threeD?55:0,duration:duration()});
  }else if(pitchChanged)map.easeTo({pitch:threeD?55:0,duration:duration()});
}
const receive=event=>{
  if(event.origin&&event.origin!==location.origin)return;
  try{const data=typeof event.data==='string'?JSON.parse(event.data):event.data;if(data.type==='kampusone-map')apply(data.payload);}catch{}
};
window.addEventListener('message',receive);document.addEventListener('message',receive);
map.on('error',event=>{
  if(event.sourceId!=='base')return;
  failures++;
  if(failures>=2&&lastLayer==='satellite'){
    unavailableTiles=latest?.satellite?.url??'';
    const provider=catalog.sources[0];imageryStyle(false);map.getSource('base').attribution=provider.attribution;map.getSource('base').setTiles(provider.tiles);lastLayer='osm';lastTiles=JSON.stringify(provider.tiles);
    post({type:'error',message:'Satellite imagery could not load. Street map is shown.'});
  }else if(failures===3)post({type:'error',message:'Street map tiles could not load. Saved campus paths and places are still available.'});
});
