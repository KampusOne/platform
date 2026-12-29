export type AngleUnit = "DEG" | "RAD" | "GRA";
export type CalculatorScope = {
  angle: AngleUnit;
  values: Record<string, number>;
  impliedFirst?: boolean;
  relativePercent?: boolean;
};
type Formula = (x: number) => number;
const incomplete = "Incomplete expression. Finish the missing number or bracket.";
const invalid = "Check the numbers and operators.";
const domain = "This expression has no real result.";
const overflow = "This number is too large.";
const requireNumber = (x: number) => {
  if (Number.isNaN(x)) throw Error(domain);
  if (!Number.isFinite(x)) throw Error(overflow);
  return x;
};
function product(n: number, count = n, combination = false) {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(count) || n < 0 || count < 0 || count > n)
    throw Error("Use whole numbers with 0 ≤ r ≤ n.");
  if (combination) count = Math.min(count, n - count);
  let result = 1;
  for (let i = 1; i <= count; i++) result = requireNumber(result * ((n - i + 1) / (combination ? i : 1)));
  return Math.round(result);
}

function apply(name: string, args: number[], factor: number): number {
  const a = args[0]!,
    b = args[1]!;
  const binary = ["nCr", "nPr", "root", "mod", "gcd", "lcm", "pow"].includes(name);
  if (args.length !== (binary ? 2 : 1) && !(name === "log" && args.length === 2))
    throw Error(binary ? "Enter two numbers separated by a comma." : "Check the number of arguments.");
  const angle = a * factor;
  const clean = (x: number) => (Math.abs(x) < 1e-15 ? 0 : x);
  switch (name) {
    case "sin":
      return clean(Math.sin(angle));
    case "cos":
      return clean(Math.cos(angle));
    case "tan": {
      if (clean(Math.cos(angle)) === 0) throw Error("Tangent is undefined at this angle.");
      return clean(Math.tan(angle));
    }
    case "asin":
      return Math.asin(a) / factor;
    case "acos":
      return Math.acos(a) / factor;
    case "atan":
      return Math.atan(a) / factor;
    case "sinh":
      return Math.sinh(a);
    case "cosh":
      return Math.cosh(a);
    case "tanh":
      return Math.tanh(a);
    case "asinh":
      return Math.asinh(a);
    case "acosh":
      return Math.acosh(a);
    case "atanh":
      return Math.atanh(a);
    case "ln":
      return Math.log(a);
    case "log":
      return b === undefined ? Math.log10(a) : a <= 0 || a === 1 || b <= 0 ? NaN : Math.log(b) / Math.log(a);
    case "sqrt":
      return Math.sqrt(a);
    case "cbrt":
      return Math.cbrt(a);
    case "root":
      return !b ? NaN : a < 0 && Math.abs(b % 2) === 1 ? -Math.pow(-a, 1 / b) : Math.pow(a, 1 / b);
    case "exp":
      return Math.exp(a);
    case "pow":
      return Math.pow(a, b);
    case "abs":
      return Math.abs(a);
    case "floor":
      return Math.floor(a);
    case "ceil":
      return Math.ceil(a);
    case "round":
      return Math.round(a);
    case "mod":
      return a % b;
    case "nCr":
      return product(a, b, true);
    case "nPr":
      return product(a, b);
    case "gcd":
    case "lcm": {
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) throw Error("Use whole numbers.");
      let p = Math.abs(a),
        q = Math.abs(b);
      while (q) [p, q] = [q, p % q];
      return name === "gcd" ? p : a && b ? Math.abs((a / p) * b) : 0;
    }
    default:
      throw Error("Unknown function.");
  }
}

/** Real-number calculator. The grammar never invokes JavaScript supplied by the user.
 * Bound both input length and evaluation work, including nested numerical integration. */
