// Differential test 1 (section 3): the parser of /statechart output against the real /statechart on
// small specs: a deadlock that breaks, and more than 500 states where no chart.mmd is written.
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseStatechart } from "../../../skills/implicit-to-explicit/scripts/build.ts";

const STATECHART = path.join(process.env.STATECHART_SKILL ?? path.resolve(import.meta.dirname, "..", "..", "..", "skills", "statechart"), "scripts", "statechart");

function run(spec: string, cfg: string): { report: string; tlc: string; chart: boolean } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-parse-"));
  fs.writeFileSync(path.join(dir, "S.tla"), spec);
  fs.writeFileSync(path.join(dir, "S.cfg"), cfg);
  fs.writeFileSync(path.join(dir, "view.mjs"), "export const state = (v) => 'at ' + v.x;\n");
  const env = { HOME: os.homedir(), USER: process.env.USER ?? "", TERM: "dumb", SHELL: "/bin/zsh" };
  const r = spawnSync("/bin/zsh", ["-l", "-c", "cd '" + dir + "' && '" + STATECHART + "' S.tla --config S.cfg --view view.mjs --out out"], { env, encoding: "utf8" });
  const out = path.join(dir, "out");
  if (!fs.existsSync(path.join(out, "report.md"))) throw new Error("statechart wrote no report: " + r.stdout + r.stderr);
  const res = { report: fs.readFileSync(path.join(out, "report.md"), "utf8"), tlc: fs.readFileSync(path.join(out, "tlc.out"), "utf8"), chart: fs.existsSync(path.join(out, "chart.mmd")) };
  fs.rmSync(dir, { recursive: true });
  return res;
}

test("differential: a deadlock breaks under the name NoDeadlock, with its path", () => {
  const r = run("---- MODULE S ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nSmall == x <= 5\n====\n", "INIT Init\nNEXT Next\nINVARIANT Small\n");
  const p = parseStatechart(r.report, r.tlc);
  if (p.verdicts.get("NoDeadlock") !== "breaks" || p.verdicts.get("Small") !== "holds") throw new Error(JSON.stringify([...p.verdicts]) + "\n" + r.report);
  const steps = (p.paths.get("NoDeadlock") ?? []).map((s) => s.text);
  if (steps[0] !== "at 0" || !steps[steps.length - 1].endsWith("at 2")) throw new Error("path " + JSON.stringify(steps));
  if (p.states !== 3) throw new Error("states " + p.states);
});

test("differential: above 500 states with no rule broken there is no chart, and the count is read with its comma", () => {
  const r = run("---- MODULE S ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = IF x < 1200 THEN x + 1 ELSE x\nSmall == x <= 1200\n====\n", "INIT Init\nNEXT Next\nINVARIANT Small\n");
  const p = parseStatechart(r.report, r.tlc);
  if (r.chart) throw new Error("statechart drew a chart above 500 states");
  if (p.states !== 1201) throw new Error("states " + p.states + "\n" + r.report);
  if (p.verdicts.get("Small") !== "holds" || p.verdicts.get("NoDeadlock") !== "holds") throw new Error(JSON.stringify([...p.verdicts]));
});
