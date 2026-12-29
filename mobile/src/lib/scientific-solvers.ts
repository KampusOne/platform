// All solvers are bounded and run offline. Intermediate values may be rounded,
// so singular or numerically unsafe matrices never produce an invented answer.
function finite(n: number): number {
  if (!Number.isFinite(n)) throw Error("Number out of range. Try smaller values.");
  return n === 0 ? 0 : n;
}
export function quadratic(a: number, b: number, c: number) {
  // A power-of-two scale preserves the significands of ordinary coefficients,
  // including exact repeated roots such as x² + 10x + 25.
  const max = Math.max(Math.abs(finite(a)), Math.abs(finite(b)), Math.abs(finite(c)));
  const scale = 2 ** Math.min(1023, Math.floor(Math.log2(max)));
  if (!a) throw Error("Enter a non-zero coefficient for x².");
  const A = a / scale,
    B = b / scale,
    C = c / scale;
  if (!A || (c !== 0 && A * C === 0) || (b !== 0 && B * B === 0)) throw Error("Rescale the coefficients.");
  const d = B * B - 4 * A * C;
  if (!d) {
    const root = finite(-B / (2 * A));
    return { kind: "repeated" as const, first: root, second: root };
  }
  if (d < 0)
    return {
      kind: "complex" as const,
      real: finite(-B / (2 * A)),
      imaginary: finite(Math.sqrt(-d) / (2 * Math.abs(A))),
    };
  // Avoid subtracting nearly equal numbers for the smaller root.
  const q = -0.5 * (B + (B < 0 ? -1 : 1) * Math.sqrt(d));
  const one = finite(q / A),
    two = finite(C / q);
  return { kind: "real" as const, first: Math.min(one, two), second: Math.max(one, two) };
}

/** Descending coefficients of (ax + b)^n. */
export function expandBinomial(a: number, b: number, n: number) {
  finite(a);
  finite(b);
  if (!Number.isInteger(n) || n < 0 || n > 50) throw Error("Use a whole exponent from 0 to 50.");
  let row = [1];
  for (let k = 0; k < n; k++) {
    const next = Array<number>(row.length + 1).fill(0);
    for (const [i, value] of row.entries()) {
      next[i] = finite(next[i]! + value * a);
      next[i + 1] = finite(value * b);
    }
    row = next;
  }
  return row;
}

/** Start at a mode, where the probability is largest. Normalise afterwards
 * instead of constructing large factorials or subtracting a tiny tail from 1. */
export function binomialProbability(n: number, p: number, k: number) {
  if (!Number.isInteger(n) || n < 0 || n > 10000) throw Error("Use 0 to 10,000 trials.");
  if (!Number.isInteger(k) || k < 0 || k > n) throw Error("Successes must be a whole number from 0 to n.");
  if (finite(p) < 0 || p > 1) throw Error("Use a probability between 0 and 1.");
  const mode = Math.min(n, Math.floor((n + 1) * p));
  let total = 0,
    exact = 0,
    atMost = 0,
    atLeast = 0;
  function count(i: number, w: number) {
    total += w;
    if (i === k) exact = w;
    if (i <= k) atMost += w;
    if (i >= k) atLeast += w;
  }
  count(mode, 1);
  for (let i = mode, w = 1; i > 0; i--) {
    w *= (i * (1 - p)) / ((n - i + 1) * p);
    count(i - 1, w);
  }
  for (let i = mode, w = 1; i < n; i++) {
    w *= ((n - i) * p) / ((i + 1) * (1 - p));
    count(i + 1, w);
  }
  return { exact: exact / total, atMost: atMost / total, atLeast: atLeast / total };
}

// For the supported sizes this bounded expansion avoids rounding during
// elimination and gives an exact zero for small singular integer matrices.
function determinant(A: number[][]): number {
  if (A.length === 1) return A[0]![0]!;
  return finite(
    A[0]!.reduce(
      (sum, v, col) =>
        sum +
        (col % 2 ? -1 : 1) *
          v *
          determinant(A.slice(1).map((row) => row.filter((_, index) => index !== col))),
      0,
    ),
  );
}

