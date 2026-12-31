import { useCallback, useRef, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";

import { CheckoutSteps, PaymentProblem, ReceiptCard, ReceiptRow, ReceiptSkeleton } from "@/src/components/payment-ui";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { useOffline } from "@/src/lib/network-state";
import { ToolPage } from "@/src/components/toolkit";
import { useAuth } from "@/src/auth/auth-context";
import { openHostedPayment } from "@/src/lib/hosted-payment";
import { api, ApiError } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";

type Summary = {
  id: string;
  title: string;
  status: string;
  base_kobo: number;
  buyer_fee_kobo: number;
  delivery_fee_kobo: number;
  amount_kobo: number;
  cash_due_kobo?: number;
  discount_kobo?: number;
  total_kobo?: number;
  distance_metres?: number | null;
  campus_zone_estimate?: boolean;
  fee_snapshot?: {
    delivery?: {
      distanceMetres: number | null;
      distanceBasis: string;
    };
  };
};

const money = (value: number) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number(value || 0) / 100);

export default function PaymentReview() {
  const { id = "", type = "" } = useLocalSearchParams<{
    id: string;
    type: string;
  }>();
  const { user, state } = useAuth();
  if (state === "loading") return <ToolPage title="Checkout"><ReceiptSkeleton /></ToolPage>;
  if (state !== "authenticated" || !user) {
    return <ToolPage title="Checkout"><PaymentProblem title="Sign in required"
      message="Sign in and open your saved purchase to continue." /></ToolPage>;
  }
  // Never carry a summary or request key to a different account or item.
  return <Review key={[user.id, type, id].join(":")} id={id} type={type}
    owner={user.id} email={user.email} />;
}

