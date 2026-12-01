// The tool's lists agree with the skill's documents: G4 (kinds) and the format document (references/ledger.md).
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PELE_VERSION, PELE_OPTIONS, CHART_CSS } from "../../../skills/implicit-to-explicit/scripts/render.ts";
import * as hegel from "@hegeldev/hegel";
import { validate } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { drawLedger, ctxOf } from "./gen.ts";
import { KINDS } from "../../../skills/implicit-to-explicit/scripts/kinds.ts";
import { KEYS, ENUMS, BY, ID, LEAD_ID, QUESTION_ID, RULE_ID, CONFIG } from "../../../skills/implicit-to-explicit/scripts/validate.ts";

const ref = (f: string) => fs.readFileSync(new URL("../../../skills/implicit-to-explicit/references/" + f, import.meta.url), "utf8");

test("G4 the kinds list equals the bold names of references/state-bugs.md", () => {
  const names = [...ref("state-bugs.md").matchAll(/^(?:[0-9]+\. |- )\*\*([^*]+?)\.\*\*/gm)].map((m) => m[1].toLowerCase());
  if (JSON.stringify(names) !== JSON.stringify(KINDS)) throw new Error("state-bugs.md: " + JSON.stringify(names));
});

test("references/ledger.md lists exactly the validator's fields and values", () => {
  const doc = ref("ledger.md");
  // each object's fields are listed in the document as a line "Fields of <name>: a, b, c."
  for (const [name, keys] of Object.entries(KEYS)) {
    const m = new RegExp("^Fields of " + name + ": (.*)\\.$", "m").exec(doc);
    if (!m) throw new Error("ledger.md has no field line for " + name);
    const listed = m[1].split(", ").map((x) => x.replace(/[`?*]/g, ""));
    if (JSON.stringify(listed) !== JSON.stringify(keys)) throw new Error(name + ": doc " + JSON.stringify(listed) + " validator " + JSON.stringify(keys));
  }
  for (const [name, values] of Object.entries({ ...ENUMS, by: BY })) {
    const m = new RegExp("^Values of " + name + ": (.*)\\.$", "m").exec(doc);
    if (!m) throw new Error("ledger.md has no value line for " + name);
    const listed = m[1].split(", ").map((x) => x.replace(/`/g, ""));
    if (JSON.stringify(listed) !== JSON.stringify(values)) throw new Error(name + ": doc " + JSON.stringify(listed));
  }
  const rules = [...doc.matchAll(/^([0-9]+)\. \*\*Rule/gm)].map((m) => Number(m[1]));
  if (JSON.stringify(rules) !== JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])) throw new Error("rules " + rules);
});

