import { useLiveRefresh } from "@/src/lib/live-updates";
import { useCallback, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { View } from "react-native";
import { ToolRow } from "./toolkit";
import { api } from "@/src/lib/api";
export type Capabilities = {
  profiles: {
    id: string;
    agent_type: "VENDOR" | "TUTOR" | "RIDER";
    display_name: string;
    status?:string;
    suspension_ends_at?:string|null;
    suspension_reason?:string|null;
  }[];
  communities: { id: string; name: string }[];
};
function normalizeCapabilities(value: unknown): Capabilities {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const profiles = Array.isArray(raw.profiles)
    ? raw.profiles.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const item = entry as Record<string, unknown>;
        if (typeof item.id !== "string" || !["VENDOR","TUTOR","RIDER"].includes(String(item.agent_type))) return [];
        return [{
          id: item.id,
          agent_type: item.agent_type as "VENDOR"|"TUTOR"|"RIDER",
          display_name: typeof item.display_name === "string" ? item.display_name : "Workspace",
          status:typeof item.status==='string'?item.status:'ACTIVE',
          suspension_ends_at:typeof item.suspension_ends_at==='string'?item.suspension_ends_at:null,
          suspension_reason:typeof item.suspension_reason==='string'?item.suspension_reason:null,
        }];
      })
    : [];
  const communities = Array.isArray(raw.communities)
    ? raw.communities.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const item = entry as Record<string, unknown>;
        if (typeof item.id !== "string") return [];
        return [{ id: item.id, name: typeof item.name === "string" ? item.name : "Community" }];
      })
    : [];
  return { profiles, communities };
}
export function useCapabilities() {
  const [ready,setReady] = useState(false);
  const [error,setError] = useState("");
  const [data, setData] = useState<Capabilities>({
    profiles: [],
    communities: [],
  });
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void api<Capabilities>("/v1/account/capabilities")
        .then((r) => {
          if (active) {setData(normalizeCapabilities(r));setReady(true);setError("");}
        })
        .catch((caught:unknown) => {
          if (active) {setReady(true);setError(caught instanceof Error ? caught.message : "Your workspaces could not load.");}
        });
      return () => {
        active = false;
      };
    }, []),
  );
  useLiveRefresh('/v1/account/capabilities',()=>api<Capabilities>('/v1/account/capabilities',{cache:'reload'}).then(r=>{setData(normalizeCapabilities(r));setReady(true);setError('');}),30_000);
  return {...data,ready,error};
}

const dashboards = [
  { role: "VENDOR", title: "Seller dashboard", detail: "Products, orders & earnings", icon: "storefront-outline" },
  { role: "TUTOR", title: "Tutor dashboard", detail: "Materials, tutorials & bookings", icon: "easel-outline" },
  { role: "RIDER", title: "Rider dashboard", detail: "Delivery jobs & earnings", icon: "bicycle-outline" },
] as const;

// A workspace is addressed by role. Multiple profiles of the same type share one shortcut.
export function dashboardLinks(profiles: Capabilities["profiles"]) {
  return dashboards.flatMap((entry) => {
    const profile = profiles.find((p) => p.agent_type === entry.role && (p.status === "ACTIVE" || p.status === "PAUSED"));
    return profile || entry.role !== "RIDER" ? [{
      ...entry,
      detail: !profile ? entry.role === "VENDOR" ? "Set up your shop" : "Start teaching" : profile.status === "PAUSED" ? "Paused · View details" : entry.detail,
      href: { pathname: "/agent", params: { role: entry.role } } as const,
    }] : [];
  });
}

export function useDashboardLinks() {
  const { profiles, communities } = useCapabilities();
  return { hasActiveProfile: profiles.some(p=>p.status==="ACTIVE"||p.status==="PAUSED"), dashboards: dashboardLinks(profiles), courseRep: communities.length > 0 };
}

export function CourseRepShortcut({ onPress }: { onPress?: () => void }) {
  return (
    <View style={{ marginVertical: 16 }}>
      <ToolRow
        title="Course rep dashboard"
        icon="people-outline"
        onPress={onPress ?? (() => router.push("/communities"))}
      />
    </View>
  );
}
