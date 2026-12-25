export const groups: Record<string, Record<string, number>> = {
  Area: {
    "Square feet": 0.3048 ** 2,
    "Square metres": 1,
    "Square yards": 0.9144 ** 2,
    "Square inches": 0.0254 ** 2,
    Acres: 4046.8564224,
    Hectares: 10000,
    "Square km": 1e6,
    "Square miles": 1609.344 ** 2,
    Cents: 40.468564224,
  },
  Length: {
    Metres: 1,
    Feet: 0.3048,
    Inches: 0.0254,
    Yards: 0.9144,
    km: 1000,
    cm: 0.01,
    mm: 0.001,
    Miles: 1609.344,
  },
  Weight: { kg: 1, lb: 0.45359237, g: 0.001, oz: 0.028349523125, Tonnes: 1000 },
  Volume: {
    Litres: 1,
    mL: 0.001,
    "US gallons": 3.785411784,
    "Cubic metres": 1000,
  },
  Temperature: { "°C": 1, "°F": 1, K: 1 },
  Speed: { "km/h": 1, "m/s": 3.6, mph: 1.609344 },
  Time: { Hours: 3600, Minutes: 60, Seconds: 1, Days: 86400 },
};
export function convert(n: number, g: string, a: string, b: string) {
  if (g !== "Temperature") return (n * groups[g][a]) / groups[g][b];
  const c = a === "K" ? n - 273.15 : a === "°F" ? (n - 32) / 1.8 : n;
  return b === "K" ? c + 273.15 : b === "°F" ? c * 1.8 + 32 : c;
}
export function gst(amount: number, rate: number, included: boolean) {
  const base = included ? amount / (1 + rate / 100) : amount;
  return {
    base,
    tax: (base * rate) / 100,
    total: included ? amount : base + (base * rate) / 100,
  };
}
export function investment(
  amount: number,
  annual: number,
  months: number,
  sip: boolean,
) {
  const r = annual / 1200;
  const principal = sip ? amount * months : amount;
  const total = !r
    ? principal
    : sip
      ? (amount * Math.expm1(months * Math.log1p(r)) * (1 + r)) / r
      : amount * (1 + r) ** months;
  return { principal, total, gain: total - principal };
}
// Evaluate the keypad expression with multiplication and division first.
export function evaluate(expr: string) {
  const tokens = expr.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?|[+−×÷-]/g);
  if (!tokens || tokens.join("") !== expr) return NaN;
  let sum = 0,
    term = 0,
    op = "+";
  while (tokens.length) {
    const sign = ["−", "-"].includes(tokens[0]) ? (tokens.shift(), -1) : 1;
    const token = tokens.shift() || "";
    const n = (sign * parseFloat(token)) / (token.endsWith("%") ? 100 : 1);
    if (op === "×") term *= n;
    else if (op === "÷") term /= n;
    else {
      sum += term;
      term = op === "+" ? n : -n;
    }
    if (!tokens.length) return sum + term;
    op = tokens.shift()!;
    if (!["+", "−", "×", "÷"].includes(op)) return NaN;
  }
  return NaN;
}
