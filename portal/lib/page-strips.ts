import sharp from 'sharp';

/**
 * Makes a photographed page readable. The picture model sees every picture at about 650,000 points, whatever its
 * size, and it slips into the next row when a table is tilted. So the page is turned upright, straightened, trimmed
 * to its words and cut into strips that overlap by one line. Nothing here reads a word, and nothing is kept.
 */
export type Strip={mimeType:'image/jpeg';data:string;/** Which of the printed lines it shows, counted from the top. */from:number;to:number};
export type PageStrips={/** The page is straight and trimmed, in one picture. */page:Strip;strips:Strip[];lines:number;turn:number;slope:number};
/** The words run up or down the page. Two copies, a half turn apart: only a reader can tell which one is upright. */
export type Sideways={sideways:[number,number];copies:Strip[]};

const SEEN=645_000,LOOK=1100,MOST=6;
type Mark={x:number;y:number;w:number;h:number};
type Slant={a:number;b:number;score:number};
type Raw={data:Buffer;width:number;height:number};
const middle=(values:number[])=>values.length?[...values].sort((a,b)=>a-b)[values.length>>1]!:0;

/** Every separate mark of ink that has the size of a letter. Ruled lines, shadows and the table under the paper are too large. */
async function letters(page:Raw):Promise<{marks:Mark[];scale:number}> {
  const scale=Math.min(1,LOOK/Math.max(page.width,page.height));
  const {data,info}=await sharp(page.data,{raw:{width:page.width,height:page.height,channels:3}}).resize(Math.max(1,Math.round(page.width*scale)),Math.max(1,Math.round(page.height*scale))).greyscale().blur(0.5).raw().toBuffer({resolveWithObject:true});
  const w=info.width,h=info.height,step=info.channels,sum=new Float64Array((w+1)*(h+1)),grey=new Uint8Array(w*h);
  for(let y=0;y<h;y++){let line=0;for(let x=0;x<w;x++){const value=data[(y*w+x)*step]!;grey[y*w+x]=value;line+=value;sum[(y+1)*(w+1)+x+1]=sum[y*(w+1)+x+1]!+line;}}
  // Ink is darker than the paper around it, so a shadow over half the page does not matter.
  const reach=14,ink=new Uint8Array(w*h);
  for(let y=0;y<h;y++){const top=Math.max(0,y-reach),low=Math.min(h,y+reach+1);for(let x=0;x<w;x++){const left=Math.max(0,x-reach),right=Math.min(w,x+reach+1),mean=(sum[low*(w+1)+right]!-sum[top*(w+1)+right]!-sum[low*(w+1)+left]!+sum[top*(w+1)+left]!)/((low-top)*(right-left));if(grey[y*w+x]!<mean-Math.max(9,mean*0.11))ink[y*w+x]=1;}}
  const marks:Mark[]=[],stack=new Int32Array(w*h);
  for(let start=0;start<ink.length;start++){
    if(ink[start]!==1)continue;
    let size=0,at=0,x0=w,x1=0,y0=h,y1=0;stack[at++]=start;ink[start]=2;
    while(at){const point=stack[--at]!,x=point%w,y=(point-x)/w;size++;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
      for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const X=x+i,Y=y+j;if(X<0||Y<0||X>=w||Y>=h)continue;const next=Y*w+X;if(ink[next]===1){ink[next]=2;stack[at++]=next;}}}
    const width=x1-x0+1,height=y1-y0+1;
    if(size>=5&&width<=70&&height<=70&&Math.max(width,height)>=4&&Math.max(width/height,height/width)<=9)marks.push({x:(x0+x1)/2,y:(y0+y1)/2,w:width,h:height});
  }
  // Specks and stains are smaller or larger than the letters around them.
  const usual=middle(marks.map(mark=>Math.max(mark.w,mark.h)));
  return{marks:marks.filter(mark=>Math.max(mark.w,mark.h)>=usual*0.45&&Math.min(mark.w,mark.h)<=usual*2.6).slice(0,9000),scale};
}
/** Where a mark would stand if its line ran straight. The slope may change down the page, as it does on a photo taken from the side. */
const level=(mark:Mark,{a,b}:Pick<Slant,'a'|'b'>,cx:number,cy:number,h:number)=>mark.y-(a+b*(mark.y-cy)/h)*(mark.x-cx);
/** Letters stand closer to the next letter of their word than to the line above or below. True when that neighbour is up or down: the page lies on its side. */
function onItsSide(marks:Mark[]) {
  let along=0,across=0;
  for(let i=0;i<marks.length;i+=Math.ceil(marks.length/900)){
    const mark=marks[i]!;let side=Infinity,down=Infinity;
    for(const other of marks){
      if(other===mark)continue;
      const dx=Math.abs(other.x-mark.x)-(other.w+mark.w)/2,dy=Math.abs(other.y-mark.y)-(other.h+mark.h)/2;
      if(dy<-0.4*Math.min(other.h,mark.h)&&dx<side)side=Math.max(0,dx);
      if(dx<-0.4*Math.min(other.w,mark.w)&&dy<down)down=Math.max(0,dy);
    }
    if(side<down*0.8)along++;else if(down<side*0.8)across++;
  }
  return across>along*1.25;
}
/** The slope at which the marks fall into the sharpest lines. */
function slant(marks:Mark[],w:number,h:number):Slant {
  const some=marks.length>2600?marks.filter((_,index)=>index%Math.ceil(marks.length/2600)===0):marks,cx=w/2,cy=h/2;
  const score=(a:number,b:number)=>{const bins=new Float32Array(Math.ceil(h*1.6)+8),shift=h*0.3;for(const mark of some){const at=level(mark,{a,b},cx,cy,h)+shift;if(at>=1&&at<bins.length-2){const low=Math.floor(at);bins[low]!+=1-(at-low);bins[low+1]!+=at-low;}}let total=0;for(let i=1;i<bins.length-1;i++){const near=bins[i-1]!+bins[i]!+bins[i+1]!;total+=near*near;}return total/some.length;};
  let best:Slant={a:0,b:0,score:score(0,0)};
  const look=(as:number[],bs:number[])=>{for(const a of as)for(const b of bs){const found=score(a,b);if(found>best.score*1.0001)best={a,b,score:found};}};
  const around=(value:number,by:number,steps:number)=>Array.from({length:2*steps+1},(_,i)=>value+(i-steps)*by);
  look(around(0,0.01,24),around(0,0.03,5));look(around(best.a,0.003,4),around(best.b,0.01,3));look(around(best.a,0.001,4),around(best.b,0.004,3));
  return best;
}
type Line={y:number;left:number;right:number;height:number;count:number;marks:Mark[]};
/** The printed lines from top to bottom, in points of the small copy. */
function linesOf(all:Mark[],lean:Slant,w:number,h:number):Line[] {
  // A ruled line that broke into dashes is wide and flat. It would look like a line of its own between two rows.
  const usual=middle(all.filter(mark=>mark.w<mark.h*2.2).map(mark=>mark.h))||8,marks=all.filter(mark=>mark.h>=usual*0.5),tall=middle(marks.map(mark=>mark.h))||8,placed=marks.map(mark=>({...mark,at:level(mark,lean,w/2,h/2,h)})).sort((a,b)=>a.at-b.at),groups:(typeof placed)[]=[];
  for(const mark of placed){const group=groups.at(-1),last=group?.at(-1);if(group&&last&&mark.at-last.at<tall*0.42&&mark.at-group[0]!.at<tall*1.5)group.push(mark);else groups.push([mark]);}
  return groups.filter(group=>group.length>=3).map(group=>({y:middle(group.map(mark=>mark.at)),left:Math.min(...group.map(mark=>mark.x-mark.w/2)),right:Math.max(...group.map(mark=>mark.x+mark.w/2)),height:middle(group.map(mark=>mark.h)),count:group.length,marks:group}));
}

