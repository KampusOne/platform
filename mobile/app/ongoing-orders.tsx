import { useCallback, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useAuth } from "@/src/auth/auth-context";
import { ContentReveal } from "@/src/components/content-reveal";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { ToolButton, ToolPage } from "@/src/components/toolkit";
import { api, ApiError } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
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
  const { theme } = useAppearance();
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
        if (request === generation.current)
          setError(e instanceof Error ? e.message : "Orders could not load.");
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
      {result && !result.orders.length && (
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
      {result && (
        <ContentReveal style={{ gap: 16 }}>
          {result.orders.map((order) => {
            const pickup = order.fulfilment_mode === "PICKUP";
            const label = orderStatusLabel(order.status, pickup);
            const pending = order.status === "PENDING_PAYMENT";
            const mode = pickup
              ? "Store pickup"
              : order.fulfilment_mode === "VENDOR_DELIVERY"
                ? "Vendor delivery"
                : "Rider delivery";
            const stages = orderStages(order.status, pickup);
            return (
              <Pressable
                key={order.id}
                accessibilityRole="button"
                accessibilityLabel={
                  order.vendor_name + ", " + mode + ", " + label + ". View order " + order.id.slice(0, 8)
                }
                onPress={() => router.push({ pathname: "/order-detail", params: { id: order.id } })}
                style={({ pressed }) => ({ opacity: pressed ? 0.72 : 1 })}
              >
                <LinearGradient
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0.95 }}
                  colors={[pending ? theme.surfaceMuted : theme.surfaceTint, theme.surface]}
                  style={{
                    padding: 18,
                    gap: 14,
                    borderColor: theme.border,
                    borderWidth: 1,
                    borderRadius: 18,
                  }}
                >
                  <View style={{ flexDirection: "row", gap: 9, alignItems: "center" }}>
                    <Ionicons
                      name={pending ? "time-outline" : pickup ? "storefront-outline" : "bicycle-outline"}
                      color={theme.accentText}
                      size={21}
                    />
                    <Text
                      style={{
                        flex: 1,
                        fontFamily: theme.font.semibold,
                        color: theme.accentText,
                        fontSize: 13,
                      }}
                    >
                      {label}
                    </Text>
                    <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                  </View>
                  <View
                    style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      gap: 8,
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <Text
                      numberOfLines={2}
                      style={{
                        flexShrink: 1,
                        fontFamily: theme.font.displayStrong,
                        fontSize: 20,
                        color: theme.text,
                      }}
                    >
                      {order.vendor_name}
                    </Text>
                    <Text style={{ fontFamily: theme.font.semibold, color: theme.text, fontSize: 15 }}>
                      {naira.format(Number(order.total_kobo) / 100)}
                    </Text>
                  </View>
                  {!pending && (
                    <View style={{ flexDirection: "row", gap: 5 }}>
                      {stages.map((stage) => (
                        <View
                          key={stage.label}
                          style={{
                            height: 5,
                            flex: 1,
                            borderRadius: 4,
                            backgroundColor: stage.complete ? theme.brand : theme.border,
                          }}
                        />
                      ))}
                    </View>
                  )}
                  <Text
                    style={{
                      fontFamily: theme.font.body,
                      color: theme.textMuted,
                      fontSize: 12,
                      lineHeight: 19,
                    }}
                  >
                    {mode} · #{order.id.slice(0, 8).toUpperCase()} · {orderDate(order.created_at)}
                  </Text>
                </LinearGradient>
              </Pressable>
            );
          })}
        </ContentReveal>
      )}
      {page > 1 && <ToolButton secondary label="Previous orders" onPress={() => navigate(page - 1)} />}
      {result?.hasMore && <ToolButton secondary label="More orders" onPress={() => navigate(page + 1)} />}
    </ToolPage>
  );
}