export const matrixModes = ["det A", "A⁻¹", "Aᵀ", "A + B", "A − B", "A × B", "Ax = b"] as const;
export type MatrixMode = (typeof matrixModes)[number];
export function matrix(mode: MatrixMode, A: number[][], B: number[][] = []): number[][] {
  const n = A.length;
  const valid = (M: number[][], width = n) =>
    M.length === n && M.every((r) => r.length === width && r.every(Number.isFinite));
  if (!matrixModes.includes(mode) || n < 2 || n > 4 || !valid(A))
    throw Error("Use a square matrix of size 2, 3 or 4.");
  if (mode === "det A") return [[determinant(A)]];
  if (mode === "Aᵀ") return A.map((_, i) => A.map((r) => r[i]!));
  if (mode === "A + B" || mode === "A − B" || mode === "A × B") {
    if (!valid(B)) throw Error("A and B need the same dimensions.");
    return A.map((r, i) =>
      r.map((v, j) =>
        finite(
          mode === "A × B"
            ? r.reduce((sum, x, k) => sum + x * B[k]![j]!, 0)
            : v + (mode === "A + B" ? 1 : -1) * B[i]![j]!,
        ),
      ),
    );
  }
  if (mode === "Ax = b" && !valid(B, 1)) throw Error("Enter one right-hand value per row.");
  const rows = A.map((r, i) => [...r, ...(mode === "Ax = b" ? B[i]! : A.map((_, j) => Number(i === j)))]);
  const scales = A.map((r) => Math.max(...r.map(Math.abs)));
  for (let k = 0; k < n; k++) {
    const weight = (i: number) => (scales[i] ? Math.abs(rows[i]![k]!) / scales[i]! : 0);
    let pivot = k;
    for (let i = k + 1; i < n; i++) if (weight(i) > weight(pivot)) pivot = i;
    if (weight(pivot) <= Number.EPSILON * n * 4)
      throw Error("The matrix is singular or too close to singular. Check its entries.");
    if (pivot !== k) {
      [rows[k], rows[pivot]] = [rows[pivot]!, rows[k]!];
      [scales[k], scales[pivot]] = [scales[pivot]!, scales[k]!];
    }
    const base = rows[k]!,
      value = base[k]!;
    for (let j = k; j < base.length; j++) base[j] = finite(base[j]! / value);
    for (let i = 0; i < n; i++)
      if (i !== k) {
        const r = rows[i]!,
          m = r[k]!;
        for (let j = k; j < r.length; j++) r[j] = finite(r[j]! - m * base[j]!);
      }
  }
  return rows.map((r) => r.slice(n));
}

// A bracket finds one real zero of a continuous function. Validate the
// residual as well as the interval, so a jump near a pole isn't a root.
export function bracketRoot(f:(x:number)=>number, lower:number, upper:number) {
  if (finite(lower)>=finite(upper)) throw Error("The lower bound must be smaller than the upper bound.");
  let a=lower,b=upper,fa=finite(f(a)),fb=finite(f(b));
  if (!fa&&!fb) throw Error("Both endpoints solve the equation. Narrow the interval to one root.");
  if (!fa) return a;
  if (!fb) return b;
  if (Math.sign(fa)===Math.sign(fb)) throw Error("Choose bounds on opposite sides of one root.");
  const scale=Math.min(Math.abs(fa),Math.abs(fb));
  for(let i=0;i<96;i++) {
    const mid=a/2+b/2;
    if (mid===a||mid===b) break;
    const y=finite(f(mid));
    if (!y) return mid;
    if (Math.sign(fa)===Math.sign(y)) {a=mid;fa=y;}
    else {b=mid;fb=y;}
  }
  const root=Math.abs(fa)<Math.abs(fb)?a:b;
  if (Math.abs(f(root))/scale>1e-7) throw Error("Couldn’t verify a continuous root. Try a narrower interval.");
  return root;
}