export function calculate(
  raw: string,
  { angle, values, impliedFirst = false, relativePercent = true }: CalculatorScope,
): number {
  if (raw.length > 420) throw Error("Expression too long. Use Ans to continue.");
  const source = raw
    .replace(/\s/g, "")
    .replaceAll("−", "-")
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replaceAll("√", "sqrt")
    .replaceAll("∛", "cbrt")
    .replaceAll("²", "^2")
    .replaceAll("³", "^3")
    .replaceAll("∫", "integral")
    .replaceAll("Σ", "sum");
  const tokens = source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?|Ans|nCr|nPr|[a-z]+|./g) ?? [];
  let index = 0,
    work = 0;
  const factor = angle === "RAD" ? 1 : Math.PI / (angle === "DEG" ? 180 : 200);
  const peek = () => tokens[index];
  const eat = (token: string) => {
    if (peek() !== token) return false;
    index++;
    return true;
  };
  function argumentList(): Formula[] {
    const args: Formula[] = [];
    do {
      args.push(expression());
    } while (eat(","));
    if (!eat(")")) throw Error(peek() ? invalid : incomplete);
    return args;
  }
  function primary(): Formula {
    const token = tokens[index++];
    if (!token) throw Error(incomplete);
    if (token === "(") {
      const expr = expression();
      if (!eat(")")) throw Error(peek() ? invalid : incomplete);
      return expr;
    }
    if (/^[.\d]/.test(token)) {
      if (token === "." || peek()?.startsWith(".")) throw Error(invalid);
      const value = requireNumber(Number(token));
      return () => value;
    }
    if (token === "π") return () => Math.PI;
    if (token === "e") return () => Math.E;
    if (token === "X") return (x) => x;
    if (/^(?:[ABCDFMY]|Ans)$/.test(token)) return () => values[token] ?? 0;
    if (!/^[a-z]/.test(token) || !eat("("))
      throw Error(token === ")" || token === "," || token === "E" ? incomplete : invalid);
    const args = argumentList();
    if (token === "integral" || token === "diff" || token === "sum") {
      if (args.length !== (token === "diff" ? 2 : 3))
        throw Error(
          token === "diff"
            ? "Use diff(expression, X value)."
            : "Enter an expression in X, then its lower and upper bounds.",
        );
      const evaluate = (x: number) => {
        if (++work > 10000) throw Error("Calculation limit reached. Use a smaller range.");
        return requireNumber(args[0]!(x));
      };
      return (x) => {
        const a = args[1]!(x);
        if (token === "diff") {
          const h = 1e-5 * Math.max(1, Math.abs(a));
          return (evaluate(a + h) - evaluate(a - h)) / (2 * h);
        }
        const b = args[2]!(x);
        if (token === "sum") {
          if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a > b)
            throw Error("Choose increasing whole-number bounds.");
          let total = 0;
          for (let n = a; n <= b; n++) total += evaluate(n);
          return total;
        }
        const step = (b - a) / 256;
        let total = evaluate(a) + evaluate(b);
        for (let i = 1; i < 256; i++) total += evaluate(a + i * step) * (i % 2 ? 4 : 2);
        return (total * step) / 3;
      };
    }
    return (x) =>
      requireNumber(
        apply(
          token,
          args.map((arg) => arg(x)),
          factor,
        ),
      );
  }
  function power(): Formula {
    let base = primary();
    while (peek() === "!" || peek() === "%") {
      const previous = base;
      const op = tokens[index++];
      base = op === "!" ? (x) => product(previous(x)) : (x) => previous(x) / 100;
    }
    if (eat("^")) {
      const exponent = unary();
      return (x) => requireNumber(Math.pow(base(x), exponent(x)));
    }
    return base;
  }
  function unary(): Formula {
    if (eat("-")) {
      const value = unary();
      return (x) => -value(x);
    }
    if (eat("+")) return unary();
    return power();
  }
  const implicit = () => /^[a-zABCDFMXYπ(]/.test(peek() ?? "");
  function factorGroup(): Formula {
    let left = unary();
    while (impliedFirst && implicit()) {
      const prev = left,
        right = unary();
      left = (x) => requireNumber(prev(x) * right(x));
    }
    return left;
  }
  function term(): Formula {
    let left = factorGroup();
    while (peek() === "*" || peek() === "/" || implicit()) {
      const divide = eat("/");
      if (!divide) eat("*");
      const prev = left,
        right = factorGroup();
      left = (x) => {
        const a = prev(x),
          b = right(x);
        if (divide && b === 0) throw Error("Cannot divide by zero.");
        return requireNumber(divide ? a / b : a * b);
      };
    }
    return left;
  }
  function expression(): Formula {
    let left = term();
    while (peek() === "+" || peek() === "-") {
      const sign = eat("-") ? -1 : 1;
      if (sign === 1) eat("+");
      const start = index;
      const prev = left,
        right = term();
      const relative = relativePercent && tokens[index - 1] === "%" && index - start === 2;
      left = (x) => {
        const a = prev(x);
        return requireNumber(a + sign * right(x) * (relative ? a : 1));
      };
    }
    return left;
  }
  const result = expression();
  if (index !== tokens.length) throw Error(invalid);
  return requireNumber(result(values.X ?? 0));
}

export type NumberNotation = "Auto" | "SCI" | "ENG";
export function displayNumber(value: number, fraction = false, notation: NumberNotation = "Auto") {
  // Continued fractions give small, exact-looking ratios for recurring decimals.
  if (fraction && !Number.isInteger(value)) {
    let x = Math.abs(value),
      p = 0,
      q = 1,
      a = 1,
      b = 0;
    for (let i = 0; i < 20; i++) {
      const n = Math.floor(x);
      [p, a] = [a, p + n * a];
      [q, b] = [b, q + n * b];
      if (b > 10000 || !Number.isSafeInteger(a)) break;
      if (Math.abs(a / b - Math.abs(value)) < 1e-12 && a) return (value < 0 ? "−" : "") + a + " / " + b;
      x = 1 / (x - n);
    }
  }
  if (notation !== "Auto" && value !== 0) {
    const [mantissa, exponent] = value.toExponential(12).split("e");
    const exp = Number(exponent);
    const adjusted = notation === "ENG" ? Math.floor(exp / 3) * 3 : exp;
    const digits = Number((Number(mantissa) * 10 ** (exp - adjusted)).toPrecision(13));
    return (digits + "E" + adjusted).replaceAll("-", "−");
  }
  return String(Number(value.toPrecision(13)))
    .replace("e", "E")
    .replaceAll("-", "−");
}
