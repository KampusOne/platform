import { useCallback, useState } from "react";
import { Text, View, Pressable } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { api, ApiError } from "@/src/lib/api";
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
type Application = {
  university_id: string;
  agent_type: CreatorRole;
  display_name: string;
  status: string;
  review_note: string | null;
};
export async function creatorState(role: CreatorRole, signal: AbortSignal, prefill=false, campus?:string | null) {
  try {
    return await api<{ state: CreatorState | null; legacy?: boolean }>("/v1/agents/creator/" + role + (prefill?"?prefill=1":""), {
      cache: "no-store",
      signal,
    });
  } catch (e) {
    // During a staged Worker rollout, older campuses can still read the signed-in
    // student's own applications. Never infer an entitlement from an application.
    if (!prefill || !campus || !(e instanceof ApiError) || e.status !== 404 || signal.aborted) throw e;
    const result = await api<{ applications: Application[] }>("/v1/applications", { cache:"no-store", signal });
    const record = result.applications.find(a => a.agent_type === role && a.university_id === campus);
    return {
      legacy: true,
      state: record ? {
        name: record.display_name, application: record.status, id:null, status:null,
        note: record.review_note, verified:false, official:false, allowance:0, used:0, avatar:null,
      } as CreatorState : null,
    };
  }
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
  if (!record || record.official || !(record.allowance > 0)) return null;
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
              ? record.used >= record.allowance ? "Weekly limit reached. Upgrade or wait for a slot to reopen." : "Last seven days"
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
