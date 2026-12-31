import { Ionicons } from "@expo/vector-icons";
import { setStringAsync } from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CalculatorTools,
  calculatorModes,
  OptionStrip,
  type CalculatorMode,
} from "@/src/components/calculator-tools";
import { Converter, Fractions, shortcuts, type QuickMode } from "@/src/components/calculator-converters";
import { KeyboardScrollView } from "@/src/components/keyboard-viewport";
import { useToast } from "@/src/components/toast";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { useAppearance } from "@/src/lib/appearance";
import { calculate, displayNumber, type AngleUnit, type NumberNotation } from "@/src/lib/calculator";
import { selectionAsync } from "@/src/lib/haptics";
import { theme } from "@/src/theme";

type RecordEntry = {
  impliedFirst: boolean;
  relativePercent: boolean;
  inputs: string[];
  value: number;
  angle: AngleUnit;
};
type Key = readonly [string, string?, string?];
const functions: Key[][] = [
  [
    ["√", "∛", "A"],
    ["x²", "x³", "B"],
    ["xʸ", "root", "C"],
    ["x⁻¹", "x!", "D"],
    ["log", "10ˣ", "F"],
    ["ln", "eˣ", "X"],
  ],
  [
    ["sin", "asin", "Y"],
    ["cos", "acos", "π"],
    ["tan", "atan", "e"],
    ["hyp", "abs", "M"],
    ["nCr", "nPr", "gcd"],
    ["logₐ", "mod", "lcm"],
  ],
  [
    ["X", "∫", "diff"],
    ["(", "Σ", "floor"],
    [")", "%", "ceil"],
    [",", "π", "round"],
    ["RCL", "STO", "e"],
    ["M+", "M−", "MC"],
  ],
];
const numbers: Key[][] = [
  [["7"], ["8"], ["9"], ["⌫"], ["AC"]],
  [["4"], ["5"], ["6"], ["×"], ["÷"]],
  [["1"], ["2"], ["3"], ["+"], ["−"]],
  [["0"], ["."], ["Exp"], ["Ans"], ["="]],
];

const atoms: Record<string, string> = {
  "√": "√(",
  "∛": "∛(",
  "x²": "²",
  "x³": "³",
  xʸ: "^",
  "x⁻¹": "^(−1)",
  "x!": "!",
  "10ˣ": "10^(",
  eˣ: "exp(",
  Exp: "E",
  logₐ: "log(",
  "∫": "∫(",
  Σ: "Σ(",
};
const angles = [
  ["DEG", "Degrees", "sin(90) = 1"],
  ["RAD", "Radians", "sin(π ÷ 2) = 1"],
  ["GRA", "Gradians", "sin(100) = 1"],
] as const;
const help = [
  [
    "Choose a mode",
    "Find real and complex roots in Quadratic. Binomial expands powers and finds exact or cumulative probabilities. Matrix handles square arrays and simultaneous equations. Equation finds one root between two bounds. Physics solves for one missing value in SI units. Tap the three dots for fractions, unit conversions and daily currency rates.",
  ],
  [
    "SHIFT and ALPHA",
    "Tap SHIFT for additional functions, or ALPHA for variables and rounding. The keys show the new symbols until you choose one. Tap hyp before sin, cos or tan for hyperbolic functions.",
  ],
  [
    "Powers and roots",
    "Use xʸ for powers and root(27,3) for a cube root. logₐ uses log(base,number). Exp enters a power of ten after a number.",
  ],
  [
    "Answers and memory",
    "Ans holds the last result. STO saves a result to a variable, RCL recalls it. M+ adds to memory and M− subtracts. MC clears memory.",
  ],
  ["Combinations and permutations", "nCr(5,2) gives 10 combinations. nPr(5,2) gives 20 permutations."],
  [
    "Calculus and sums",
    "∫(X²,0,3) integrates from 0 to 3. diff(X²,3) finds the slope at 3. Σ(X,1,5) adds 1 through 5. Integrals and derivatives are numerical estimates.",
  ],
  [
    "Precision",
    "Results use real numbers with up to 13 displayed significant digits. S⇄D toggles a simple fraction where available.",
  ],
];
const labels: Record<string, string> = {
  "⌫": "Backspace",
  AC: "All clear",
  xʸ: "Power",
  "x²": "Square",
  "√": "Square root",
  "±": "Change sign",
  "=": "Equals",
  "−": "Subtract",
  "+": "Add",
  "×": "Multiply",
  "÷": "Divide",
  RCL: "Recall variable",
  STO: "Store result",
  "M+": "Add to memory",
  "M−": "Subtract from memory",
  MC: "Clear memory",
};
const mono = "monospace";

