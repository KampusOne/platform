import { useCallback, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Location from "expo-location";
import { api } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { ToolButton } from "@/src/components/toolkit";

type Assignment = {
  jobId: string;
  reservation: string;
  riderName: string;
  remainingMs: number;
};
export function ShareDeliveryPin({ orderId }: { orderId: string }) {
  const { theme: t } = useAppearance();
  const path = "/v1/agents/delivery-pins/orders/" + encodeURIComponent(orderId);
  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [confirm, setConfirm] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const session = useRef<AbortController | null>(null),
    pending = useRef(false),
    revision = useRef(0);
  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController();
      session.current = controller;
      pending.current = false;
      setBusy(false);
      setAssignment(null);
      setConfirm("");
      setError("");
      async function refresh() {
        if (pending.current || AppState.currentState !== "active") return;
        const request = ++revision.current;
        try {
          const { assignment: a } = await api<{
            assignment: Assignment | null;
          }>(path, {
            cache: "no-store",
            signal: controller.signal,
            timeoutMs: 10000,
          });
          if (controller.signal.aborted || revision.current !== request) return;
          setAssignment(a);
          setConfirm((old) => (a?.reservation === old ? old : ""));
          setError("");
        } catch {
          /* Keep the revoke action available if connectivity drops. */
        }
      }
      void refresh();
      const interval = setInterval(() => void refresh(), 20000);
      const listener = AppState.addEventListener("change", (state) => {
        if (state === "active") void refresh();
      });
      return () => {
        controller.abort();
        session.current = null;
        clearInterval(interval);
        listener.remove();
      };
    }, [path]),
  );
  if (!assignment) return null;
  const current = assignment;
  const active = current.remainingMs > 0;
  async function update(revoke: boolean) {
    const signal = session.current?.signal;
    if (!signal || signal.aborted || pending.current) return;
    if (!revoke && confirm !== current.reservation) return;
    pending.current = true;
    revision.current++;
    setBusy(true);
    setError("");
    let attempted = false;
    try {
      if (revoke) {
        const { reservation } = await api<{ reservation: string | null }>(
          path,
          { method: "DELETE", cache: "no-store", signal },
        );
        if (!signal.aborted)
          setAssignment(
            reservation &&
              reservation.split("/").slice(0, 2).join("/") ===
                current.reservation.split("/").slice(0, 2).join("/")
              ? { ...current, reservation, remainingMs: 0 }
              : null,
          );
      } else {
        let permission = await Location.getForegroundPermissionsAsync();
        if (signal.aborted) return;
        if (!permission.granted && permission.canAskAgain)
          permission = await Location.requestForegroundPermissionsAsync();
        if (!permission.granted)
          throw Error(
            "Location is off. You can use your saved address or allow location in Settings.",
          );
        if (signal.aborted) return;
        const point = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
        if (signal.aborted) return;
        if (
          AppState.currentState !== "active" ||
          point.coords.accuracy == null ||
          point.coords.accuracy > 75 ||
          Date.now() - point.timestamp > 60000
        )
          throw Error(
            "We need a fresh, more accurate position. Try again near a window or outdoors.",
          );
        attempted = true;
        const result = await api<{ remainingMs: number }>(path, {
          method: "PUT",
          cache: "no-store",
          signal,
          body: JSON.stringify({
            consent: true,
            jobId: current.jobId,
            reservation: current.reservation,
            latitude: point.coords.latitude,
            longitude: point.coords.longitude,
            accuracyMetres: point.coords.accuracy,
            capturedAt: new Date(point.timestamp).toISOString(),
          }),
        });
        if (!signal.aborted)
          setAssignment({ ...current, remainingMs: result.remainingMs });
      }
    } catch (e) {
      if (signal.aborted) return;
      // The server may have received a PUT even if the response was lost.
      if (attempted) setAssignment({ ...current, remainingMs: 600000 });
      setError(
        revoke
          ? "Couldn’t confirm removal. Try stopping again."
          : attempted
            ? "Couldn’t confirm sharing. You can stop sharing now."
            : e instanceof Error
              ? e.message
              : "Position unavailable.",
      );
    } finally {
      if (!signal.aborted) {
        pending.current = false;
        setBusy(false);
        setConfirm("");
      }
    }
  }
  return (
    <View
      style={{
        backgroundColor: t.surfaceTint,
        borderRadius: 18,
        padding: 14,
        gap: 8,
      }}
    >
      <Text
        style={{ color: t.text, fontFamily: t.font.semibold, fontSize: 15 }}
      >
        {active ? "Delivery pin" : "Help your rider find you"}
      </Text>
      <Text
        style={{ color: t.textMuted, fontFamily: t.font.body, lineHeight: 20 }}
      >
        {active
          ? "Only " +
            current.riderName +
            " can view this pin for up to 10 minutes. You can stop sharing at any time."
          : "Optional · Share one location with " +
            current.riderName +
            " for up to 10 minutes. Your address and fare stay the same."}
      </Text>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: t.error }}>
          {error}
        </Text>
      ) : null}
      {active ? (
        <ToolButton
          secondary
          label={busy ? "Removing…" : "Stop sharing"}
          disabled={busy}
          onPress={() => void update(true)}
        />
      ) : confirm === current.reservation ? (
        <>
          <ToolButton
            label={busy ? "Finding you…" : "Share my current position"}
            disabled={busy}
            onPress={() => void update(false)}
          />
          <ToolButton
            secondary
            label="Cancel"
            disabled={busy}
            onPress={() => setConfirm("")}
          />
        </>
      ) : (
        <ToolButton
          secondary
          label="Share a pin"
          disabled={busy}
          onPress={() => setConfirm(current.reservation)}
        />
      )}
    </View>
  );
}
