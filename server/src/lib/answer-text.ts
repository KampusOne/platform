/**
 * An answer as the app can draw it. The app knows no quote blocks and only part of LaTeX, and an installed version
 * never learns more, so the server says the rest in what it knows. Code keeps every sign.
 */
const signs: Record<string, string> = {
  rightleftharpoons: "⇌", leftrightharpoons: "⇌", longrightarrow: "→", longleftarrow: "←", Longrightarrow: "⇒", Longleftrightarrow: "⇔", mapsto: "↦", uparrow: "↑", downarrow: "↓", gets: "←",
  dots: "…", dotsc: "…", dotsb: "⋯", vdots: "⋮", ddots: "⋱", mid: "|", colon: ":", because: "∵", ell: "ℓ", hbar: "ħ", Re: "ℜ", Im: "ℑ", prime: "′", dagger: "†", bullet: "•", star: "⋆", circledast: "⊛",
  triangle: "△", square: "□", Box: "□", blacksquare: "∎", cong: "≅", simeq: "≃", ll: "≪", gg: "≫", geqslant: "≥", leqslant: "≤", wedge: "∧", vee: "∨", lnot: "¬", oplus: "⊕", otimes: "⊗", setminus: "∖", varnothing: "∅",
  supset: "⊃", supseteq: "⊇", subsetneq: "⊊", ni: "∋", models: "⊨", vdash: "⊢", top: "⊤", bot: "⊥", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉", sphericalangle: "∢", measuredangle: "∡", lbrace: "{", rbrace: "}", lbrack: "[", rbrack: "]",
  nonumber: "", notag: "", hline: "", centering: "", scriptstyle: "", large: "", Large: "", small: "",
};
/** The content of the braces that open at this place. */
function braced(text: string, at: number) {
  let depth = 0;
  for (let index = at; index < text.length && index - at < 4_000; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === "{") depth++;
    else if (text[index] === "}" && --depth === 0) return { inner: text.slice(at + 1, index), end: index + 1 };
  }
  return null;
}
/** Takes a command off what it holds: \boxed{x = 2} is x = 2. */
function open(text: string, names: string, say: (inner: string) => string = (inner) => inner) {
  const command = new RegExp("\\\\(?:" + names + ")\\s*(?=\\{)", "g");
  for (let round = 0; round < 60; round++) {
    command.lastIndex = 0;
    let changed = false;
    for (let found = command.exec(text); found; found = command.exec(text)) {
      const held = braced(text, found.index + found[0].length);
      if (!held) continue;
      text = text.slice(0, found.index) + say(held.inner) + text.slice(held.end);
      changed = true;
      break;
    }
    if (!changed) return text;
  }
  return text;
}
const relation = "=|<|>|≤|≥|≈|≠|\\\\(?:leq?|geq?|approx|equiv|neq?|to|(?:Long|long)?[Rr]ightarrow|implies|iff|sim|propto)\\b";
/** x² & if x > 0 becomes "x², if x > 0", and x + y &= 5 stays an equation. */
const joined = (row: string) => row.replace(new RegExp("\\s*&\\s*(?=" + relation + ")", "g"), " ").replace(new RegExp("(" + relation + ")\\s*&\\s*", "g"), "$1 ").replace(/\s*,?\s*&\s*/g, ", ");
const formula = (body: string) => {
  let text = body
    .replace(/\\left\s*([[(|])\s*\\begin\{array\}\s*(?:\{[^{}]*\})?([\s\S]*?)\\end\{array\}\s*\\right\s*[\])|]/g, (_, side: string, inner: string) => { const kind = side === "[" ? "bmatrix" : side === "(" ? "pmatrix" : "vmatrix"; return "\\begin{" + kind + "}" + inner + "\\end{" + kind + "}"; })
    .replace(/(?:\\left\s*\\\{\s*)?\\begin\{(?:d|r)?cases\*?\}([\s\S]*?)\\end\{(?:d|r)?cases\*?\}(?:\s*\\right\s*\.)?/g, (_, inner: string, at: number, whole: string) => (/\S/.test(whole.slice(0, at).replace(/^[\s\S]*\\\\/, "")) ? "\\\\ " : "") + inner.trim().split("\\\\").map(joined).join("\\\\"))
    .replace(/\\begin\{array\}\s*(?:\{[^{}]*\})?|\\end\{array\}|\\(?:begin|end)\{(?:equation|multline|eqnarray|flalign|alignat|displaymath|math|center)\*?\}(?:\{\d+\})?/g, "");
  text = open(text.replace(/\\(?:under|over)brace\s*(\{[^{}]*\})\s*[_^]\s*\{([^{}]*)\}/g, (_, inner: string, label: string) => inner.slice(1, -1) + " \\text{ (" + label.replace(/\\text|[{}]/g, "") + ")}"), "boxed|fbox|underline|underbrace|overbrace|cancel|bcancel|xcancel|smash|ensuremath|boldsymbol|bm|mathstrut|displaylines");
  text = open(text, "mbox|textnormal|textrm|textit|textsf|texttt|emph|mathsf|mathtt|mathscr|mathfrak|pmb", (inner) => "\\text{" + inner + "}");
  text = open(text, "phantom|hphantom|vphantom|hspace\\*?|vspace\\*?|label|color", () => " ");
  text = open(text, "tag\\*?", (inner) => " \\text{ (" + inner.replace(/[()]/g, "") + ")}");
  text = open(text, "xrightarrow(?:\\[[^\\]]*\\])?", (inner) => " → " + (inner.trim() ? "\\text{(" + inner.replace(/[{}\\]/g, "") + ")} " : ""));
  // Chemistry: \ce{2H2O <=> 2H2 + O2}.
  text = open(text, "ce", (inner) => inner.replace(/<=>|<->/g, "⇌").replace(/->/g, "→").replace(/([A-Za-z)\]])(\d+)/g, "$1_{$2}").replace(/\^(\d*[+-])/g, "^{$1}"));
  return text.replace(/\\(?:big|Big|bigg|Bigg)[lrm]?(?![A-Za-z])/g, "").replace(/\\([A-Za-z]+)/g, (whole, word: string) => Object.prototype.hasOwnProperty.call(signs, word) ? signs[word]! : whole);
};
const math = /(\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|(?<![\w$\\])\$[^$\n]+\$(?!\d))/;
/** Rows stand below each other in a formula of its own, and follow each other inside a line of text. */
const drawn = (part: string, inline: boolean) => {
  const edge = part.startsWith("$") && !part.startsWith("$$") ? 1 : 2, body = formula(part.slice(edge, -edge));
  return part.slice(0, edge) + (inline && !/\\begin\{[bpvV]?matrix\}/.test(body) ? body.replace(/(^|[=:])\s*\\\\\s*/g, "$1 ").replace(/\s*[,;]?\s*\\\\\s*/g, "; ") : body) + part.slice(-edge);
};
/** A formula that stands outside of its marks gets them, or the app shows its commands. */
const outside = (text: string, change: (piece: string) => string) => text.split(math).map((piece, at) => (at % 2 ? piece : change(piece))).join("");
const marked = (text: string) => outside(outside(text, (piece) => piece.replace(/^[ \t]*\\begin\{((?:align(?:ed)?|gather(?:ed)?|split|(?:d|r)?cases|equation|multline)\*?)\}[\s\S]*?\\end\{\1\}[ \t]*$/gm, (whole) => "\\[\n" + whole.trim() + "\n\\]")), (piece) => open(piece, "boxed", (inner) => "\\(" + inner + "\\)"));
export function drawable(answer: string) {
  return answer.split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/).map((part, index) => {
    if (index % 2) return part;
    const plain = part.replace(/^[ \t]*>(?:[ \t]*>)*(?:[ \t]|(?=\n|$))/gm, "");
    if (!plain.includes("\\") && !plain.includes("$")) return plain;
    // A gap between two rows, \\[4pt], looks like the start of a formula.
    const pieces = marked(plain.replace(/\\\\\s*\[\s*-?[\d.]+\s*(?:pt|em|ex|mm|cm|in|px|mu)\s*\]/g, "\\\\")).split(math);
    let text = pieces[0]!;
    for (let at = 1; at < pieces.length; at += 2) {
      const piece = pieces[at]!, rest = pieces[at + 1]!, starts = /^(?:\\\[|\$\$)/.test(piece) && /(?:^|\n)[ \t]*$/.test(text), ends = /^[ \t]*[.,;:]?[ \t]*(?:\n|$)/.test(rest) && (rest.includes("\n") || at + 2 >= pieces.length);
      // Words behind a formula of its own go to the next line. The app would take them for a part of it.
      text += drawn(piece, !starts) + (starts && !ends ? "\n" + rest.replace(/^[ \t]+/, "") : rest);
    }
    return text;
  }).join("");
}
