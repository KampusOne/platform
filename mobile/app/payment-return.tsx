import {useCallback,useEffect,useRef,useState} from 'react';
import {AppState,BackHandler,Platform,Pressable,Text,View} from 'react-native';
import * as Network from 'expo-network';
import {Ionicons} from '@expo/vector-icons';
import {router,useFocusEffect,useLocalSearchParams} from 'expo-router';
import { CheckoutSteps, ReceiptCard, ReceiptRow, ReceiptSeal } from '@/src/components/payment-ui';
import { sharePaymentReceipt } from '@/src/lib/share-content';
import {useToast} from "@/src/components/toast";
import {ToolButton,ToolPage} from '@/src/components/toolkit';
import {InlineLoading,ScreenSkeleton} from '@/src/components/skeleton';
import {useAppearance} from '@/src/lib/appearance';
import {useAuth} from '@/src/auth/auth-context';
import {confirmMarketplaceCartPurchase} from '@/src/lib/marketplace-cart';
import {api,invalidateApiReads} from '@/src/lib/api';
import {dismissPayment} from '@/src/lib/hosted-payment';
import {confirmedPurchaseMaterial,paymentContinuation,validPaymentReference} from '@/src/lib/payment-flow';
import {getDeviceCacheRevision} from '@/src/lib/device-cache';

