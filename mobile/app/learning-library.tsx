import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { ListSkeleton } from "@/src/components/skeleton";
import {openHostedPayment} from '@/src/lib/hosted-payment';
import {isPlayDistribution} from "@/src/lib/digital-billing-policy";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Platform, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import { ToolPage, ToolButton, ToolField } from "@/src/components/toolkit";
import { api } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { useAuth } from "@/src/auth/auth-context";
const playBuild=isPlayDistribution(Platform.OS,process.env.EXPO_PUBLIC_ANDROID_DISTRIBUTION);
type Purchase = {
  resource_type:string;
  id: string;
  title: string;
  status: string;
  access_status: string;
  amount_kobo: number;
  price_kobo: number;
  resource_id: string;
  media_object_id: string;
  can_access_resource: boolean;
  tutor_user_id: string;
  tutor_name: string;
  release_at: string | null;
  reference: string | null;
  payment_status: string | null;
  payment_expires_at: string;
};
function normalizePurchases(value: unknown): Purchase[] {
  if(!Array.isArray(value))return[];
  return value.flatMap(entry=>{
    if(!entry||typeof entry!=="object")return[];
    const raw=entry as Record<string,unknown>;
    if(typeof raw.id!=="string")return[];
    const text=(input:unknown,fallback="")=>typeof input==="string"?input:fallback;
    const nullable=(input:unknown)=>typeof input==="string"?input:null;
    const number=(input:unknown)=>Number.isFinite(Number(input))?Number(input):0;
    return [{
      id:raw.id,
      resource_type:text(raw.resource_type),
      title:text(raw.title,"Learning material"),
      status:text(raw.status,"UNKNOWN"),
      access_status:text(raw.access_status,"LOCKED"),
      amount_kobo:number(raw.amount_kobo),
      price_kobo:number(raw.price_kobo),
      resource_id:text(raw.resource_id),
      media_object_id:text(raw.media_object_id),
      can_access_resource:raw.can_access_resource===true,
      tutor_user_id:text(raw.tutor_user_id),
      tutor_name:text(raw.tutor_name,"Tutor"),
      release_at:nullable(raw.release_at),
      reference:nullable(raw.reference),
      payment_status:nullable(raw.payment_status),
      payment_expires_at:text(raw.payment_expires_at),
    }];
  });
}
export default function LearningLibrary() {
  const { user } = useAuth();
  return <AccountLibrary key={user?.id+"."+user?.universityId} />;
}
function AccountLibrary() {
  const {user}=useAuth();
  const { theme, isDark } = useAppearance(),
    [items, setItems] = useState<Purchase[]>([]),
    [next, setNext] = useState<string | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [ready, setReady] = useState(true),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(""),
    [dispute, setDispute] = useState(""),
    [reason, setReason] = useState("");
  const alive = useRef(true),
    generation = useRef(0),
    lock = useRef(false),
    keys = useRef(new Map<string, string>());
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
    };
  }, []);
  const load = useCallback(async (before?: string) => {
    const turn = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const result = await api<{
        ready: boolean;
        purchases: Purchase[];
        nextCursor: string | null;
      }>(
        "/v1/tutor-commerce/purchases" +
          (before ? "?before=" + encodeURIComponent(before) : ""),
      );
      if (!alive.current || generation.current !== turn) return;
      const purchases=normalizePurchases(result?.purchases);
      setItems((old) =>
        before
          ? Array.from(
              new Map(
                [...old, ...purchases].map((p) => [p.id, p]),
              ).values(),
            )
          : purchases,
      );
      setNext(typeof result?.nextCursor==="string"?result.nextCursor:null);
      setReady(result?.ready!==false);
      setError("");
    } catch (e) {
      if (alive.current && generation.current === turn)
        setError(
          e instanceof Error
            ? e.message
            : "Your learning purchases could not load. Try again.",
        );
    } finally {
      if (alive.current && generation.current === turn) setLoading(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  async function act(
    p: Purchase,
    kind: "pay" | "check" | "open" | "chat" | "dispute",
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(p.id);
    setError("");
    setNotice("");
    try {
      if (kind === "pay") {
        if(playBuild)throw new Error("Resource purchases are unavailable in this version.");
        const requestId = keys.current.get(p.id) ?? randomUUID();
        keys.current.set(p.id, requestId);
        const result = await api<{
          authorizationUrl: string;
          reference:string;
          amountKobo: number;
        }>(`/v1/tutor-commerce/purchases/${p.id}/payment`, {
          method: "POST",
          body: JSON.stringify({ requestId }),
        });
        if (!alive.current) return;
        if (result.amountKobo !== Number(p.amount_kobo))
          throw new Error(
            "The checkout total did not match your saved purchase. Refresh its status.",
          );
        if(!user)throw new Error('Sign in to continue payment.');
        await openHostedPayment(user.id,result);
      }
      if (kind === "check" && p.reference) {
        const result = await api<{ payment: { status: string } }>(
          "/v1/payments/status/" + encodeURIComponent(p.reference),
        );
        if (!alive.current) return;
        setNotice(
          result.payment.status === "SUCCEEDED"
            ? "Payment confirmed. Your material is available."
            : result.payment.status === "REQUIRES_REVIEW"
              ? "Your payment is recorded and awaiting support review. Keep its reference."
              : "Payment is awaiting confirmation.",
        );
        await load();
      }
      if (kind === "open") { router.push({pathname:'/learning-viewer',params:{id:p.resource_id}});return; }

      if (kind === "chat") {
        const result = await api<{ thread: { id: string } }>(
          "/v1/messages/threads",
          { method: "POST", body: JSON.stringify({ userId: p.tutor_user_id }) },
        );
        if (alive.current)
          router.push({
            pathname: "/conversation",
            params: { id: result.thread.id },
          });
      }
      if (kind === "dispute") {
        await api(`/v1/tutor-commerce/purchases/${p.id}/dispute`, {
          method: "POST",
          body: JSON.stringify({ reason }),
        });
        if (!alive.current) return;
        setDispute("");
        setReason("");
        setNotice(
          "Your report is with support. Access and earnings remain on hold during review.",
        );
        await load();
      }
    } catch (e) {
      if (alive.current)
        setError(
          e instanceof Error
            ? e.message
            : "This action could not finish. Your purchase is saved.",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy("");
    }
  }
  const money = (value: number) =>
    new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
    }).format(Number(value) / 100);
  const row={flexDirection:"row" as const,alignItems:"center" as const,gap:12};
  const note={color:theme.textMuted,fontFamily:theme.font.body,fontSize:13,lineHeight:20};
  const heading={color:theme.text,fontFamily:theme.font.displayStrong,fontSize:21,lineHeight:26};
  const locked=Boolean(busy)||loading;
  return (
    <ToolPage title="My learning" refreshing={loading && !!items.length}
      {...(!busy ? {onRefresh:()=>void load()}:{})}
      action={<Pressable accessibilityRole="button" accessibilityLabel="Refresh purchases" disabled={locked}
        onPress={()=>void load()} style={{width:44,height:44,alignItems:"center",justifyContent:"center",opacity:locked?.55:1}}>
        <Ionicons name="refresh" size={20} color={theme.text}/>
      </Pressable>}>
      <Pressable accessibilityRole="button" accessibilityLabel="My booked tutorial sessions"
        disabled={Boolean(busy)} onPress={()=>router.push("/purchases")} style={({pressed})=>({opacity:pressed?.7:1})}>
        <LinearGradient colors={isDark?["#34241F","#241A17"]:["#F9E4D3","#FFFAF6"]}
          start={{x:0,y:0}} end={{x:1,y:1}}
          style={{...row,borderRadius:20,padding:17,borderWidth:1,borderColor:theme.border}}>
          <View style={{backgroundColor:theme.surface,borderRadius:15,padding:12}}>
            <Ionicons name="calendar-outline" size={22} color={theme.accentText}/>
          </View>
          <View style={{flex:1,gap:4}}>
            <Text style={{...heading,fontSize:17,lineHeight:21}}>Booked sessions</Text>
            <Text style={note}>Tutorial dates and tutors</Text>
          </View>
          <Ionicons name="arrow-forward" color={theme.accentText} size={19}/>
        </LinearGradient>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Open learning library"
        onPress={()=>router.push("/saved-learning")}
        style={({pressed})=>[row,{paddingVertical:16,marginTop:12,borderBottomWidth:1,borderColor:theme.border,opacity:pressed?0.72:1}]}>
        <Ionicons name="library-outline" color={theme.accentText} size={25}/>
        <View style={{flex:1,gap:4}}>
          <Text style={{fontFamily:theme.font.semibold,fontSize:16,color:theme.text}}>Learning library</Text>
          <Text style={note}>Purchased materials, bookmarks and Kira Studio</Text>
        </View>
        <Ionicons name="chevron-forward" color={theme.textMuted} size={18}/>
      </Pressable>
      <Text accessibilityRole="header" style={{...heading,marginTop:25,marginBottom:14}}>Material purchases</Text>
      {error ? <View style={{gap:10,marginBottom:16}}>
        <Text accessibilityRole="alert" style={{...note,color:theme.error}}>{error}</Text>
        <ToolButton secondary disabled={locked} label="Refresh purchases" onPress={()=>void load()}/>
      </View> : null}
      {!!notice && <Text accessibilityLiveRegion="polite" style={{...note,marginBottom:12,color:theme.text}}>{notice}</Text>}
      {loading && !items.length && <ListSkeleton count={4}/>}
      {!loading && !ready && !error &&
        <Text style={note}>Material purchases are temporarily unavailable. Try refreshing later.</Text>}
      {!loading && ready && !error && !items.length &&
        <View style={{gap:12,alignItems:"center",paddingHorizontal:14,paddingVertical:34}}>
          <View style={{height:85,width:96,justifyContent:"center",alignItems:"center",marginBottom:6}}>
            <View style={{position:"absolute",width:70,height:73,borderRadius:22,
              transform:[{rotate:"-14deg"}],backgroundColor:theme.surfaceTint}}/>
            <View style={{width:66,height:71,borderRadius:20,transform:[{rotate:"7deg"}],
              backgroundColor:theme.surface,borderWidth:1,borderColor:theme.border,justifyContent:"center",alignItems:"center"}}>
              <Ionicons name="library-outline" size={34} color={theme.accentText}/>
            </View>
          </View>
          <Text style={{...heading,textAlign:"center"}}>No purchases yet</Text>
          <Text style={{...note,textAlign:"center",maxWidth:265}}>Your purchased videos, books and documents will appear here.</Text>
          <Pressable accessibilityRole="button" onPress={()=>router.push("/tutorials")}
            style={({pressed})=>({...row,minHeight:48,marginTop:8,paddingHorizontal:19,
              borderRadius:14,backgroundColor:theme.deepBrand,opacity:pressed?.75:1})}>
            <Text style={{...note,color:"#fff",fontFamily:theme.font.semibold}}>Browse materials</Text>
            <Ionicons name="arrow-forward" color="#fff" size={16}/>
          </Pressable>
        </View>}
      {items.map((p) => (
        <View key={p.id} style={{padding:16,marginBottom:14,borderRadius:20,gap:12,
          backgroundColor:theme.surface,borderWidth:1,borderColor:theme.border}}>
          <View style={row}>
            <View style={{padding:12,borderRadius:14,backgroundColor:theme.surfaceTint}}>
              <Ionicons name={p.resource_type==="VIDEO"?"play-circle-outline":p.resource_type==="AUDIOBOOK"?"headset-outline":"document-text-outline"}
                size={24} color={theme.accentText}/>
            </View>
            <View style={{flex:1,gap:3}}>
              <Text style={{...heading,fontSize:18,lineHeight:22}}>{p.title}</Text>
              <Text style={note}>{p.tutor_name}</Text>
            </View>
          </View>
          <View style={{...row,paddingVertical:9,borderTopWidth:1,borderColor:theme.border}}>
            <Text style={{...note,flex:1,color:p.can_access_resource?theme.success:theme.textMuted}}>
              {p.can_access_resource?"Available":p.status==="PENDING_PAYMENT"?"Payment pending":p.access_status.replaceAll("_"," ").toLowerCase()}
            </Text>
            <Text style={{color:theme.text,fontFamily:theme.font.bold}}>{money(p.amount_kobo)}</Text>
          </View>
          {Number(p.price_kobo) > Number(p.amount_kobo) ? (
            <Text style={{ color: theme.brand }}>
              You saved {money(Number(p.price_kobo) - Number(p.amount_kobo))} at
              checkout.
            </Text>
          ) : null}
          {!playBuild && p.status === "PENDING_PAYMENT" &&
          p.access_status !== "EXPIRED" &&
          p.payment_status !== "REQUIRES_REVIEW" ? (
            <ToolButton
              disabled={Boolean(busy)}
              label="Resume secure payment"
              onPress={() => void act(p, "pay")}
            />
          ) : null}
          {p.reference && p.status === "PENDING_PAYMENT" ? (
            <>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                Reference {p.reference}
              </Text>
              <ToolButton
                secondary
                disabled={Boolean(busy)}
                label="Check payment"
                onPress={() => void act(p, "check")}
              />
            </>
          ) : null}
          {!playBuild && p.access_status === "EXPIRED" &&
          p.payment_status !== "REQUIRES_REVIEW" ? (
            <ToolButton
              secondary
              label="Review current material price"
              disabled={Boolean(busy)}
              onPress={() =>
                router.push({
                  pathname: "/learning-checkout",
                  params: { resourceId: p.resource_id },
                })
              }
            />
          ) : null}
          {p.can_access_resource ? (
            <>
              <ToolButton
                disabled={Boolean(busy)}
                label="Open purchased material"
                onPress={() => void act(p, "open")}
              />
              <ToolButton
                secondary
                disabled={Boolean(busy)}
                label="Message tutor"
                onPress={() => void act(p, "chat")}
              />
            </>
          ) : null}
          {p.status === "DISPUTED" ? (
            <Text style={{ color: theme.textMuted }}>
              Support is reviewing your report. File access and earnings are
              paused.
            </Text>
          ) : null}
          {p.status === "PAID" &&
          p.release_at &&
          Date.parse(p.release_at) > Date.now() ? (
            <ToolButton
              secondary
              disabled={Boolean(busy)}
              label="Report a purchase problem"
              onPress={() => {
                setDispute(p.id);
                setReason("");
              }}
            />
          ) : null}
          {dispute === p.id ? (
            <>
              <ToolField
                label="What went wrong?"
                value={reason}
                onChangeText={setReason}
                multiline
                maxLength={1000}
              />
              <Text style={{ color: theme.textMuted }}>
                Your report pauses file access and tutor earnings while support
                reviews it.
              </Text>
              <ToolButton
                label="Submit report"
                disabled={Boolean(busy) || reason.trim().length < 10}
                onPress={() => void act(p, "dispute")}
              />
              <ToolButton
                secondary
                label="Cancel report"
                disabled={Boolean(busy)}
                onPress={() => setDispute("")}
              />
            </>
          ) : null}
        </View>
      ))}
      {next ? (
        <ToolButton
          secondary
          disabled={locked}
          label="Load earlier purchases"
          onPress={() => void load(next)}
        />
      ) : null}
    </ToolPage>
  );
}