export default function Calculator() {
  const { isDark: dark, theme: palette } = useAppearance();
  const reduced = useReducedMotionPreference();
  const { height, width } = useWindowDimensions(),
    insets = useSafeAreaInsets();
  const toast = useToast();

  const [quick, setQuick] = useState<QuickMode>("Scientific");
  const [mode, setMode] = useState<CalculatorMode>("Standard");
  const [notation, setNotation] = useState<NumberNotation>("Auto");
  const [impliedFirst, setImpliedFirst] = useState(false);
  const [relativePercent, setRelativePercent] = useState(true);
  const [inputs, setInputs] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);
  const [angle, setAngle] = useState<AngleUnit>("DEG");
  const [modifier, setModifier] = useState<0 | 1 | 2>(0);
  const [hyper, setHyper] = useState(false);
  const [panel, setPanel] = useState<
    "Calculator tools" | "Settings" | "Angle unit" | "History" | "Calculator guide" | "Store result" | "Recall variable" | null
  >(null);
  const [values, setValues] = useState<Record<string, number>>({});
  const [answer, setAnswer] = useState<number | null>(null);
  const [fraction, setFraction] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<RecordEntry[]>([]);
  const [position, setPosition] = useState(-1);
  const [store, setStore] = useState(0);
  const expression = inputs.join("");
  const fg = palette.text,
    bg = palette.canvas,
    screen = palette.text;
  const accent = palette.accentText;
  // Keep live evaluation off expensive symbolic or numerical functions.
  const preview = useMemo(() => {
    if (answer !== null || !expression || error || expression.length > 100 || /∫|Σ|diff/.test(expression))
      return "";
    try {
      const result = displayNumber(
        calculate(expression, { angle, values, impliedFirst, relativePercent }),
        fraction,
        notation,
      );
      return result === expression ? "" : result;
    } catch {
      return "";
    }
  }, [angle, answer, error, expression, values, fraction, notation, impliedFirst, relativePercent]);
  const heightAvailable = height - insets.top - insets.bottom - 10;
  const keyHeight = Math.max(44, Math.min(80, Math.floor((heightAvailable - 301) / 9)));
  const small = width < 355;
  const display = useRef<ScrollView>(null);
  const [caretX, setCaretX] = useState(0);
  const [displayWidth, setDisplayWidth] = useState(0);
  useEffect(() => {
    display.current?.scrollTo({ x: Math.max(0, caretX - displayWidth + 24), animated: false });
  }, [caretX, displayWidth, cursor]);
  function recall(entry: RecordEntry, index: number) {
    setQuick("Scientific");
    setMode("Standard");
    setImpliedFirst(entry.impliedFirst);
    setRelativePercent(entry.relativePercent);
    setInputs(entry.inputs);
    setCursor(entry.inputs.length);
    setAngle(entry.angle);
    setPosition(index);
    setAnswer(null);
    setError("");
    setPanel(null);
  }
  function result() {
    const complete = inputs;
    const number = answer ?? calculate(complete.join(""), { angle, values, impliedFirst, relativePercent });
    if (answer === null) {
      setHistory((prev) =>
        [{ inputs: complete, value: number, angle, impliedFirst, relativePercent }, ...prev].slice(0, 50),
      );
      setAnswer(number);
      setValues((v) => ({ ...v, Ans: number }));
    }
    setPosition(-1);
    return number;
  }
  function press(key: string) {
    void selectionAsync();
    setError("");
    if (key === "SHIFT" || key === "ALPHA") {
      const layer = key === "SHIFT" ? 1 : 2;
      setModifier(modifier === layer ? 0 : layer);
      return;
    }
    setModifier(0);
    if (key === "hyp") {
      setHyper(!hyper);
      return;
    }
    setHyper(false);
    if (key === "AC") {
      setInputs([]);
      setCursor(0);
      setAnswer(null);
      setPosition(-1);
      // Preserve the preferred result format across clears.
      return;
    }
    if (key === "←" || key === "→") {
      setCursor(Math.max(0, Math.min(inputs.length, cursor + (key === "←" ? -1 : 1))));
      setAnswer(null);
      return;
    }
    if (key === "↑" || key === "↓") {
      const index = Math.max(0, Math.min(history.length - 1, position + (key === "↑" ? 1 : -1)));
      if (history[index]) recall(history[index], index);
      return;
    }
    if (key === "⌫") {
      if (cursor > 0) {
        setInputs(inputs.filter((_, i) => i !== cursor - 1));
        setCursor(cursor - 1);
      }
      setAnswer(null);
      return;
    }
    if (key === "RCL") {
      setPanel("Recall variable");
      return;
    }
    if (key === "MC") {
      setValues((v) => ({ ...v, M: 0 }));
      return;
    }
    if (["M+", "M−", "STO", "="].includes(key)) {
      try {
        const n = result();
        if (key === "STO") {
          setStore(n);
          setPanel("Store result");
        }
        if (key === "M+" || key === "M−") {
          const value = (values.M ?? 0) + (key === "M+" ? n : -n);
          if (!Number.isFinite(value)) throw Error("Memory limit reached.");
          setValues((v) => ({ ...v, M: value }));
          toast("M = " + displayNumber(value));
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Check the expression.");
      }
      return;
    }
    if (expression.length > 400 && answer === null) {
      setError("Use Ans to continue.");
      return;
    }

    const previous = inputs[cursor - 1] ?? "";
    const token =
      key === "Exp"
        ? answer !== null
          ? "×10^"
          : /\d$/.test(previous)
            ? "E"
            : !previous || /[+−×÷^(,]$/.test(previous)
              ? "10^"
              : "×10^"
        : (atoms[key] ?? (/^[a-z]/.test(key) && key !== "e" ? key + "(" : key));
    const resume = /^[+−×÷^²³!%E]/.test(token);
    const list = answer === null ? inputs : resume ? ["Ans"] : [];
    const at = answer === null ? cursor : list.length;
    setInputs([...list.slice(0, at), token, ...list.slice(at)]);
    setCursor(at + 1);
    setAnswer(null);
    setPosition(-1);
  }
  function insertValue(text: string) {
    setMode("Standard");
    setQuick("Scientific");
    setFraction(quick === "Fractions");
    press(text);
  }
  function control(name: keyof typeof Ionicons.glyphMap, label: string, action: () => void, color = fg) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={action}
        style={({ pressed }) => [s.control, pressed && s.dim]}
      >
        <Ionicons name={name} color={color} size={21} />
      </Pressable>
    );
  }
  function direction(key: string, label: string, icon: keyof typeof Ionicons.glyphMap, disabled: boolean) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        accessibilityLabel={label}
        onPress={() => press(key)}
        style={({ pressed }) => [s.key, (disabled || pressed) && s.dim]}
      >
        <Ionicons name={icon} size={22} color={fg} />
      </Pressable>
    );
  }
  function keypad(rows: Key[][], fn = false) {
    return rows.map((row, index) => (
      <View key={index} style={[s.keyRow, { height: keyHeight, gap: small ? 4 : 7 }]}>
        {row.map(([base, shift, alpha]) => {
          const tag = (name: string) => (hyper && /^(a)?(sin|cos|tan)$/.test(name) ? name + "h" : name);
          const key = tag((modifier === 1 ? shift : modifier === 2 ? alpha : null) ?? base);
          const action = ["⌫", "AC"].includes(key);
          const operator = ["×", "÷", "+", "−", "="].includes(key);
          const highlight = key === "=" || (key === "hyp" && hyper);
          const bgKey = highlight
            ? palette.deepBrand
            : action
              ? dark
                ? "#48281D"
                : "#F6D9C6"
              : operator
                ? palette.surfaceTint
                : fn
                  ? palette.surfaceMuted
                  : palette.surface;
          return (
            <View key={base} style={s.keyCell}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels[key] ?? key}
                onPress={() => press(key)}

                style={({ pressed }) => [
                  s.key,
                  s.raised,
                  {
                    backgroundColor: bgKey,
                    borderColor: fn || operator || action ? "transparent" : palette.border,
                    borderRadius: fn ? 10 : 13,
                  },
                  pressed && (reduced ? s.dim : s.down),
                ]}
              >
                {fn && (
                  <View style={s.legend} accessible={false} importantForAccessibility="no-hide-descendants">
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      maxFontSizeMultiplier={1.2}
                      style={[s.legendLabel, { color: highlight ? "white" : accent }]}
                    >
                      {modifier === 1 ? base : shift}
                    </Text>
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      maxFontSizeMultiplier={1.2}
                      style={[s.legendLabel, { color: highlight ? "white" : palette.info }]}
                    >
                      {modifier === 2 ? base : alpha}
                    </Text>
                  </View>
                )}
                <Text
                  adjustsFontSizeToFit
                  numberOfLines={1}
                  style={[
                    s.keyText,
                    {
                      fontFamily: fn ? theme.font.medium : theme.font.semibold,
                      fontSize: fn ? (small ? 14 : 16) : small ? 19 : 22,
                      color: highlight ? "white" : operator || action || (fn && modifier) ? accent : fg,
                    },
                  ]}
                >
                  {key}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    ));
  }
  return (
    <SafeAreaView style={[s.page, { backgroundColor: bg }]}>
      <StatusBar style={dark ? "light" : "dark"} />
      <KeyboardScrollView
        bounces={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <View style={[s.frame, { minHeight: heightAvailable, paddingHorizontal: small ? 8 : 12 }]}>
          <View style={s.bar}>
            {control("arrow-back", "Go back", () =>
              router.canGoBack() ? router.back() : router.replace("/(tabs)"),
            )}
            {control("ellipsis-vertical", "Calculator tools", () => setPanel("Calculator tools"))}
            <Text
              accessibilityRole="header"
              adjustsFontSizeToFit
              numberOfLines={1}
              style={[s.panelTitle, { color: fg, flex: 1 }]}
            >
              {quick === "Scientific" ? "Scientific calculator" : quick}
            </Text>
            {control("options-outline", "Calculator settings", () => setPanel("Settings"))}
            {control("time-outline", "Calculation history", () => setPanel("History"))}
          </View>
          {quick !== "Scientific" ? (
            <View>
              <Pressable accessibilityRole="button" onPress={() => setQuick("Scientific")}
                style={[s.indicator, {alignSelf:"flex-start", gap:8}]}>
                <Ionicons name="calculator-outline" size={18} color={accent}/>
                <Text style={[s.text,{color:accent}]}>Back to calculator</Text>
              </Pressable>
              {quick === "Fractions" ? <Fractions insert={insertValue}/> :
                <Converter key={quick} currency={quick==="Currency"} insert={insertValue}/>}
            </View>
          ) : <>
          <OptionStrip
            choices={calculatorModes}
            wrap
            selected={mode}
            onChange={(v) => {
              setMode(v);
              void selectionAsync();
            }}
          />
          {mode !== "Standard" ? (
            <CalculatorTools
              key={mode}
              mode={mode}
              scope={{ angle, values, impliedFirst, relativePercent }}
              fraction={fraction}
              notation={notation}
            />
          ) : (
            <>
              <LinearGradient
                colors={dark ? ["#273E38", "#1A2A28"] : ["#DBEAE6", "#EFF5EF"]}
                start={{ x: 1, y: 0 }}
                end={{ x: 0, y: 1 }}
                style={[s.lcd, { minHeight: 126 }]}
              >
                <View style={s.bar}>
                  <Pressable
                    accessibilityLabel="Angle unit"
                    accessibilityRole="button"
                    onPress={() => setPanel("Angle unit")}
                    style={s.indicator}
                  >
                    <Text style={[s.text, { color: screen }]}>{angle}</Text>
                    <Ionicons name="chevron-down" size={13} color={screen} />
                  </Pressable>
                  <Pressable
                    accessibilityLabel="Calculate with fractions"
                    accessibilityRole="button"
                    onPress={() => setQuick("Fractions")}
                    style={s.indicator}
                  >
                    <Text style={[s.text, { color: accent }]}>a/b</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel="Fraction or decimal"
                    accessibilityRole="button"
                    onPress={() => setFraction(!fraction)}
                    style={s.indicator}
                  >
                    <Text style={[s.text, { color: screen }]}>{fraction ? "FRAC" : "S⇄D"}</Text>
                  </Pressable>
                  <Text numberOfLines={1} style={{ fontFamily: mono, color: screen, flexShrink: 1 }}>
                    {values.M ? "M " : ""}
                    {hyper ? "HYP" : notation !== "Auto" ? notation : ""}
                  </Text>

                  <View style={s.fill} />
                  {control(
                    "copy-outline",
                    "Copy answer",
                    () =>
                      void setStringAsync(answer === null ? expression : String(answer))
                        .then(() => toast("Copied"))
                        .catch(() => toast("Could not copy", "error")),
                    screen,
                  )}
                  {control(
                    "help-circle-outline",
                    "Calculator guide",
                    () => setPanel("Calculator guide"),
                    screen,
                  )}
                </View>
                <View style={s.fill} />
                <ScrollView
                  ref={display}
                  horizontal
                  style={{ flexGrow: 0 }}
                  onLayout={(e) => setDisplayWidth(e.nativeEvent.layout.width)}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={s.expression}
                >
                  <Text style={[s.input, { color: screen, fontSize: 22 }]}>
                    {inputs.slice(0, cursor).join("")}
                  </Text>
                  <View
                    onLayout={(e) => setCaretX(e.nativeEvent.layout.x)}
                    style={[s.caret, { backgroundColor: answer === null ? accent : "transparent" }]}
                  />
                  <Text style={[s.input, { color: screen, fontSize: 22 }]}>
                    {inputs.slice(cursor).join("")}
                  </Text>
                </ScrollView>
                {!!error ? (
                  <Text accessibilityRole="alert" style={[s.error, { color: palette.error }]}>
                    {error}
                  </Text>
                ) : (
                  <Text
                    accessibilityLiveRegion="polite"
                    selectable
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[
                      s.answer,
                      { color: answer === null && expression ? palette.textMuted : screen, fontSize: 36 },
                    ]}
                  >
                    {answer === null
                      ? expression
                        ? preview
                        : "0"
                      : displayNumber(answer, fraction, notation)}
                  </Text>
                )}
              </LinearGradient>

              <View style={[s.keyRow, { height: keyHeight * 2 + 6, gap: 7 }]}>
                <View style={[s.digits, s.fill]}>
                  {["SHIFT", "ALPHA"].map((label, i) => {
                    const active = modifier === i + 1;
                    const tint = i === 0 ? accent : palette.info;
                    return (
                      <Pressable
                        key={label}
                        accessibilityRole="button"
                        accessibilityLabel={i ? "Alpha" : "Shift"}
                        accessibilityState={{ selected: active }}
                        onPress={() => press(label)}
                        style={({ pressed }) => [
                          s.key,
                          s.raised,
                          { backgroundColor: active ? tint : palette.surface, borderColor: tint },
                          pressed && s.dim,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          style={[s.text, { color: active ? bg : tint, fontSize: 13 }]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View
                  style={[
                    s.navigation,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                  ]}
                >
                  {direction("←", "Move left", "chevron-back", cursor === 0)}
                  <View style={{ flex: 1 }}>
                    {direction("↑", "Previous expression", "chevron-up", !history.length)}
                    {direction("↓", "Next expression", "chevron-down", !history.length)}
                  </View>
                  {direction("→", "Move right", "chevron-forward", cursor >= inputs.length)}
                </View>
                <View style={[s.digits, s.fill]}>
                  {["∫", "Σ"].map((symbol, i) => (
                    <Pressable
                      key={symbol}
                      accessibilityRole="button"
                      accessibilityLabel={i ? "Sum" : "Integral"}
                      style={({ pressed }) => [
                        s.key,
                        s.raised,
                        { backgroundColor: palette.surfaceTint, borderColor: "transparent" },
                        pressed && s.dim,
                      ]}
                      onPress={() => press(symbol)}
                    >
                      <Text style={[s.text, { color: accent, fontSize: 18 }]}>{i ? "Σ" : "∫ dx"}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <View style={s.digits}>{keypad(functions, true)}</View>
              <View style={s.digits}>{keypad(numbers)}</View>
            </>
          )}
          </>}
        </View>
      </KeyboardScrollView>
      {!!panel && (
        <Modal
          transparent
          visible
          animationType={reduced ? "none" : "fade"}
          onRequestClose={() => setPanel(null)}
        >
          <View style={s.shade}>
            <Pressable
              accessibilityLabel="Dismiss panel"
              accessibilityRole="button"
              style={StyleSheet.absoluteFill}
              onPress={() => setPanel(null)}
            />
            <View style={[s.panel, { backgroundColor: palette.surface }]}>
              <View style={s.bar}>
                <Text style={[s.panelTitle, { color: fg }]}>{panel}</Text>
                {control("close-circle-outline", "Close", () => setPanel(null))}
              </View>
              <ScrollView showsVerticalScrollIndicator={false}>
                {panel === "Calculator tools" ? shortcuts.map(([key, icon, detail]) => (
                  <Pressable key={key} accessibilityRole="radio" accessibilityState={{checked:key===quick}}
                    onPress={() => {setQuick(key);setPanel(null);void selectionAsync();}}
                    style={[s.item, {flexDirection:"row",alignItems:"center",gap:14}]}>
                    <View style={[s.control,{backgroundColor:palette.surfaceMuted,borderRadius:15}]}>
                      <Ionicons name={icon} size={21} color={accent}/>
                    </View>
                    <View style={{flex:1,gap:3}}>
                      <Text style={[s.text,{color:key===quick?accent:fg}]}>{key}</Text>
                      <Text style={[s.detail,{color:palette.textMuted}]}>{detail}</Text>
                    </View>
                    <Ionicons name={key===quick?"checkmark-circle":"chevron-forward"} size={19}
                      color={key===quick?accent:palette.textMuted}/>
                  </Pressable>
                )) : panel === "Settings" ? (
                  <>
                    <View style={s.item}>
                      <Text style={[s.text, { color: fg }]}>Angle unit</Text>
                      <OptionStrip
                        choices={["DEG", "RAD", "GRA"] as const}
                        selected={angle}
                        onChange={(v) => {
                          setAngle(v);
                          setAnswer(null);
                          setError("");
                        }}
                      />
                    </View>
                    <View style={s.item}>
                      <Text style={[s.text, { color: fg }]}>Output</Text>
                      <OptionStrip
                        choices={["Decimal", "Fraction"]}
                        selected={fraction ? "Fraction" : "Decimal"}
                        onChange={(v) => setFraction(v === "Fraction")}
                      />
                      <OptionStrip
                        choices={["Auto", "SCI", "ENG"] as const}
                        selected={notation}
                        onChange={setNotation}
                      />
                      <Text style={[s.detail, { color: palette.textMuted }]}>
                        SCI uses scientific notation. ENG uses powers of 1,000. A simple fraction takes
                        priority when selected.
                      </Text>
                    </View>
                    <View style={s.item}>
                      <Text style={[s.text, { color: fg }]}>Implied multiplication</Text>
                      <OptionStrip
                        choices={["Left to right", "Group first"]}
                        selected={impliedFirst ? "Group first" : "Left to right"}
                        onChange={(v) => {
                          setImpliedFirst(v === "Group first");
                          setAnswer(null);
                          setError("");
                        }}
                      />
                      <Text style={[s.detail, { color: fg }]}>
                        {impliedFirst ? "1 ÷ 2π = 1 ÷ (2 × π)" : "1 ÷ 2π = (1 ÷ 2) × π"}
                      </Text>
                    </View>
                    <View style={s.item}>
                      <Text style={[s.text, { color: fg }]}>Adding a percentage</Text>
                      <OptionStrip
                        choices={["Relative", "Literal"]}
                        selected={relativePercent ? "Relative" : "Literal"}
                        onChange={(v) => {
                          setRelativePercent(v === "Relative");
                          setAnswer(null);
                          setError("");
                        }}
                      />
                      <Text style={[s.detail, { color: fg }]}>
                        {relativePercent ? "100 + 20% = 120" : "100 + 20% = 100.2"}
                      </Text>
                    </View>
                  </>
                ) : panel === "History" ? (
                  <>
                    {!history.length && (
                      <Text style={[s.detail, { color: fg }]}>Your calculations will appear here.</Text>
                    )}
                    {history.map((entry, i) => (
                      <Pressable
                        key={i}
                        accessibilityRole="button"
                        onPress={() => recall(entry, i)}
                        style={s.item}
                      >
                        <Text style={[s.detail, { color: fg }]}>
                          {entry.inputs.join("")} · {entry.angle}
                        </Text>
                        <Text style={[s.panelTitle, { color: fg }]}>{displayNumber(entry.value)}</Text>
                      </Pressable>
                    ))}
                    {!!history.length && (
                      <Pressable
                        accessibilityRole="button"
                        style={s.item}
                        onPress={() => {
                          setHistory([]);
                          setPosition(-1);
                          setPanel(null);
                        }}
                      >
                        <Text style={[s.text, { color: palette.error }]}>Clear history</Text>
                      </Pressable>
                    )}
                  </>
                ) : panel === "Angle unit" ? (
                  angles.map(([code, name, example]) => (
                    <Pressable
                      key={code}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: code === angle }}
                      style={[s.item, s.bar]}
                      onPress={() => {
                        setAngle(code);
                        setPanel(null);
                        setAnswer(null);
                        setError("");
                      }}
                    >
                      <Ionicons
                        name={code === angle ? "radio-button-on" : "radio-button-off"}
                        size={20}
                        color={code === angle ? accent : fg}
                      />
                      <Text style={[s.text, s.fill, { color: fg }]}>{name}</Text>
                      <Text style={[s.detail, { color: fg }]}>{example}</Text>
                    </Pressable>
                  ))
                ) : panel === "Calculator guide" ? (
                  help.map(([label, copy]) => (
                    <View style={s.item} key={label}>
                      <Text style={[s.text, { color: fg }]}>{label}</Text>
                      <Text style={[s.detail, { color: fg }]}>{copy}</Text>
                    </View>
                  ))
                ) : (
                  ["A", "B", "C", "D", "F", "X", "Y", "M"].map((name) => (
                    <Pressable
                      key={name}
                      accessibilityRole="button"
                      style={s.item}
                      onPress={() => {
                        if (panel === "Store result") setValues((v) => ({ ...v, [name]: store }));
                        else press(name);
                        setPanel(null);
                      }}
                    >
                      <Text style={[s.text, { color: fg }]}>
                        {name + " = " + displayNumber(values[name] ?? 0)}
                      </Text>
                    </Pressable>
                  ))
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1 },
  frame: { width: "100%", maxWidth: 560, alignSelf: "center", gap: 6, paddingBottom: 7 },
  fill: { flex: 1 },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 5 },

  control: { width: 40, minHeight: 42, alignItems: "center", justifyContent: "center" },
  indicator: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 6,
    minHeight: 39,
  },
  text: { fontFamily: theme.font.semibold, fontSize: 14 },
  dim: { opacity: 0.6 },
  lcd: { flexGrow: 1, borderRadius: 16, paddingHorizontal: 14, paddingBottom: 10, overflow: "hidden" },
  input: { fontFamily: mono },
  expression: { alignItems: "center", flexGrow: 1 },
  caret: { width: 2, height: 26 },
  answer: {
    fontFamily: theme.font.display,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
    minHeight: 42,
    paddingRight: 3,
  },
  error: {
    fontFamily: mono,
    minHeight: 42,
    fontSize: 14,
    textAlign: "right",
    color: "#9C2521",
    lineHeight: 19,
    paddingVertical: 3,
  },
  keyRow: { flexDirection: "row", alignItems: "stretch", gap: 5 },
  navigation: { flex: 1.8, flexDirection: "row", borderRadius: 22, borderWidth: 1, minWidth: 132 },
  keyCell: { flex: 1, minWidth: 0 },
  legend: {
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "space-between",
    flexDirection: "row",
    paddingHorizontal: 2,
    marginBottom: 2,
  },
  legendLabel: { fontFamily: theme.font.semibold, fontSize: 10, flexShrink: 1 },
  key: { flex: 1, alignItems: "center", justifyContent: "center", minWidth: 0, paddingHorizontal: 3 },
  raised: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  down: { transform: [{ scale: 0.96 }], opacity: 0.68 },
  keyText: { textAlign: "center", fontVariant: ["tabular-nums"] },

  digits: { gap: 6 },

  shade: { flex: 1, backgroundColor: "rgba(0,0,0,0.52)", justifyContent: "center", padding: 20 },
  panel: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 440,
    maxHeight: "80%",
    borderRadius: 20,
    paddingHorizontal: 19,
    paddingVertical: 12,
  },
  panelTitle: { fontFamily: theme.font.displayStrong, fontSize: 19 },
  item: { borderTopWidth: 1, borderTopColor: "#88888855", paddingVertical: 15, gap: 7 },
  detail: { fontFamily: theme.font.body, fontSize: 14, lineHeight: 20, opacity: 0.83 },
});
