// Conversion factors are relative to the first unit, except for temperature.
export const quantities: Record<string, Record<string, number>> = {
  Length: {
    m: 1,
    mm: 0.001,
    cm: 0.01,
    km: 1000,
    µm: 1e-6,
    nm: 1e-9,
    in: 0.0254,
    ft: 0.3048,
    yd: 0.9144,
    mi: 1609.344,
  },
  Mass: { kg: 1, g: 0.001, mg: 1e-6, t: 1000, lb: 0.45359237, oz: 0.028349523125 },
  Temperature: { "°C": 1, "°F": 1, K: 1 },
  Time: { s: 1, ms: 0.001, min: 60, h: 3600, d: 86400, week: 604800 },
  Area: { "m²": 1, "cm²": 1e-4, "km²": 1e6, "ft²": 0.09290304, ha: 10000, acre: 4046.8564224 },
  Volume: { L: 1, mL: 0.001, "m³": 1000, "cm³": 0.001, "US gal": 3.785411784, "UK gal": 4.54609 },
  Speed: { "m/s": 1, "km/h": 1 / 3.6, mph: 0.44704, kn: 1852 / 3600 },
  Pressure: { Pa: 1, kPa: 1000, MPa: 1e6, bar: 1e5, atm: 101325, psi: 6894.757293168, Torr: 101325 / 760 },
  Energy: { J: 1, kJ: 1000, cal: 4.184, kcal: 4184, Wh: 3600, kWh: 3.6e6, eV: 1.602176634e-19 },
  Power: { W: 1, mW: 0.001, kW: 1000, MW: 1e6, hp: 745.699871582 },
  Force: { N: 1, kN: 1000, mN: 0.001, kgf: 9.80665, lbf: 4.4482216152605 },
  Angle: { deg: 1, rad: 180 / Math.PI, grad: 0.9, turn: 360 },
  Data: { B: 1, bit: 0.125, kB: 1000, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 },
};
const finite = (v: number) => {
  if (!Number.isFinite(v)) throw Error("Try a smaller number.");
  return v;
};
export function measure(kind: string, value: number, from: string, to: string) {
  const a = quantities[kind]?.[from],
    b = quantities[kind]?.[to];
  if (typeof a !== "number" || typeof b !== "number") throw Error("Select two units.");
  if (kind === "Temperature") {
    const c = from === "°F" ? ((value - 32) * 5) / 9 : from === "K" ? value - 273.15 : value;
    if (c < -273.15 - 1e-10) throw Error("Below absolute zero.");
    return finite(from === to ? value : to === "°F" ? (c * 9) / 5 + 32 : to === "K" ? c + 273.15 : c);
  }
  return finite(value * (a / b));
}
export const operators = ["+", "−", "×", "÷"] as const;
export type Operation = (typeof operators)[number];
export function combine(a: number, b: number, op: Operation, c: number, d: number) {
  if (![a, b, c, d].every(Number.isSafeInteger)) throw Error("Use whole numbers.");
  if (!b || !d) throw Error("A denominator cannot be zero.");
  if (op === "÷" && !c) throw Error("Cannot divide by zero.");
  const safe = (n: number) => {
    if (!Number.isSafeInteger(n)) throw Error("Use smaller numbers.");
    return n;
  };
  const n = safe(
    op === "+"
      ? safe(a * d) + safe(b * c)
      : op === "−"
        ? safe(a * d) - safe(b * c)
        : op === "×"
          ? a * c
          : a * d,
  );
  const den = safe(op === "÷" ? b * c : b * d);
  let g = Math.abs(n),
    k = Math.abs(den);
  while (k) [g, k] = [k, g % k];
  const top = n ? (Math.sign(den) * n) / g : 0,
    bottom = Math.abs(den) / g;
  const text = bottom === 1 ? String(top) : top + " / " + bottom;
  const whole = Math.trunc(top / bottom),
    rest = Math.abs(top % bottom);
  const mixed = whole && rest ? whole + " " + rest + "/" + bottom : "";
  return { top, bottom, text, mixed, value: top / bottom };
}

export const ratesURL = "https://open.er-api.com/v6/latest/USD";
export const rateTTL = 86400000;
export type Rates = { published: number; checked: number; quotes: Record<string, number> };
export function validateRates(body: unknown, checked: number, now = Date.now()): Rates {
  const data = body as {
    result?: string;
    base_code?: string;
    rates?: Record<string, number>;
    time_last_update_unix?: number;
  };
  const published = Number(data?.time_last_update_unix) * 1000;
  if (
    !(checked > 0 && checked <= now + 300000 && published > 0 && published <= checked + 300000) ||
    data?.result !== "success" ||
    data.base_code !== "USD" ||
    data.rates?.USD !== 1
  )
    throw Error("No verified rates.");
  const quotes: Record<string, number> = {};
  for (const [currency, price] of Object.entries(data.rates)) {
    if (/^[A-Z]{3}$/.test(currency) && Number.isFinite(price) && price > 0) quotes[currency] = price;
  }
  if (!quotes.NGN) throw Error("Naira rate unavailable.");
  return { published, checked, quotes };
}
export function convertCurrency(rates: Rates, value: number, from: string, to: string) {
  const a = rates.quotes[from],
    b = rates.quotes[to];
  if (typeof a !== "number" || typeof b !== "number" || !(a > 0 && b > 0)) throw Error("Rate unavailable.");
  return finite(value * (b / a));
}
export function fresh(rates: Rates, now = Date.now()) {
  return now >= rates.checked && now - rates.checked < rateTTL;
}
