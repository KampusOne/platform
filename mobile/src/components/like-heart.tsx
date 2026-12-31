import {Ionicons} from "@expo/vector-icons";
import {useEffect, useRef} from "react";
import {AccessibilityInfo, Animated} from "react-native";
import {useReadingPreferences} from "@/src/lib/reading-preferences";

export const likeRed = "#E92549";

export function LikeHeart({ active, size, idle }: { active:boolean; size:number; idle:string }) {
  const {reduceMotion} = useReadingPreferences();
  const wasActive = useRef(active);
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const liked = active && !wasActive.current;
    wasActive.current = active;
    if (!liked || reduceMotion) return;
    let live = true;
    // Ask on the transition only. A long feed shouldn't create a listener
    // or send a native accessibility request per mounted card.
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced=>{
      if (reduced || !live) return;
      Animated.sequence([
        Animated.timing(scale,{toValue:1.32,duration:105,useNativeDriver:true}),
        Animated.spring(scale,{toValue:1,damping:9,stiffness:250,mass:0.52,useNativeDriver:true}),
      ]).start();
    }).catch(()=>{});
    return ()=>{ live=false; scale.stopAnimation(); scale.setValue(1); };
  }, [active,reduceMotion,scale]);
  return <Animated.View pointerEvents="none" style={{transform:[{scale}]}}>
    <Ionicons name={active ? "heart" : "heart-outline"} size={size} color={active ? likeRed : idle} />
  </Animated.View>;
}
