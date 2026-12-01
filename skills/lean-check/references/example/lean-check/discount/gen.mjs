// Generator: JSON inputs {"priceCents", "percent", "capCents"} (the model's Input), aimed at the boundaries (zero, negative, the cap and the cap +-1,
// rounding at exactly half a cent), plus seeded random cases. Deterministic: the same inputs on every run.
let seed = 12345;
const rand = (n) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
};
const prices = [-100, -1, 0, 1, 49, 50, 51, 99, 100, 101, 150, 199, 1999, 10000];
const percents = [-5, 0, 1, 10, 33, 50, 99, 100, 101];
const caps = [0, 1, 2, 9, 10, 11, 100, 1000];
const lines = [];
for (const p of prices) for (const q of percents) for (const c of caps) lines.push({ priceCents: p, percent: q, capCents: c });
for (let i = 0; i < 3000; i++) {
  const p = rand(200000) - 1000;
  const q = rand(120) - 5;
  const raw = Math.floor((p * q + 50) / 100);
  // Half the caps sit at the raw discount or one off it, where cap rules break.
  const c = i % 2 === 0 ? Math.max(0, raw + rand(3) - 1) : rand(5000);
  lines.push({ priceCents: p, percent: q, capCents: c });
}
process.stdout.write(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
