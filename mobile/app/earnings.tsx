import { openHostedPayment } from '@/src/lib/hosted-payment';
import * as Crypto from "expo-crypto";
import { useCallback, useRef, useState } from "react";
import { useFocusEffect, useLocalSearchParams, router } from "expo-router";
import { AppState, Pressable, Text, View } from "react-native";
import {
  ToolPage,
  ToolButton,
  ToolField,
  ToolRow,
} from "@/src/components/toolkit";
import { useToast } from "@/src/components/toast";
import { useAppearance } from "@/src/lib/appearance";
import { useCapabilities } from "@/src/components/agent-shortcuts";
import { api, ApiError } from "@/src/lib/api";
import { useAuth } from "@/src/auth/auth-context";
type Balance = {
  pending_kobo: number;
  available_kobo: number;
  reserved_kobo: number;
  withdrawn_kobo: number;
  commission_due_kobo?: number;
  unpaid_commissions?: number;
  rides_suspended?: boolean;
  cash_collected_kobo?: number;
};
type Earnings = {
  withdrawalsEnabled?: boolean;
  withdrawalUnavailableReason?: string | null;
  withdrawalMinimums?: { agent_type: string; minimum_withdrawal_kobo: number }[];
  commissionPaymentsEnabled?: boolean;
  riderCommissionCheckout?: {
    reference: string;
    amount_kobo: number;
    status: string;
  } | null;
  riderCommissionDebts?: {
    rider_profile_id: string;
    university_id: string;
    university_name: string;
    amount_kobo: number;
  }[];
  tutorials: Balance;
  store: Balance;
  deliveries: Balance;
  payoutRequests: {
    id: string;
    amount_kobo: number;
    status: string;
    requested_at: string;
    financial_version?: string | null;
    bank_net_kobo?: number;
    returned_to_wallet?: boolean;provider_failure_reason?:string;
  }[];
};
const money = (v: unknown) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(
    Number(v ?? 0) / 100,
  );