function Review({ id, type, owner, email }: {
  id: string; type: string; owner: string; email?: string | null | undefined;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const [purchase, setPurchase] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkoutEnabled, setCheckoutEnabled] = useState(false);
  const offline = useOffline();
  const paymentRequest = useRef("");
  const saving = useRef(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const current = ++generation.current;
    setCheckoutEnabled(false);
    setError("");
    if (!id || !type) {
      setError("This checkout link is incomplete.");
      return;
    }
    setChecking(true);
    try {
      const result = await api<{ payment: Summary; checkoutEnabled: boolean }>(
        `/v1/payments/summary?resourceType=${encodeURIComponent(type)}&resourceId=${encodeURIComponent(id)}`,
        { cache: "no-store" },
      );
      if (generation.current !== current) return;
      const item = result.payment;
      if (item?.id !== id || typeof item.status !== "string" ||
        ![item.amount_kobo, item.base_kobo, item.delivery_fee_kobo, item.buyer_fee_kobo,
          item.cash_due_kobo ?? 0, item.discount_kobo ?? 0].every(n =>
          n != null && String(n).trim() !== "" && Number.isSafeInteger(Number(n)) && Number(n) >= 0)) {
        throw Error("We couldn’t confirm the total. Refresh your order before paying.");
      }
      setPurchase(item);
      setCheckoutEnabled(result.checkoutEnabled === true);
    } catch (caught) {
      if (generation.current !== current) return;
      setError(caught instanceof Error ? caught.message : "This purchase could not be loaded.");
    } finally {
      if (generation.current === current) setChecking(false);
    }
  }, [id, type]);

  useFocusEffect(useCallback(() => {
    void load();
    return () => { generation.current++; };
  }, [load]));

  const waiting = purchase?.status === "PENDING_PAYMENT";
  const payable = waiting && Number(purchase?.amount_kobo) > 0;
  const canPay = payable && checkoutEnabled && !busy && !checking && !offline;

  async function pay() {
    if (!purchase || !canPay || saving.current) return;
    saving.current = true;
    const current = generation.current;
    const revision = getDeviceCacheRevision();
    const active = () => current === generation.current && revision === getDeviceCacheRevision();
    setBusy(true);
    setError("");
    if (!paymentRequest.current) paymentRequest.current = `review-${purchase.id}-${Date.now()}`;
    try {
      const result = await api<{ authorizationUrl: string; reference: string }>(
        "/v1/payments/initialize",
        {
          method: "POST",
          body: JSON.stringify({
            resourceType: type,
            resourceId: id,
            idempotencyKey: paymentRequest.current,
          }),
        },
      );
      if (active()) await openHostedPayment(owner, result);
    } catch (caught) {
      if (!active()) return;
      if (caught instanceof ApiError && typeof caught.details?.reference === "string") {
        router.replace({ pathname: "/payment-return", params: { reference: caught.details.reference } });
        return;
      }
      setError(caught instanceof Error ? caught.message : "Secure checkout could not open.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const deliveryDistance = purchase?.fee_snapshot?.delivery?.distanceMetres ?? purchase?.distance_metres;
  const store = type === "STORE_ORDER";
  const unavailable = payable && !checkoutEnabled && !checking;
  const footer = payable && purchase ? (
    <View style={styles.footer}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !canPay, busy: busy || checking }}
        disabled={!canPay}
        onPress={() => void pay()}
        style={({ pressed }) => [styles.pay, !canPay && styles.inactive, pressed && styles.pressed]}
      >
        <Ionicons name="lock-closed-outline" size={18} color={canPay ? "#fff" : theme.textMuted} />
        <Text style={[styles.payLabel, !canPay && styles.inactiveLabel]}>
          {busy ? "Opening checkout…" : checking ? "Checking total…" : offline ? "Reconnect to pay" :
            unavailable ? "Checkout unavailable" : `Pay ${money(purchase.amount_kobo)}`}
        </Text>
        {canPay && <Ionicons name="arrow-forward" size={18} color="#fff" />}
      </Pressable>
      <Text style={styles.note}>You’ll confirm payment with the provider.</Text>
    </View>
  ) : null;

  return (
    <ToolPage title="Checkout" footer={footer}>
      {(!purchase || waiting) && <CheckoutSteps step={1} />}
      {!purchase ? error ? (
        <PaymentProblem title="Checkout unavailable" message={error} onRetry={() => void load()} />
      ) : <ReceiptSkeleton /> : (
        <>
          <ReceiptCard heading={<>
            <View style={styles.merchant}>
              <Ionicons name={store ? "storefront-outline" : "school-outline"} size={18} color={theme.accentText} />
              <Text style={styles.title}>{purchase.title}</Text>
            </View>
            <Text style={styles.label}>{payable ? "Due now" : "Order amount"}</Text>
            <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>
              {money(purchase.amount_kobo)}
            </Text>
            {!waiting && <Text style={styles.status}>{purchase.status.replaceAll("_", " ").toLowerCase()}</Text>}
          </>}>
            <ReceiptRow label={store ? "Items" : "Tutorial"} value={money(purchase.base_kobo)} />
            {Number(purchase.discount_kobo) > 0 &&
              <ReceiptRow label="Savings" value={"−" + money(Number(purchase.discount_kobo))} saving />}
            {store && <ReceiptRow label="Delivery" value={Number(purchase.delivery_fee_kobo) > 0
              ? money(purchase.delivery_fee_kobo) : "Free"} />}
            {!store && Number(purchase.buyer_fee_kobo) > 0 &&
              <ReceiptRow label="Service fee" value={money(purchase.buyer_fee_kobo)} />}
            {Number(deliveryDistance) > 0 && (
              <View style={styles.distance}>
                <Ionicons name="navigate-outline" size={15} color={theme.textMuted} />
                <Text style={styles.label}>
                  {(Number(deliveryDistance) / 1000).toFixed(2)} km estimate
                  {purchase.campus_zone_estimate ? " · campus zone" : ""}
                </Text>
              </View>
            )}
            {Number(purchase.cash_due_kobo) > 0 &&
              <ReceiptRow label="Cash due at delivery" value={money(Number(purchase.cash_due_kobo))} />}
            <View style={styles.rule} />
            <ReceiptRow emphasis label={payable ? "Pay online" : "Online amount"} value={money(purchase.amount_kobo)} />
          </ReceiptCard>

          {payable && Number(purchase.cash_due_kobo) > 0 && (
            <View style={styles.notice}>
              <Ionicons name="cash-outline" size={21} color={theme.statusAttention} />
              <Text style={styles.noticeText}>
                Keep {money(Number(purchase.cash_due_kobo))} in cash for the rider. This part is separate from your online payment.
              </Text>
            </View>
          )}
          <View style={styles.account}>
            <Ionicons name="mail-outline" size={21} color={theme.textMuted} />
            <View style={styles.accountCopy}>
              <Text style={styles.label}>Receipt account</Text>
              <Text numberOfLines={1} ellipsizeMode="middle" style={styles.accountName}>{email || "Your KampusOne account"}</Text>
            </View>
          </View>
          {(error || offline || unavailable) && (
            <View accessibilityRole="alert" style={styles.notice}>
              <Ionicons name="alert-circle-outline" size={21} color={theme.error} />
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.noticeText}>
                  {offline ? "You’re offline. Reconnect to check your saved order." : error ||
                    "Secure checkout is unavailable for this order right now. Your order is saved."}
                </Text>
                {!offline && !checking && !busy && (
                  <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.retry}>
                    <Text style={styles.link}>Check payment availability again</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
        </>
      )}
      <Pressable accessibilityRole="button" onPress={() => router.push("/(tabs)/purchases")}
        style={({ pressed }) => [styles.purchases, pressed && styles.pressed]}>
        <Ionicons name="receipt-outline" size={18} color={theme.accentText} />
        <Text style={styles.link}>View my purchases</Text>
        <Ionicons name="chevron-forward" size={16} color={theme.accentText} />
      </Pressable>
    </ToolPage>
  );
}

const createStyles = (t: Theme) => StyleSheet.create({
  merchant: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", marginBottom: 7 },
  title: { flexShrink: 1, fontFamily: t.font.display, fontSize: 18, textAlign: "center", color: t.text },
  label: { color: t.textMuted, fontFamily: t.font.medium, fontSize: 12, flexShrink: 1 },
  amount: { fontFamily: t.font.displayStrong, fontVariant: ["tabular-nums"], fontSize: 40, color: t.text, textAlign: "center" },
  status: { color: t.accentText, fontSize: 14, fontFamily: t.font.bold, textTransform: "capitalize" },
  distance: { flexDirection: "row", gap: 6, marginBottom: 5, alignItems: "center" },
  rule: { height: 1, backgroundColor: t.border, marginVertical: 10 },
  account: { alignItems: "center", flexDirection: "row", gap: 13, paddingHorizontal: 10, paddingVertical: 18 },
  accountCopy: { flex: 1, minWidth: 0, gap: 3 },
  accountName: { color: t.text, fontFamily: t.font.semibold, fontSize: 14 },
  notice: { backgroundColor: t.surfaceMuted, borderRadius: 15, padding: 14, gap: 12, flexDirection: "row", marginTop: 12 },
  noticeText: { color: t.text, fontFamily: t.font.body, fontSize: 13, lineHeight: 20, flexShrink: 1 },
  retry: { minHeight: 44, justifyContent: "center" },
  purchases: { minHeight: 50, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6, marginTop: 4 },
  link: { color: t.accentText, fontFamily: t.font.semibold, fontSize: 13, flexShrink: 1 },
  footer: { gap: 9, paddingBottom: 2 },
  pay: { backgroundColor: t.deepBrand, minHeight: 55, borderRadius: 17, alignItems: "center",
    justifyContent: "center", paddingHorizontal: 16, paddingVertical: 12, gap: 10, flexDirection: "row" },
  payLabel: { fontFamily: t.font.bold, fontSize: 16, color: "#fff", textAlign: "center", flexShrink: 1 },
  inactive: { backgroundColor: t.surfaceMuted },
  inactiveLabel: { color: t.textMuted },
  note: { fontFamily: t.font.body, fontSize: 11, color: t.textMuted, textAlign: "center" },
  pressed: { opacity: 0.8 },
});
