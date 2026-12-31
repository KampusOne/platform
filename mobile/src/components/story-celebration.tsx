import {useEffect,useRef} from 'react';
import {Animated,StyleSheet,View} from 'react-native';
import {useReducedMotionPreference} from './visual-system';
export function StoryCelebration(){
  const progress=useRef(new Animated.Value(0)).current, reduced=useReducedMotionPreference();
  useEffect(()=>{
    if(reduced)return;
    const loop=Animated.loop(Animated.timing(progress,{toValue:1,duration:6200,isInteraction:false,useNativeDriver:true}));
    loop.start(); return ()=>loop.stop();
  },[reduced,progress]);
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill,{overflow:'hidden'}]}>
    {Array.from({length:48},(_,i)=><Animated.View key={i} style={{
      position:'absolute',width:i%2?4:7,height:i%2?11:7,borderRadius:i%2?1:4,
      backgroundColor:['#fff2a9','#ff9863','#75e9b3','#cff5ff'][i%4],opacity:.8,
      left:((i*31)%99)+'%' as `${number}%`,top:((i*43)%100)+'%' as `${number}%`,
      transform:[{translateY:progress.interpolate({inputRange:[0,0.5,1],outputRange:[0,i%3?42:-38,0]})},
      {rotate:progress.interpolate({inputRange:[0,1],outputRange:[i*19+'deg',i*19+360+'deg']})}]
    }}/>)}
  </View>;
}
