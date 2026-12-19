import { useEffect, useRef } from "react";
import { useReducedMotionPreference } from "./visual-system";
import { Animated, Easing, Modal, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAppearance } from "@/src/lib/appearance";
export function PostCreationMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { theme } = useAppearance();
  const reduced = useReducedMotionPreference();
  const open = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    open.stopAnimation();
    if (!visible || reduced) { open.setValue(visible ? 1 : 0); return; }
    open.setValue(0);
    const animation = Animated.timing(open, {toValue:1,duration:265,easing:Easing.out(Easing.cubic),useNativeDriver:true});
    animation.start();
    return () => animation.stop();
  },[visible,reduced,open]);
  const options = [
    { title: "Post", detail: "Start a conversation", icon: "chatbubble-outline", kind: "" },
    { title: "Sports", detail: "Share a match or campus activity", icon: "football-outline", kind: "SPORTS" },
    {
      title: "Opportunity",
      detail: "Share an application link and deadline",
      icon: "briefcase-outline",
      kind: "OPPORTUNITY",
    },
  ] as const;
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <SafeAreaView style={{flex:1,justifyContent:"flex-end",alignItems:"flex-end",paddingHorizontal:20,paddingBottom:16}}>
        <Animated.View style={{position:"absolute",inset:0,backgroundColor:"rgba(26,17,14,.45)",opacity:open}}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close post options" onPress={onClose} style={{flex:1}}/>
        </Animated.View>
        {[...options].reverse().map((option,i) => {
          const step = open.interpolate({inputRange:[0, (3-i)*.065, 1],outputRange:[0,0,1],extrapolate:"clamp"});
          return <Animated.View key={option.title} style={{opacity:step,marginBottom:12,maxWidth:"100%",transform:[
            {translateY:step.interpolate({inputRange:[0,1],outputRange:[(3-i)*46,0]})},
            {scale:step.interpolate({inputRange:[0,1],outputRange:[.88,1]})}]}}>
            <Pressable accessibilityRole="button" accessibilityLabel={option.title} accessibilityHint={option.detail} onPress={()=>{
              onClose();
              if(option.kind) router.push({pathname:"/campus-update-create",params:{kind:option.kind}});
              else router.push("/compose");
            }} style={({pressed})=>({opacity:pressed ? .84 : 1,flexDirection:"row",alignItems:"center",gap:14,backgroundColor:theme.surface,borderRadius:21,paddingVertical:7,paddingLeft:18,paddingRight:7,...theme.shadow})}>
              <Text style={{fontSize:15,fontFamily:theme.font.semibold,color:theme.text,flexShrink:1}}>{option.title}</Text>
              <View style={{width:42,height:42,borderRadius:15,backgroundColor:option.kind?theme.surfaceTint:theme.deepBrand,alignItems:"center",justifyContent:"center"}}>
                <Ionicons name={option.icon} size={21} color={option.kind?theme.deepBrand:theme.canvas}/>
              </View>
            </Pressable>
          </Animated.View>;
        })}
        <Animated.View style={{opacity:open,transform:[{rotate:open.interpolate({inputRange:[0,1],outputRange:["-45deg","0deg"]})}]}}>
          <Pressable accessibilityLabel="Close menu" accessibilityRole="button" onPress={onClose} style={{backgroundColor:theme.surface,width:54,height:54,borderRadius:27,alignItems:"center",justifyContent:"center"}}>
            <Ionicons name="close" size={26} color={theme.text}/>
          </Pressable>
        </Animated.View>
      </SafeAreaView>
    </Modal>
  );
}
