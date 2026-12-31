import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { useAuth } from "@/src/auth/auth-context";
import { CheckoutHeader, CheckoutSteps, PaymentProblem, ReceiptSkeleton } from "@/src/components/payment-ui";
import { ownedWindow, finishWindow } from "@/src/lib/collection-window";
import { pendingPayment } from "@/src/lib/hosted-payment";
import { validPaymentReference } from "@/src/lib/payment-flow";
import { useAppearance } from "@/src/lib/appearance";
import { useOffline } from "@/src/lib/network-state";
import { normalizePaymentReturn } from "../../packages/contracts/src/payment-links";

export default function Checkout() {
  const { reference = "", collectionWindow = "" } = useLocalSearchParams<{
    reference?: string; collectionWindow?: string;
  }>();
  const { user, state } = useAuth();
  const { theme } = useAppearance();
  if (state === "loading") return <SafeAreaView style={{flex: 1, padding: 20, backgroundColor: theme.canvas}}>
    <ReceiptSkeleton />
  </SafeAreaView>;
  return <OwnedCheckout key={[user?.id, reference, collectionWindow].join(":")}
    owner={state === "authenticated" && user ? user.id : ""} reference={reference} collectionWindow={collectionWindow} />;
}

function OwnedCheckout({ owner, reference, collectionWindow }: {
  owner: string; reference: string; collectionWindow: string;
}) {
  const { theme } = useAppearance();
  const offline = useOffline();
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const view = useRef<WebView>(null);
  const leaving = useRef(false);
  const verify = useCallback((closed=false) => {
    if (leaving.current) return;
    leaving.current = true;
    if (collectionWindow) {
      finishWindow(collectionWindow);
      if (router.canGoBack()) router.back();
      else router.replace("/contribute");
      return;
    }
    // Closing a provider window only starts owned server verification.
    router.replace({ pathname: "/payment-return", params: { reference, ...(closed ? { closed:"1" } : {}) } });
  }, [reference, collectionWindow]);

  useEffect(() => {
    if (!owner) { verify(); return; }
    if (collectionWindow) {
      const href = ownedWindow(collectionWindow, owner);
      if (href) setUrl(href);
      else verify();
      return () => { finishWindow(collectionWindow); };
    }
    if (!validPaymentReference(reference)) { verify(); return; }
    let alive = true;
    void pendingPayment(owner).then(saved => {
      if (!alive || leaving.current) return;
      if (saved?.reference !== reference || !saved.authorizationUrl) { verify(); return; }
      const address = new URL(saved.authorizationUrl);
      if (address.protocol === "https:" && !address.username && !address.password)
        setUrl(saved.authorizationUrl);
      else verify();
    }).catch(() => {
      if (alive) setError("Your saved checkout could not load. Check your payment status.");
    });
    return () => { alive = false; };
  }, [owner, reference, collectionWindow, retry, verify]);

  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => { verify(true); return true; });
    return () => back.remove();
  }, [verify]);

  function navigate(next: string) {
    if (normalizePaymentReturn(next) || (collectionWindow && /^https:\/\/(?:www\.|links\.)?kampusone\.app\/s\/contribute\//.test(next))) {
      verify(new URL(next,"kampusone:///").searchParams.get("closed")==="1");
      return false;
    }
    try {
      const parsed = new URL(next);
      return (parsed.protocol === "https:" && !parsed.username && !parsed.password) || next === "about:blank";
    } catch { return false; }
  }

  const [host, setHost] = useState("");
  const problem = offline || !!error;
  function resume() {
    if (leaving.current || offline) return;
    setError("");
    setLoading(true);
    if (url) view.current?.reload();
    else if (!collectionWindow) setRetry(value => value + 1);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.canvas }} edges={["top", "bottom"]}>
      <CheckoutHeader onClose={()=>verify(true)} onPaid={()=>verify()} loading={!!url && loading && !problem}
        host={host || (url ? new URL(url).hostname : "")} />
      <View style={{ flex: 1, borderTopWidth: 1, borderColor: theme.border }}>
        {/* Keep a live payment session mounted through a network interruption. */}
        <View style={{ flex: 1 }} pointerEvents={problem ? "none" : "auto"}
          importantForAccessibility={problem ? "no-hide-descendants" : "auto"}
          accessibilityElementsHidden={problem}>
          {url ? <WebView
            ref={view} source={{ uri: url }} originWhitelist={["*"]}
            onOpenWindow={event => {
              const next = event.nativeEvent.targetUrl;
              if (navigate(next) && next !== "about:blank") setUrl(next);
            }}
            style={{ flex: 1 }}
            onShouldStartLoadWithRequest={request => navigate(request.url)}
            onNavigationStateChange={state => {
              if (navigate(state.url) && state.url !== "about:blank") setHost(new URL(state.url).hostname);
            }}
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onError={() => setError("Checkout could not load. Check your payment status before paying again.")}
            onHttpError={event => {
              if (event.nativeEvent.statusCode >= 400)
                setError("The provider could not load this page. Check your payment status before trying again.");
            }}
            javaScriptEnabled domStorageEnabled cacheEnabled={false} sharedCookiesEnabled={false}
            mixedContentMode="never" allowFileAccess={false} setSupportMultipleWindows={true}
          /> : <View style={{ padding: 20 }}><CheckoutSteps step={2} /><ReceiptSkeleton /></View>}
        </View>
        {problem && (
          <ScrollView style={[StyleSheet.absoluteFill, { backgroundColor: theme.canvas }]}
            contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 20 }}>
            <PaymentProblem title={offline ? "You’re offline" : "Checkout interrupted"}
              message={offline ? "Reconnect to continue. If you’ve paid, check the status before trying again." : error}
              onVerify={verify} {...(!offline ? { onRetry: resume } : {})} />
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}
