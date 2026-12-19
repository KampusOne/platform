import { useCallback, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { purchasePage } from "@/src/lib/open-orders";
import { api, ApiError } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { useLiveRefresh } from "@/src/lib/live-updates";
import { cacheScopeForUser } from "@/src/lib/request-policy";

const path = "/v1/student/orders?summary=1";
export function OngoingOrdersButton() {
  const { user } = useAuth();
  const { theme } = useAppearance();
  const scope = user ? cacheScopeForUser(user) : null;
  const [badge, setBadge] = useState<{ scope: string; count: number }>();
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!scope) return;
    const request = ++generation.current;
    try {
      const { count } = await api<{ count: number }>(path, { cache: "no-store", timeoutMs: 8_000 }).catch(async e => {
        if (!(e instanceof ApiError) || e.status !== 404 || request !== generation.current) throw e;
        return purchasePage(await api("/v1/student/purchases", {cache: "no-store"}));
      });
      if (request === generation.current && Number.isSafeInteger(count)) setBadge({ scope, count });
    } catch {
      /* Keep the shortcut available so the order screen can offer retry. */
    }
  }, [scope]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => {
        generation.current++;
      };
    }, [refresh]),
  );
  useLiveRefresh(path, refresh, 90_000);
  const count = badge?.scope === scope ? badge.count : 0;
  return (
    <Pressable
      accessibilityLabel={
        count ? "Track " + count + " ongoing " + (count === 1 ? "order" : "orders") : "Ongoing orders"
      }
      accessibilityRole="button"
      onPress={() => router.push("/ongoing-orders")}
      style={({ pressed }) => ({
        width: 44,
        height: 46,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <Ionicons name="bag-handle-outline" size={23} color={count ? theme.accentText : theme.text} />
      {count > 0 && (
        <View
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            minWidth: 18,
            minHeight: 18,
            borderRadius: 11,
            backgroundColor: theme.deepBrand,
            justifyContent: "center",
            alignItems: "center",
            paddingHorizontal: 4,
          }}
        >
          <Text style={{ color: "#fff", fontFamily: theme.font.bold, fontSize: 10 }}>
            {count > 99 ? "99+" : count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
