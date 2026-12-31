import type {CampusPlace} from './campus-data';
import type {CampusBoundary} from './map-boundary';
import type {WalkPath, Coordinate} from '../../../packages/contracts/src/campus-routing';

export type School = {id:string; name:string; shortName?:string};
export type Campus = {id:string; name:string; slug:string; latitude:string; longitude:string; map_revision?:number};
type Branch = {
  id:string; u:string; slug:string; name:string; x:number; y:number;
  source:string; precision:'outline'|'approximate'|'area'; boundary:CampusBoundary|null; detail:string;
};
type Attrs = Record<string,string>;
type Packed = [string, 'l'|'b'|'a'|'n', Attrs|0, string, Coordinate?];
type Feature = {type:'Feature'; geometry:unknown; properties:Record<string,string|number>};

// Each branch's shapes are a separate packed string. Never inflate the whole country on a phone.
const atlas = require('../../public/maps/campus-atlas.json') as {sources:string;schools:School[]; branches:Branch[]};
export const atlasSchools = atlas.schools;
export const atlasSources=atlas.sources;
const bySchool = new Map<string,Branch[]>();
for (const entry of atlas.branches) {
  if (!bySchool.has(entry.u)) bySchool.set(entry.u,[]);
  bySchool.get(entry.u)!.push(entry);
}
export function campusEntries(schoolId:string){return bySchool.get(schoolId) ?? [];}
export function combineCampuses(schoolId:string, live:Campus[]) {
  const saved = campusEntries(schoolId).map(a=>{
    const update=live.find(c=>c.id===a.id||c.slug===a.slug);
    if(update)return {...update,name:a.name.startsWith('Campus ') ? update.name : a.name};
    return {id:a.id,slug:a.slug,name:a.name,latitude:String(a.y),longitude:String(a.x)} as Campus;
  });
  return [...saved,...live.filter(c=>!saved.some(a=>c.id===a.id||c.slug===a.slug))];
}
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
// Signed deltas, 5 bits per character. Identical coordinates alone do not join two streets.
function unpack(data:string, branch:Branch, path:boolean) {
  let x=Math.round(branch.x*1e6), y=Math.round(branch.y*1e6), id=0, offset=0;
  const coordinates:Coordinate[]=[], node_ids:string[]=[];
  const next=()=>{
    let bits=0,value=0,n=0;
    do {
      n=alphabet.indexOf(data[offset++]??'?');
      if(n<0 || bits>30)throw Error('Invalid campus geometry');
      value|=(n&31)<<bits;bits+=5;
    } while(n>=32);
    return (value>>>1)^-(value&1);
  };
  while(offset<data.length){
    x+=next();y+=next();coordinates.push([x/1e6,y/1e6]);
    if(path){id+=next();node_ids.push(String(id));}
  }
  return {coordinates,node_ids};
}
function category(tags:Attrs) {
  const title=[tags.amenity,tags.building,tags.name,tags.leisure].join(' ').toLowerCase();
  if(/hospital|clinic|medic|pharmacy|health/.test(title))return 'HEALTH';
  if(/hostel|dormitory|hall of residence/.test(title))return 'HOSTEL';
  if(/restaurant|canteen|fast_food|caf[eé]|bakery/.test(title))return 'FOOD';
  if(/parking|gate|bus |station/.test(title))return 'TRANSPORT';
  if(/sport|pitch|stadium|gym/.test(title))return 'SPORT';
  if(/library|faculty|department|lecture|school|theatre|college|labora|university|polytechnic/.test(title))return 'ACADEMIC';
  return 'OTHER';
}
export function openAtlas(schoolId:string,slug?:string) {
  const entry=campusEntries(schoolId).find(a=>a.slug===slug);
  const paths:WalkPath[]=[], places:CampusPlace[]=[], features:Feature[]=[];
  let buildings=false;
  if(entry)for(const [key,kind,attributes,encoded,centre] of JSON.parse(entry.detail) as Packed[]){
    const tags:Attrs=attributes || {building:'yes'};
    if(kind!=='n'){
      const line=kind==='l', {coordinates,node_ids}=unpack(encoded,entry,line);
      if(line){
        const geometry={type:'LineString',coordinates};
        features.push({type:'Feature',geometry,properties:tags});
        if(entry.precision!=='area')paths.push({geometry,node_ids,name:tags.name??null,steps:tags.highway==='steps',wheelchair:tags.wheelchair??null});
      }else{
        const height=parseFloat(tags.height??'') || Number(tags['building:levels'])*3;
        const properties={...tags,heightMetres:height>0&&height<=400?height:5};
        buildings ||= kind==='b';
        features.push({type:'Feature',geometry:{type:'Polygon',coordinates:[coordinates]},properties});
      }
    }
    if(centre&&tags.name&&entry.precision!=='area')places.push({
      id:(key.startsWith('v')?'overture-':'osm-')+key,name:tags.name,latitude:String(centre[1]),longitude:String(centre[0]),category:category(tags),
      verified_at:null,accessibility_notes:null,image_url:null,description:(key.startsWith('v')?'Overture Maps':'OpenStreetMap')+' · Approximate position',
      search_aliases:[tags.short_name,tags.alt_name].filter((n):n is string=>!!n),
    });
  }
  return {entry,places,features,paths,buildings};
}
export type AtlasData=ReturnType<typeof openAtlas>;
export function mergePlaces(primary:CampusPlace[], local:CampusPlace[]){
  const name=(s:string)=>s.trim().toLowerCase().replace(/[^a-z0-9]/g,'');
  const known=new Set(primary.flatMap(p=>[p.name,...(p.search_aliases??[])].map(name)));
  return [...primary,...local.filter(p=>!known.has(name(p.name)))];
}
export function mergeFeatures(local:AtlasData, live:unknown, outline?:CampusBoundary|null){
  const overlay=live as {features?:Feature[]}|null;
  const published=Array.isArray(overlay?.features)?overlay.features:[];
  const boundary=outline??local.entry?.boundary;
  return {type:'FeatureCollection',features:[
    ...(boundary && !published.some(f=>f.properties?.kind==='BOUNDARY') ? [{type:'Feature',geometry:boundary,properties:{kind:'BOUNDARY'}}]:[]),
    ...local.features,...published,
  ]};
}