/** Paper is made white everywhere, so that a shadow or a dark corner does not swallow the words in it. */
async function evenLight(data:Buffer,width:number,height:number,tall:number) {
  const cell=Math.max(24,Math.round(tall*5)),columns=Math.ceil(width/cell),rows=Math.ceil(height/cell),paper=Buffer.alloc(columns*rows);
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    const seen=new Uint32Array(256);let count=0;
    for(let y=row*cell;y<Math.min(height,(row+1)*cell);y+=2)for(let x=column*cell;x<Math.min(width,(column+1)*cell);x+=2){seen[data[y*width+x]!]!++;count++;}
    let left=count*0.12,shade=255;while(shade>0&&(left-=seen[shade]!)>0)shade--;
    paper[row*columns+column]=shade;
  }
  const light=columns>1&&rows>1?await sharp(paper,{raw:{width:columns,height:rows,channels:1}}).resize(width,height,{fit:'fill',kernel:'cubic'}).greyscale().raw().toBuffer():null;
  if(!light||light.length!==data.length)return data;
  const out=Buffer.allocUnsafe(data.length);
  for(let i=0;i<out.length;i++){const share=data[i]!/Math.max(70,light[i]!);out[i]=share>=0.96?255:share<=0.3?0:Math.round((share-0.3)/0.66*255);}
  return out;
}

