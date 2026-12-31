import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import {
  AppState,
  Keyboard,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppearance } from "@/src/lib/appearance";
import { displayNumber } from "@/src/lib/calculator";
import {
  combine,
  convertCurrency,
  fresh,
  measure,
  operators,
  quantities,
  rateTTL,
  type Operation,
  type Rates,
} from "@/src/lib/conversions";
import { savedRates, updateRates } from "@/src/lib/daily-currency";
import { theme } from "@/src/theme";
import { OptionStrip } from "./calculator-tools";
import { ResponsiveInput } from "./responsive-input";

export const shortcuts = [
  ["Scientific", "calculator-outline", "Standard keys and equation solvers"],
  ["Fractions", "pie-chart-outline", "Simplify, add, subtract, multiply or divide"],
  ["Quantities", "resize-outline", "Length, mass, temperature and more"],
  ["Currency", "cash-outline", "Daily exchange rates"],
] as const;
export type QuickMode = (typeof shortcuts)[number][0];

function Answer({
  value,
  note,
  token,
  insert,
}: {
  value: string;
  note: string;
  token: string;
  insert: (s: string) => void;
}) {
  const { theme: t } = useAppearance();
  return (
    <View style={[s.block, { backgroundColor: t.surfaceMuted }]}>
      <Text style={[s.caption, { color: t.textMuted }]}>Result</Text>
      <Text
        selectable
        accessibilityLiveRegion="polite"
        adjustsFontSizeToFit
        numberOfLines={1}
        style={[s.answer, { color: t.text }]}
      >
        {value || "—"}
      </Text>
      {!!note && (
        <Text selectable style={[s.detail, { color: t.textMuted }]}>
          {note}
        </Text>
      )}
      {!!token && (
        <Pressable
          accessibilityRole="button"
          style={[s.use, { backgroundColor: t.surface }]}
          onPress={() => {
            Keyboard.dismiss();
            insert(token);
          }}
        >
          <Text style={[s.caption, { color: t.accentText }]}>Use in calculator</Text>
          <Ionicons name="arrow-forward" color={t.accentText} size={18} />
        </Pressable>
      )}
    </View>
  );
}
export function Fractions({ insert }: { insert: (token: string) => void }) {
  const { theme: t } = useAppearance();
  const [op, pick] = useState<Operation>("+");
  const [values, set] = useState(["", "", "", ""]);
  const fields = ["First numerator", "First denominator", "Second numerator", "Second denominator"];
  const cell = (i: number) => (
    <ResponsiveInput
      keyboardType="numeric"
      accessibilityLabel={fields[i]!}
      value={values[i] ?? ""}
      maxLength={15}
      placeholder={["1", "2", "1", "3"][i]!}
      selectTextOnFocus
      placeholderTextColor={t.textMuted}
      style={[s.number, { color: t.text }]}
      onChangeText={(text) => set((old) => old.map((v, j) => (j === i ? text : v)))}
    />
  );
  function ratio(i: number) {
    return (
      <View style={[s.ratio, { backgroundColor: t.surface, borderColor: t.border }]}>
        {cell(i)}
        <View style={{ height: 2, backgroundColor: t.text, marginHorizontal: 8 }} />
        {cell(i + 1)}
      </View>
    );
  }
  let result,
    note = "";
  try {
    const onlyOne = !values[2] && !values[3];
    if (values[0] && values[1] && (onlyOne || (values[2] && values[3]))) {
      const numbers = values.map((v) => {
        if (v && !/^[+−-]?\d+$/.test(v)) throw Error("Enter whole numbers.");
        return Number(v.replace("−", "-"));
      });
      result = combine(
        numbers[0]!,
        numbers[1]!,
        onlyOne ? "+" : op,
        onlyOne ? 0 : numbers[2]!,
        onlyOne ? 1 : numbers[3]!,
      );
      note = [result.mixed, result.bottom === 1 ? "" : displayNumber(result.value)]
        .filter(Boolean)
        .join("   ·   ");
    } else note = "Enter one fraction to simplify it, or both to combine them.";
  } catch (e) {
    note = e instanceof Error ? e.message : "Check both fractions.";
  }
  return (
    <View style={s.body}>
      <View style={s.row}>
        {ratio(0)}
        <Text style={[s.answer, { color: t.accentText }]}>{op}</Text>
        {ratio(2)}
      </View>
      <OptionStrip choices={operators} selected={op} onChange={pick} />
      <Answer
        value={result?.text ?? ""}
        note={note}
        token={result ? "(" + result.top + "÷" + result.bottom + ")" : ""}
        insert={insert}
      />
      <Pressable accessibilityRole="button" onPress={() => set(["", "", "", ""])} style={s.use}>
        <Text style={[s.caption, { color: t.accentText }]}>Clear fractions</Text>
      </Pressable>
    </View>
  );
}

