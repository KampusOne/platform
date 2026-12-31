import { useCallback, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/src/lib/api";
import { useAuth } from "@/src/auth/auth-context";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { dismissPayment, openHostedPayment } from "@/src/lib/hosted-payment";
import { validPaymentReference } from "@/src/lib/payment-flow";
import { Action, Hint, row, useCampus } from "./campus-ui";
import { ToolButton } from "./toolkit";

type ReportGrant = { claimRequired?:boolean;remaining?:number; access: boolean; price: number; available: boolean };
type ReportAccess = ReportGrant & { hash: string };
type Checkout = { reference: string; url: string };
type Props = {
  text: string;
  busy: boolean;
  run: (label: string, fn: () => Promise<void>) => void;
  save: () => Promise<void>;
};

async function statusFor(hash: string): Promise<ReportAccess> {
  const grant = await api<ReportGrant>("/v1/writing-review/report?hash=" + hash, {
    cache: "no-store", timeoutMs: 10000,
  });
  if (typeof grant?.access !== "boolean" || typeof grant.available !== "boolean" ||
      !Number.isInteger(grant.price) || grant.price <= 0) throw new Error("Could not check PDF access.");
  return { ...grant, hash };
}

export function WritingDownload({ text, busy, run, save }: Props) {
  const { user } = useAuth();
  const { card, label, sub, clay, copy } = useCampus();
  const [grant, setGrant] = useState<ReportAccess>();
  const [error, setError] = useState(false);
  const [reload, retry] = useState(0);
  const [awaiting, setAwaiting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const pending = useRef<(Checkout & { hash: string }) | null>(null);
  const digest = useCallback(() => digestStringAsync(CryptoDigestAlgorithm.SHA256, text.trim()), [text]);

  useFocusEffect(useCallback(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const revision = getDeviceCacheRevision();
    const current = () => active && revision === getDeviceCacheRevision();
    setGrant(undefined);
    setConfirm(false);
    setError(false);
    setAwaiting(false);
    async function verify(attempt = 0) {
      try {
        const hash = await digest();
        if (!current()) return;
        const next = await statusFor(hash);
        if (!current()) return;
        setGrant(next);
        if (pending.current?.hash !== hash || !user?.id) return;
        if (next.access) {
          void dismissPayment(user.id, pending.current.reference).catch(() => {});
          pending.current = null;
          setAwaiting(false);
        } else {
          setAwaiting(true);
          if (attempt < 4) timer = setTimeout(() => void verify(attempt + 1), 3500);
        }
      } catch { if (current()) setError(true); }
    }
    void verify();
    return () => { active = false; clearTimeout(timer); };
  }, [digest, user?.id, reload]));

  function proceed() {
    if (!grant || busy || !user?.id) return;
    if (!grant.access && !confirm && !awaiting) { setConfirm(true); return; }
    run(grant.access ? "Preparing PDF…" : "Checking access…", async () => {
      const revision = getDeviceCacheRevision();
      const hash = await digest();
      if (hash !== grant.hash || revision !== getDeviceCacheRevision()) throw new Error("The draft changed. Review it again.");
      // Always confirm ownership at download time. Neither the link nor the
      // presence of a receipt in local storage can unlock the report.
      const next = await statusFor(hash);
      if (revision !== getDeviceCacheRevision()) return;
      setGrant(next);
      if (next.access) {
        if(next.claimRequired){
          const result=await api<{granted:boolean}>("/v1/writing-review/report/claim",{method:"POST",body:JSON.stringify({hash})});
          if(revision!==getDeviceCacheRevision()||!result.granted)return;
          setGrant({...next,claimRequired:false});
        }
        await save();
        return;
      }
      if (grant.access || !next.available || next.price !== grant.price) {
        setConfirm(false);
        throw new Error("Access changed. Check the current price before continuing.");
      }
      const checkout = await api<Checkout>("/v1/writing-review/report", { method: "POST", body: JSON.stringify({ hash }) });
      if (revision !== getDeviceCacheRevision()) return;
      if (!validPaymentReference(checkout.reference) || !checkout.reference.startsWith("K1-W-")) {
        throw new Error("Checkout could not be verified. Check access before trying again.");
      }
      pending.current = { ...checkout, hash };
      setConfirm(false);
      setAwaiting(true);
      await openHostedPayment(user.id, { reference: checkout.reference, authorizationUrl: checkout.url }, { preserveScreen: true });
    });
  }
  return <View style={card}>
    <View style={row}>
      <Ionicons color={clay} size={22} name="document-text-outline" />
      <Text style={{ ...label, flex: 1 }}>KampusOne report</Text>
    </View>
    <Text style={sub}>Save this review with highlighted passages and suggested edits.</Text>
    {error ? <Hint retry={() => retry(n => n + 1)}>Couldn’t verify PDF access. Your review is still available here.</Hint>
      : !grant ? <ToolButton label="Save PDF" disabled onPress={proceed} />
      : grant.access ? <ToolButton label={grant.claimRequired?"Download report · "+grant.remaining+" left this month":"Download PDF report"} disabled={busy} onPress={proceed} />
      : !grant.available ? <Text style={sub}>PDF checkout is currently unavailable.</Text>
      : <>
        <Text style={copy}>₦{grant.price.toLocaleString("en-NG")} for this version. Included with Pro.</Text>
        <Text style={sub}>Keep the original draft. A revised version will need its own report.</Text>
        {awaiting ? <Hint retry={() => retry(n => n + 1)}>Waiting for payment confirmation. If you’ve paid, check again before resuming checkout.</Hint> : null}
        {confirm ? <Text style={copy}>This payment covers the PDF of the current review only.</Text> : null}
        <ToolButton label={awaiting ? "Resume checkout" : confirm ? "Continue to checkout · ₦" + grant.price : "Get PDF · ₦" + grant.price}
          disabled={busy} onPress={proceed} />
        {confirm ? <Action variant="link" text="Cancel" disabled={busy} onPress={() => setConfirm(false)} /> : null}
      </>}
  </View>;
}
