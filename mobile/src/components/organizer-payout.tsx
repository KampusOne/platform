import { useCallback, useState } from "react";
import { Text, View, Pressable } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import { Ionicons } from "@expo/vector-icons";
import { api, ApiError } from "@/src/lib/api";
import { useAuth } from "@/src/auth/auth-context";
import {
  campus,
  useCampus,
  row,
  Action,
  Field,
  Hint,
  useAction,
} from "./campus-ui";

type Withdrawal = {
  id: string;
  status: string;
  amount_kobo: number;
  bank_net_kobo: number;
  requested_at: string;
  returned: boolean;
};
type Balance = { availableKobo: number; history: Withdrawal[] };
type Workspace = {
  id: string;
  display_name: string;
  selected_id: string | null;
  account: null | {
    id: string;
    bank_name: string;
    account_last4: string;
    status: string;
  };
};
type Quote = {
  id: string;
  amountKobo: number;
  bankNetKobo: number;
  accountLast4: string;
  bankName: string;
  expiresAt: string;
  requestId: string;
};
const money = (kobo: number) =>
  "₦" +
  (kobo / 100).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const kobo = (v: string) =>
  /^\d{1,8}(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : 0;
const selectedBank = (w?: Workspace) =>
  w?.account &&
  w.selected_id === w.account.id &&
  w.account.status === "APPROVED"
    ? w.account
    : null;

export function OrganizerPayout({ collection, legacy }: { collection: string; legacy?: React.ReactNode }) {
  const [useLegacy, showLegacy] = useState(false);
  const { user } = useAuth();
  const { card, label, sub, clay, title, t } = useCampus();
  const { busy, run, status } = useAction();
  const [expanded, toggle] = useState(false);
  const [paused, pause] = useState("");
  const [problem, failed] = useState("");
  const [balance, receive] = useState<Balance>();
  const [profiles, set] = useState<Workspace[]>([]);
  const [selected, select] = useState("");
  const [amount, edit] = useState("");
  const [quote, review] = useState<Quote>();
  const [notice, show] = useState("");
  const [revision, reload] = useState(0);
  const base = "collections/" + collection;
  useFocusEffect(
    useCallback(() => {
      if (!expanded) return;
      let current = true;
      review(undefined);
      failed("");
      receive(undefined);
      void Promise.all([
        api<Balance>("/v1/campus/" + base + "/withdrawals", {cache:"no-store"}).catch(async (e) => {
          // Compatibility with .66. Probe only reads. Never retry a transfer against another API.
          if (legacy && e instanceof ApiError && e.status === 404) {
            const previous = await api<{week?:unknown}>("/v1/campus/" + base + "/balance",{cache:"no-store"}).catch(()=>null);
            if (current && Array.isArray(previous?.week)) showLegacy(true);
          }
          throw e;
        }),
        api<{ profiles: Workspace[] }>("/v1/payout-setup", {
          cache: "no-store",
        }),
        api<{withdrawalsEnabled?:boolean; withdrawalUnavailableReason?:string|null}>("/v1/agents/earnings", {cache:"no-store"}).catch(()=>null),
      ])
        .then(([b, r, earnings]) => {
          if (!current) return;
          receive(b);
          pause(earnings?.withdrawalsEnabled===false ? earnings.withdrawalUnavailableReason || "Withdrawals are paused. You can still manage your bank details." : "");
          set(r.profiles);
          select(
            (old) =>
              r.profiles.find((p) => p.id === old)?.id ??
              r.profiles.find((p) => selectedBank(p))?.id ??
              r.profiles[0]?.id ??
              "",
          );
        })
        .catch((e) => {
          if (current)
            failed(
              e instanceof Error ? e.message : "Couldn’t get your balance.",
            );
        });
      return () => {
        current = false;
      };
    }, [base, revision, expanded, user?.id]),
  );
  const profile = profiles.find((p) => p.id === selected);
  const bank = selectedBank(profile);
  async function preview() {
    if (!bank || !balance) return;
    const amountKobo = kobo(amount);
    if (!amountKobo || amountKobo > balance.availableKobo)
      throw Error("Choose an amount within your available balance.");
    const response = await campus<{ quote: Quote }>(
      base + "/withdrawal-quote",
      { amountKobo, agentProfileId: selected },
    );
    if (
      response.quote.bankName !== bank.bank_name ||
      response.quote.accountLast4 !== bank.account_last4 ||
      response.quote.amountKobo !== amountKobo
    )
      throw Error(
        "Your payout details changed. Refresh to review the correct bank.",
      );
    review({ ...response.quote, requestId: randomUUID() });
  }
  async function withdraw() {
    if (!quote || !bank) return;
    if (!(Date.parse(quote.expiresAt) > Date.now()) || quote.accountLast4!==bank.account_last4 ||
        quote.bankName!==bank.bank_name || quote.amountKobo!==kobo(amount)) {
      review(undefined);
      throw Error("The fee quote expired. Review a new quote.");
    }
    await api("/v1/agents/payouts", {
      method: "POST",
      timeoutMs: 45000,
      body: JSON.stringify({
        collectionId: collection,
        agentProfileId: selected,
        quoteId: quote.id,
        requestId: quote.requestId,
        amountKobo: quote.amountKobo,
        expectedCommissionKobo: 0,
        expectedBankNetKobo: quote.bankNetKobo,
      }),
    });
    show("Request received. Check your withdrawal history below.");
    edit("");
    review(undefined);
    reload((n) => n + 1);
  }
  if(useLegacy && legacy) return <>{legacy}</>;
  return (
    <View style={{ ...card, gap: 14 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        disabled={busy}
        onPress={() => toggle((v) => !v)}
        style={{ ...row, minHeight: 44, gap: 10 }}
      >
        <Ionicons name="wallet-outline" size={21} color={clay} />
        <Text style={{ ...label, flex: 1 }}>
          Withdraw & manage payout account
        </Text>
        <Ionicons
          name={expanded ? "chevron-up" : "chevron-down"}
          size={18}
          color={clay}
        />
      </Pressable>
      {expanded && (
        <>
          {problem ? (
            <>
              <Hint>{problem}</Hint>
              <Action
                text="Refresh"
                variant="link"
                onPress={() => reload((n) => n + 1)}
              />
            </>
          ) : !balance ? (
            <Text style={sub}>Checking verified receipts…</Text>
          ) : (
            <>
              <View style={{ ...row, justifyContent: "space-between" }}>
                <View>
                  <Text style={sub}>Available proceeds</Text>
                  <Text style={{ ...title, fontSize: 26 }}>
                    {money(balance.availableKobo)}
                  </Text>
                </View>
                <Action
                  icon="refresh"
                  variant="link"
                  hint="Refresh balance"
                  disabled={busy}
                  onPress={() => reload((n) => n + 1)}
                />
              </View>
              {!!notice && <Hint>{notice}</Hint>}
              {!!paused && <Hint>{paused}</Hint>}
              {!profile ? (
                <>
                  <Hint>
                    Verify your shop or teaching profile to link a bank account.
                  </Hint>
                  <Action
                    text="Open seller profile"
                    onPress={() =>
                      router.push({
                        pathname: "/agent",
                        params: { role: "VENDOR" },
                      })
                    }
                  />
                  <Action
                    text="Open tutor profile"
                    variant="link"
                    onPress={() =>
                      router.push({
                        pathname: "/agent",
                        params: { role: "TUTOR" },
                      })
                    }
                  />
                </>
              ) : (
                <>
                  {!quote &&
                    profiles.map((w) => (
                      <Pressable
                        key={w.id}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected === w.id }}
                        disabled={busy}
                        onPress={() => {review(undefined);select(w.id);}}
                        style={{ ...row, gap: 10, minHeight: 46 }}
                      >
                        <Ionicons
                          name={
                            selected === w.id
                              ? "radio-button-on"
                              : "radio-button-off"
                          }
                          size={20}
                          color={clay}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={label}>{w.display_name}</Text>
                          <Text style={sub}>
                            {selectedBank(w)
                              ? w.account!.bank_name +
                                " •••• " +
                                w.account!.account_last4
                              : "Choose a verified payout bank"}
                          </Text>
                        </View>
                      </Pressable>
                    ))}
                  {!quote && (
                    <Action
                      text={
                        bank ? "Manage payout account" : "Set up payout account"
                      }
                      variant="soft"
                      disabled={busy}
                      onPress={() =>
                        router.push({
                          pathname: "/bank-account",
                          params: { profileId: selected },
                        })
                      }
                    />
                  )}
                  {bank && !paused &&
                    balance.availableKobo > 0 &&
                    (!quote ? (
                      <>
                        <Field
                          title="Withdraw (₦)"
                          placeholder="0.00"
                          keyboardType="decimal-pad"
                          editable={!busy}
                          value={amount}
                          onChangeText={(a) => {
                            if (/^\d{0,8}(\.\d{0,2})?$/.test(a)) edit(a);
                          }}
                        />
                        <Text style={sub}>
                          No withdrawal minimum. The amount must cover bank
                          fees. The buyer’s service charge is separate.
                        </Text>
                        <View
                          style={{
                            ...row,
                            flexWrap: "wrap",
                            justifyContent: "space-between",
                          }}
                        >
                          <Action
                            variant="link"
                            text="Use balance"
                            disabled={busy}
                            onPress={() =>
                              edit((balance.availableKobo / 100).toFixed(2))
                            }
                          />
                          <Action
                            text="Review transfer"
                            disabled={busy || !kobo(amount)}
                            onPress={() => void run(preview)}
                          />
                        </View>
                      </>
                    ) : (
                      <>
                        <Text style={label}>
                          {quote.bankName} •••• {quote.accountLast4}
                        </Text>
                        <Text style={sub}>
                          Withdrawal {money(quote.amountKobo)}
                        </Text>
                        <Text style={sub}>
                          Transfer fee allowance{" "}
                          {money(quote.amountKobo - quote.bankNetKobo)}
                        </Text>
                        <Text style={label}>
                          You receive {money(quote.bankNetKobo)}
                        </Text>
                        <Text style={sub}>
                          If the bank transfer fails, released funds return to
                          your {profile.display_name} wallet.
                        </Text>
                        <Action
                          text="Confirm withdrawal"
                          disabled={busy}
                          onPress={() => void run(withdraw)}
                        />
                        <Action
                          text="Cancel"
                          variant="link"
                          disabled={busy}
                          onPress={() => review(undefined)}
                        />
                      </>
                    ))}
                </>
              )}
              {status}
              {balance.history.length > 0 && (
                <Text style={{ ...label, marginTop: 6 }}>
                  Recent withdrawals
                </Text>
              )}
              {balance.history.map((item) => (
                <View
                  key={item.id}
                  style={{
                    borderTopWidth: 1,
                    borderTopColor: t.border,
                    paddingTop: 10,
                    gap: 4,
                  }}
                >
                  <Text style={label}>
                    {money(Number(item.amount_kobo))} ·{" "}
                    {item.returned
                      ? "Returned to wallet"
                      : item.status.toLowerCase().replaceAll("_", " ")}
                  </Text>
                  <Text style={sub}>
                    {new Date(item.requested_at).toLocaleDateString("en-GB")}
                  </Text>
                </View>
              ))}
            </>
          )}
        </>
      )}
    </View>
  );
}
