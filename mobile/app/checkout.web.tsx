import { useEffect, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";

import { useAuth } from "@/src/auth/auth-context";
import { CheckoutHeader, CheckoutSteps, PaymentProblem, ReceiptSkeleton } from "@/src/components/payment-ui";
import { useAppearance } from "@/src/lib/appearance";
import { pendingPayment } from "@/src/lib/hosted-payment";
import { useOffline } from "@/src/lib/network-state";
import { validPaymentReference } from "@/src/lib/payment-flow";

export default function CheckoutWeb() {
  const { reference = "" } = useLocalSearchParams<{ reference?: string }>();
  const { user, state } = useAuth();
  const owner = state === "authenticated" && user ? user.id : "";
  return <OwnedCheckout key={owner + ":" + reference} owner={owner} reference={reference} restoring={state === "loading"} />;
}

function OwnedCheckout({ owner, reference, restoring }: { owner: string; reference: string; restoring: boolean }) {
  const { theme } = useAppearance();
  const offline = useOffline();
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const verify = () => router.replace({ pathname: "/payment-return", params: { reference } });
  useEffect(() => {
    if (restoring) return;
    if (!owner || !validPaymentReference(reference)) {
      router.replace({ pathname: "/payment-return", params: { reference } });
      return;
    }
    let live = true;
    void pendingPayment(owner).then(saved => {
      if (!live) return;
      if (saved?.reference !== reference || !saved.authorizationUrl) {
        router.replace({ pathname: "/payment-return", params: { reference } });
        return;
      }
      const address = new URL(saved.authorizationUrl);
      if (address.protocol !== "https:" || address.username || address.password) {
        router.replace({ pathname: "/payment-return", params: { reference } });
        return;
      }
      setUrl(saved.authorizationUrl);
    }).catch(() => { if (live) setError("Your saved checkout could not load. Check your payment status."); });
    return () => { live = false; };
  }, [owner, reference, retry, restoring]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.canvas }}>
      <View style={{ width: "100%", alignSelf: "center", maxWidth: 680, flex: 1 }}>
        <CheckoutHeader onClose={()=>router.replace({pathname:"/payment-return",params:{reference,closed:"1"}})}
          onPaid={verify} loading={!!url && loading && !error && !offline}
          host={url ? new URL(url).hostname : ""} />
        <View style={{ flex: 1, overflow: "hidden", borderTopLeftRadius: 20, borderTopRightRadius: 20 }}>
          {url ? <iframe title="Secure payment" src={url} key={retry} allow="payment"
            style={{ flex: 1, width: "100%", height: "85vh", border: 0,
              visibility: offline || error ? "hidden" : "visible" }} referrerPolicy="no-referrer"
            onLoad={() => setLoading(false)}
            onError={() => setError("The provider could not load. Check your payment status before paying again.")} />
            : <View style={{ padding: 20 }}><CheckoutSteps step={2} /><ReceiptSkeleton /></View>}
          {(offline || !!error) && <ScrollView style={[StyleSheet.absoluteFill, { backgroundColor: theme.canvas }]}
            contentContainerStyle={{ flexGrow: 1, padding: 20, justifyContent: "center" }}>
            <PaymentProblem title={offline ? "You’re offline" : "Checkout interrupted"} onVerify={verify}
              message={offline ? "Reconnect to continue. If you’ve paid, check the status before trying again." : error}
              {...(!offline ? { onRetry: () => { setRetry(value => value + 1); setError(""); setLoading(true); } } : {})} />
          </ScrollView>}
        </View>
      </View>
    </View>
  );
}