type PayoutQuote = {
  id: string;
  amountKobo: number;
  walletDebitKobo: number;
  bankNetKobo: number;
  payoutCommissionKobo: number;
  transferFeeAllowanceKobo: number;
  expectedTransferFeeKobo: number;
  expectedStatutoryDutyKobo: number;
  minimumWithdrawalKobo: number;
  feeBearer: "PLATFORM" | "PAYEE";
  bankName: string;
  accountLast4: string;
  expiresAt: string;
};
export default function EarningsScreen() {
  const { user } = useAuth();
  return <AccountEarnings key={user?.id ?? "anonymous"} />;
}
function AccountEarnings() {
  const {user}=useAuth();
  const { theme } = useAppearance();
  const toast = useToast();
  const caps = useCapabilities();
  const [data, setData] = useState<Earnings | null>(null);
  const {profileId} = useLocalSearchParams<{profileId?:string}>();
  const [selected, setSelected] = useState(profileId ?? "");
  type Destination = {id:string;account:{id:string;bank_name:string;account_last4:string;status:string}|null;selected_id?:string|null};
  const [destinations,setDestinations]=useState<Destination[]|null>(null);
  const [bankError,setBankError]=useState("");
  useFocusEffect(useCallback(()=>{
    const ctrl=new AbortController();
    setConfirm(false);setFee(null);setAcceptedFee(false);setBankError("");setDestinations(null);
    void api<{profiles:Destination[]}>("/v1/payout-setup",{cache:"no-store",signal:ctrl.signal})
      .then(r=>{if(!ctrl.signal.aborted)setDestinations(r.profiles)})
      .catch(e=>{if(!ctrl.signal.aborted)setBankError(e instanceof Error?e.message:"Could not load saved accounts.")});
    return ()=>ctrl.abort();
  },[]));
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [acceptedFee, setAcceptedFee] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [commissionReference, setCommissionReference] = useState("");
  const repaymentRequest = useRef({ profileId: "", id: "" });
  const [fee, setFee] = useState<(PayoutQuote & { requestId: string }) | null>(null);
  const profile =
    caps.profiles.find((p) => p.id === selected) ?? caps.profiles[0];
  const destination=destinations?.find(d=>d.id===profile?.id);
  const account=destination?.account;
  const canWithdraw=account?.status==="APPROVED" && !!destination?.selected_id && destination.selected_id===account.id;
  const balance =
    profile?.agent_type === "VENDOR"
      ? data?.store
      : profile?.agent_type === "TUTOR"
        ? data?.tutorials
        : data?.deliveries;
  const policy = data?.withdrawalMinimums?.find(m=>m.agent_type===profile?.agent_type);
  const minimumWithdrawalKobo = Math.max(150_000, Number(policy?.minimum_withdrawal_kobo ?? 0));
  const paused = data && (!data.withdrawalsEnabled || (Array.isArray(data.withdrawalMinimums) && !policy));
  const withdrawalReason = !paused ? "" : data?.withdrawalUnavailableReason ||
    "Withdrawals are paused for this profile. Your earnings are saved and you can still manage your bank account.";
  const load = useCallback(async () => {
    const next = await api<Earnings>("/v1/agents/earnings", {cache:"no-store"});
    setData(next);
    setLoadError("");
    if (next.riderCommissionCheckout?.reference)
      setCommissionReference(next.riderCommissionCheckout.reference);
  }, []);
  useFocusEffect(
    useCallback(() => {
      const refresh = () => void load().catch((e) => setLoadError(e.message));
      refresh();
      const listener = AppState.addEventListener("change", (state) => {
        if (state === "active") refresh();
      });
      return () => listener.remove();
    }, [load]),
  );
  async function payCommission(profileId = profile?.id) {
    if (!profileId) return;
    setBusy(true);
    try {
      if (repaymentRequest.current.profileId !== profileId)
        repaymentRequest.current = {
          profileId: profileId,
          id: Crypto.randomUUID(),
        };
      const checkout = await api<{
        status?: string;
        reference: string;
        authorizationUrl?: string;
      }>("/v1/agents/rider-commission-checkout", {
        method: "POST",
        body: JSON.stringify({
          agentProfileId: profileId,
          requestId: repaymentRequest.current.id,
        }),
      });
      setCommissionReference(checkout.reference);
      if (checkout.status === "PAID") {
        await load();
        repaymentRequest.current = { profileId: "", id: "" };
        toast("Commission payment confirmed", "success");
      } else if (checkout.status === "REQUIRES_REVIEW")
        toast(
          "Your payment was received and needs finance review. Check payment for its latest status.",
          "info",
        );
      else if (checkout.authorizationUrl) {
        if(!user)throw new Error('Sign in before checkout.');
        await openHostedPayment(user.id,{reference:checkout.reference,authorizationUrl:checkout.authorizationUrl});
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "CONFLICT")
        repaymentRequest.current = { profileId: "", id: "" };
      toast(
        e instanceof Error ? e.message : "Commission checkout could not open",
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  async function checkCommission() {
    setBusy(true);
    try {
      const result = await api<{ payment: { status: string } }>(
        `/v1/agents/rider-commission-checkout/${encodeURIComponent(commissionReference)}`,
      );
      await load();
      if (result.payment.status === "PAID") {
        repaymentRequest.current = { profileId: "", id: "" };
        setCommissionReference("");
        toast("Commission payment confirmed", "success");
      } else if (result.payment.status === "REQUIRES_REVIEW")
        toast(
          "Your payment was received and needs finance review before commission debt can be cleared.",
          "info",
        );
      else
        toast(
          "Your payment is still pending. You can check again later.",
          "info",
        );
    } catch (e) {
      toast(
        e instanceof Error ? e.message : "Payment could not be checked",
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  async function reviewWithdrawal() {
    if (!profile || !canWithdraw || busy || !data?.withdrawalsEnabled || paused) return;
    const amountKobo = Math.round(Number(amount) * 100);
    if (!Number.isSafeInteger(amountKobo) || amountKobo < minimumWithdrawalKobo || amountKobo > Number(balance?.available_kobo ?? 0)) return;
    setBusy(true);
    try {
      const r = await api<{
        quote: PayoutQuote;
      }>("/v1/agents/payout-quote", {
        method: "POST",
        body: JSON.stringify({
          agentProfileId: profile.id,
          amountKobo,
        }),
      });
      if(r.quote.amountKobo!==amountKobo || r.quote.accountLast4!==account?.account_last4 || r.quote.bankName!==account?.bank_name)
        throw Error("The withdrawal bank changed. Check your saved accounts before continuing.");
      setFee({ ...r.quote, requestId: Crypto.randomUUID() });
      setAcceptedFee(false);
      setConfirm(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Fee quote unavailable", "error");
    } finally {
      setBusy(false);
    }
  }
  async function withdraw() {
    if (!profile || !fee || !acceptedFee || busy || !canWithdraw || !data?.withdrawalsEnabled || paused) return;
    if (!(Date.parse(fee.expiresAt)>Date.now()) || fee.accountLast4!==account?.account_last4 ||
        fee.bankName!==account?.bank_name || Math.round(Number(amount) * 100)!==fee.amountKobo) {
      setConfirm(false);setFee(null);setAcceptedFee(false);
      toast("Review a fresh withdrawal quote before continuing.", "info");
      return;
    }
    setBusy(true);
    try {
      await api("/v1/agents/payouts", {
        method: "POST",
        body: JSON.stringify({
          agentProfileId: profile.id,
          quoteId: fee.id,
          requestId: fee.requestId,
          amountKobo: fee.amountKobo,
          expectedCommissionKobo: fee.payoutCommissionKobo,
          expectedBankNetKobo: fee.bankNetKobo,
        }),
      });
      setConfirm(false);
      setAmount("");
      setFee(null);
      setAcceptedFee(false);
      toast("Withdrawal requested. Track it in your history.", "success");
      await load().catch(() => setLoadError("Withdrawal received. Refresh your history to check its status."));
    } catch (e) {
      toast(
        e instanceof Error ? e.message : "Could not request payout",
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <ToolPage title="Earnings">
      {loadError ? (
        <View>
          <Text accessibilityRole="alert" style={{ color: theme.error }}>
            {loadError}
          </Text>
          <ToolButton
            secondary
            label="Try again"
            onPress={() => void load().catch((e) => setLoadError(e.message))}
          />
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        {caps.profiles.map((p) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: profile?.id === p.id }}
            key={p.id}
            disabled={busy}
            onPress={() => {
              setSelected(p.id);
              setConfirm(false);
              setFee(null);
            }}
            style={{
              padding: 12,
              borderRadius: 12,
              backgroundColor:
                profile?.id === p.id ? theme.sand : theme.surface,
            }}
          >
            <Text style={{ color: theme.text }}>
              {p.agent_type.toLowerCase()}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={{ padding:20,marginVertical:15,borderRadius:21,gap:4,backgroundColor:theme.surfaceTint }}>
        <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium }}>
          {profile?.agent_type === "RIDER" &&
          Number(balance?.available_kobo) < 0
            ? "Commission balance"
            : "Available earnings"}
        </Text>
        <Text
          style={{
            fontFamily: theme.font.displayStrong,
            color: theme.text,
            fontSize: 32,
            marginTop: 10,
          }}
        >
          {balance ? money(balance.available_kobo) : "—"}
        </Text>
      </View>
      <ToolRow
        title="Pending"
        detail={data ? money(balance?.pending_kobo) : "—"}
      />
      {profile?.agent_type === "RIDER" &&
      balance?.cash_collected_kobo !== undefined ? (
        <ToolRow
          title="Cash collected on rides"
          detail={money(balance.cash_collected_kobo)}
        />
      ) : null}
      {profile?.agent_type === "RIDER" &&
      Number(balance?.commission_due_kobo) > 0 ? (
        <View
          style={{
            paddingVertical: 20,
            borderTopWidth: 1,
            borderColor: theme.border,
          }}
        >
          <Text
            style={{
              fontFamily: theme.font.bold,
              color: theme.text,
              fontSize: 18,
            }}
          >
            Ride commission · {money(balance?.commission_due_kobo)}
          </Text>
          <Text style={{ color: theme.textMuted, marginVertical: 10 }}>
            {balance?.unpaid_commissions} unpaid ride commission
            {balance?.unpaid_commissions === 1 ? "" : "s"}.{" "}
            {balance?.rides_suspended
              ? "Pay your commission to accept another ride."
              : "New rides pause at four unpaid commissions."}{" "}
            Cash you collected is already with you. Available in-app earnings
            clear commission first.
          </Text>
          <ToolButton
            label={busy ? "Please wait…" : "Pay your commission"}
            disabled={busy || !data?.commissionPaymentsEnabled}
            onPress={() => void payCommission()}
          />
          {commissionReference ? (
            <ToolButton
              secondary
              label="Check payment"
              disabled={busy}
              onPress={() => void checkCommission()}
            />
          ) : null}
        </View>
      ) : null}
      {data?.riderCommissionDebts
        ?.filter((d) => d.rider_profile_id !== profile?.id)
        .map((debt) => (
          <View key={debt.rider_profile_id} style={{ paddingVertical: 16 }}>
            <Text style={{ color: theme.text }}>
              Ride commissions · {debt.university_name} ·{" "}
              {money(debt.amount_kobo)}
            </Text>
            <ToolButton
              label="Pay your commission"
              disabled={busy || !data.commissionPaymentsEnabled}
              onPress={() => void payCommission(debt.rider_profile_id)}
            />
          </View>
        ))}
      <ToolRow
        title="In withdrawal"
        detail={data ? money(balance?.reserved_kobo) : "—"}
      />
      <ToolRow
        title="Paid out"
        detail={data ? money(balance?.withdrawn_kobo) : "—"}
      />
      {!!profile && <Pressable accessibilityRole="button" disabled={busy} onPress={()=>router.push({pathname:"/bank-account",params:{profileId:profile.id}})}
        style={{marginTop:18,padding:17,borderRadius:18,borderWidth:1,borderColor:theme.border,backgroundColor:theme.surface,flexDirection:"row",alignItems:"center",gap:12}}>
        <View style={{flex:1,gap:4}}>
          <Text style={{color:theme.textMuted,fontSize:12,fontFamily:theme.font.medium}}>Withdrawal bank</Text>
          <Text style={{color:bankError?theme.error:theme.text,fontFamily:theme.font.semibold,fontSize:15}}>{bankError || (account ? account.bank_name+" · ••"+account.account_last4 : destinations?"Add a bank account":"Checking saved accounts…")}</Text>
          {account && !canWithdraw && <Text style={{color:theme.textMuted,fontSize:12}}>Choose a verified account to withdraw.</Text>}
        </View>
        <Text style={{color:theme.accentText,fontFamily:theme.font.semibold}}>{account?"Change":"Manage"}</Text>
      </Pressable>}
      <View style={{ marginTop: 24 }}>
        <ToolField
          label="Withdrawal amount (₦)"
          value={amount}
          editable={!busy}
          onChangeText={(v) => {
            if (!/^\d{0,8}(\.\d{0,2})?$/.test(v)) return;
            setAmount(v);
            setConfirm(false);
            setFee(null);
          }}
          keyboardType="decimal-pad"
        />
        <Text
          style={{ color: theme.textMuted, fontSize: 12, marginBottom: 12 }}
        >
          {data ? `Minimum withdrawal · ${minimumWithdrawalKobo == null ? 'Not set yet' : money(minimumWithdrawalKobo)}` : 'Minimum withdrawal · —'}
        </Text>
        {!!withdrawalReason && <Text accessibilityRole="alert" style={{color:theme.textMuted,fontSize:13,lineHeight:19,marginBottom:12}}>{withdrawalReason}</Text>}
        {confirm && !paused ? (
          <>
            <Text style={{ color: theme.text, marginVertical: 12 }}>
              Withdrawal · {money(fee?.walletDebitKobo)}
              {"\n"}Commission · {money(fee?.payoutCommissionKobo)}
              {Number(fee?.transferFeeAllowanceKobo)>0 ? `\nTransfer fee · ${money(fee?.transferFeeAllowanceKobo)}` : ""}
              {"\n"}Bank amount · {money(fee?.bankNetKobo)}
              {"\n"}{fee?.bankName} ·••{fee?.accountLast4}
            </Text>
            <Pressable accessibilityRole="checkbox" accessibilityState={{checked:acceptedFee}} onPress={()=>setAcceptedFee(v=>!v)} style={{paddingVertical:12}}><Text style={{color:theme.text}}>{acceptedFee?"☑":"☐"} I accept this deduction and bank amount.</Text></Pressable>
            <ToolButton
              label={`Confirm ${money(fee?.walletDebitKobo)} withdrawal`}
              disabled={busy || !acceptedFee}
              onPress={() => void withdraw()}
            />
            <ToolButton
              secondary
              label="Cancel"
              onPress={() => setConfirm(false)}
            />
          </>
        ) : (
          <ToolButton
            label="Request withdrawal"
            disabled={
              busy ||
              !profile ||
              !canWithdraw || !data?.withdrawalsEnabled || !!paused ||
              minimumWithdrawalKobo == null ||
              Number(amount) * 100 < Number(minimumWithdrawalKobo) ||
              !Number.isFinite(Number(amount)) ||
              Number(amount) * 100 > Number(balance?.available_kobo ?? 0)
            }
            onPress={() => void reviewWithdrawal()}
          />
        )}
      </View>
      {!!data?.payoutRequests.length && <Text style={{fontFamily:theme.font.displayStrong,fontSize:19,color:theme.text,marginTop:20}}>Withdrawal history</Text>}
      {data?.payoutRequests.map((p) => (
        <View key={p.id}>
          {p.provider_failure_reason?<Text style={{color:theme.error,marginVertical:8}}>{p.provider_failure_reason}</Text>:null}
          <ToolRow
            title={money(p.amount_kobo)}
            detail={
              (p.returned_to_wallet ? 'Returned to wallet' : p.status.replaceAll("_", " ")) +
              " · " +
              new Date(p.requested_at).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })
            }
          />
          {p.financial_version === "LEDGER_PAYOUT_V1" ? (
            <>
              <Text style={{ color: theme.textMuted }}>
                Quoted bank amount · {money(p.bank_net_kobo)}
              </Text>
              <ToolButton
                secondary
                label="Check withdrawal"
                disabled={busy}
                onPress={() => {
                  setBusy(true);
                  void api<{ payout: { status: string;returned_to_wallet?:boolean } }>(
                    `/v1/agents/payouts/${p.id}`,
                  )
                    .then(async (r) => {
                      await load();
                      toast(
                        r.payout.returned_to_wallet ? 'Your withdrawal was returned to your available wallet.' : `Withdrawal · ${r.payout.status.toLowerCase().replaceAll("_", " ")}`,
                        "info",
                      );
                    })
                    .catch((e) => toast(e.message, "error"))
                    .finally(() => setBusy(false));
                }}
              />
            </>
          ) : null}
        </View>
      ))}
    </ToolPage>
  );
}
