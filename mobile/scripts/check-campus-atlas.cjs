const assert=require('node:assert/strict');
const {buildSync}=require('esbuild');
const file=require('../public/maps/campus-atlas.json');
const implementation=buildSync({
  stdin:{resolveDir:__dirname,contents:`export * from '../src/lib/campus-atlas.ts';export * from '../../packages/contracts/src/campus-routing.ts';`},
  bundle:true,write:false,platform:'node',format:'cjs',
}).outputFiles[0].text;
const target={exports:{}};
new Function('module','exports',implementation)(target,target.exports);
const {combineCampuses,openAtlas,mergePlaces,mergeFeatures,walkingRoute}=target.exports;
assert.equal(file.schools.length,328);
assert.ok(file.sources.includes('Open Database License'));
assert.equal(new Set(file.branches.map(c=>c.id)).size,file.branches.length);
const ids=new Set();
let studied=0,buildings=0,paths=0,labels=0,area=0,roads=0,schoolsWithPaths=0,outlines=0;
for(const school of file.schools){
  const campuses=combineCampuses(school.id,[]);
  assert.ok(campuses.length,school.name);
  assert.equal(campuses.length,new Set(campuses.map(c=>c.slug)).size);
  let routed=false;
  for(const campus of campuses){
    const base=openAtlas(school.id,campus.slug);
    const a=base.entry;
    assert.equal(a.id,campus.id);
    assert.ok(a.x>=2.4&&a.x<15&&a.y>=3.8&&a.y<=14.25,school.name);
    assert.match(a.source,/^https:\/\//);
    assert.equal(ids.has(a.id),false);
    ids.add(a.id);
    if(a.precision==='area'){
      area++;
      assert.equal(base.places.length,0);
      assert.equal(base.paths.length,0);
      roads+=base.features.length;
    }
    if(a.boundary){
      assert.equal(a.precision,'outline');
      assert.equal(mergeFeatures(base,null).features[0].properties.kind,'BOUNDARY');
      outlines++;
    }
    buildings+=base.features.filter(f=>f.properties.building&&f.geometry.type==='Polygon').length;
    labels+=base.places.length;
    paths+=base.paths.length;
    for(const p of base.places)assert.ok(Number.isFinite(Number(p.longitude))&&Number.isFinite(Number(p.latitude))&&p.name.trim());
    const coords=new Map();
    for(const way of base.paths){
      assert.equal(way.node_ids.length,way.geometry.coordinates.length);
      assert.ok(way.node_ids.length>=2);
      way.node_ids.forEach((id,i)=>{
        const point=way.geometry.coordinates[i];
        assert.ok(Math.abs(point[0]-a.x)<.35&&Math.abs(point[1]-a.y)<.35,school.name);
        if(coords.has(id))assert.deepEqual(coords.get(id),point);
        coords.set(id,point);
      });
    }
    if(base.paths.length){
      const path=base.paths.find(w=>w.geometry.coordinates.some((p,i,points)=>i&&String(points[i-1])!==String(p)));
      const [start]=path.geometry.coordinates;
      const end=path.geometry.coordinates.find(p=>String(p)!==String(start));
      const directions=walkingRoute(base.paths,start,end);
      assert.ok(directions && Number.isFinite(directions.distanceMetres),school.name);
      studied++;routed=true;
    }
  }
  if(routed)schoolsWithPaths++;
}
assert.equal(area,63);
assert.equal(outlines,81);
assert.equal(studied,276);
assert.equal(schoolsWithPaths,254);
for(const [name,slug,expectedPaths,expectedBuildings] of [
  ['LASUED','osm-way-745380537',26,161],
  ['FUEP','osm-way-198322773',19,165],
]){
  const u=file.schools.find(s=>s.shortName===name);
  const campus=openAtlas(u.id,slug);
  assert.equal(campus.entry.precision,'outline');
  assert.equal(campus.paths.length,expectedPaths);
  assert.equal(campus.features.filter(f=>f.properties.building).length,expectedBuildings);
}
const b=file.branches.find(c=>c.slug==='ugbowo');
assert.equal(combineCampuses(b.u,[{id:'live',slug:'ugbowo',name:'Ugbowo',latitude:'6',longitude:'5'}])[0].id,'live');
assert.deepEqual(mergePlaces([{name:'Faculty of Law',id:'1'}],[{name:'Faculty of law',id:'2'}]),[{name:'Faculty of Law',id:'1'}]);
assert.equal(walkingRoute([
  {node_ids:['1','2'],geometry:{coordinates:[[5,6],[5.01,6.01]]}},
  {node_ids:['3','4'],geometry:{coordinates:[[5,6.01],[5.01,6]]}},
],[5,6],[5.01,6]),null,'Crossing roads without a shared node are disconnected');
console.log({schools:file.schools.length,sites:ids.size,outlines,area,buildings,labels,paths,schoolsWithPaths,branchesWithPaths:studied,areaRoadSections:roads});
