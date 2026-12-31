import { OrganiserBalance } from "@/src/components/organiser-balance";
import { OrganizerPayout } from "@/src/components/organizer-payout";
import { useEffect, useState, useRef } from "react";
import { AppState, Platform, View, Text, Pressable, ScrollView, Alert } from "react-native";
import { openCollectionWindow } from "@/src/lib/collection-window";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, router } from "expo-router";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { randomUUID } from "expo-crypto";
import { useAuth } from "@/src/auth/auth-context";
import { shareContent } from "@/src/lib/share-content";
import { sharedLink, validSharedId, approvedSharedUrl } from "@/src/lib/shared-links";
import { secureSnapshots } from "@/src/lib/secure-snapshots.native-adapter";
import { ToolPage } from "@/src/components/toolkit";
import { ActivityDatePicker } from "@/src/components/activity-date-picker";
import { Action, Hint, Field, Tabs, row, useAction, useCampus, campus } from "@/src/components/campus-ui";
import { receiptTable, excel, csv, type Question, type Receipt } from "@/src/lib/contribution-file";
type Draft = { title: string; price: string; fields: Question[]; requestId: string };
type Form = {
  id: string;
  title: string;
  price: number;
  service_fee_kobo?: number;
  total_kobo?: number;
  fields: Question[];
  owner: string;
  event_id?: string;
  paid_at?: string;
  answers?: string[];
  organizer: string;
  closed: boolean;
  receipt_no?: number;
  reference?: string;
  paid?: number;
  checkout_url?: string;
  has_checkout?: boolean;
};
type Check = { status: string; reference?: string };
type Page = "list" | "editor" | "review" | "form";
const money = (n: number) => "₦" + n.toLocaleString("en-US", {
  minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
  maximumFractionDigits: 2,
});
const question = (label: string): Question => ({ label, type: "text", options: [] });
const initial = (): Draft => ({
  title: "",
  price: "",
  fields: [question("Full name"), question("Matric number")],
  requestId: randomUUID(),
});
export default function Contribute() {
  const { id } = useLocalSearchParams<{ id?: string }>(),
    { user } = useAuth();
  return <Collection key={user?.id + "." + user?.universityId + "." + id} link={id || ""} />;
}
function Collection({ link }: { link: string }) {
  const { user } = useAuth(),
    { card, label, sub, t, clay, ink, pale, line, title, copy, d } = useCampus(),
    { busy, status, run, fail } = useAction();
  const storage = "payment-draft.contribute." + user?.id + "." + user?.universityId;
  const [page, setPage] = useState<Page>(link ? "form" : "list"),
    [draft, setDraft] = useState<Draft>(initial),
    [saved, keep] = useState(false),
    [view, chooseView] = useState(0),
    [opening, openLink] = useState(false),
    [pasted, paste] = useState(""),
    [more, hasMore] = useState(false),
    [items, fill] = useState<Form[]>([]),
    [form, setForm] = useState<Form>(),
    [enabled, allow] = useState(false);
  const [answers, answer] = useState<string[]>([]),
    [payments, receipts] = useState<Receipt[]>([]),
    [notice, show] = useState(""),
    [count, limit] = useState(40);
  const attached = useRef(true);
  const mine = form && form.owner === user?.id;
  const go = (p: Page) => {
    fail("");
    show("");
    setPage(p);
  };
  const exit = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)"));
  const visit = (id: string) => router.push({ pathname: "/contribute", params: { id } });
  const fields = page === "review" ? draft.fields : form?.fields || [];
  const amount = page === "review" ? Number(draft.price) : form?.price || 0;
  // New tickets and contributions include the service charge on top.
  // Use the server's saved quote on retries, including old fee-free sessions.
  const feeKobo = page === "review" ? amount * 5 : form?.service_fee_kobo ?? 0;
  const totalKobo = page === "review" ? amount * 105 : form?.total_kobo ?? amount * 100;
  const quoteValid = Number.isSafeInteger(totalKobo) && totalKobo === amount * 100 + feeKobo &&
    (feeKobo === amount * 5 || (!form?.event_id && feeKobo === amount) || (feeKobo === 0 && (!!form?.event_id || !!form?.reference)));
  const canPay = enabled && quoteValid;
  const table = receiptTable(fields, payments);
  async function history(tab: number, offset=0) {
    const r = await campus<{ forms: Form[]; more: boolean }>(
      "collections?view=" + (tab ? "payments" : "created") + "&offset=" + offset
    );
    if (!attached.current) return;
    chooseView(tab);
    fill(old=>offset ? [...new Map([...old, ...r.forms].map(f=>[f.id,f])).values()] : r.forms);
    hasMore(!!r.more);
  }
  async function load() {
    if (!link) return history(view);
    if (!validSharedId(link)) throw Error("This collection link is invalid.");
    const r = await campus<{ form: Form; enabled: boolean }>("collections/" + link);
    if (!attached.current) return;
    setForm(r.form);
    allow(r.enabled);
    if (r.form.owner === user?.id) {
      const all: Receipt[] = [];
      let last = 0;
      while (attached.current) {
        const page = await campus<{ rows: Receipt[] }>("collections/" + link + "/receipts?after=" + last);
        all.push(...page.rows);
        if (page.rows.length < 150) break;
        const end = page.rows[page.rows.length - 1]!.receipt_no;
        if (end <= last) throw Error("Couldn’t load all receipts. Refresh to try again.");
        last = end;
      }
      if (attached.current) receipts(all);
    }
  }
  useEffect(() => {
    attached.current = true;
    if (!link)
      void secureSnapshots
        .read<Draft | null>(storage, { requireIntegrity: true })
        .then((r) => {
          if (attached.current && r?.data && Array.isArray(r.data.fields)) {
            setDraft(r.data);
            keep(true);
          }
        })
        .catch(() => fail("Couldn’t read this device’s draft."));
    void run(load);
    return () => {
      attached.current = false;
    };
  }, [link]);
  const checked = useRef("");
  const [check, setCheck] = useState<Check>();
  const session = check?.reference === form?.reference ? check?.status : undefined;
  const hasCheckout = form?.has_checkout ?? !!form?.checkout_url;
  async function verifyPayment() {
    const ref = form?.reference;
    if (!ref) return;
    checked.current = ref;
    const result = await campus<Check>("collections/" + link + "/verify", {});
    if (!attached.current) return;
    setCheck({ ...result, reference: result.reference ?? ref });
    if (result.status === "paid" || (result.reference && result.reference !== ref)) await load();
  }
  useEffect(() => {
    if (!link || !form?.reference || (!hasCheckout && !form.closed) || form.receipt_no || mine) return;
    const ref = form.reference;
    const verify = () => void run(verifyPayment);
    const listener = AppState.addEventListener("change", state => {
      if (state === "active") verify();
    });
    // The app could be starting cold after an external payment.
    if (!busy && AppState.currentState==="active" && checked.current !== ref) verify();
    return () => listener.remove();
  }, [form?.reference, hasCheckout, form?.closed, form?.receipt_no, link, busy, mine]);
  function change(part: Partial<Draft>) {
    setDraft({ ...draft, ...part, requestId: randomUUID() });
    keep(false);
  }
  function update(i: number, part: Partial<Question>) {
    change({ fields: draft.fields.map((q, j) => (i === j ? { ...q, ...part } : q)) });
  }
  async function save() {
    await secureSnapshots.write(storage, draft, 30 * 86400000);
    if ((await secureSnapshots.read<Draft>(storage))?.data?.requestId !== draft.requestId)
      throw Error("Draft wasn’t saved. Keep this page open and try again.");
    keep(true);
    show("Saved privately on this device.");
  }
  function preview() {
    const normalized = draft.fields.map((q) => ({
      ...q,
      label: q.label.trim(),
      options: q.options.map((v) => v.trim()).filter(Boolean),
    }));
    if (draft.title.trim().length < 3 || Number(draft.price) < 100 || Number(draft.price) > 500000)
      return fail("Add a title and a whole naira amount between ₦100 and ₦500,000.");
    if (
      !normalized.length ||
      normalized.some((q) => !q.label) ||
      new Set(normalized.map((q) => q.label.toLowerCase())).size !== normalized.length
    )
      return fail("Give each field a different name.");
    if (
      normalized.some(
        (q) =>
          q.type === "choice" &&
          (q.options.length < 2 ||
            q.options.length > 30 ||
            q.options.some((v) => v.length > 60) ||
            new Set(q.options).size !== q.options.length),
      )
    )
      return fail("Use 2 to 30 different choices per question.");
    setDraft({ ...draft, fields: normalized });
    answer([]);
    go("review");
  }
  async function publish() {
    // Publishing uses the same request ID if the response is lost, even
    // when this device cannot write a local recovery copy.
    await save().catch(() => keep(false));
    const result = await campus<{ id: string }>("collections", { ...draft, price: Number(draft.price) });
    if (!validSharedId(result.id)) throw Error("Couldn’t create your link.");
    await secureSnapshots.write(storage, null, 1000).catch(() => undefined);
    keep(false);
    setDraft(initial());
    go("list");
    visit(result.id);
    void history(0).catch(() => {});
  }
  async function openCheckout(url: string) {
    const address = new URL(url);
    if (
      !["https://checkout.bachs.io", "https://sandbox-checkout.bachs.io"].includes(address.origin) ||
      address.username ||
      address.password
    )
      throw Error("Couldn’t verify the checkout address.");
    if(!user?.id)throw Error('Sign in to pay.');
    await openCollectionWindow(user.id,url);
  }
  async function pay(replaceExpired?: string) {
    if (!canPay) throw Error("Refresh to check the payment total.");
    const values = fields.map((_, i) => (form?.answers ?? answers)[i]?.trim() || "");
    if (values.some((v) => !v)) throw Error("Complete all fields to continue.");
    try {
      const response = await campus<{ url: string }>("collections/" + link + "/pay", {
        answers: values, price: amount, totalKobo, ...(replaceExpired ? { replaceExpired } : {}),
      });
      await openCheckout(response.url);
    } finally {
      // A response or browser launch can fail after the order was saved.
      checked.current = "";
      await load().catch(() => {});
    }
  }
  async function download(extension: "xlsx" | "csv") {
    if (!mine || !payments.length) return;
    if (Platform.OS === "web") {
      const data = extension === "xlsx" ? excel(table) : csv(table);
      const mime = extension === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv";
      const url = URL.createObjectURL(new Blob([typeof data === "string" ? data : new Uint8Array(data).buffer], { type: mime }));
      const download = document.createElement("a");
      download.href = url;
      download.download = "Contribute-" + link.slice(0, 8) + "." + extension;
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
    if (!(await Sharing.isAvailableAsync())) throw Error("File sharing is unavailable on this device.");
    const file = new File(
      Paths.cache,
      "Contribute-" + link.slice(0, 8) + "-" + randomUUID().slice(0, 8) + "." + extension,
    );
    try {
      file.create();
      file.write(extension === "xlsx" ? excel(table) : csv(table));
      await Sharing.shareAsync(file.uri, {
        dialogTitle: "Export paid students",
        mimeType:
          extension === "xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv",
      });
    } finally {
      if (file.exists) file.delete();
    }
  }
  function setValue(i: number, v: string) {
    const a = [...answers];
    a[i] = v;
    answer(a);
  }
  const blocks = fields.map((q, i) =>
    q.type === "date" ? (
      <ActivityDatePicker key={i} value={answers[i] || ""} label={q.label} onChange={(v) => setValue(i, v)} />
    ) : q.type === "choice" ? (
      <View key={i} style={{ gap: 7 }}>
        <Text style={sub}>{q.label}</Text>
        <View style={{ ...row, flexWrap: "wrap" }}>
          {q.options.map((o) => (
            <Action
              key={o}
              text={o}
              variant={answers[i] === o ? "solid" : "soft"}
              onPress={() => setValue(i, o)}
            />
          ))}
        </View>
      </View>
    ) : (
      <Field
        key={i}
        title={q.label}
        maxLength={220}
        value={answers[i] || ""}
        onChangeText={(v) => setValue(i, v)}
      />
    ),
  );
  const back = () => {
    if (page === "list" || link) exit();
    else if (page === "review") go("editor");
    else go("list");
  };
  const hero = (name: string, value: string, small: string) => (
    <LinearGradient
      colors={d ? ["#51291e", "#2f201d"] : ["#ffdfc2", "#ffebdc"]}
      style={{ borderRadius: 25, padding: 20, gap: 7, overflow: "hidden" }}
    >
      <View
        style={{
          position: "absolute",
          right: -30,
          bottom: -35,
          transform: [{ rotate: "-24deg" }],
          opacity: 0.11,
        }}
      >
        <Ionicons name="wallet-outline" color={clay} size={165} />
      </View>
      <Text style={label}>{name}</Text>
      <Text style={{ ...title, fontSize: 31, lineHeight: 39 }}>{value}</Text>
      <Text style={sub}>{small}</Text>
    </LinearGradient>
  );
  return (
    <ToolPage
      key={page}
      title={page === "editor" ? "New form" : page === "review" ? "Form preview" : "Contribute"}
      onBack={back}
      {...(page === "list" || link ? { refreshing: false, onRefresh: () => void run(load) } : {})}
      action={
        page === "editor" ? (
          <Action text="Save draft" variant="link" disabled={busy} onPress={() => void run(save)} />
        ) : undefined
      }
    >
      <View style={{ gap: 15, paddingBottom: 24 }}>
        {page === "list" ? (
          <>
            <View style={{ ...row, flexWrap: "wrap", justifyContent:"center" }}>
              <Action
                icon="add"
                text="New collection"
                onPress={() => {
                  if (saved || draft.title) {
                    Alert.alert(
                      "Start a new collection?",
                      "Your current draft will be replaced when you save.",
                      [
                        { text: "Keep draft", onPress: () => go("editor") },
                        {
                          text: "Start new",
                          onPress: () => {
                            setDraft(initial());
                            keep(false);
                            go("editor");
                          },
                        },
                      ],
                    );
                  } else {
                    setDraft(initial());
                    go("editor");
                  }
                }}
              />
              <Action hint="Open a contribution link" icon="link-outline" variant="soft" onPress={()=>openLink(!opening)}/>
              {saved && <Action text="Resume draft" variant="soft" onPress={() => go("editor")} />}
            </View>
            {opening&&<View style={{...card,gap:8}}>
              <Field title="Paste a contribution link" value={pasted} autoCapitalize="none" autoCorrect={false} keyboardType="url" onChangeText={paste}/>
              <Action text="Open form" variant="link" onPress={()=>{
                const url=pasted.trim();
                const found=approvedSharedUrl(url) && /\/s\/contribute\/([a-f0-9-]+)$/i.exec(url);
                if(!found) return fail("Paste a valid KampusOne contribution link.");
                fail(""); openLink(false); paste(""); visit(found[1]!);
              }}/>
            </View>}
            <Tabs options={["Created", "My payments"]} value={view} choose={(tab)=>{if(tab!==view) void run(()=>history(tab))}}/>
            {!items.length&&!busy&&!status&&<Hint>{view ? "Your contributions and event tickets will appear here." : "Choose a price and the details to collect, then share one link."}</Hint>}
            {items.map((item) => (
              <Pressable key={item.id} onPress={() => visit(item.id)} style={{ ...card, ...row }}>
                <View style={{borderRadius:15,padding:11,backgroundColor:pale}}>
                  <Ionicons name={item.event_id ? "ticket-outline" : view ? "receipt-outline" : "documents-outline"} color={clay} size={21}/>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={label}>{item.title}</Text>
                  <Text style={sub}>
                    {view ? money((item.total_kobo ?? item.price * 100) / 100) + (item.receipt_no ? "  ·  No. " + item.receipt_no : "  ·  Pending") : item.paid+" paid  ·  "+money(item.price)+" each"+(item.closed?"  ·  Closed":"")}
                  </Text>
                  {view===1 && item.paid_at && <Text style={sub}>{new Date(item.paid_at).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"})}</Text>}
                  {view===0 && !!item.paid && <Text style={{...sub,color:clay}}>{money(item.paid*item.price)} collected</Text>}
                </View>
                <Ionicons name="chevron-forward" color={clay} size={21} />
              </Pressable>
            ))}
            {more && <Action text="Show more" disabled={busy} variant="soft" onPress={()=>void run(()=>history(view,items.length))}/>}
          </>
        ) : page === "editor" ? (
          <>
            <Field
              title="Collection title"
              maxLength={100}
              placeholder="e.g. EEE 211 lab manuals"
              value={draft.title}
              onChangeText={(v) => change({ title: v })}
            />
            <Field
              title="Amount per person (₦)"
              placeholder="2,500"
              keyboardType="number-pad"
              value={draft.price}
              maxLength={6}
              onChangeText={(v) => change({ price: v.replace(/\D/g, "") })}
            />
            <Text style={label}>Details to collect</Text>
            {draft.fields.map((q, i) => (
              <View key={i} style={card}>
                <View style={row}>
                  <View style={{ flex: 1 }}>
                    <Field
                      maxLength={70}
                      title={"Field " + (i + 1)}
                      value={q.label}
                      onChangeText={(v) => update(i, { label: v })}
                      placeholder="e.g. Department"
                    />
                  </View>
                  <Action
                    icon="trash-outline"
                    hint={"Remove field " + (i + 1)}
                    variant="link"
                    onPress={() => change({ fields: draft.fields.filter((_, j) => j !== i) })}
                  />
                </View>
                <Tabs
                  options={["Text", "Choice", "Date"]}
                  value={["text", "choice", "date"].indexOf(q.type)}
                  choose={(n) =>
                    update(i, { type: n === 1 ? "choice" : n === 2 ? "date" : "text", options: [] })
                  }
                />
                {q.type === "choice" && (
                  <Field
                    title="Choices · separate with commas"
                    value={q.options.join(",")}
                    maxLength={900}
                    multiline
                    placeholder="100 level, 200 level, 300 level"
                    onChangeText={(v) => update(i, { options: v.split(",") })}
                  />
                )}
              </View>
            ))}
            <View style={{ ...row, justifyContent: "space-between" }}>
              <Action
                disabled={draft.fields.length >= 20}
                icon="add"
                text="Add field"
                variant="soft"
                onPress={() => change({ fields: [...draft.fields, question("")] })}
              />
              <Action text="Preview" icon="eye-outline" onPress={preview} />
            </View>
          </>
        ) : mine && form ? (
          <>
            {hero(
              form.title,
              money(payments.length * form.price),
              payments.length + " paid · " + money(form.price) + " each",
            )}
            <OrganizerPayout key={link} collection={form.id} legacy={<OrganiserBalance collection={link} tickets={!!form.event_id}/>}/>
            <View style={{ ...row, flexWrap: "wrap" }}>
              {!form.closed && (
                <Action
                  text="Share link"
                  icon="share-outline"
                  onPress={() =>
                    void run(() =>
                      shareContent({
                        url: form.event_id ? sharedLink("event",form.event_id) : sharedLink("contribute", link),
                        title: form.title,
                        message: form.title + " · " + money(form.price),
                      }),
                    )
                  }
                />
              )}
              <Action
                text="CSV"
                variant="soft"
                disabled={!payments.length || busy}
                onPress={() => void run(() => download("csv"))}
              />
              <Action
                text="Excel"
                variant="soft"
                disabled={!payments.length || busy}
                onPress={() => void run(() => download("xlsx"))}
              />
            </View>
            {!enabled && !form.closed && (
              <Hint>Checkout is unavailable. Your form can still be reviewed.</Hint>
            )}
            <Text style={label}>Verified payments</Text>
            {!payments.length ? (
              <Hint>No confirmed payments yet.</Hint>
            ) : (
              <ScrollView horizontal>
                <View>
                  {table.slice(0, count + 1).map((r, i) => (
                    <View
                      key={i}
                      style={{
                        ...row,
                        gap: 0,
                        backgroundColor: !i ? pale : t.surface,
                        borderBottomWidth: 1,
                        borderColor: line,
                      }}
                    >
                      {r.map((cell, j) => (
                        <Text
                          key={j}
                          selectable
                          style={{
                            ...sub,
                            color: ink,
                            fontFamily: i ? t.font.body : t.font.bold,
                            padding: 11,
                            width: j === 0 ? 55 : 146,
                          }}
                        >
                          {cell}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            )}
            {payments.length > count && (
              <Action text="Show more" variant="link" onPress={() => limit(count + 40)} />
            )}
            {!form.closed && (
              <Action
                text="Close collection"
                variant="link"
                onPress={() =>
                  Alert.alert("Stop new payments?", "You can still export your records.", [
                    { text: "Cancel" },
                    {
                      text: "Close",
                      onPress: () =>
                        void run(async () => {
                          await campus("collections/" + link + "/close", {});
                          await load();
                        }),
                    },
                  ])
                }
              />
            )}
          </>
        ) : page === "review" || form ? (
          <>
            {hero(
              page === "review" ? draft.title : form!.title,
              money(totalKobo / 100),
              page === "review" ? "Preview · no payment will be taken" : "Collected by " + form!.organizer,
            )}
            {quoteValid && (
              <View style={{ ...card, gap: 12, paddingHorizontal: 18 }}>
                <View style={row}>
                  <Text style={{ ...sub, flex: 1 }}>{form?.event_id ? "Ticket" : "Contribution"}</Text>
                  <Text style={copy}>{money(amount)}</Text>
                </View>
                <View style={row}>
                  <Text style={{ ...sub, flex: 1 }}>{feeKobo === amount * 5 ? "Service fee (5%)" : feeKobo ? "Service fee (1%)" : "Service fee"}</Text>
                  <Text style={copy}>{money(feeKobo / 100)}</Text>
                </View>
                <View style={{ ...row, borderTopWidth: 1, borderTopColor: line, paddingTop: 12 }}>
                  <Text style={{ ...label, flex: 1 }}>{form?.receipt_no ? "Total paid" : "Total to pay"}</Text>
                  <Text style={{ ...label, color: clay }}>{money(totalKobo / 100)}</Text>
                </View>
              </View>
            )}
            {!quoteValid && !form?.receipt_no && (
              <Action text="Refresh payment total" icon="refresh" variant="link" disabled={busy} onPress={() => void run(load)} />
            )}
            {form?.receipt_no ? (
              <View style={{...card,gap:14}}>
                <View style={row}><Ionicons name="checkmark-circle" size={26} color={d?"#93d6b0":"#337850"}/>
                  <Text style={{...label,flex:1}}>{(form.event_id ? "Ticket" : "Payment confirmed") + "  ·  No. " + form.receipt_no}</Text>
                </View>
                {form.paid_at&&<Text style={sub}>{new Date(form.paid_at).toLocaleString("en-GB")}</Text>}
                {form.answers?.map((value,i)=><View key={i}><Text style={sub}>{fields[i]?.label}</Text><Text selectable style={copy}>{value}</Text></View>)}
                {!!form.event_id && <Action text="View event" variant="soft" icon="ticket-outline" onPress={()=>router.push({pathname:"/events",params:{id:form.event_id!}})}/>}
              </View>
            ) : form?.reference && form.answers && !hasCheckout && !form.closed ? (
              <>
                <Hint>Your details are saved. Resume the same checkout to continue.</Hint>
                {form.answers.map((value,i)=><View key={i}><Text style={sub}>{fields[i]?.label}</Text><Text selectable style={copy}>{value}</Text></View>)}
                <Action text={canPay ? "Resume checkout" : "Checkout unavailable"} disabled={busy||!canPay} onPress={()=>void run(pay)}/>
              </>
            ) : form?.reference ? (
              <>
                <Hint>{session === "requires_review"
                  ? "This transfer needs review. Contact support before sending any more money."
                  : session === "expired"
                    ? "Checkout expired. If you already sent a transfer, check payment or contact support. Do not pay again."
                    : session === "open"
                      ? "Your checkout is still open. If you already paid, check payment below."
                      : "Your checkout is waiting for confirmation."}</Hint>
                {form.closed && <Hint>{form.event_id?"Ticket sales have ended.":"This contribution has ended."}</Hint>}
                {canPay && !form.closed && session === "expired" && (
                  <Action text="I haven’t paid · Start new checkout" disabled={busy}
                    onPress={() => void run(() => pay(form.reference))} />
                )}
                {hasCheckout && canPay && !form.closed && session === "open" && (
                  <Action
                    text="Resume checkout"
                    disabled={busy}
                    onPress={() => void run(pay)}
                  />
                )}
                <Action
                  text="Check payment"
                  disabled={busy}
                  variant="soft"
                  onPress={() =>
                    void run(async () => {
                      await verifyPayment();
                    })
                  }
                />
              </>
            ) : form?.closed ? (
              <Hint>{form.event_id?"Ticket sales have ended.":"This contribution has ended."}</Hint>
            ) : (
              <>
                {blocks}
                {page === "review" ? (
                  <Action
                    icon="link-outline"
                    text="Create link"
                    disabled={busy}
                    onPress={() => void run(publish)}
                  />
                ) : (
                  <>
                    <Text style={sub}>
                      Your responses and name will be shared with the organiser after payment.
                    </Text>
                    <Action
                      text={canPay ? "Pay " + money(totalKobo / 100) : "Checkout unavailable"}
                      disabled={busy || !canPay}
                      onPress={() => void run(pay)}
                    />
                  </>
                )}
              </>
            )}
          </>
        ) : null}
        {!!notice && <Hint>{notice}</Hint>}
        {status}
        {!!link && !form && !busy && (
          <Action text="Retry" icon="refresh" variant="link" onPress={() => void run(load)} />
        )}
      </View>
    </ToolPage>
  );
}
