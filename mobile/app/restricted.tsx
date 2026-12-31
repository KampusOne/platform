import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SkeletonBlock } from "@/src/components/skeleton";
import { ProductScreen } from "@/src/components/product-ui";
import { ToolButton } from "@/src/components/toolkit";
import { useToast } from "@/src/components/toast";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";
import { serverDate } from "@/src/lib/server-date";
export default function Restricted() {
  const { signOut } = useAuth();
  const { theme } = useAppearance();
  const toast = useToast();
  const [r, setR] = useState<{
    kind: string;
    reason: string;
    ends_at: string | null;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const validUntil = serverDate(r?.ends_at);
  async function check() {
    if (checking) return;
    setChecking(true);
    try {
      const result = await api<{ restriction: typeof r }>(
        "/v1/account/restrictions", {cache:"no-store"},
      );
      if (!result.restriction) router.replace("/");
      else setR(result.restriction);
    } catch (e) {
      toast(
        e instanceof Error ? e.message : "Could not check account",
        "error",
      );
    } finally {
      setChecking(false);
    }
  }
  useEffect(() => {
    void check();
  }, []);
  const muted={fontFamily:theme.font.body,color:theme.textMuted,fontSize:14,lineHeight:21};
  const emphasis={fontFamily:theme.font.semibold,color:theme.text,fontSize:15,lineHeight:22};
  return <ProductScreen style={{flexGrow:1,justifyContent:"center",paddingVertical:32,gap:16}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:9}}>
      <View style={{width:42,height:42,borderRadius:15,alignItems:"center",justifyContent:"center",backgroundColor:theme.surfaceTint}}>
        <Ionicons name="shield-outline" color={theme.accentText} size={24}/>
      </View>
      <Text style={{...emphasis,color:theme.accentText}}>KampusOne · Account status</Text>
    </View>
    {checking && !r ? <View style={{gap:12}}>
      <SkeletonBlock height={28} width="64%"/><SkeletonBlock height={98} radius={16}/>
    </View> : r ? <>
      <Text accessibilityRole="header" style={{fontFamily:theme.font.displayStrong,color:theme.text,fontSize:27,lineHeight:33}}>
        {r.kind==="BANNED"?"Account banned":"Account suspended"}
      </Text>
      <View style={{padding:18,gap:8,borderRadius:18,backgroundColor:theme.surface,borderWidth:1,borderColor:theme.border}}>
        <Text style={muted}>Reason for this decision</Text>
        <Text selectable style={emphasis}>{r.reason?.trim()||"Contact support for the reason."}</Text>
        {!!validUntil && <View style={{gap:4,borderTopWidth:1,borderTopColor:theme.border,paddingTop:12,marginTop:6}}>
          <Text style={muted}>Restriction ends · local time</Text>
          <Text style={emphasis}>{validUntil.toLocaleString("en-GB",{day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",hour12:true})}</Text>
        </View>}
      </View>
      <Text style={muted}>Think this was a mistake? Send an appeal and tell the support team what happened.</Text>
    </> : <Text style={emphasis}>We couldn’t confirm your account status. Try again or contact support.</Text>}
    <ToolButton label={r?"Appeal decision":"Contact support"}
      onPress={()=>router.push({pathname:"/support",params:{category:"APPEAL"}})}/>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
      <Pressable accessibilityRole="button" disabled={checking} onPress={()=>void check()}
        style={{minHeight:44,flexDirection:"row",alignItems:"center",gap:7}}>
        <Ionicons name="refresh-outline" size={18} color={theme.accentText}/>
        <Text style={{...emphasis,color:theme.accentText,fontSize:14}}>{checking?"Checking…":"Check account status"}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={()=>void signOut()} style={{minHeight:44,justifyContent:"center"}}>
        <Text style={muted}>Log out</Text>
      </Pressable>
    </View>
  </ProductScreen>;
}
