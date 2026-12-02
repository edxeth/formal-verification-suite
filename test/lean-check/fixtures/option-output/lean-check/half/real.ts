import { readFileSync } from "node:fs";
import { half } from "../../src/half.ts";

const wrong = process.argv[2];
const run = (n: number) => (wrong === "no-guard" ? { units: Math.floor(n / 2) } : half(n));
for (const line of readFileSync(0, "utf8").split("\n")) if (line) console.log(JSON.stringify(run(JSON.parse(line))));
