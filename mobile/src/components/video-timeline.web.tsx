import { useRef, useState } from "react";
import { View } from "react-native";
import { boundedTime, playbackTime } from "@/src/lib/learning-playback";
import type { VideoTimelineProps } from "./video-timeline";
export function VideoTimeline({duration,value,buffered,onPreview,onSeek}:VideoTimelineProps){
 const dragging=useRef(false),[local,setLocal]=useState<number|null>(null);
 const usable=Number.isFinite(duration)&&duration>0, max=usable?duration:1;
 const shown=boundedTime(local??value,max), played=shown/max*100,loaded=boundedTime(buffered??0,max)/max*100;
 const commit=(v:number)=>{dragging.current=false;setLocal(null);onPreview(null);if(usable)onSeek(boundedTime(v,max));};
 return <View style={{width:"100%",height:44,justifyContent:"center"}}>
  <input type="range" aria-label="Video position" aria-valuetext={playbackTime(shown)} disabled={!usable} min={0} max={max} step={0.1} value={shown}
   onPointerDown={()=>{dragging.current=true;setLocal(shown);onPreview(shown);}}
   onChange={e=>{const v=Number(e.currentTarget.value);if(dragging.current){setLocal(v);onPreview(v);}else commit(v);}}
   onPointerUp={e=>commit(Number(e.currentTarget.value))} onPointerCancel={()=>{dragging.current=false;setLocal(null);onPreview(null);}} onBlur={()=>{if(dragging.current)commit(local??shown);}}
   style={{width:"100%",height:4,margin:0,accentColor:"white",background:`linear-gradient(to right,#fff ${played}%,#ffffff99 ${played}% ${Math.max(played,loaded)}%,#ffffff56 ${Math.max(played,loaded)}%)`,touchAction:"none"}} />
 </View>;
}
