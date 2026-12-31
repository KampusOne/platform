import {beforeEach,describe,expect,it,vi} from 'vitest';
import {PgDialect} from 'drizzle-orm/pg-core';
import type {SQL} from 'drizzle-orm';
import type {Bindings} from '../types';
import {readMapkap,syncCampus,syncInput} from './campus-sync';

const execute=vi.hoisted(()=>vi.fn());
vi.mock('./database',()=>({
  database:()=>({execute}),
  firstRow:(answer:{rows:unknown[]})=>answer.rows[0],
}));
const school={id:'campus-id',name:'School',institution_id:'school-id',map_revision:9,status:'PUBLISHED'};
const item={type:'Feature',geometry:{type:'Point',coordinates:[5.6187,6.3983]},properties:{id:'library',name:'Library',kind:'landmark'}};
const data={type:'FeatureCollection',features:[item]};
const save=(request:unknown)=>syncCampus({} as Bindings,school,'editor',syncInput.parse(request));
const dialect=new PgDialect();
const queries:string[]=[];
describe('Mapkap incremental publication',()=>{
  beforeEach(()=>{
    queries.length=0;
    execute.mockReset().mockImplementation(async(query:SQL)=>{
      const text=dialect.sqlToQuery(query).sql;
      queries.push(text);
      if(text.includes('public.campus_places'))return {rows:[{id:'other',status:'PUBLISHED',name:'Gym',source_provider:'MAPKAP',source_feature_id:'gym',aliases:[],verified:true}]};
      return {rows:[{result:{revision:10,removedPlaces:0}}]};
    });
  });
  it('never removes another place during a save, and never uses a replacement deployment for changes',async()=>{
    const draft={mode:'changes',dataset:data};
    const checked=await save(draft);
    if(checked.published)throw Error('A preview was published');
    expect(checked.removing).toBe(0);
    const full=await save({dataset:data});
    if(full.published)throw Error('A preview was published');
    expect(full.removing).toBe(1);
    expect(checked.stamp).not.toBe(full.stamp);
    await expect(save({...draft,publish:{stamp:full.stamp}})).rejects.toMatchObject({status:409});
    expect(queries.every(q=>q.includes('public.campus_places'))).toBe(true);
    const live=await save({...draft,publish:{stamp:checked.stamp}});
    expect(live.published).toBe(true);
    expect(queries.at(-1)).toContain('app_private.merge_campus_edits');
    expect(queries.some(q=>q.includes('sync_campus_map'))).toBe(false);
  });
  it('holds conflicting features and outlines for review',async()=>{
    const clash={...item,properties:{...item.properties,name:'Gym'}};
    expect(await save({mode:'changes',dataset:{...data,features:[clash]}})).toMatchObject({left:1,added:0,updated:0});
    const outline={...item,properties:{id:'outline',kind:'boundary'},geometry:{type:'Polygon',coordinates:[[[5,6],[5.01,6],[5.01,6.01],[5,6]]]}};
    await expect(save({mode:'changes',dataset:{...data,features:[outline]}})).rejects.toMatchObject({status:422});
  });
  it('does not import screenshot positions or private paths',()=>{
    const marked={...item,properties:{...item.properties,verification:{status:'verified',source:'Google Maps screenshot'}}};
    const path={...item,properties:{id:'road',kind:'path',access:'private'},geometry:{type:'LineString',coordinates:[[5,6],[5.01,6]]}};
    const edits=readMapkap([marked,path]);
    expect(edits.rows).toHaveLength(0);
    expect(edits.left).toHaveLength(2);
  });
});
