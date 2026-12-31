import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useAuth } from "@/src/auth/auth-context";
import { ContentReveal } from "@/src/components/content-reveal";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { ToolButton, ToolPage } from "@/src/components/toolkit";
import { api, ApiError } from "@/src/lib/api";
import { type Theme, useThemeStyles } from "@/src/lib/appearance";
import { useLiveRefresh } from "@/src/lib/live-updates";
import { orderDate, orderStages, orderStatusLabel } from "@/src/lib/order-presentation";
import { cacheScopeForUser } from "@/src/lib/request-policy";

import { purchasePage, type OrderPage } from "@/src/lib/open-orders";
const naira = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export default function OngoingOrders() {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  if (!user)
    return (
      <ToolPage title="Ongoing orders">
        <ScreenSkeleton variant="list" />
      </ToolPage>
    );
  return <Orders key={cacheScopeForUser(user) + ":" + page} page={page} navigate={setPage} />;
}

function Orders({ page, navigate }: { page: number; navigate: (page: number) => void }) {
  const { theme, styles } = useThemeStyles(createStyles);
  const [filter, setFilter] = useState<"All"|"Delivery"|"Pickup">("All");
  const [result, setResult] = useState<OrderPage>();
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);
  const path = "/v1/student/orders?page=" + page;
  const refresh = useCallback(
    async (manual = false) => {
      const request = ++generation.current;
      if (manual) setRefreshing(true);
      try {
        const row = await api<OrderPage>(path, { cache: "no-store", timeoutMs: 9_000 }).catch(async e => {
          if (!(e instanceof ApiError) || e.status !== 404 || request !== generation.current) throw e;
          return purchasePage(await api("/v1/student/purchases", { cache: "no-store" }), page);
        });
        if (request !== generation.current) return;
        if (!Array.isArray(row?.orders)) throw Error("Order tracking is unavailable.");
        setResult(row);
        setError("");
      } catch (e) {
        if (request === generation.current) {
          if(e instanceof ApiError && (e.status===401||e.status===403))setResult(undefined);
          setError(e instanceof Error ? e.message : "Orders could not load.");
        }
      } finally {
        if (request === generation.current) setRefreshing(false);
      }
    },
    [path],
  );
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => {
        generation.current++;
      };
    }, [refresh]),
  );
  useLiveRefresh(path, () => refresh(), 30_000);
  const orders=result?.orders??[];
  const isMixed=orders.some(o=>o.fulfilment_mode==="PICKUP")&&orders.some(o=>o.fulfilment_mode!=="PICKUP");
  const selected=isMixed?filter:"All";
  const visible=orders.filter(o=>selected==="All"||(selected==="Pickup")===(o.fulfilment_mode==="PICKUP"));
  return (
    <ToolPage
      title="Ongoing orders"
      refreshing={refreshing}
      onRefresh={() => void refresh(true)}
      action={
        <Pressable
          accessibilityLabel="Purchase history"
          accessibilityRole="button"
          onPress={() => router.push("/purchases")}
          style={{ width: 44, height: 44, justifyContent: "center", alignItems: "center" }}
        >
          <Ionicons name="time-outline" size={23} color={theme.text} />
        </Pressable>
      }
    >
      {!!error && (
        <View style={{ gap: 10 }}>
          <Text accessibilityRole="alert" style={{ fontFamily: theme.font.body, color: theme.error }}>
            {error}
          </Text>
          <ToolButton secondary disabled={refreshing} label="Try again" onPress={() => void refresh(true)} />
        </View>
      )}
      {!result && !error && <ScreenSkeleton variant="dashboard" />}
      {result && !error && !result.orders.length && (
        <ContentReveal style={{ alignItems: "center", paddingVertical: 44, gap: 14 }}>
          <LinearGradient colors={[theme.surfaceTint, theme.surface]} style={{borderRadius:31,width:84,height:84,justifyContent:"center",alignItems:"center",borderWidth:1,borderColor:theme.border}}>
            <Ionicons name="bag-check-outline" size={38} color={theme.accentText} />
          </LinearGradient>
          <Text style={{ fontFamily: theme.font.displayStrong, fontSize: 21, color: theme.text }}>
            {page === 1 ? "No ongoing orders" : "No more orders"}
          </Text>
          <Text
            style={{
              fontFamily: theme.font.body,
              fontSize: 14,
              color: theme.textMuted,
              textAlign: "center",
              lineHeight: 21,
            }}
          >
            {page === 1 ? "Your next pickup or delivery will appear here." : "Go back to see your earlier orders."}
          </Text>
          {page === 1 && <ToolButton label="Browse the marketplace" onPress={() => router.push("/store")} />}
          <ToolButton secondary label="View purchases" onPress={() => router.push("/purchases")} />
        </ContentReveal>
      )}
      {!!orders.length && (
        <ContentReveal style={styles.list}>
          {isMixed&&<View accessibilityRole="tablist" accessibilityLabel="Orders on this page" style={styles.filters}>
            {(["All","Delivery","Pickup"] as const).map(value=><Pressable key={value}
              accessibilityRole="tab" accessibilityState={{selected:value===selected}}
              style={[styles.filter,value===selected&&styles.activeFilter]} onPress={()=>setFilter(value)}>
              <Text style={[styles.meta,value===selected&&styles.activeText]}>{value}</Text>
            </Pressable>)}
          </View>}
          {visible.map(order=>{
            const pickup=order.fulfilment_mode==="PICKUP";
            const label=orderStatusLabel(order.status,pickup);
            const pending=order.status==="PENDING_PAYMENT";
            const handoff=order.status==="IN_DELIVERY"||(pickup&&order.status==="READY");
            const mode=pickup?"Pickup":order.fulfilment_mode==="VENDOR_DELIVERY"?"Vendor delivery":"Rider delivery";
            const stages=orderStages(order.status,pickup);
            const amount=naira.format(Number(order.total_kobo)/100);
            const color=pending?theme.warning:handoff?theme.success:theme.accentText;
            const mappable=pickup&&['PAID','ACCEPTED','READY'].includes(order.status)||order.fulfilment_mode==='RIDER'&&['READY','IN_DELIVERY'].includes(order.status);
            return <View key={order.id} style={styles.card}>
              <Pressable accessibilityRole="button"
              accessibilityLabel={order.vendor_name+", "+mode+", "+label+". View order "+order.id.slice(0,8)+", "+amount}
              onPress={()=>router.push({pathname:"/order-detail",params:{id:order.id}})}
              style={({pressed})=>[{gap:16},pressed&&{opacity:.76}]}>
              <View style={styles.store}>
                <View style={styles.icon}><Ionicons name={pickup?"storefront-outline":"bag-handle-outline"} size={21} color={theme.text}/></View>
                <View style={styles.copy}>
                  <Text style={styles.vendor} numberOfLines={2}>{order.vendor_name}</Text>
                  <Text style={styles.meta}>{mode} · #{order.id.slice(0,8).toUpperCase()}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textMuted}/>
              </View>
              <LinearGradient colors={[theme.surfaceTint,theme.surface]} start={{x:0,y:0}} end={{x:1,y:1}} style={styles.status}>
                <View style={styles.row}>
                  <Ionicons name={pending?"time-outline":handoff?(pickup?"storefront-outline":"bicycle-outline"):"cube-outline"} size={19} color={color}/>
                  <Text style={[styles.label,{color}]}>{label}</Text>
                </View>
                {pending?<Text style={styles.meta}>Open the order to review payment.</Text>:
                  <View style={styles.steps} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    {stages.map(stage=><View key={stage.label} style={styles.stage}>
                      <View style={[styles.step,{backgroundColor:stage.complete?color:theme.border}]}/>
                      <Text style={[styles.caption, stage.complete&&{color:theme.text}]}>{stage.label}</Text>
                    </View>)}
                  </View>}
                {handoff && <View style={styles.row}>
                  <Ionicons name="key-outline" size={16} color={theme.textMuted}/>
                  <Text style={styles.meta}>{pickup?"Open for your pickup code":"Open for your delivery code"}</Text>
                </View>}
              </LinearGradient>
              <View style={styles.footer}>
                <Text style={styles.meta}>{orderDate(order.created_at)}</Text>
                <Text style={styles.amount}>{amount}</Text>
              </View>
            </Pressable>
            {mappable&&<Pressable accessibilityRole="button" onPress={()=>router.push({pathname:'/delivery-route',params:{orderId:order.id}})}
              style={({pressed})=>({flexDirection:'row',alignItems:'center',justifyContent:'center',gap:9,minHeight:46,paddingHorizontal:12,backgroundColor:theme.surfaceTint,borderRadius:16,opacity:pressed?.75:1})}>
              <Ionicons name={pickup?'location-outline':'navigate-outline'} size={18} color={theme.brandPressed}/>
              <Text style={{color:theme.brandPressed,fontFamily:theme.font.semibold}}>{pickup?'Find pickup on map':'Track delivery'}</Text>
            </Pressable>}
            </View>;
          })}
        </ContentReveal>
      )}
      {page > 1 && <ToolButton secondary label="Previous orders" onPress={() => navigate(page - 1)} />}
      {result?.hasMore && <ToolButton secondary label="More orders" onPress={() => navigate(page + 1)} />}
    </ToolPage>
  );
}

