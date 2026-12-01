// Real-code runner: one JSON input {"priceCents", "percent", "capCents"} per line in, one JSON output per line out.
// With an argument, runs that wrong version from wrong.ts instead.
import { readFileSync } from "node:fs";
import { discountCents } from "../../src/discount.ts";
import { wrong } from "./wrong.ts";

const name = process.argv[2];
const fn = name === undefined ? discountCents : wrong[name];
if (!fn) throw new Error(`real.ts: unknown wrong version ${name}`);
const out: string[] = [];
for (const line of readFileSync(0, "utf8").split("\n")) {
  if (line === "") continue;
  const { priceCents, percent, capCents } = JSON.parse(line) as { priceCents: number; percent: number; capCents: number };
  out.push(JSON.stringify(fn(priceCents, percent, capCents)));
}
process.stdout.write(out.length ? `${out.join("\n")}\n` : "");