type Payment={provider_reference:string;status:string;resource_type:string;resource_id:string;material_id?:string;amount_kobo?:number;title?:string;completed_at?:string|null;order_status?:string|null};
const money=(value:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format(value/100);
export default function PaymentReturn() {
  const {reference:raw,trxref}=useLocalSearchParams<{reference?:string;trxref?:string}>();
  const reference=raw??trxref??'',{user,state}=useAuth();
  if (validPaymentReference(reference) && reference.startsWith('K1-W-') && state === 'authenticated') {
    return <WritingReportReturn />;
  }
  return <OwnedPaymentReturn key={(user?.id??state)+':'+reference} reference={reference}/>;
}
// A callback is not proof of access. Resume the editor and recheck the
// owner's permission for the current document on the server.
function WritingReportReturn() {
  useFocusEffect(useCallback(() => {
    router.dismissTo('/writing-review');
  }, []));
  return <ToolPage title="Writing report"><ScreenSkeleton variant="learning" /></ToolPage>;
}
function OwnedPaymentReturn({reference}:{reference:string}) {
  const {theme}=useAppearance(),{user,state,sessionRestoreError,retrySessionRestore}=useAuth();
  const [payment,setPayment]=useState<Payment|null>(null),[error,setError]=useState(''),[checking,setChecking]=useState(false),[exhausted,setExhausted]=useState(false),[online,setOnline]=useState(true),[cycle,setCycle]=useState(0);
  const continuing=useRef(false);
  const toast=useToast(),{closed}=useLocalSearchParams<{closed?:string}>();
  const exitOnce=useRef(false);
  useFocusEffect(useCallback(()=>{
    // The cached account can arrive before its secure session on a cold launch.
    // Do not start owned payment requests until that session is authenticated.
    if(state!=='authenticated'||!user||!validPaymentReference(reference)||reference.startsWith('K1-W-'))return;
    let alive=true,running=false,available=AppState.currentState==='active',connected=true,attempts=0,done=false;
    let timer:ReturnType<typeof setTimeout>|undefined,controller:AbortController|undefined;
    const revision=getDeviceCacheRevision();
    const clear=()=>{if(timer)clearTimeout(timer);timer=undefined;};
    const check=async()=>{
      if(!alive||running||!available||!connected||done||attempts>=24)return;
      running=true;attempts++;controller=new AbortController();setChecking(true);setError('');
      try {
        const result=await api<{payment:Payment}>('/v1/payments/status/'+encodeURIComponent(reference),{cache:'no-store',signal:controller.signal,timeoutMs:15000});
        if(!alive||controller.signal.aborted||revision!==getDeviceCacheRevision())return;
        if(!result.payment||result.payment.provider_reference!==reference)throw new Error('This receipt could not be read. Your saved payment reference is kept.');
        setPayment(result.payment);
        done=['SUCCEEDED','FAILED','CANCELLED','EXPIRED','REQUIRES_REVIEW'].includes(result.payment.status);
        if(!done && closed==="1" && !exitOnce.current){
          // One owned check on close. The durable server reconciler can still accept a delayed receipt.
          done=true; exitOnce.current=true;
          try {
            await dismissPayment(user.id,reference);
            if(alive && revision===getDeviceCacheRevision()){
              toast("Checkout closed. Check Purchases before paying again.","info");
              if(router.canGoBack()) router.back(); else router.replace("/(tabs)/purchases");
            }
          } catch { exitOnce.current=false;done=false; }
        }
        if(done)invalidateApiReads(['/v1/ai/status','/v1/ai/subscription','/v1/tutor-commerce','/v1/student/learning','/v1/student/purchases','/v1/student/orders','/v1/agents','/v1/admin']);
        if (result.payment.status === 'SUCCEEDED' && result.payment.resource_type === 'STORE_ORDER') {
          // A cart sync error must not trigger another payment verification or
          // make a verified receipt look like a failed charge.
          try {
            const order = await api<{items:{product_id:string;quantity:number}[]}>(
              '/v1/student/orders/'+result.payment.resource_id, {cache:'no-store',signal:controller.signal});
            if (alive && revision === getDeviceCacheRevision())
              await confirmMarketplaceCartPurchase(user.id, result.payment.resource_id, order.items);
          } catch {
            if (alive && !controller.signal.aborted && revision === getDeviceCacheRevision())
              setError('Your payment is confirmed. Refresh your cart before ordering again.');
          }
        }
      } catch(caught) {
        if(alive&&!controller.signal.aborted&&revision===getDeviceCacheRevision())setError(caught instanceof Error?caught.message:'Payment confirmation is unavailable. Your reference is kept.');
      } finally {
        running=false;
        if(alive){setChecking(false);if(attempts>=24)setExhausted(true);else if(!done&&available&&connected)timer=setTimeout(()=>void check(),3000);}
      }
    };
    const publish=()=>{clear();if(!available||!connected)controller?.abort();else void check();};
    const app=AppState.addEventListener('change',value=>{available=value==='active';publish();});
    const network=(value:Network.NetworkState)=>{if(!alive)return;connected=value.isConnected!==false&&value.isInternetReachable!==false;setOnline(connected);publish();};
    const net=Network.addNetworkStateListener(network);
    void Network.getNetworkStateAsync().then(network).catch(()=>undefined);
    setExhausted(false);void check();
    return()=>{alive=false;clear();controller?.abort();app.remove();net.remove();};
  },[reference,user,state,cycle,closed,toast]));
  const valid = validPaymentReference(reference);
  const authenticated = state === "authenticated" && !!user;
  const owned = authenticated && valid && payment?.provider_reference === reference;
  const success = owned && payment?.status === "SUCCEEDED";
  const review = owned && payment?.status === "REQUIRES_REVIEW";
  const cancelled = owned && payment?.status === "CANCELLED";
  const expired = owned && payment?.status === "EXPIRED";
  const failed = cancelled || expired || (owned && payment?.status === "FAILED");
  useEffect(()=>{
    if(!cancelled || !user || exitOnce.current) return;
    const revision=getDeviceCacheRevision();
    let active = true;
    void dismissPayment(user.id,reference).then(()=>{
      if(!active || revision!==getDeviceCacheRevision() || exitOnce.current) return;
      exitOnce.current=true;
      toast("Payment cancelled","info");
      if(router.canGoBack()) router.back(); else router.replace("/(tabs)/purchases");
    }).catch(()=>{if(active)setError("Open Purchases to check your receipt.");});
    return ()=>{active=false;};
  },[cancelled,user,reference,toast]);
  const leave=useCallback(async(destination: 'home'|'purchase'='home')=> {
    if(continuing.current||state==='loading')return;continuing.current=true;
    try {
      if(state==='authenticated'&&user) {
        const revision=getDeviceCacheRevision();
        // Older and newer Workers return a purchase identifier, not always a material ID.
        // Resolve via verified ownership and never accept a material from callback params.
        if(destination==='purchase' && success && payment?.resource_type==='TUTORIAL_PURCHASE' && !payment.material_id) {
          const result=await api<{purchases:{id:string;status:string;resource_id:string;can_access_resource:boolean}[]}>(
            "/v1/tutor-commerce/purchases?purchaseId="+encodeURIComponent(payment.resource_id),{cache:"no-store"});
          if(revision!==getDeviceCacheRevision())return;
          const material=confirmedPurchaseMaterial(payment.resource_id,result.purchases);
          await dismissPayment(user.id,reference);
          if(revision!==getDeviceCacheRevision())return;
          router.replace(material?{pathname:'/learning-viewer',params:{id:material}}:'/saved-learning');
          return;
        }
        await dismissPayment(user.id,reference);
        if(revision!==getDeviceCacheRevision())return;
        router.replace(destination==='purchase'?(success&&payment?paymentContinuation(payment):'/(tabs)/purchases'):'/(tabs)');
      } else router.replace('/');
    }
    catch(caught){setError(caught instanceof Error?caught.message:'Your receipt could not be kept. Try again.');}
    finally{continuing.current=false;}
  },[state,user,reference,success,payment]);
  useFocusEffect(useCallback(()=>{
    if(Platform.OS!=='android'||state!=='authenticated')return;
    const subscription=BackHandler.addEventListener('hardwareBackPress',()=>{void leave();return true;});
    return()=>subscription.remove();
  },[leave,state]));

  const paid = Number(payment?.amount_kobo);
  const hasAmount = Number.isSafeInteger(paid) && paid > 0;
  const shareable = authenticated && success && hasAmount;
  const date = new Date(payment?.completed_at ?? "");
  const title = payment?.title || (payment?.resource_type === "KIRA_SUBSCRIPTION" ? "Kira subscription"
    : payment?.resource_type === "RIDER_COMMISSION" ? "Rider commission" : "");
  const heading = !valid ? "Incomplete payment link" : state === "loading" ? "Restoring your session…"
    : !authenticated ? "Confirm your account" : success ? "Payment successful"
    : review ? "Payment under review" : cancelled ? "Payment cancelled" : expired ? "Checkout expired" : failed ? "Payment failed"
    : !online ? "You’re offline" : exhausted || error ? "Waiting for confirmation" : "Confirming your payment";
  const body = !valid ? "Open Purchases to check your saved order."
    : state === "loading" ? "We’ll check your receipt once your account is restored."
    : !authenticated ? "Sign in with the account you used for this payment."
    : success && payment?.resource_type === "TUTORIAL_PURCHASE" ? "Your payment is confirmed. Continue to your material or find it in your learning library."
    : success ? "Your payment is confirmed. Your receipt has been saved."
    : review ? "Your payment needs a review before fulfilment. Follow its status in Purchases."
    : failed ? "Open your saved purchase to review the payment before trying again."
    : !online ? "Confirmation resumes when you reconnect. Your payment reference is saved."
    : exhausted ? "This is taking longer than usual. Check again or follow the saved order in Purchases."
    : "We’re checking with the provider. You can leave this screen and return without paying again.";
  const action = payment?.resource_type === "TUTORIAL_PURCHASE" ? "Continue learning" : payment?.resource_type === "STORE_ORDER" ? "Track order"
    : payment?.resource_type === "KIRA_SUBSCRIPTION" ? "View subscription"
    : payment?.resource_type === "RIDER_COMMISSION" ? "View earnings" : "View purchase";
  const alert = { color: theme.error, fontFamily: theme.font.body, fontSize: 13, lineHeight: 20 };
  const verifying = authenticated && valid && !success && !review && !failed;
  const tone = success ? theme.success : failed || !valid ? theme.error : review ? theme.statusAttention : theme.accentText;

  async function share() {
    if (!shareable || !payment) return;
    try {
      await sharePaymentReceipt(payment);
    } catch {
      setError("Couldn’t open sharing. Your receipt is still saved.");
    }
  }

  return (
    <ToolPage title={success ? "Receipt" : "Payment status"} onBack={() => void leave()}>
      {valid && !success && <CheckoutSteps step={3} />}
      <ReceiptCard heading={<>
        {verifying && online && !error && !exhausted ? <InlineLoading size="large" color={theme.accentText} /> :
          <ReceiptSeal tone={tone} icon={success ? "checkmark" : !valid || failed ? "close"
            : !authenticated ? "lock-closed-outline" : !online ? "cloud-offline-outline" : "time-outline"} />}
        <Text accessibilityLiveRegion="polite" style={{
          fontFamily: theme.font.displayStrong, fontSize: 24, textAlign: "center", color: theme.text,
        }}>{heading}</Text>
        {success && hasAmount && <Text numberOfLines={1} adjustsFontSizeToFit style={{
          fontFamily: theme.font.displayStrong, fontSize: 36, color: theme.text, fontVariant: ["tabular-nums"],
        }}>{money(paid)}</Text>}
        <Text style={{ fontFamily: theme.font.body, color: theme.textMuted, fontSize: 13,
          lineHeight: 20, textAlign: "center", maxWidth: 340 }}>{body}</Text>
      </>}>
        {authenticated && valid ? <>
          {title ? <ReceiptRow label="For" value={title} /> : null}
          {success && Number.isFinite(date.getTime()) &&
            <ReceiptRow label="Paid on" value={date.toLocaleDateString("en-GB", {
              day: "numeric", month: "short", year: "numeric",
            })} />}
          <View style={{ gap: 6, paddingVertical: 8 }}>
            <Text style={{ fontFamily: theme.font.body, fontSize: 13, color: theme.textMuted }}>Payment reference</Text>
            <Text selectable style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 12, lineHeight: 19 }}>
              {reference}
            </Text>
          </View>
          {shareable && <Pressable accessibilityRole="button" accessibilityLabel="Share receipt"
            accessibilityHint="Only the payment amount and date are shared" onPress={() => void share()}
            style={({ pressed }) => ({ flexDirection: "row", gap: 8, justifyContent: "center", alignItems: "center",
              marginTop: 9, padding: 10, minHeight: 46, borderRadius: 14, backgroundColor: theme.surfaceMuted,
              opacity: pressed ? 0.7 : 1 })}>
            <Ionicons name="share-outline" size={18} color={theme.accentText} />
            <Text style={{ fontFamily: theme.font.semibold, color: theme.accentText, fontSize: 13 }}>Share receipt</Text>
          </Pressable>}
        </> : (
          <Text style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 13, textAlign: "center" }}>
            {valid ? "Receipt details stay private until you sign in." : "No payment has been confirmed by this link."}
          </Text>
        )}
      </ReceiptCard>
      <View style={{ marginTop: 18, gap: 4 }}>
        {state === "loading" && !!sessionRestoreError && <>
          <Text accessibilityRole="alert" style={alert}>{sessionRestoreError}</Text>
          <ToolButton label="Restore session again" onPress={() => void retrySessionRestore()} />
        </>}
        {state === "anonymous" && <ToolButton label="Sign in to confirm payment" onPress={() =>
          router.push({ pathname: "/(auth)/sign-in", params: valid ? { paymentReference: reference } : {} })} />}
        {!!error && <Text accessibilityRole="alert" style={alert}>{error}</Text>}
        {success ? <>
          <ToolButton label={action} onPress={() => void leave("purchase")} />
          <ToolButton secondary label="Continue to Home" onPress={() => void leave()} />
        </> : authenticated ? <>
          {valid && !failed && !review && (exhausted||!!error) && <ToolButton label="Check payment again"
            disabled={checking || !online} onPress={() => setCycle(value => value + 1)} />}
          <ToolButton secondary={valid} label="View my purchases" onPress={() => void leave("purchase")} />
        </> : null}
      </View>
    </ToolPage>
  );
}