// Fifth batch: the tool holds Pele's version (and the options and chart colours) as constants; they must
// equal what statechart/references/render.md names. Also the dev dependency pins the same Pele.
test("the Pele version, options and chart colours equal statechart/references/render.md", () => {
  const skill = process.env.STATECHART_SKILL ?? path.join(os.homedir(), ".agents", "skills", "statechart");
  const md = fs.readFileSync(path.join(skill, "references", "render.md"), "utf8");
  const v = /`pele@([0-9]+\.[0-9]+\.[0-9]+)`/.exec(md);
  if (!v || v[1] !== PELE_VERSION) throw new Error("render.md names pele@" + (v && v[1]) + ", the tool holds " + PELE_VERSION);
  const o = /`(\{ limit: [^`]+\})`/.exec(md);
  const opts = o ? Function("return (" + o[1] + ")")() : null;
  if (JSON.stringify(opts) !== JSON.stringify(PELE_OPTIONS)) throw new Error("render.md options " + (o && o[1]));
  const css = /```css\n([\s\S]*?)```/.exec(md);
  if (!css || css[1] !== CHART_CSS) throw new Error("the chart colours differ from render.md");
  const pkg = JSON.parse(fs.readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
  if (pkg.devDependencies.pele !== PELE_VERSION) throw new Error("package.json pins pele " + pkg.devDependencies.pele);
});

// Review P1: a pasted copy of the document inside itself, or a cut pattern, must fail this test.
test("references/ledger.md has each heading and each line once, and names every id pattern of the validator", () => {
  const doc = ref("ledger.md");
  const lines = doc.split("\n").filter((l) => l.trim() !== "" && !/^\|?[-| ]+\|?$/.test(l));
  const seen = new Set<string>();
  for (const l of lines) {
    if (seen.has(l)) throw new Error("ledger.md repeats the line " + JSON.stringify(l.slice(0, 80)));
    seen.add(l);
  }
  const heads = doc.split("\n").filter((l) => l.startsWith("#"));
  if (new Set(heads).size !== heads.length) throw new Error("ledger.md repeats a heading");
  for (const re of [ID, LEAD_ID, QUESTION_ID, RULE_ID, CONFIG]) {
    const src = re.source;
    if (!doc.includes("`" + src + "`")) throw new Error("ledger.md does not name the pattern `" + src + "`");
  }
});

// Sixth batch: the document says which fields are required. Each object of a valid ledger is walked; a
// field the document lists plain must give an error at its path when deleted, a field marked "?" none.
const CHILD: Record<string, Record<string, string>> = {
  top: { coverage: "coverage", machines: "machine", questions: "question" },
  machine: { scores: "scores", carriers: "carrier", writers: "writer", states: "state", events: "event", cells: "cell", kinds: "kind", leads: "lead", model: "model", verify: "verify" },
  cell: { results: "result" },
  lead: { cells: "leadCell", steps: "step", missing: "missing", attempt: "attempt" },
  model: { chartStates: "chartState", rules: "rule", runs: "run" },
  run: { rules: "runRule", checked: "checked" },
  checked: { verdicts: "verdict", path: "pathStep" },
  verify: { checked: "verifyChecked" },
  question: { options: "option" },
};
function marks(): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const m of ref("ledger.md").matchAll(/^Fields of (\w+): (.*)\.$/gm))
    out.set(m[1], new Map(m[2].split(", ").map((x): [string, string] => {
      const f = x.replace(/\u0060/g, "");
      return [f.replace(/[?*]$/, ""), /[?*]$/.test(f) ? f.slice(-1) : ""];
    })));
  return out;
}
function objects(v: any, kind: string, p: string, out: [string, string, any][]) {
  if (v === null || typeof v !== "object") return;
  if (Array.isArray(v)) return v.forEach((x, i) => objects(x, kind, p + "[" + i + "]", out));
  out.push([kind, p, v]);
  for (const [k, child] of Object.entries(CHILD[kind] ?? {})) if (k in v) objects(v[k], child, (p ? p + "." : "") + k, out);
}
test("references/ledger.md marks exactly the fields the validator requires", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 2, modelled: true });
    const doc = marks();
    if (validate(g.ledger, ctxOf(g)).errors.length) throw new Error("drawn ledger not valid");
    const list: [string, string, any][] = [];
    objects(g.ledger, "top", "", list);
    for (const [kind, p, o] of list)
      for (const f of Object.keys(o)) {
        const mark = doc.get(kind)?.get(f);
        if (mark === undefined) throw new Error("ledger.md lists no field " + f + " of " + kind);
        if (mark === "*") continue;
        const l = JSON.parse(JSON.stringify(g.ledger));
        const at = (p === "" ? [] : p.replace(/\[(\d+)\]/g, ".$1").split(".")).reduce((x: any, k: string) => x[k], l);
        delete at[f];
        const fp = (p ? p + "." : "") + f;
        const hit = validate(l, ctxOf(g)).errors.some((e) => e.path === fp);
        if (mark === "" && !hit) throw new Error(kind + "." + f + " is plain (required) in ledger.md, but deleting it at " + fp + " is no error");
        if (mark === "?" && hit) throw new Error(kind + "." + f + " is optional in ledger.md, but deleting it at " + fp + " is an error");
      }
  }, { testCases: 20 }));

// Fork: upstream tied try to the everystate version that its statechart fork pins in run.ts. poteto's statechart pins
// none; it runs everystate through JAVA=everystate-java. The e2e try test in test/implicit-to-explicit/e2e/extra.test.ts
// checks that try names the engine that statechart's own run on the same spec names.

test("references/ledger.md has a row for every command the tool accepts, and the order of work first", async () => {
  const { COMMANDS } = await import("../../../skills/implicit-to-explicit/scripts/ledger.ts");
  const doc = ref("ledger.md");
  for (const c of COMMANDS) if (!new RegExp("^\\| `" + c + " FILE", "m").test(doc)) throw new Error("ledger.md has no row for " + c);
  if (doc.indexOf("## Start here") !== doc.indexOf("\n## ") + 1 || !/run `scripts\/ledger init FILE --scope TEXT`[^\n]*Then run `scripts\/ledger next FILE`/.test(doc)) throw new Error("the document does not open with next");
});

test("references/ledger.md cites every instruction of the next table", async () => {
  const { NEXT } = await import("../../../skills/implicit-to-explicit/scripts/next.ts");
  const doc = ref("ledger.md");
  for (const n of NEXT) if (!doc.includes("| " + n.kind + " | " + n.does.replace(/\|/g, "\\|") + " |")) throw new Error("ledger.md does not cite the instruction for " + n.kind);
});