type PhysicsField = [name:string,unit:string,rule?:"positive"|"magnitude"|"factor"];
type Law = {
  title:string;
  formula:string;
  fields:PhysicsField[];
  example:string[];
  multiplier?:number;
  squaredLast?:boolean;
};

export const physicsLaws:Law[]=[
  {title:"Force",formula:"F = ma",fields:[["Force","N"],["Mass","kg","positive"],["Acceleration","m/s²"]],example:["","4","9.81"]},
  {title:"Voltage",formula:"V = IR",fields:[["Voltage","V"],["Current","A"],["Resistance","Ω","magnitude"]],example:["","0.02","220"]},
  {title:"DC power",formula:"P = VI",fields:[["Power","W"],["Voltage","V"],["Current","A"]],example:["","12","0.5"]},
  {title:"AC power",formula:"P = VI × PF",fields:[["Real power","W","magnitude"],["RMS voltage","V","magnitude"],["RMS current","A","magnitude"],["Power factor","","factor"]],example:["","12","0.5","0.8"]},
  {title:"Energy",formula:"E = Pt",fields:[["Energy","J"],["Power","W"],["Time","s","magnitude"]],example:["","60","120"]},
  {title:"Kinetic",formula:"E = ½mv²",fields:[["Energy","J","magnitude"],["Mass","kg","positive"],["Speed","m/s","magnitude"]],example:["25","2",""],multiplier:0.5,squaredLast:true},
  {title:"Momentum",formula:"p = mv",fields:[["Momentum","kg·m/s"],["Mass","kg","positive"],["Velocity","m/s"]],example:["","3","-2"]},
  {title:"Distance",formula:"d = vt",fields:[["Distance","m","magnitude"],["Average speed","m/s","magnitude"],["Time","s","magnitude"]],example:["","12","5"]},
  {title:"Waves",formula:"v = fλ",fields:[["Wave speed","m/s","positive"],["Frequency","Hz","positive"],["Wavelength","m","positive"]],example:["340","440",""]},
  {title:"Charge",formula:"Q = It",fields:[["Charge","C"],["Current","A"],["Time","s","magnitude"]],example:["","5","2*60"]},
  {title:"Density",formula:"m = ρV",fields:[["Mass","kg","positive"],["Density","kg/m³","positive"],["Volume","m³","positive"]],example:["2","","0.002"]},
  {title:"Gravity",formula:"E = mgh",fields:[["Energy","J"],["Mass","kg","positive"],["Gravity","m/s²","positive"],["Height change","m"]],example:["","2","9.81","5"]},
];

export function solvePhysics(law:Law,inputs:(number|null)[]) {
  const unknown=inputs.indexOf(null);
  if (inputs.length!==law.fields.length || unknown===-1 || inputs.lastIndexOf(null)!==unknown)
    throw Error("Leave exactly one field empty for the unknown.");
  function check(i:number,x:number) {
    finite(x);
    const [name,,rule]=law.fields[i]!;
    if (rule==="factor" && (x<0||x>1)) throw Error("Power factor must be between 0 and 1.");
    if (rule==="positive" && x<=0) throw Error(name+" must be greater than zero.");
    if (rule==="magnitude" && x<0) throw Error(name+" cannot be negative.");
  }
  const square=(i:number)=>law.squaredLast && i===inputs.length-1;
  let product=law.multiplier??1;
  inputs.forEach((value,i)=>{
    if(value===null)return;
    check(i,value);
    if(i>0) product=finite(product*(square(i)?value*value:value));
  });
  if(unknown>0 && !product)throw Error("Cannot determine a unique value when a known factor is zero.");
  const ratio=unknown===0?product:finite(inputs[0]!/product);
  const result=square(unknown)?Math.sqrt(ratio):ratio;
  check(unknown,result);
  const [name,unit]=law.fields[unknown]!;
  return {name,unit,result};
}
