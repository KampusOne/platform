import type {AIEnvironment,AIMedia} from './ai-provider';
import {AIProviderError} from './ai-error';
import {imageProcessingToken} from './image-processing-auth';
import type {LinesAround,WordBox} from '../../../packages/contracts/src/ruled-lines';
import type {TimetableImageRow,TimetableLayoutImage} from './timetable-image-grid';
import type {Measured} from './timetable-places';

export const imageProcessorURL='https://agents.kampusone.app/internal-processing/timetable-image';
async function imageOperation(env:AIEnvironment,body:Record<string,unknown>,deadline?:number) {
  if(env.TIMETABLE_IMAGE_PROCESSOR_URL!==imageProcessorURL||!env.JWT_SECRET)throw new AIProviderError(503,'AI_NOT_CONFIGURED','The image reader is not ready. Your full file is kept; no import credit was used.');
  const encoded=JSON.stringify(body);
  // Larger originals still use the existing original-image focused fallback.
  if(encoded.length>4_200_000)return {};
  const remaining=Math.min(15000,(deadline??Infinity)-Date.now());
  if(remaining<1)throw new AIProviderError(504,'AI_TIMEOUT','Reading took too long. Your full file is kept; no import credit was used.');
  let stage='signing',httpStatus:number|undefined;
  try {
    const token=await imageProcessingToken(env.JWT_SECRET,encoded);stage='transport';
    const response=await fetch(imageProcessorURL,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(remaining),headers:{'Content-Type':'application/json','Cache-Control':'no-store',Authorization:'Bearer '+token},body:encoded});
    stage='response';httpStatus=response.status;
    if(!response.ok)throw new Error('Image service unavailable');
    if(Number(response.headers.get('content-length')??0)>4_200_000)throw new Error('Invalid image service response');
    const text=await response.text();if(text.length>4_200_000)throw new Error('Invalid image service response');
    const value=JSON.parse(text);if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid image service response');
    return value as {layout?:TimetableLayoutImage;rows?:TimetableImageRow[];batch?:AIMedia;width?:unknown;height?:unknown;lines?:unknown;cut?:unknown};
  } catch {
    console.warn(JSON.stringify({event:'timetable.image.unavailable',stage,httpStatus:httpStatus??null,operation:body.operation}));
    throw new AIProviderError(503,'AI_PROVIDER_BUSY','The image reader is temporarily unavailable. Your full file is kept; no import credit was used.');
  }
}
const mediaValid=(value:AIMedia)=>value?.mimeType==='image/png'&&typeof value.data==='string'&&value.data.length>0&&value.data.length<4_200_000&&/^[A-Za-z0-9+/]*={0,2}$/.test(value.data);
export async function remoteTimetableLayout(env:AIEnvironment,media:AIMedia,deadline?:number) {
  const {layout}=await imageOperation(env,{operation:'layout',media},deadline);
  if(layout&&(!mediaValid(layout)||!Number.isInteger(layout.timeColumnCount)||layout.timeColumnCount<1||layout.timeColumnCount>24||!Number.isInteger(layout.levelRowCount)||layout.levelRowCount<1||layout.levelRowCount>140))throw new AIProviderError(502,'AI_INCOMPLETE_SCHEDULE','The image layout could not be verified. Your full file is kept; no import credit was used.');
  return layout;
}
export async function remoteTimetableRows(env:AIEnvironment,media:AIMedia,timeColumnCount:number,levels:string[],days:number[],selectedLevel:string,deadline?:number,wantBatch=false):Promise<(TimetableImageRow[]&{batch?:AIMedia})|undefined> {
  const {rows,batch}=await imageOperation(env,{operation:'rows',media,timeColumnCount,levels,days,selectedLevel,...(wantBatch?{batch:true}:{})},deadline);
  if(rows&&(!Array.isArray(rows)||rows.length!==days.length||rows.some((row,i)=>row.day!==days[i]||!mediaValid(row.media)||!Array.isArray(row.cells)||row.cells.length<1||row.cells.length>24||row.cells.some((cell,j)=>!Number.isInteger(cell.from)||!Number.isInteger(cell.to)||cell.from!==(j?row.cells[j-1]!.to:0)||cell.to<=cell.from||cell.to>timeColumnCount)||row.cells.at(-1)?.to!==timeColumnCount)))throw new AIProviderError(502,'AI_INCOMPLETE_SCHEDULE','The image cells could not be verified. Your full file is kept; no import credit was used.');
  if(rows?.some(row=>row.cells.some(cell=>cell.blank!==undefined&&cell.blank!==true))||batch&&!mediaValid(batch))throw new AIProviderError(502,'AI_INCOMPLETE_SCHEDULE','The image cells could not be verified. Your full file is kept; no import credit was used.');
  return rows&&batch?Object.assign(rows,{batch}):rows;
}
const alongPage=(value:unknown):value is number[]=>Array.isArray(value)&&value.length<=200&&value.every((line,i)=>typeof line==='number'&&line>=0&&line<=1000&&(!i||line>=value[i-1]));
/** The printed lines around each box of words. Without them the timetable is still read, only with less certainty, so this never throws. */
export async function remoteLinesAround(env:AIEnvironment,media:AIMedia,boxes:WordBox[],climb:number,deadline?:number):Promise<Measured|null> {
  try {
    const {width,height,lines}=await imageOperation(env,{operation:'lines',media,boxes,climb},deadline);
    if(typeof width!=='number'||typeof height!=='number'||!(width>0&&height>0)||!Array.isArray(lines)||lines.length!==boxes.length||!lines.every((line)=>line&&alongPage(line.x)&&alongPage(line.y)))return null;
    return {width,height,lines:lines as LinesAround[]};
  }catch{return null;}
}
/** A page that was turned upright, straightened and cut into strips which overlap by one line. */
export type CutPage={page:AIMedia;strips:AIMedia[]};
/** The words run up the page. The two copies are half a turn apart, and only a reader can say which one is upright. */
export type SidewaysPage={sideways:[number,number];copies:AIMedia[]};
const picture=(value:unknown):value is AIMedia=>{const media=value as AIMedia|null;return media?.mimeType==='image/jpeg'&&typeof media.data==='string'&&media.data.length>400&&media.data.length<4_200_000&&/^[A-Za-z0-9+/]*={0,2}$/.test(media.data);};
const plain=({mimeType,data}:AIMedia):AIMedia=>({mimeType,data});
/** Without it a page is still read, only from the picture as it is. So this never throws. */
export async function remotePageStrips(env:AIEnvironment,media:AIMedia,turn?:number,deadline?:number):Promise<CutPage|SidewaysPage|null> {
  try {
    const cut=(await imageOperation(env,{operation:'strips',media,...(turn===undefined?{}:{turn})},deadline)).cut as {page?:unknown;strips?:unknown;sideways?:unknown;copies?:unknown}|undefined;
    if(Array.isArray(cut?.sideways)&&cut.sideways.length===2&&cut.sideways.every(value=>value===90||value===270)&&Array.isArray(cut.copies)&&cut.copies.length===2&&cut.copies.every(picture))return{sideways:cut.sideways as [number,number],copies:cut.copies.map(plain)};
    if(!picture(cut?.page)||!Array.isArray(cut.strips)||cut.strips.length>6||!cut.strips.every(picture))return null;
    return{page:plain(cut.page),strips:cut.strips.map(plain)};
  }catch{return null;}
}
