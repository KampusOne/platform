/** A small calculator for Kira. It reads arithmetic only: no names from outside, no code. */
const functions: Record<string, (...values: number[]) => number> = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10, log2: Math.log2,
  round: (value, places = 0) => Math.round(value * 10 ** places) / 10 ** places, floor: Math.floor, ceil: Math.ceil, min: Math.min, max: Math.max,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  fact: (value) => { if (!Number.isInteger(value) || value < 0 || value > 170) return NaN; let total = 1; for (let next = 2; next <= value; next++) total *= next; return total; },
  mean: (...values) => values.reduce((sum, value) => sum + value, 0) / values.length,
  sd: (...values) => { const mean = values.reduce((sum, value) => sum + value, 0) / values.length; return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1)); },
};
const turning = new Set(["sin", "cos", "tan"]), returning = new Set(["asin", "acos", "atan"]);
const constants: Record<string, number> = { pi: Math.PI, π: Math.PI, e: Math.E };

export function calculate(expression: string, degrees = false): number {
  const text = expression.replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/\*\*/g, "^").replace(/(\d),(?=\d{3}\b)/g, "$1");
  if (text.length > 400) throw new Error("Use a shorter expression.");
  const tokens = text.match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+|[a-zπ][a-z0-9]*|[-+*/^%(),!]/gi) ?? [];
  if (tokens.join("").length !== text.replace(/\s+/g, "").length) throw new Error("Only numbers, + - * / ^ ( ) and functions such as sqrt and sin work here.");
  let at = 0, depth = 0;
  const eat = (token: string) => (tokens[at] === token ? (at++, true) : false);
  const need = (token: string) => { if (!eat(token)) throw new Error("Check the brackets in this expression."); };
  const sum = (): number => { let value = product(); for (;;) { if (eat("+")) value += product(); else if (eat("-")) value -= product(); else return value; } };
  const product = (): number => { let value = signed(); for (;;) { if (eat("*")) value *= signed(); else if (eat("/")) value /= signed(); else if (eat("%")) value = tokens[at] === undefined || /^[-+*/^),]$/.test(tokens[at]!) ? value / 100 : value % signed(); else if (/^[(a-zπ]/i.test(tokens[at] ?? "")) value *= power(); else return value; } };
  const signed = (): number => eat("-") ? -signed() : eat("+") ? signed() : power();
  const power = (): number => { const base = after(); return eat("^") ? base ** signed() : base; };
  const after = (): number => { let value = single(); while (eat("!")) value = functions.fact!(value); return value; };
  const single = (): number => {
    if (++depth > 200) throw new Error("This expression is too deep.");
    const token = tokens[at++];
    if (token === undefined) throw new Error("This expression is not complete.");
    if (token === "(") { const value = sum(); need(")"); return value; }
    if (/^[\d.]/.test(token)) return Number(token);
    const name = token.toLowerCase(), run = Object.hasOwn(functions, name) ? functions[name] : undefined;
    if (run && tokens[at] === "(") {
      at++;
      const values = [sum()];
      while (eat(",")) values.push(sum());
      need(")");
      if (degrees && turning.has(name)) return run((values[0]! * Math.PI) / 180);
      return degrees && returning.has(name) ? (run(values[0]!) * 180) / Math.PI : run(...values);
    }
    if (Object.hasOwn(constants, name)) return constants[name]!;
    throw new Error("I do not know “" + token.slice(0, 20) + "”. Put the numbers in first.");
  };
  const value = sum();
  if (at !== tokens.length) throw new Error("Check this expression.");
  if (!Number.isFinite(value)) throw new Error("This has no finite answer. Check for a zero below the line or a negative root.");
  // sin(180°) leaves a trace of rounding. A real tiny value such as 3.2e-19 stays.
  return Math.abs(value) < 1e-12 && /sin|cos|tan/i.test(text) ? 0 : Number(value.toPrecision(12));
}
