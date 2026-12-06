// Real runner: one JSON input per line in, one JSON output per line out. Argument: stringify | exact.
import { readFileSync } from "node:fs";
import { realFunction } from "./source.mjs";

const mode = process.argv[2];
if (mode !== "stringify" && mode !== "exact") throw new Error(`real.mjs: bad mode ${JSON.stringify(mode)}`);
const encode = (v) => (mode === "exact" && Number.isInteger(v) ? BigInt(v).toString() : JSON.stringify(v));
const out = [];
for (const line of readFileSync(0, "utf8").split("\n")) {
  if (line === "") continue;
  JSON.parse(line);
  out.push(encode(realFunction()));
}
process.stdout.write(out.map((l) => `${l}\n`).join(""));
