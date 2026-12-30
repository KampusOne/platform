import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {importJWK} from 'jose';
import {privateTimetableImage} from '../../portal/lib/private-timetable-image';
import {imageProcessingPublicKey,imageProcessingToken} from '../src/lib/image-processing-auth';
import {imageProcessorURL,remoteLinesAround,remoteTimetableLayout,remoteTimetableRows} from '../src/lib/remote-timetable-image';
import {climbOf,placeWeek} from '../src/lib/timetable-places';
import {readTimetablePicture} from '../src/services/read-timetable';
import type {Bindings} from '../src/types';
import type {WordBox} from '../../packages/contracts/src/ruled-lines';

const secret='private-image-test-secret-'.repeat(3),env={JWT_SECRET:secret,TIMETABLE_IMAGE_PROCESSOR_URL:imageProcessorURL};
const levels=['100','200','300','400','500'],days=[1,2,3,4,5];
const media=(extension:string)=>({mimeType:extension==='jpg'?'image/jpeg':'image/webp',data:readFileSync(new URL('../../scripts/fixtures/uniben-engineering-2026.'+extension,import.meta.url)).toString('base64')});
const getKey=async()=>importJWK(await imageProcessingPublicKey(secret),'EdDSA');
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe('private image processing on existing free hosting',{timeout:30000},()=>{
  it.each(['jpg','webp'])('retains exact physical rows and merged laboratory spans in %s with signed service requests',async extension=>{
    const fetcher=vi.fn(async(url:string|URL|Request,options?:RequestInit)=>{
      expect(url).toBe(imageProcessorURL);
      return privateTimetableImage(new Request(String(url),options),getKey);
    });vi.stubGlobal('fetch',fetcher);
    const source=media(extension),deadline=Date.now()+150000;
    const layout=await remoteTimetableLayout(env,source,deadline);
    expect(layout).toMatchObject({mimeType:'image/png',timeColumnCount:10,levelRowCount:25});
    const rows=await remoteTimetableRows(env,source,10,levels,days,'200',deadline);
    expect(rows?.map(row=>row.day)).toEqual(days);
    expect(rows?.[0]?.cells.slice(0,2)).toEqual([{from:0,to:2},{from:2,to:6}]);
    expect(rows?.[2]?.cells).toContainEqual({from:7,to:9});
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(source).toEqual(media(extension));
    const publicKey=await imageProcessingPublicKey(secret);
    expect(publicKey).not.toHaveProperty('d');expect(JSON.stringify(publicKey)).not.toContain(secret);
  });
  it('rejects unsigned, forged, expired and altered-body requests before processing',async()=>{
    const body=JSON.stringify({operation:'layout',media:media('jpg')}),token=await imageProcessingToken(secret,body);
    for(const authorization of ['', 'Bearer invalid','Bearer '+await imageProcessingToken('another-private-test-secret-'.repeat(3),body)]) {
      expect((await privateTimetableImage(new Request(imageProcessorURL,{method:'POST',headers:{authorization},body}),getKey)).status).toBe(401);
    }
    expect((await privateTimetableImage(new Request(imageProcessorURL,{method:'POST',headers:{authorization:'Bearer '+token},body:body+' '}),getKey)).status).toBe(401);
    const now=Date.now();vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(now-120000);
    const expired=await imageProcessingToken(secret,body);vi.useRealTimers();
    expect((await privateTimetableImage(new Request(imageProcessorURL,{method:'POST',headers:{authorization:'Bearer '+expired},body}),getKey)).status).toBe(401);
  });
  it('preserves the full file and reports an unavailable processor without accepting partial rows',async()=>{
    vi.stubGlobal('fetch',async()=>new Response(null,{status:503}));
    await expect(remoteTimetableLayout(env,media('jpg'),Date.now()+150000)).rejects.toMatchObject({reason:'AI_PROVIDER_BUSY'});
    vi.stubGlobal('fetch',async()=>Response.json({rows:[{day:1,cells:[{from:0,to:1}],media:{mimeType:'image/png',data:'YQ=='}}]}));
    await expect(remoteTimetableRows(env,media('jpg'),10,levels,days,'100')).rejects.toMatchObject({reason:'AI_INCOMPLETE_SCHEDULE'});
  });
  it('packs every requested day into one private image without changing physical cell spans',async()=>{
    vi.stubGlobal('fetch',(url:string|URL|Request,init?:RequestInit)=>privateTimetableImage(new Request(String(url),init),getKey));
    const rows=await remoteTimetableRows(env,media('jpg'),10,levels,days,'200',Date.now()+150000,true);
    expect(rows?.map(row=>row.day)).toEqual(days);expect(rows?.batch).toMatchObject({mimeType:'image/png'});
    expect(rows?.[0]?.cells.slice(0,2)).toEqual([{from:0,to:2},{from:2,to:6}]);
    const bytes=Buffer.from(rows!.batch!.data,'base64'),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
    expect(view.getUint32(16)*view.getUint32(20)).toBeLessThanOrEqual(4_000_000);
  });
  // Where the headings, the days, the levels and the classes of 100 and 200 level stand on the photo, in points: left, top, right, bottom.
  const seen=`230,73,310,92 8.00-9.00;334,77,425,97 9.00-10.00;459,83,559,103 10.00-11.00;583,90,684,110 11.00-12.00;704,97,794,117 12.00-1.00;813,104,894,124 1.00-2.00;921,111,1001,131 2.00-3.00;1056,119,1136,139 3.00-4.00;1189,126,1267,146 4.00-5.00;1313,134,1393,154 5.00-6.00;83,88,132,107 MON;75,266,115,286 TUE;64,434,112,454 WED;44,586,102,606 THUR;46,751,80,770 FRI;160,91,190,109 100;156,141,186,159 200;155,167,185,185 300;151,216,181,234 400;150,242,180,260 500;150,269,180,287 100;150,294,180,312 200;146,344,176,362 300;145,375,175,393 400;144,406,174,424 500;141,437,171,455 100;140,463,170,481 200;136,511,166,529 300;135,537,165,555 400;134,564,164,582 500;131,591,161,609 100;130,617,160,635 200;128,665,158,683 300;128,695,158,713 400;126,726,156,744 500;125,755,155,773 100;122,803,152,821 200;120,851,150,869 300;118,899,148,917 400;117,925,147,943 500;232,98,303,118 PHY101;335,103,413,121 CHM101;751,126,822,146 GST111;1055,143,1135,162 MTH101;286,277,355,298 STA112;457,287,535,307 MTH102;588,295,662,315 PHY104;692,301,770,321 MTH102;795,306,875,326 CHM101;316,449,393,468 MTH101;580,464,653,483 PHY101;757,473,830,493 GST112;238,146,400,172 EMA281/GET209;510,158,852,200 200 LEVEL LABORATORY (ELA 201);1056,190,1130,212 CVE211;364,306,515,335 EEE211/GET201;569,317,648,362 ECP281/ GET211;752,330,825,350 ENT211;889,336,1004,383 GET205/ MEE361(CO);1172,353,1247,374 PRE211;207,467,292,512 MEE211/ GET207;303,473,382,517 ECP281/ GET211;497,483,831,520 200 LEVEL LABORATORY (ELA201);1099,515,1168,536 GST212;1290,526,1366,547 CVE211;411,632,534,676 EEE211/GET 201;618,643,775,670 GET203/MEE221;922,660,1080,686 MEE211/GET207;1158,673,1229,693 PRE211;405,820,523,864 ECP281/GET 211;550,827,636,871 EMA281/ GET209;766,838,967,871 GET205/MEE361(CO)`
    .split(';').map(line=>{const [box,...text]=line.split(' '),[left,top,right,bottom]=box!.split(',').map(Number);return {text:text.join(' '),box:[top!/1.013,left!/1.429,bottom!/1.013,right!/1.429].map(Math.round) as WordBox};});
  const photo=()=>({mimeType:'image/jpeg',data:readFileSync(new URL('../../scripts/fixtures/uniben-engineering-2026-photo.jpg',import.meta.url)).toString('base64')});
  it('measures the joined boxes of a real photo, taken at an angle, on its printed lines',async()=>{
    vi.stubGlobal('fetch',(url:string|URL|Request,init?:RequestInit)=>privateTimetableImage(new Request(String(url),init),getKey));
    const measured=await remoteLinesAround(env,photo(),seen.map(place=>place.box),climbOf(seen),Date.now()+20000);
    expect(measured).toMatchObject({width:1429,height:1013});
    const week=placeWeek(seen,measured)!,of=(level:string)=>week.classes.filter(item=>item.level[0]===level).map(item=>`${item.day} ${item.from/60}-${item.to/60} ${item.text}`).sort();
    expect(week.classes.every(item=>item.exact)).toBe(true);
    expect(of('200')).toEqual([
      '1 10-14 200 LEVEL LABORATORY (ELA 201)','1 15-16 CVE211','1 8-10 EMA281/GET209','2 11-12 ECP281/ GET211','2 12-14 ENT211','2 14-15 GET205/ MEE361(CO)','2 16-17 PRE211','2 9-11 EEE211/GET201',
      '3 10-14 200 LEVEL LABORATORY (ELA201)','3 15-17 GST212','3 17-18 CVE211','3 8-9 MEE211/ GET207','3 9-10 ECP281/ GET211','4 10-11 EEE211/GET 201','4 11-14 GET203/MEE221','4 14-16 MEE211/GET207','4 16-17 PRE211',
      '5 10-11 ECP281/GET 211','5 11-12 EMA281/ GET209','5 13-15 GET205/MEE361(CO)']);
    expect(of('100')).toEqual(['1 12-14 GST111','1 15-16 MTH101','1 8-9 PHY101','1 9-10 CHM101','2 10-11 MTH102','2 11-12 PHY104','2 12-13 MTH102','2 13-14 CHM101','2 8-10 STA112','3 11-12 PHY101','3 12-14 GST112','3 9-10 MTH101']);
  });
  // A copy as the model writes it: the words are right, but it loses count of the joined boxes, and on Tuesday and Wednesday it slips into the next row.
  const copied=`# UNIVERSITY OF BENIN, FACULTY OF ENGINEERING, FIRST SEMESTER LECTURE TIME TABLE
DAYS | LEVEL | 8.00-9.00 | 9.00-10.00 | 10.00-11.00 | 11.00-12.00 | 12.00-1.00 | 1.00-2.00 | 2.00-3.00 | 3.00-4.00 | 4.00-5.00 | 5.00-6.00
MON | 100 | PHY101 | CHM101 | - | - | GST111 | GST111 | - | MTH101 | - | -
MON | 200 | EMA281/GET209 | EMA281/GET209 | 200 LEVEL LABORATORY (ELA 201) | 200 LEVEL LABORATORY (ELA 201) | 200 LEVEL LABORATORY (ELA 201) | - | - | CVE211 | - | -
TUE | 200 | STA112 | STA112 | MTH102 | PHY104 | MTH102 | CHM101 | - | - | - | -
TUE | 300 | EEE211/GET201 | EEE211/GET201 | - | ECP281/GET211 | ENT211 | - | GET205/MEE361(CO) | - | PRE211 | -
WED | 200 | - | MTH101 | - | PHY101 | GST112 | - | - | - | - | -
WED | 300 | MEE211/GET207 | ECP281/GET211 | 200 LEVEL LABORATORY (ELA201) | 200 LEVEL LABORATORY (ELA201) | 200 LEVEL LABORATORY (ELA201) | 200 LEVEL LABORATORY (ELA201) | - | GST212 | - | CVE211
THUR | 200 | - | - | EEE211/GET201 | GET203/MEE221 | GET203/MEE221 | - | MEE211/GET207 | MEE211/GET207 | PRE211 | -
FRI | 200 | - | - | ECP281/GET211 | EMA281/GET209 | - | GET205/MEE361(CO) | GET205/MEE361(CO) | - | - | -`;
  it('gives a 200 level student the right hours from the photo, although the copy mixes up the rows',async()=>{
    const asked:string[]=[],run=async(_model:string,input:{messages:{content:{text?:string}[]}[]})=>{const text=input.messages[0]!.content[0]!.text!;asked.push(text);return {choices:[{message:{content:text.startsWith('Locate')?'```json\n'+JSON.stringify(seen.map(place=>({box_2d:place.box,label:place.text})))+'\n```':copied}}]};};
    const bindings={...env,AI:{run}} as unknown as Bindings,hours=(week:Awaited<ReturnType<typeof readTimetablePicture>>)=>week!.entries.map(item=>`${item.dayOfWeek} ${item.startsAt}-${item.endsAt} ${item.courseCode||item.title}`);
    vi.stubGlobal('fetch',(url:string|URL|Request,init?:RequestInit)=>privateTimetableImage(new Request(String(url),init),getKey));
    const week=await readTimetablePicture(bindings,photo(),{level:'200'},Date.now()+60000);
    expect(hours(week)).toEqual(['1 08:00-10:00 EMA 281/GET 209','1 10:00-14:00 200 LEVEL LABORATORY','1 15:00-16:00 CVE 211','2 09:00-11:00 EEE 211/GET 201','2 11:00-12:00 ECP 281/GET 211','2 12:00-14:00 ENT 211','2 14:00-15:00 GET 205/MEE 361','2 16:00-17:00 PRE 211',
      '3 08:00-09:00 MEE 211/GET 207','3 09:00-10:00 ECP 281/GET 211','3 10:00-14:00 200 LEVEL LABORATORY','3 15:00-17:00 GST 212','3 17:00-18:00 CVE 211','4 10:00-11:00 EEE 211/GET 201','4 11:00-14:00 GET 203/MEE 221','4 14:00-16:00 MEE 211/GET 207','4 16:00-17:00 PRE 211','5 10:00-11:00 ECP 281/GET 211','5 11:00-12:00 EMA 281/GET 209','5 13:00-15:00 GET 205/MEE 361']);
    expect(week).toMatchObject({sure:true,warnings:[],problem:''});expect(asked.some(text=>text.includes('not for 200 level'))).toBe(true);
    vi.stubGlobal('fetch',async()=>new Response(null,{status:503}));
    // Without the lines nobody knows which row a class belongs to, so there is no week instead of a wrong one.
    expect(await readTimetablePicture(bindings,photo(),{level:'200'},Date.now()+60000)).toMatchObject({entries:[],sure:false,crowded:true});
  });
  it('reads a crowded page row by row, and shows nothing when neither reader is certain',async()=>{
    // Five levels are more than one look can place, so that answer never comes.
    let looks=0;const run=async(_model:string,input:{messages:{content:{text?:string}[]}[]})=>{looks++;if(input.messages[0]!.content[0]!.text!.startsWith('Locate'))throw new Error('timeout');return {choices:[{message:{content:copied}}]};},bindings={...env,AI:{run}} as unknown as Bindings;
    vi.stubGlobal('fetch',(url:string|URL|Request,init?:RequestInit)=>privateTimetableImage(new Request(String(url),init),getKey));
    const rows=[1,2,3].map(dayOfWeek=>({title:'ECP 281',courseCode:'ECP 281',venue:'',lecturer:'',dayOfWeek,startsAt:'11:00',endsAt:'12:00'}));
    expect(await readTimetablePicture(bindings,photo(),{level:'200'},Date.now()+60000,async()=>rows)).toMatchObject({documentType:'class_timetable',entries:rows,events:[],warnings:[],sure:true,problem:''});expect(looks).toBe(0);
    for(const reader of [async()=>null,async()=>{throw new Error('away');},undefined]) {
      const week=await readTimetablePicture(bindings,photo(),{level:'200'},Date.now()+60000,reader);
      expect(week).toMatchObject({entries:[],sure:false,crowded:true});expect(week!.problem).toMatch(/several levels.*200 level.*try again/);
    }
  });
  it('goes on without lines when the picture service is away or answers nonsense',async()=>{
    const boxes=seen.map(place=>place.box),ask=()=>remoteLinesAround(env,{mimeType:'image/png',data:'YQ=='},boxes,0,Date.now()+5000);
    for(const answer of [new Response(null,{status:503}),Response.json({}),Response.json({width:10,height:10,lines:[]}),Response.json({width:10,height:10,lines:boxes.map(()=>({x:[9,3],y:[]}))})]) {vi.stubGlobal('fetch',async()=>answer);expect(await ask()).toBeNull();}
    for(const wrong of [{boxes:[]},{boxes:[[5,5,1,9]]},{boxes:boxes.slice(0,1),climb:'steep'}]) {
      const body=JSON.stringify({operation:'lines',media:photo(),climb:0,...wrong}),token=await imageProcessingToken(secret,body);
      expect((await privateTimetableImage(new Request(imageProcessorURL,{method:'POST',headers:{authorization:'Bearer '+token},body}),getKey)).status).toBe(400);
    }
  });
  it('straightens a photographed ruled timetable before selecting complete physical rows',async()=>{
    vi.stubGlobal('fetch',(url:string|URL|Request,init?:RequestInit)=>privateTimetableImage(new Request(String(url),init),getKey));
    const source={mimeType:'image/jpeg',data:readFileSync(new URL('../../scripts/fixtures/uniben-engineering-2026-photo.jpg',import.meta.url)).toString('base64')};
    const layout=await remoteTimetableLayout(env,source,Date.now()+150000);
    expect(layout).toMatchObject({timeColumnCount:10,levelRowCount:25});
    const rows=await remoteTimetableRows(env,source,10,levels,days,'100',Date.now()+150000,true);
    expect(rows?.map(row=>row.day)).toEqual(days);
    expect(rows?.[0]?.cells).toContainEqual({from:4,to:6});
    expect(rows?.[1]?.cells.slice(0,2)).toEqual([{from:0,to:2},{from:2,to:3}]);
    expect(rows?.batch).toMatchObject({mimeType:'image/png'});
  },30000);
  it('sees the same boxes on the phone photo as on the clean copy, in every level',async()=>{
    vi.stubGlobal('fetch',(url:string|URL|Request,init?:RequestInit)=>privateTimetableImage(new Request(String(url),init),getKey));
    const cells=async(source:{mimeType:string;data:string},level:string)=>(await remoteTimetableRows(env,source,10,levels,days,level,Date.now()+150000))?.map(row=>row.cells.map(cell=>cell.from+'-'+cell.to).join(' '));
    for(const level of ['100','200','300']) {
      const onPhoto=await cells(photo(),level);expect(onPhoto).toHaveLength(5);expect(onPhoto).toEqual(await cells(media('jpg'),level));
      // GST212 from 3 to 5 and CVE211 from 5 to 6 were one box, because the line between them is a few pixels off.
      if(level==='200')expect(onPhoto![2]).toBe('0-1 1-2 2-6 6-7 7-9 9-10');
    }
  },60000);
});
