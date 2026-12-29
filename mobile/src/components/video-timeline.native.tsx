import { useRef, useState } from "react";
import { View } from "react-native";
import Slider from "@react-native-community/slider";
import { boundedTime, playbackTime } from "@/src/lib/learning-playback";
import type { VideoTimelineProps } from "./video-timeline";

// Native slider owns Android touch arbitration. While a finger is down,
// incoming playback events must never move the thumb out from under it.
export function VideoTimeline({duration,value,buffered,onPreview,onSeek}:VideoTimelineProps){
 const dragging=useRef(false),[local,setLocal]=useState<number|null>(null);
 const usable=Number.isFinite(duration)&&duration>0;
 const max=usable?duration:1;
 const shown=boundedTime(local??value,max), loaded=usable?boundedTime(buffered??0,max)/max:0;
 return <View style={{width:"100%",height:44,justifyContent:"center"}}>
  <View pointerEvents="none" style={{position:"absolute",left:15,right:15,height:3,backgroundColor:"#ffffff56",borderRadius:2}}><View style={{height:3,width:`${loaded*100}%`,backgroundColor:"#ffffff99",borderRadius:2}}/></View>
  <Slider style={{width:"100%",height:44}} accessibilityLabel="Video position" accessibilityValue={{min:0,max:usable?duration:0,now:shown,text:playbackTime(shown)}} disabled={!usable} minimumValue={0} maximumValue={max} value={shown} minimumTrackTintColor="#ffffff" maximumTrackTintColor="transparent" thumbTintColor="#ffffff"
    onSlidingStart={v=>{if(!usable)return;dragging.current=true;setLocal(v);onPreview(v);}}
    onValueChange={v=>{if(usable&&dragging.current){setLocal(v);onPreview(v);}}}
    onSlidingComplete={v=>{if(!usable)return;dragging.current=false;setLocal(null);onPreview(null);onSeek(boundedTime(v,max));}}/>
 </View>;
}