const createStyles=(theme:Theme)=>StyleSheet.create({
  list:{gap:16},
  filters:{flexDirection:"row",padding:4,borderRadius:16,backgroundColor:theme.surfaceMuted},
  filter:{flex:1,minHeight:44,alignItems:"center",justifyContent:"center",paddingHorizontal:4,borderRadius:12},
  activeFilter:{backgroundColor:theme.surface},
  activeText:{fontFamily:theme.font.semibold,color:theme.text},
  card:{padding:16,gap:16,borderRadius:22,borderWidth:1,borderColor:theme.border,backgroundColor:theme.surface},
  store:{flexDirection:"row",alignItems:"center",gap:12},
  icon:{width:42,height:42,borderRadius:14,backgroundColor:theme.surfaceMuted,alignItems:"center",justifyContent:"center"},
  copy:{flex:1,minWidth:0,gap:4},
  vendor:{fontFamily:theme.font.displayStrong,fontSize:18,lineHeight:23,color:theme.text},
  meta:{fontFamily:theme.font.body,fontSize:12,lineHeight:18,color:theme.textMuted,flexShrink:1},
  status:{gap:12,paddingVertical:14,paddingHorizontal:12,borderRadius:14},
  stage:{flex:1,gap:7},
  caption:{color:theme.textMuted,fontSize:11,fontFamily:theme.font.medium},
  row:{flexDirection:"row",alignItems:"center",gap:8},
  label:{flex:1,fontFamily:theme.font.semibold,fontSize:15,lineHeight:21},
  steps:{flexDirection:"row",gap:5},
  step:{height:4,borderRadius:4},
  footer:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:8,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:theme.border,paddingTop:12},
  amount:{fontFamily:theme.font.semibold,fontSize:15,lineHeight:22,color:theme.text,flexShrink:1},
});
