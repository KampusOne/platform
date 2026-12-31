import { useCallback, useState } from "react";
import { Text, View, Pressable } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { MediaImage } from "./media-image";
export type CreatorRole = "VENDOR" | "TUTOR" | "RIDER";
export type CreatorState = {
  name: string;
  phone?:string|null;
  statement?:string|null;
  id: string | null;
  status: string | null;
  application: string;
  note: string | null;
  verified: boolean;
  allowance: number;
  used: number;
  official: boolean;
  avatar: string | null;
};
export function creatorState(role: CreatorRole, signal: AbortSignal, prefill=false) {
  return api<{ state: CreatorState | null }>("/v1/agents/creator/" + role + (prefill?"?prefill=1":""), {
    cache: "no-store",
    signal,
  });
}
export function WorkspaceButton({ role }: { role: "VENDOR" | "TUTOR" }) {
  const { theme: t } = useAppearance();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={role === "VENDOR" ? "My shop" : "My teaching profile"}
      onPress={() => router.push({ pathname: "/agent", params: { role } })}
      style={({ pressed }) => ({
        marginLeft: role === "TUTOR" ? "auto" : 0,
        minWidth: 42,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Ionicons name="person-circle-outline" size={27} color={t.accentText} />
    </Pressable>
  );
}
export function WorkspaceAccess({ role }: { role: "VENDOR" | "TUTOR" }) {
  const { theme: t } = useAppearance();
  const [record, set] = useState<CreatorState | null>(null);
  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController();
      void creatorState(role, controller.signal)
        .then((r) => {
          if (!controller.signal.aborted) set(r.state);
        })
        .catch(() => {});
      return () => controller.abort();
    }, [role]),
  );
  if (!record || record.official) return null;
  const pending = ["SUBMITTED", "IN_REVIEW"].includes(record.application);
  const corrections = ["NEEDS_CORRECTION","REJECTED"].includes(record.application);
  const button = record.verified
    ? "View plans"
    : pending
      ? "View review status"
      : corrections?"Review and resubmit":"Verify identity";
  return (
    <View
      style={{
        gap: 10,
        marginBottom: 18,
        padding: 16,
        borderRadius: 18,
        backgroundColor: t.surface,
        borderWidth: 1,
        borderColor: t.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        {record.avatar ? (
          <MediaImage
            uri={record.avatar}
            style={{ width: 44, height: 44, borderRadius: 22 }}
          />
        ) : null}
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{ fontFamily: t.font.semibold, fontSize: 15, color: t.text }}
          >
            {record.used} of {record.allowance}{" "}
            {role === "VENDOR" ? "products" : "lessons & materials"}
          </Text>
          <Text
            style={{
              fontFamily: t.font.body,
              color: t.textMuted,
              fontSize: 13,
            }}
          >
            {record.verified
              ? "Last seven days"
              : pending
                ? "Identity under review"
                : corrections?"Your identity details need attention.":"Complete verification to publish more."}
          </Text>
        </View>
      </View>
      <View
        style={{
          height: 5,
          backgroundColor: t.surfaceTint,
          borderRadius: 3,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            height: 5,
            width: (Math.min(100, (100 * record.used) / record.allowance) +
              "%") as `${number}%`,
            backgroundColor: t.brand,
          }}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 40,
          gap: 6,
        }}
        onPress={() =>
          record.verified
            ? router.push("/ai-subscription")
            : router.push({
                pathname: "/agent-join",
                params: { role, verify: "1" },
              })
        }
      >
        <Text style={{ fontFamily: t.font.semibold, color: t.accentText }}>
          {button}
        </Text>
        <Ionicons size={16} color={t.accentText} name="arrow-forward" />
      </Pressable>
    </View>
  );
}