/** Turns a page upright when the words tell which way, straightens it and cuts it into strips of a few lines each. */
export async function pageStrips(bytes:Buffer,turn?:number):Promise<PageStrips|Sideways|Record<string,never>> {
  const opened=await sharp(bytes,{limitInputPixels:24_000_000,animated:false}).rotate().rotate(turn??0).flatten({background:'white'}).toColourspace('srgb').resize({width:2600,height:2600,fit:'inside',withoutEnlargement:true}).removeAlpha().raw().toBuffer({resolveWithObject:true});
  if(opened.info.channels!==3)return{};
  const page:Raw={data:opened.data,width:opened.info.width,height:opened.info.height};
  const {marks,scale}=await letters(page);
  if(marks.length<40)return{};
  if(turn===undefined&&onItsSide(marks)) {
    const copy=async(by:number):Promise<Strip>=>({mimeType:'image/jpeg',data:(await sharp(page.data,{raw:{width:page.width,height:page.height,channels:3}}).rotate(by).resize({width:900,height:900,fit:'inside',withoutEnlargement:true}).jpeg({quality:72}).toBuffer()).toString('base64'),from:0,to:0});
    return{sideways:[90,270],copies:await Promise.all([copy(90),copy(270)])};
  }
  const w=page.width*scale,h=page.height*scale,lean=slant(marks,w,h);
  const lines=linesOf(marks,lean,w,h);
  if(lines.length<3)return{};
  const tall=middle(lines.map(line=>line.height)),gaps=lines.slice(1).map((line,index)=>line.y-lines[index]!.y),pitch=Math.max(tall*1.25,middle(gaps.filter(gap=>gap<tall*6)));
  const sorted=(pick:(line:Line)=>number)=>lines.map(pick).sort((a,b)=>a-b),left=sorted(line=>line.left)[Math.floor(lines.length*0.04)]!,right=sorted(line=>line.right)[Math.ceil(lines.length*0.96)-1]!;
  const x0=Math.max(0,left-tall*2),x1=Math.min(w,right+tall*2),width=(x1-x0)/scale;
  // How many lines one strip may hold, so that the letters are still about 14 points high when the model looks.
  const roomy=SEEN*Math.pow(tall/scale/14,2)/width/(pitch/scale),each=Math.max(5,Math.min(13,Math.floor(roomy)-1)),count=Math.min(MOST,Math.max(1,Math.ceil(lines.length/each)));
  const edge=Math.ceil(Math.max(page.width,page.height)*0.16);
  const wide=await sharp(page.data,{raw:{width:page.width,height:page.height,channels:3}}).extend({top:edge,bottom:edge,left:edge,right:edge,extendWith:'copy'}).raw().toBuffer();
  const sheet={width:page.width+2*edge,height:page.height+2*edge};
  /** A straight rectangle around some lines, turned by the slope that the page has there. */
  const cut=async(from:number,to:number):Promise<Strip>=>{
    const own=lines.slice(from,to+1),at=(own[0]!.y+own.at(-1)!.y)/2,angle=Math.atan(lean.a+lean.b*(at-h/2)/h),cos=Math.cos(angle),sin=Math.sin(angle);
    // Where the letters stand once the strip is straight. The rectangle holds all of them, also where the slope still changes.
    const spots=own.flatMap(line=>line.marks.filter(mark=>mark.x>=x0&&mark.x<=x1).map(mark=>({across:mark.x*cos+mark.y*sin,down:mark.y*cos-mark.x*sin,half:mark.w/2}))),downs=spots.map(spot=>spot.down),least=(values:number[])=>values.reduce((low,value)=>Math.min(low,value),Infinity),most=(values:number[])=>values.reduce((high,value)=>Math.max(high,value),-Infinity);
    const room=Math.max(tall*1.05,Math.min(pitch*0.6,tall*2)),y0=least(downs)-room,y1=most(downs)+room,l=least(spots.map(spot=>spot.across-spot.half))-tall*1.6,r=most(spots.map(spot=>spot.across+spot.half))+tall*1.6,midAcross=(l+r)/2,midDown=(y0+y1)/2;
    const cx=(midAcross*cos-midDown*sin)/scale+edge,cy=(midAcross*sin+midDown*cos)/scale+edge,W=(r-l)/scale,H=(y1-y0)/scale;
    const boxW=Math.min(sheet.width-2,Math.ceil(W*cos+H*Math.abs(sin))+6),boxH=Math.min(sheet.height-2,Math.ceil(H*cos+W*Math.abs(sin))+6);
    const boxLeft=Math.max(0,Math.min(sheet.width-boxW,Math.round(cx-boxW/2))),boxTop=Math.max(0,Math.min(sheet.height-boxH,Math.round(cy-boxH/2)));
    const turned=await sharp(wide,{raw:{...sheet,channels:3}}).extract({left:boxLeft,top:boxTop,width:boxW,height:boxH}).rotate(-angle*180/Math.PI,{background:'white'}).raw().toBuffer({resolveWithObject:true});
    const outW=Math.min(turned.info.width,Math.round(W)),outH=Math.min(turned.info.height,Math.round(H)),offX=(cx-boxLeft)-boxW/2,offY=(cy-boxTop)-boxH/2;
    const outLeft=Math.max(0,Math.min(turned.info.width-outW,Math.round((turned.info.width-outW)/2+offX))),outTop=Math.max(0,Math.min(turned.info.height-outH,Math.round((turned.info.height-outH)/2+offY)));
    const grey=await sharp(turned.data,{raw:{width:turned.info.width,height:turned.info.height,channels:3}}).extract({left:outLeft,top:outTop,width:outW,height:outH}).greyscale().raw().toBuffer({resolveWithObject:true});
    const clear=grey.info.channels===1?await evenLight(grey.data,outW,outH,tall/scale):grey.data,enlarge=Math.min(2,Math.max(1,Math.sqrt(SEEN*1.15/(outW*outH))));
    const picture=await sharp(clear,{raw:{width:outW,height:outH,channels:grey.info.channels}}).resize(Math.round(outW*enlarge),Math.round(outH*enlarge),{kernel:'lanczos3'}).jpeg({quality:84}).toBuffer();
    return{mimeType:'image/jpeg',data:picture.toString('base64'),from,to};
  };
  const last=lines.length-1;
  const strips=count===1?[]:Array.from({length:count},(_,index)=>{const from=Math.max(0,Math.round(index*lines.length/count)-1),to=Math.min(last,Math.round((index+1)*lines.length/count));return cut(from,to);});
  const [whole,...parts]=await Promise.all([cut(0,last),...strips]);
  return{page:whole!,strips:parts,lines:lines.length,turn:turn??0,slope:Math.round(lean.a*1000)/1000};
}
