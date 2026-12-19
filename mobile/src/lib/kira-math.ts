// A bounded native notation renderer. No HTML, WebView, external scripts or fonts.
export type MathSegment =
  | { kind: "text"; value: string }
  | { kind: "fraction"; numerator: string; denominator: string };

const upper: Record<string, string> = {};
const lower: Record<string, string> = {};
for (const [plain, mapped, target] of [
  ["0123456789+-=()abcdefghijklmnoprstuvwxyz", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ", upper],
  ["0123456789+-=()aehijklmnoprstuvx", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ", lower],
] as const) {
  [...plain].forEach((symbol, i) => { target[symbol] = mapped[i]!; });
}

const notation: Record<string, string> = {
  alpha:"α", beta:"β", gamma:"γ", delta:"δ", epsilon:"ε", varepsilon:"ε", zeta:"ζ", eta:"η",
  theta:"θ", vartheta:"ϑ", iota:"ι", kappa:"κ", lambda:"λ", mu:"μ", nu:"ν", xi:"ξ", pi:"π",
  rho:"ρ", sigma:"σ", tau:"τ", upsilon:"υ", phi:"φ", varphi:"φ", chi:"χ", psi:"ψ", omega:"ω",
  Gamma:"Γ", Delta:"Δ", Theta:"Θ", Lambda:"Λ", Xi:"Ξ", Pi:"Π", Sigma:"Σ", Phi:"Φ", Psi:"Ψ", Omega:"Ω",
  div:"÷", cdot:"·", times:"×", pm:"±", mp:"∓", circ:"°", degree:"°", ast:"∗",
  ge:"≥", geq:"≥", le:"≤", leq:"≤", neq:"≠", ne:"≠", approx:"≈", sim:"∼", equiv:"≡",
  infty:"∞", propto:"∝", sum:"∑", prod:"∏", int:"∫", iint:"∬", iiint:"∭", oint:"∮",
  partial:"∂", nabla:"∇", to:"→", rightarrow:"→", leftarrow:"←", leftrightarrow:"↔",
  Rightarrow:"⇒", Leftarrow:"⇐", Leftrightarrow:"⇔", implies:"⇒", iff:"⇔", therefore:"∴",
  in:"∈", notin:"∉", subset:"⊂", subseteq:"⊆", cup:"∪", cap:"∩", emptyset:"∅",
  forall:"∀", exists:"∃", neg:"¬", land:"∧", lor:"∨", perp:"⊥", parallel:"∥", angle:"∠",
  ldots:"…", cdots:"⋯", vert:"|", Vert:"‖", lvert:"|", rvert:"|", langle:"⟨", rangle:"⟩",
  quad:" ", qquad:" ", left:"", right:"", limits:"", displaystyle:"", textstyle:"", big:"", Big:"",
};

function script(marker: string, value: string) {
  if (marker === "^" && value === "°") return value;
  const map = marker === "^" ? upper : lower;
  const symbols = [...value];
  // Retain unsupported exponents and indices explicitly instead of changing meaning.
  return symbols.every(symbol => map[symbol]) ? symbols.map(symbol => map[symbol]).join("") :
    marker + (symbols.length > 1 ? "(" + value + ")" : value);
}

// Keep the row and column boundaries of small matrices inside one equation.
// A bounded match avoids runaway work on damaged or unfinished model output.
function matrices(value: string) {
  return value.replace(/\\begin\{([bpvV]?matrix)\}([\s\S]{1,1800}?)\\end\{\1\}/g,
    (_, type: string, body: string) => {
      const rows = body.split(/\\\\/).filter(row => row.trim());
      const opening = type === "pmatrix" ? "(" : type === "vmatrix" ? "|" : type === "Vmatrix" ? "‖" : "[";
      const closing = opening === "(" ? ")" : opening === "[" ? "]" : opening;
      return opening + rows.map(row => "[" + row.split("&").map(cell => cell.trim()).join(", ") + "]").join(", ") + closing;
    });
}

function canonical(input: string) {
  return matrices(input).replace(/\\(?:dfrac|tfrac|frac)\s*\{/g, "\\frac{")
    .replace(/}\s+{/g, "}{").replace(/\\[,;: ]/g, " ").replace(/\\!/g, "")
    .replace(/\\([A-Za-z]+)/g, (whole, word: string) =>
      Object.prototype.hasOwnProperty.call(notation, word) ? notation[word]! : whole);
}

export function mathToPlain(input: string) {
  let value = canonical(input);
  // Inside-out passes handle nested powers, roots and fractions. Stop early for malformed input.
  for (let pass = 0; pass < 10; pass++) {
    const before = value;
    value = value
      .replace(/\\(?:text|mathrm|mathbf|operatorname|mathit|textbf|mathcal|mathbb)\s*\{([^{}]*)\}/g, "$1")
      .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)")
      .replace(/\\sqrt\[([0-9]+)\]\s*\{([^{}]+)\}/g, (_, n: string, expr: string) => script("^", n) + "√(" + expr + ")")
      .replace(/\\sqrt\s*\{([^{}]+)\}/g, "√($1)")
      .replace(/\\sqrt\s*([0-9a-zA-Z])/g, "√$1")
      .replace(/\\binom\{([^{}]+)\}\{([^{}]+)\}/g, "C($1, $2)")
      .replace(/\\(?:vec|overrightarrow)\{([^{}]+)\}/g, "$1⃗")
      .replace(/\\hat\{([^{}]+)\}/g, "$1̂")
      .replace(/\\(?:bar|overline)\{([^{}]+)\}/g, "$1̅")
      .replace(/([_^])\{([^{}]+)\}/g, (_, marker: string, expr: string) => script(marker, expr))
      .replace(/([_^])([0-9A-Za-z°])/g, (_, marker: string, expr: string) => script(marker, expr));
    if (value === before) break;
  }
  return value.replace(/\\([A-Za-z]+)/g, "$1").replace(/\\([%{}])/g, "$1").replace(/\s+/g, " ").trim();
}

function readBraced(input: string, start: number) {
  if (input[start] !== "{") return null;
  let depth = 0;
  for (let index = start; index < input.length; index++) {
    if (input[index] === "{") depth++;
    if (input[index] === "}" && --depth === 0) return { value: input.slice(start + 1, index), end: index + 1 };
  }
  return null;
}

export function splitMath(input: string): MathSegment[] {
  const expression = canonical(input);
  const segments: MathSegment[] = [];
  const marker = "\\frac";
  let cursor = 0, depth = 0;
  for (let index = 0; index < expression.length; index++) {
    if (expression[index] === "{") depth++;
    if (expression[index] === "}") depth = Math.max(0, depth - 1);
    if (depth || !expression.startsWith(marker, index) || segments.length > 50) continue;
    const numerator = readBraced(expression, index + marker.length);
    const denominator = numerator && readBraced(expression, numerator.end);
    if (!numerator || !denominator) break;
    const before = mathToPlain(expression.slice(cursor, index));
    if (before) segments.push({ kind: "text", value: before });
    segments.push({ kind: "fraction", numerator: mathToPlain(numerator.value), denominator: mathToPlain(denominator.value) });
    cursor = denominator.end;
    index = cursor - 1;
  }
  const tail = mathToPlain(expression.slice(cursor));
  if (tail || !segments.length) segments.push({ kind: "text", value: tail });
  return segments;
}

export function equationRows(input: string) {
  return matrices(input).replace(/\\(?:begin|end)\{(?:aligned|align\*?|gathered|split)\}/g, "")
    .replace(/&/g, " ").split(/\\\\/).map(row => row.trim()).filter(Boolean);
}
