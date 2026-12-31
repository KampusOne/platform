import { useCallback, useMemo, useRef, useState } from "react";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { AppState, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@/src/auth/auth-context";
import {
  CampusMapSurface,
  type MapCoordinate,
  type MapPayload,
} from "@/src/components/campus-map-surface";
import { api, ApiError } from "@/src/lib/api";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { useAppearance } from "@/src/lib/appearance";
type Pin = {
  latitude: number;
  longitude: number;
  accuracyMetres: number;
  capturedAt: string;
  remainingMs: number;
};
type Target = { address: string | null; pin: Pin | null };

export default function CustomerPin() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>(),
    { user } = useAuth();
  if (!user || typeof jobId !== "string") return null;
  return (
    <RiderView key={cacheScopeForUser(user) + ":" + jobId} jobId={jobId} />
  );
}

function RiderView({ jobId }: { jobId: string }) {
  const { theme: t } = useAppearance(),
    insets = useSafeAreaInsets();
  const [pin, setPin] = useState<Pin | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [error, setError] = useState(""),
    [loaded, setLoaded] = useState(false);
  const refresh = useRef<() => void>(() => {});
  useFocusEffect(
    useCallback(() => {
      let controller: AbortController | null = null,
        expiry: ReturnType<typeof setTimeout> | undefined;
      function reset() {
        controller?.abort();
        controller = null;
        clearTimeout(expiry);
        setPin(null);
        setAddress(null);
        setError("");
        setLoaded(false);
      }
      async function read() {
        if (AppState.currentState !== "active" || controller) return;
        const start = Date.now();
        controller = new AbortController();
        const signal = controller.signal;
        try {
          const result = await api<Target>(
            "/v1/agents/delivery-pins/jobs/" + encodeURIComponent(jobId),
            { cache: "no-store", timeoutMs: 10000, signal },
          );
          if (signal.aborted) return;
          clearTimeout(expiry);
          setAddress(result.address);
          setError("");
          const fix = result.pin;
          const ttl =
            Math.min(600000, fix?.remainingMs ?? 0) -
            Math.max(0, Date.now() - start);
          if (
            fix &&
            ttl > 0 &&
            Number.isFinite(fix.latitude) &&
            Number.isFinite(fix.longitude) &&
            Number.isFinite(Date.parse(fix.capturedAt))
          ) {
            setPin((old) => (old?.capturedAt === fix.capturedAt ? old : fix));
            expiry = setTimeout(() => setPin(null), ttl);
          } else setPin(null);
        } catch (e) {
          if (signal.aborted) return;
          clearTimeout(expiry);
          setPin(null);
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
            setAddress(null);
            setError("This delivery is no longer available.");
          } else
            setError(
              "Couldn’t refresh the pin. Use the saved address on this delivery.",
            );
        } finally {
          if (!signal.aborted) {
            controller = null;
            setLoaded(true);
          }
        }
      }
      refresh.current = () => void read();
      void read();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void read();
        else reset();
      });
      const interval = setInterval(() => void read(), 12000);
      return () => {
        refresh.current = () => {};
        clearInterval(interval);
        subscription.remove();
        reset();
      };
    }, [jobId]),
  );
  const payload = useMemo<MapPayload | null>(() => {
    if (!pin) return null;
    const point: MapCoordinate = [pin.longitude, pin.latitude];
    return {
      campusId: "customer-dropoff",
      centre: point,
      initialZoom: 17,
      places: [],
      features: { type: "FeatureCollection", features: [] },
      selectedId: null,
      location: null,
      destination: point,
      route: null,
      layer: "osm",
      focus: { coordinate: point, nonce: Date.parse(pin.capturedAt), zoom: 17 },
      satellite: null,
    };
  }, [pin]);
  const mapError = useCallback(() => {
    setPin(null);
    setError("Map unavailable. Use the saved address.");
  }, []);
  const title = { color: t.text, fontFamily: t.font.semibold, fontSize: 17 };
  const detail = {
    color: t.textMuted,
    fontFamily: t.font.body,
    lineHeight: 21,
  };
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: t.surface,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
      }}
    >
      <View
        style={{
          padding: 14,
          gap: 10,
          alignItems: "center",
          flexDirection: "row",
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to deliveries"
          onPress={() => router.back()}
          style={{ padding: 8 }}
        >
          <Ionicons name="arrow-back" size={23} color={t.accentText} />
        </Pressable>
        <Text style={{ ...title, flex: 1 }}>Customer location</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh customer pin"
          onPress={() => refresh.current()}
          style={{ padding: 8 }}
        >
          <Ionicons name="refresh" size={23} color={t.accentText} />
        </Pressable>
      </View>
      <View
        style={{ flex: 1, overflow: "hidden", backgroundColor: t.surfaceTint }}
      >
        {payload ? (
          <CampusMapSurface
            payload={payload}
            onPick={() => {}}
            onError={mapError}
          />
        ) : (
          <View
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              gap: 14,
              padding: 32,
            }}
          >
            <Ionicons name="location-outline" size={34} color={t.accentText} />
            <Text style={{ ...detail, textAlign: "center" }}>
              {error ||
                (!loaded
                  ? "Checking for a shared pin…"
                  : "No active pin. Use the customer’s saved address.")}
            </Text>
          </View>
        )}
      </View>
      <View style={{ gap: 8, padding: 20 }}>
        {pin ? (
          <>
            <Text style={title}>
              Shared at{" "}
              {new Date(pin.capturedAt).toLocaleTimeString("en-NG", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </Text>
            <Text style={detail}>
              One-time position · Accurate to about{" "}
              {Math.ceil(pin.accuracyMetres)} m
            </Text>
          </>
        ) : null}
        {address ? (
          <>
            <Text style={title}>Saved address</Text>
            <Text style={detail}>{address}</Text>
          </>
        ) : null}
      </View>
    </View>
  );
}
