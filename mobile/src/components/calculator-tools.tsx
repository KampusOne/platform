import { Ionicons } from "@expo/vector-icons";
import { setStringAsync } from "expo-clipboard";
import { useEffect, useState } from "react";
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";
import { calculate, displayNumber, type CalculatorScope, type NumberNotation } from "@/src/lib/calculator";
import {
  bracketRoot, physicsLaws, solvePhysics,
  quadratic,
  matrix,
  matrixModes,
  expandBinomial,
  binomialProbability,
  type MatrixMode,
} from "@/src/lib/scientific-solvers";
import { theme } from "@/src/theme";
import { ResponsiveInput } from "./responsive-input";
import { useToast } from "./toast";

export const calculatorModes = ["Standard", "Quadratic", "Binomial", "Matrix", "Equation", "Physics"] as const;
export type CalculatorMode = (typeof calculatorModes)[number];

export function OptionStrip<T extends string>({
  choices,
  selected,
  onChange,
  wrap = false,
}: {
  choices: readonly T[];
  selected: T;
  onChange: (v: T) => void;
  wrap?: boolean;
}) {
  const { theme: t } = useAppearance();
  return (
    <View
      accessibilityRole="radiogroup"
      style={[s.strip, { backgroundColor: t.surfaceMuted, flexWrap: wrap ? "wrap" : "nowrap" }]}
    >
      {choices.map((key) => {
        const active = key === selected;
        return (
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            key={key}
            onPress={() => onChange(key)}
            style={({ pressed }) => [
              s.option,
              {
                backgroundColor: active ? t.surface : "transparent",
                flexBasis: wrap ? (choices.length===6 || choices.length===12 ? "30%" : "21%") : 0,
                borderColor: active ? t.border : "transparent",
                opacity: pressed ? 0.6 : 1,
              },
            ]}
          >
            <Text
              adjustsFontSizeToFit
              numberOfLines={1}
              style={[s.control, { color: active ? t.accentText : t.textMuted }]}
            >
              {key}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const exponent = (x: number) => String(x).replace(/\d/g, (d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]!);
function polynomial(values: number[], format: (n: number) => string) {
  let expr = "";
  values.forEach((v, i) => {
    if (!v) return;
    const power = values.length - i - 1;
    const sign = expr ? (v < 0 ? " − " : " + ") : v < 0 ? "−" : "";
    const factor = power && Math.abs(v) === 1 ? "" : format(Math.abs(v));
    expr += sign + factor + (power ? "x" + (power > 1 ? exponent(power) : "") : "");
  });
  return expr || "0";
}

type ToolMode = Exclude<CalculatorMode, "Standard">;
type Output = { caption: string; lines: string[]; grid?: string[][] };
export function CalculatorTools({
  mode,
  scope,
  fraction,
  notation,
}: {
  mode: ToolMode;
  scope: CalculatorScope;
  fraction: boolean;
  notation: NumberNotation;
}) {
  const { theme: t } = useAppearance(),
    toast = useToast();
  const [values, write] = useState<Record<string, string>>({});
  const [category,setCategory]=useState("Force");
  const law=physicsLaws.find(x=>x.title===category)!;
  const [op, setOp] = useState<MatrixMode>("det A");
  const [size, setSize] = useState("2 × 2");
  const [kind, setKind] = useState("Expand");
  const [error, setError] = useState(""),
    [out, setOut] = useState<Output | null>(null);
  useEffect(() => {
    setOut(null);
    setError("");
  }, [fraction, notation, scope.angle, scope.impliedFirst, scope.relativePercent]);
  const n = Number(size[0]);
  const expansion = kind === "Expand";
  const rhs = op === "Ax = b" ? "b" : op.endsWith("B") ? "B" : null;
  const keys = mode === "Quadratic" ? ["a", "b", "c"] : expansion ? ["a", "b", "n"] : ["n", "p", "k"];
  const names: Record<string, string> = {
    n: expansion ? "Power n" : "Trials n",
    p: "Chance p",
    k: "Successes k",
  };
  const format = (value: number) => displayNumber(value, fraction, notation);
  function reset() {
    setOut(null);
    setError("");
  }
  function value(id: string) {
    const raw = values[id]?.trim();
    if (!raw) throw Error("Enter a value for " + id + ".");
    try {
      return calculate(raw, scope);
    } catch (e) {
      throw Error(id + " · " + (e instanceof Error ? e.message : "Check the value."));
    }
  }
  function sample() {
    reset();
    if(mode==="Equation") write({equation:"x^3 - 2x = 5",lower:"2",upper:"3"});
    else if(mode==="Physics") write(Object.fromEntries(law.example.map((v,i)=>["f"+i,v])));
    else if (mode === "Matrix") {
      const M: Record<string, string> = {};
      for (let i = 1; i <= n; i++)
        for (let j = 1; j <= n; j++) {
          M["A" + i + j] = i === j ? "2" : Math.abs(i - j) === 1 ? "−1" : "0";
          M["B" + i + j] = i === j ? "1" : "0";
          M["b" + i + "1"] = String(i);
        }
      write(M);
    } else if (mode === "Quadratic") write({ a: "1", b: "-5", c: "6" });
    else write(expansion ? { a: "2", b: "-1", n: "3" } : { n: "10", p: "0.5", k: "4" });
  }
  function solve() {
    Keyboard.dismiss();
    reset();
    try {
      if(mode==="Physics"){
        const answer=solvePhysics(law,law.fields.map((_,i)=>values["f"+i]?.trim()?value("f"+i):null));
        setOut({caption:answer.name,lines:[(format(answer.result)+" "+answer.unit).trim()]});
      }else if(mode==="Equation"){
        const equation=(values.equation??"").trim().replace(/(?<![a-z])x(?![a-z])/g,"X");
        const [lhs,rhs,...rest]=equation.split("=");
        if(!lhs?.trim()||!rhs?.trim()||rest.length||!equation.includes("X"))
          throw Error("Enter an equation in x, such as 3x + 4 = 10.");
        if(/∫|Σ|integral|sum|diff/.test(equation))throw Error("Simplify calculus terms in Standard first.");
        const root=bracketRoot(X=>{
          const context={...scope,values:{...scope.values,X}};
          return calculate(lhs,context)-calculate(rhs,context);
        },value("lower"),value("upper"));
        setOut({caption:"One real root",lines:["x ≈ "+format(root)]});
      }else if (mode === "Quadratic") {
        const r = quadratic(value("a"), value("b"), value("c"));
        if (r.kind === "complex") {
          const imag = (r.imaginary === 1 ? "" : format(r.imaginary)) + "i";
          setOut({
            caption: "Complex roots",
            lines: ["x₁ = " + format(r.real) + " + " + imag, "x₂ = " + format(r.real) + " − " + imag],
          });
        } else
          setOut({
            caption: r.kind === "real" ? "Two real roots" : "Repeated root",
            lines:
              r.kind === "real"
                ? ["x₁ = " + format(r.first), "x₂ = " + format(r.second)]
                : ["x = " + format(r.first)],
          });
      } else if (mode === "Matrix") {
        const read = (name: string) =>
          Array.from({ length: n }, (_, i) =>
            Array.from({ length: name === "b" ? 1 : n }, (_, j) => value(name + (i + 1) + (j + 1))),
          );
        const result = matrix(op, read("A"), rhs ? read(rhs) : []);
        setOut({
          caption: rhs === "b" ? "Solution vector x" : op,
          lines: [],
          grid: result.map((row) => row.map(format)),
        });
      } else if (expansion) {
        const a = value("a"),
          b = value("b"),
          power = value("n");
        setOut({ caption: "Expanded form", lines: [polynomial(expandBinomial(a, b, power), format)] });
      } else {
        const trials = value("n"),
          p = value("p"),
          k = value("k");
        const r = binomialProbability(trials, p, k);
        setOut({
          caption: "Binomial distribution",
          lines: [
            "P(X = " + k + ") = " + format(r.exact),
            "P(X ≤ " + k + ") = " + format(r.atMost),
            "P(X ≥ " + k + ") = " + format(r.atLeast),
          ],
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the numbers.");
    }
  }
  function field(id: string) {
    return (
      <ResponsiveInput
        key={id}
        accessibilityLabel={mode==="Physics"?law.fields[Number(id.slice(1))]?.[0]??id:id}
        maxLength={id==="equation"?96:36}
        value={values[id] ?? ""}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={mode==="Physics"?"?":id==="equation"?"3x + 4 = 10":id}
        placeholderTextColor={t.textMuted}
        selectTextOnFocus
        keyboardType={id === "n" || id === "k" ? "number-pad" : "default"}
        style={[s.cell, ...(id==="equation"?[{flexBasis:50}]:[]), { color: t.text, borderColor: t.border, backgroundColor: t.surface }]}
        onChangeText={(v) => {
          reset();
          write((old) => ({ ...old, [id]: v }));
        }}
      />
    );
  }
  function grid(name: string) {
    return (
      <View key={name} style={s.group}>
        <Text style={[s.label, { color: t.text }]}>
          {name === "b" ? "Right-hand side b" : "Matrix " + name}
        </Text>
        {Array.from({ length: n }, (_, i) => (
          <View key={i} style={s.row}>
            {Array.from({ length: name === "b" ? 1 : n }, (_, j) => field(name + (i + 1) + (j + 1)))}
          </View>
        ))}
      </View>
    );
  }
  const title =
    mode==="Equation"?"Solve for x":mode==="Physics"?law.formula:
    mode === "Quadratic"
      ? "ax² + bx + c = 0"
      : mode === "Matrix"
        ? op
        : expansion
          ? "(ax + b)ⁿ"
          : "X ∼ Bin(n, p)";
  const subtitle =
    mode==="Equation"?"Enter a continuous equation. Choose bounds where the two sides switch order.":
    mode==="Physics"?"Use the units shown and leave one field empty.":mode === "Quadratic"
      ? "Enter the coefficients of x², x and the constant."
      : mode === "Matrix"
        ? "Use a fraction like 1/2 or a signed number in each cell."
        : expansion
          ? "Enter an integer power between 0 and 50."
          : "Enter the number of trials, chance of success and successes.";
  return (
    <View style={s.body}>
      <View style={[s.head, { backgroundColor: t.surfaceTint, borderColor: t.border }]}>
        <Text style={[s.formula, { color: t.text }]}>{title}</Text>
        <Text style={[s.hint, { color: t.textMuted }]}>{subtitle}</Text>
      </View>
      {mode==="Physics" && <OptionStrip wrap choices={physicsLaws.map(l=>l.title)} selected={category}
        onChange={v=>{reset();write({});setCategory(v);}}/>}
      {mode === "Matrix" && (
        <>
          <OptionStrip
            choices={["2 × 2", "3 × 3", "4 × 4"]}
            selected={size}
            onChange={(v) => {
              reset();
              setSize(v);
            }}
          />
          <OptionStrip
            choices={matrixModes}
            selected={op}
            wrap
            onChange={(v) => {
              reset();
              setOp(v);
            }}
          />
        </>
      )}
      {mode === "Binomial" && (
        <OptionStrip
          choices={["Expand", "Probability"]}
          selected={kind}
          onChange={(v) => {
            reset();
            write({});
            setKind(v);
          }}
        />
      )}
      <View style={s.row}>
        <Pressable accessibilityRole="button" onPress={sample} style={s.tap}>
          <Text style={[s.label, { color: t.accentText }]}>Try an example</Text>
        </Pressable>
        <View style={s.flex} />
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            write({});
            reset();
          }}
          style={s.tap}
        >
          <Text style={[s.label, { color: t.textMuted }]}>Clear</Text>
        </Pressable>
      </View>
      {mode==="Equation"?(
        <View style={s.group}>
          <Text style={[s.label,{color:t.text}]}>Equation</Text>
          {field("equation")}
          <View style={s.row}>
            {["lower","upper"].map(bound=><View key={bound} style={[s.group,s.flex]}>
              <Text style={[s.label,{color:t.text}]}>{bound==="lower"?"Lower bound":"Upper bound"}</Text>
              {field(bound)}
            </View>)}
          </View>
        </View>
      ):mode==="Physics"?(
        <View style={s.group}>
          {law.fields.map(([name,unit],i)=><View key={name} style={s.row}>
            <Text style={[s.label,s.flex,{color:t.text}]}>{name}{unit?" ("+unit+")":""}</Text>
            {field("f"+i)}
          </View>)}
        </View>
      ):mode === "Matrix" ? (
        <>
          {grid("A")}
          {!!rhs && grid(rhs)}
        </>
      ) : (
        <View style={s.row}>
          {keys.map((name) => (
            <View key={name} style={[s.group, s.flex]}>
              <Text adjustsFontSizeToFit numberOfLines={1} style={[s.label, { color: t.text }]}>
                {names[name] ?? name}
              </Text>
              {field(name)}
            </View>
          ))}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={[s.hint, { color: t.error }]}>
          {error}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={solve}
        style={({ pressed }) => [s.cta, { backgroundColor: t.deepBrand, opacity: pressed ? 0.74 : 1 }]}
      >
        <Text style={[s.label, { color: "#fff" }]}>
          {mode === "Quadratic"
            ? "Find roots"
            : mode === "Binomial" && expansion
              ? "Expand expression"
              : "Calculate"}
        </Text>
        <Ionicons name="arrow-forward" size={18} color="#fff" />
      </Pressable>
      {out && (
        <View
          style={[s.head, { backgroundColor: t.surface, borderColor: t.border }]}
          accessibilityLiveRegion="polite"
        >
          <View style={s.row}>
            <Text style={[s.label, s.flex, { color: t.accentText }]}>{out.caption}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy result"
              style={s.tap}
              onPress={() =>
                void setStringAsync((out.grid?.map((r) => r.join("\t")) ?? out.lines).join("\n"))
                  .then(() => toast("Copied"))
                  .catch(() => toast("Could not copy", "error"))
              }
            >
              <Ionicons name="copy-outline" size={20} color={t.text} />
            </Pressable>
          </View>
          {out.lines.map((line) => (
            <Text key={line} selectable style={[s.answer, { color: t.text }]}>
              {line}
            </Text>
          ))}
          {out.grid && (
            <ScrollView horizontal>
              {out.grid[0]?.map((_, i) => (
                <View key={i}>
                  {out.grid!.map((row, j) => (
                    <Text key={j} selectable style={[s.answer, s.number, { color: t.text }]}>
                      {row[i]}
                    </Text>
                  ))}
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  body: { gap: 14, paddingVertical: 6, paddingHorizontal: 4, paddingBottom: 20 },
  strip: { flexDirection: "row", padding: 4, gap: 2, borderRadius: 13 },
  option: {
    minHeight: 40,
    flexGrow: 1,
    minWidth: 0,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 2,
  },
  control: { fontSize: 13, fontFamily: theme.font.semibold },
  formula: { fontSize: 29, fontFamily: theme.font.displayStrong },
  label: { fontSize: 15, fontFamily: theme.font.semibold },
  hint: { fontSize: 14, lineHeight: 20, fontFamily: theme.font.body },
  head: { borderRadius: 17, borderWidth: 1, padding: 17, gap: 7 },
  group: { gap: 7 },
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: 7 },
  tap: { minHeight: 40, minWidth: 40, justifyContent: "center", alignItems: "center" },
  cell: {
    minWidth: 0,
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 50,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 6,
    textAlign: "center",
    fontFamily: theme.font.medium,
    fontSize: 16,
  },
  cta: {
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
  },
  answer: { fontSize: 19, fontVariant: ["tabular-nums"], fontFamily: theme.font.display, lineHeight: 29 },
  number: { paddingHorizontal: 11, textAlign: "right", paddingVertical: 3 },
});
