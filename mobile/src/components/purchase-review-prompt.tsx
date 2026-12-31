import { useEffect, useRef, useState } from "react";
import { AppState, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, usePathname } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/src/auth/auth-context";
import { api } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { ToolButton } from "./toolkit";
import { useReducedMotionPreference } from "./visual-system";
type Reminder = {
  id: string;
  resource_type: "STORE_ORDER" | "TUTORIAL_BOOKING";
  resource_id: string;
  purchase_name: string;
};
export function PurchaseReviewPrompt() {
  const { user, profile } = useAuth(),
    { theme } = useAppearance(),
    path = usePathname();
  const reducedMotion = useReducedMotionPreference();
  const [reminder, setReminder] = useState<Reminder | null>(null);
  const insets = useSafeAreaInsets();
  const [stars,setStars]=useState(0);
  const eligible =
    !!profile?.onboarding_completed_at &&
    !/conversation|payment|checkout|restricted|login|register|onboarding|order-detail/.test(path);
  const eligibility = useRef(eligible);
  eligibility.current = eligible;
  const showing = useRef(false);
  showing.current = !!reminder;
  useEffect(() => {
    setReminder(null);
    if (!user?.id || !profile?.university_id) return;
    let live = true,
      busy = false,
      shownThisSession = false;
    async function check() {
      if (
        !live ||
        busy ||
        shownThisSession ||
        showing.current ||
        !eligibility.current ||
        AppState.currentState !== "active"
      )
        return;
      busy = true;
      try {
        const result = await api<{ reminders: Reminder[] }>(
          "/v1/purchase-review-reminders",
        );
        if (!live || !eligibility.current) return;
        const next = result.reminders[0];
        if (!next) return;
        const claim = await api<{ claimed: boolean }>(
          `/v1/purchase-review-reminders/${next.id}/show`,
          { method: "POST" },
        );
        if (claim.claimed) {
          shownThisSession = true;
          if (live && eligibility.current) { setStars(0); setReminder(next); }
        }
      } catch {
        /* An optional review prompt never blocks the student's current task. */
      } finally {
        busy = false;
      }
    }
    const initial = setTimeout(() => void check(), 2500);
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => {
      live = false;
      clearTimeout(initial);
      listener.remove();
    };
  }, [user?.id, profile?.university_id, profile?.onboarding_completed_at]);
  function dismiss() {
    const current = reminder;
    setReminder(null);
    if (current)
      void api(`/v1/purchase-review-reminders/${current.id}/dismiss`, {
        method: "POST",
      }).catch(() => undefined);
  }
  function review() {
    const current = reminder;
    setReminder(null);
    if (!current) return;
    if (current.resource_type === "STORE_ORDER")
      router.push({
        pathname: "/order-detail",
        params: { id: current.resource_id, review: "1", ...(stars ? {rating:String(stars)} : {}) },
      });
    else router.push("/(tabs)/purchases");
  }
  return (
    <Modal
      transparent
      visible={!!reminder && eligible}
      animationType={reducedMotion ? "none" : "fade"}
      onRequestClose={() => setReminder(null)}
    >
      <View style={{flex:1,justifyContent:"flex-end",alignItems:"center",paddingTop:insets.top+20,backgroundColor:"rgba(30,21,18,0.46)"}}>
        <Pressable accessibilityLabel="Remind me later" accessibilityRole="button" onPress={()=>setReminder(null)}
          style={{position:"absolute",top:0,left:0,right:0,bottom:0}}/>
        <ScrollView accessibilityViewIsModal style={{flexGrow:0,width:"100%",maxWidth:520,borderTopLeftRadius:28,
            borderTopRightRadius:28,backgroundColor:theme.surface}}
          contentContainerStyle={{paddingHorizontal:22,paddingTop:14,paddingBottom:insets.bottom+10,gap:10}}>
          <View style={{flexDirection:"row",alignItems:"center",gap:9}}>
            <View style={{width:36,height:36,borderRadius:12,backgroundColor:theme.surfaceTint,alignItems:"center",justifyContent:"center"}}>
              <Ionicons name={reminder?.resource_type==="STORE_ORDER"?"bag-check-outline":"school-outline"} size={20} color={theme.accentText}/>
            </View>
            <Text style={{color:theme.accentText,fontFamily:theme.font.semibold,flex:1,fontSize:13}}>
              {reminder?.resource_type==="STORE_ORDER"?"Order complete":"Tutorial review"}
            </Text>
            <Pressable accessibilityLabel="Remind me later" accessibilityRole="button" onPress={()=>setReminder(null)}
              style={{width:44,height:44,alignItems:"center",justifyContent:"center"}}>
              <Ionicons name="close" size={22} color={theme.textMuted}/>
            </Pressable>
          </View>
          <Text accessibilityRole="header" style={{color:theme.text,fontFamily:theme.font.displayStrong,fontSize:23,lineHeight:29}}>
            How was {reminder?.purchase_name}?
          </Text>
          <Text style={{color:theme.textMuted,fontFamily:theme.font.body,fontSize:14,lineHeight:20}}>
            {stars?"You can adjust your rating and add a comment before publishing.":"Your experience can help another student decide."}
          </Text>
          {reminder?.resource_type==="STORE_ORDER" && <View accessibilityRole="radiogroup" accessibilityLabel="Draft rating"
              style={{flexDirection:"row",justifyContent:"space-evenly",paddingVertical:4}}>
            {[1,2,3,4,5].map(count=><Pressable key={count} accessibilityRole="radio"
                accessibilityLabel={count+" out of 5 stars"} accessibilityState={{selected:stars===count}} onPress={()=>setStars(count)}
                style={{minWidth:44,minHeight:46,alignItems:"center",justifyContent:"center"}}>
              <Ionicons name={stars>=count?"star":"star-outline"} size={30} color={stars>=count?theme.accentText:theme.textMuted}/>
            </Pressable>)}
          </View>}
          <ToolButton label={stars?"Continue to review":"Leave a review"} onPress={review}/>
          <View style={{flexDirection:"row",alignItems:"center"}}>
            <Pressable accessibilityRole="button" onPress={()=>setReminder(null)} style={{flex:1,minHeight:44,alignItems:"center",justifyContent:"center"}}>
              <Text style={{fontFamily:theme.font.semibold,color:theme.accentText}}>Later</Text>
            </Pressable>
            <View style={{height:18,width:1,backgroundColor:theme.border}}/>
            <Pressable accessibilityRole="button" onPress={dismiss} style={{flex:1,minHeight:44,alignItems:"center",justifyContent:"center"}}>
              <Text style={{fontFamily:theme.font.medium,color:theme.textMuted}}>No thanks</Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