const priority = ["NGN", "USD", "GBP", "EUR", "GHS", "CAD", "CNY", "ZAR"];
const dateLabel = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export function Converter({ currency, insert }: { currency: boolean; insert: (token: string) => void }) {
  const { theme: t } = useAppearance();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState("Length");
  const [amount, write] = useState("1");
  const [from, left] = useState(currency ? "USD" : "m");
  const [to, right] = useState(currency ? "NGN" : "mm");
  const [rates, save] = useState<Rates>();
  const [busy, loading] = useState(currency);
  const [offline, warn] = useState(false);
  const [attempt, reload] = useState(0);
  const [picker, show] = useState<"From" | "To" | "Quantity" | null>(null);
  const [query, filter] = useState("");

  useEffect(() => {
    if (!currency) return;
    let alive = true,
      working = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (working || !alive) return;
      working = true;
      let wait = 15 * 60 * 1000;
      try {
        const saved = await savedRates();
        if (!alive) return;
        if (saved) save(saved);
        if (!saved || !fresh(saved)) loading(true);
        const latest = saved && fresh(saved) ? saved : await updateRates();
        if (!alive) return;
        save(latest);
        warn(false);
        wait = Math.max(1000, latest.checked + rateTTL - Date.now());
      } catch {
        if (alive) warn(true);
      } finally {
        working = false;
        if (alive) {
          loading(false);
          clearTimeout(timer);
          timer = setTimeout(() => void refresh(), wait);
        }
      }
    }
    void refresh();
    const focus = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      focus.remove();
    };
  }, [currency, attempt]);

  const open = (side: typeof picker) => {
    Keyboard.dismiss();
    filter("");
    show(side);
  };
  const units = currency
    ? Object.keys(rates?.quotes ?? {}).sort((a, b) => {
        const order = (c: string) => (priority.includes(c) ? priority.indexOf(c) : 100);
        return order(a) - order(b) || a.localeCompare(b);
      })
    : Object.keys(quantities[category]!);
  const choices = picker === "Quantity" ? Object.keys(quantities) : units;
  const selected = picker === "Quantity" ? category : picker === "From" ? from : to;
  function choose(item: string) {
    if (picker === "Quantity") {
      if (category !== item) {
        const keys = Object.keys(quantities[item]!);
        setCategory(item);
        left(keys[0]!);
        right(keys[1]!);
      }
    } else if (picker === "From") left(item);
    else right(item);
    open(null);
  }
  function pickerButton(label: NonNullable<typeof picker>, value: string) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + " " + value}
        disabled={currency && !rates}
        onPress={() => open(label)}
        style={[s.option, { borderColor: t.border, backgroundColor: t.surface }]}
      >
        <View style={{ flex: 1 }}>
          <Text style={[s.detail, { color: t.textMuted }]}>{label}</Text>
          <Text style={[s.choice, { color: t.text }]}>{value}</Text>
        </View>
        <Ionicons name="chevron-down" size={16} color={t.accentText} />
      </Pressable>
    );
  }
  let output = "",
    note = "",
    token = "";
  try {
    const source = amount.trim().replace(",", ".").replace("−", "-");
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(source)) note = "Enter a number.";
    else if (currency && !rates) note = busy ? "Getting daily rates…" : "Connect to get exchange rates.";
    else {
      const convert = (v: number) =>
        currency ? convertCurrency(rates!, v, from, to) : measure(category, v, from, to);
      const result = convert(Number(source));
      const text = displayNumber(result);
      output = text + " " + to;
      token = "(" + text + ")";
      note =
        category === "Temperature" && !currency
          ? ""
          : "1 " + from + " = " + displayNumber(convert(1)) + " " + to;
    }
  } catch (e) {
    note = e instanceof Error ? e.message : "Check your entry.";
  }
  return (
    <View style={s.body}>
      {!currency && <View style={s.row}>{pickerButton("Quantity", category)}</View>}
      <View style={s.row}>
        {pickerButton("From", from)}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Swap units"
          onPress={() => {
            left(to);
            right(from);
          }}
          style={[s.swap, { backgroundColor: t.surfaceMuted }]}
        >
          <Ionicons name="swap-horizontal" size={20} color={t.accentText} />
        </Pressable>
        {pickerButton("To", to)}
      </View>
      <View style={[s.block, { backgroundColor: t.surface, borderWidth: 1, borderColor: t.border }]}>
        <Text style={[s.caption, { color: t.textMuted }]}>Amount in {from}</Text>
        <ResponsiveInput
          value={amount}
          accessibilityLabel={"Amount in " + from}
          maxLength={20}
          selectTextOnFocus
          keyboardType="numeric"
          placeholder="0"
          placeholderTextColor={t.textMuted}
          style={[s.number, { color: t.text, textAlign: "left" }]}
          onChangeText={write}
        />
      </View>
      <Answer value={output} token={token} note={note} insert={insert} />
      {currency && (
        <View style={{ gap: 6 }}>
          {rates && (
            <Text style={[s.detail, { color: t.textMuted }]}>
              {offline || Date.now() - rates.published > 2 * rateTTL ? "Saved rates" : "Reference rates"} ·{" "}
              {dateLabel(rates.published)} · Checked daily
            </Text>
          )}
          {offline && !busy && (
            <Pressable accessibilityRole="button" onPress={() => reload((v) => v + 1)} style={s.use}>
              <Text style={[s.caption, { color: t.accentText }]}>Couldn’t refresh rates. Try again</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="link"
            onPress={() => void Linking.openURL("https://www.exchangerate-api.com").catch(() => {})}
          >
            <Text
              style={[s.detail, { color: t.accentText, textDecorationLine: "underline", paddingVertical: 8 }]}
            >
              Rates By Exchange Rate API
            </Text>
          </Pressable>
        </View>
      )}
      {picker && (
        <Modal visible transparent animationType="fade" onRequestClose={() => open(null)}>
          <View style={s.shade}>
            <Pressable
              accessibilityLabel="Close"
              style={StyleSheet.absoluteFill}
              onPress={() => open(null)}
            />
            <View style={[s.sheet, { backgroundColor: t.canvas, paddingBottom: insets.bottom + 12 }]}>
              <View style={s.row}>
                <Text style={[s.choice, { color: t.text, flex: 1 }]}>{picker}</Text>
                <Pressable
                  accessibilityLabel="Close"
                  accessibilityRole="button"
                  style={s.swap}
                  onPress={() => open(null)}
                >
                  <Ionicons name="close" color={t.text} size={23} />
                </Pressable>
              </View>
              {currency && (
                <ResponsiveInput
                  value={query}
                  onChangeText={filter}
                  placeholder="Search by currency code"
                  placeholderTextColor={t.textMuted}
                  autoCapitalize="characters"
                  maxLength={3}
                  autoCorrect={false}
                  style={[s.search, { backgroundColor: t.surfaceMuted, color: t.text }]}
                />
              )}
              <ScrollView keyboardShouldPersistTaps="handled">
                {choices
                  .filter((c) => c.toUpperCase().includes(query.trim().toUpperCase()))
                  .map((item) => (
                    <Pressable
                      key={item}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: item === selected }}
                      onPress={() => choose(item)}
                      style={[
                        s.row,
                        { height: 48, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t.border },
                      ]}
                    >
                      <Text
                        style={[s.caption, { flex: 1, color: item === selected ? t.accentText : t.text }]}
                      >
                        {item}
                      </Text>
                      {item === selected && <Ionicons name="checkmark" color={t.accentText} size={20} />}
                    </Pressable>
                  ))}
                {query && !choices.some((c) => c.includes(query.trim().toUpperCase())) ? (
                  <Text style={[s.detail, { color: t.textMuted }]}>No matching currency</Text>
                ) : null}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  body: { gap: 14, paddingTop: 12, paddingHorizontal: 4 },
  block: { borderRadius: 22, padding: 18, gap: 5 },
  caption: { fontFamily: theme.font.semibold, fontSize: 15 },
  answer: { fontFamily: theme.font.displayStrong, fontSize: 36, fontVariant: ["tabular-nums"] },
  detail: { fontFamily: theme.font.body, fontSize: 13, lineHeight: 19 },
  choice: { fontFamily: theme.font.displayStrong, fontSize: 20 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  ratio: { flex: 1, borderWidth: 1, borderRadius: 20, padding: 10 },
  number: {
    fontFamily: theme.font.displayStrong,
    fontSize: 28,
    textAlign: "center",
    minHeight: 54,
    paddingVertical: 5,
  },
  use: {
    minHeight: 46,
    marginTop: 8,
    paddingHorizontal: 14,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  option: {
    flex: 1,
    minHeight: 78,
    borderWidth: 1,
    padding: 14,
    borderRadius: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  swap: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  shade: { flex: 1, backgroundColor: "rgba(12,8,4,.4)", justifyContent: "flex-end" },
  sheet: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 580,
    maxHeight: "75%",
    padding: 20,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    gap: 12,
  },
  search: {
    paddingHorizontal: 14,
    minHeight: 50,
    borderRadius: 14,
    fontSize: 16,
    fontFamily: theme.font.body,
  },
});
