// Pure cores of the commands outline, answers and changed: text and decisions for an agent.
type J = Record<string, any>;
const show = (v: unknown) => JSON.stringify(v);

// ---------- outline ----------
// The run whose checked path shows the lead's rule breaking: a finding or lead run first, then any.
function runFor(m: J, rule: string): J | null {
  const runs: J[] = (m.model?.runs ?? []).filter((r: J) => r.checked?.path?.length && r.rules.some((x: J) => x.rule === rule && x.expect === "breaks"));
  const rank = (r: J) => ["finding", "lead", "code", "broken on purpose", "possible fix", "reaches"].indexOf(r.kind);
  return runs.sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

type Step = { step: string; before: J; after: J; events: string[]; lines: string[]; assumed: string | null };
// run is null when no checked run shows the lead's rule breaking (or the lead names no rule): then start and
// steps come from the lead's own cells and states, each step marked as not checked by the model.
type Plan = { m: J; lead: J; run: J | null; why: string | null; rule: J | null; start: Place | null; steps: Step[]; stateName: (id: string | null, label: string) => string };

const UNCHECKED = "the model has not checked this step";

// The steps of a lead that no checked run shows: one step for each of its cells, from the table.
type Place = { state: string | null; label: string };
function leadSteps(m: J, lead: J): { start: Place | null; steps: Step[] } {
  const at = (id: string) => ({ state: id, label: m.states.find((s: J) => s.id === id).name as string });
  const steps: Step[] = (lead.cells ?? []).map((lc: J) => {
    const cell = (m.cells ?? []).find((c: J) => c.state === lc.state && c.event === lc.event);
    const results: J[] = cell?.results ?? [];
    const tos = [...new Set(results.filter((r) => (r.outcome === "moves" || r.outcome === "unspecified") && r.to).map((r) => r.to as string))];
    const event = m.events.find((e: J) => e.id === lc.event).name as string;
    const before = at(lc.state);
    const after = tos.length === 1 ? at(tos[0]) : tos.length ? { state: null, label: "one of " + tos.map((t) => at(t).label).join(", ") } : before;
    return { step: event + " in " + before.label, before, after, events: [event], lines: results.flatMap((r) => r.at ?? []), assumed: UNCHECKED };
  });
  const start: Place | null = steps.length ? (steps[0].before as Place) : lead.states?.length ? at(lead.states[0]) : null;
  return { start, steps };
}

// The lead, its run and the steps of its checked bug path; without such a run, the lead's own cells.
// Throws with the bad value when the reference names no lead.
function plan(l: J, ref: string): Plan {
  const parts = ref.split("/");
  if (parts.length !== 2) throw new Error("outline: write machine-id/lead-id, got " + show(ref));
  const m = l.machines.find((x: J) => x.id === parts[0]);
  if (!m) throw new Error("outline: no machine " + show(parts[0]));
  const lead = (m.leads ?? []).find((x: J) => x.id === parts[1]);
  if (!lead) throw new Error("outline: no lead " + show(parts[1]) + " in machine " + show(m.id));
  const stateName = (id: string | null, label: string) => {
    if (id === null) return "no single state (" + label + ")";
    const name = m.states.find((s: J) => s.id === id).name;
    return name === label ? name : name + " (" + label + ")";
  };
  const rule = lead.rule ? (m.model?.rules ?? []).find((r: J) => r.id === lead.rule) ?? null : null;
  const run = lead.rule ? runFor(m, lead.rule) : null;
  if (!run) {
    const why = !lead.rule ? "the lead names no model rule" : "no checked run of " + show(m.id) + " shows the rule " + show(lead.rule) + " breaking";
    return { m, lead, run: null, why, rule, stateName, ...leadSteps(m, lead) };
  }
  const path: J[] = run.checked.path;
  const steps: Step[] = [];
  for (let i = 1; i < path.length; i++) {
    const before = path[i - 1];
    const after = path[i];
    // the cells of this machine that take the step: the before state, a drawn result to the after state
    const cells = (m.cells ?? []).filter((c: J) => c.state === before.state && c.results.some((r: J) => (r.outcome === "moves" || r.outcome === "unspecified") && r.to === after.state));
    const events = cells.map((c: J) => m.events.find((e: J) => e.id === c.event).name);
    const lines = cells.flatMap((c: J) => c.results.filter((r: J) => r.to === after.state && r.at).flatMap((r: J) => r.at));
    const unspecified = cells.some((c: J) => c.results.some((r: J) => r.outcome === "unspecified" && r.to === after.state));
    const assumed = cells.length === 0 ? "the table has no cell that takes this step" : unspecified ? "the code leaves this step unspecified" : null;
    steps.push({ step: after.step, before, after, events, lines, assumed });
  }
  return { m, lead, run, why: null, rule, start: path[0] as Place, steps, stateName };
}

// The test outline of a lead, as text for an agent.
export function outline(l: J, ref: string): string {
  const { m, lead, run, why, rule, start, steps, stateName } = plan(l, ref);
  const o: string[] = [];
  o.push("Test outline for " + m.id + "/" + lead.id + ": " + lead.text);
  if (run) o.push("From the bug path of the run " + run.config + ". Write it as a test of the project's own kind.", "");
  else o.push("From the lead's own cells and states: " + why + ", so the model has checked none of these steps. Write it as a test of the project's own kind that shows what the code does today.", "");
  o.push("Start: " + (start ? stateName(start.state, start.label) : "the lead names no state; find it in the code first") + ".");
  steps.forEach((s, k) => {
    let line = k + 1 + ". " + s.step + " (event: " + (s.events.length ? s.events.join(" or ") : "no cell of the table takes this step") + "): from " + stateName(s.before.state, s.before.label) + " to " + stateName(s.after.state, s.after.label) + ".";
    line += s.lines.length ? " Code: " + s.lines.join(", ") + "." : "";
    if (s.assumed) line += " ASSUMED: prove this in the real code first; " + s.assumed + ".";
    o.push(line);
  });
  if (lead.assumes) o.push("", "ASSUMED by the lead: " + lead.assumes + " Prove this in the real code first.");
  o.push("", rule ? "The rule that must break: " + rule.id + ": " + rule.says : "The rule that must break: none in the model; the lead says: " + lead.text);
  o.push("The loss to assert on: " + m.loss + (lead.harm ? " (" + lead.harm + ")" : ""));
  return o.join("\n") + "\n";
}

// a comment that stays one comment: no line terminator of any kind
const cm = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, " ");
// a string literal; U+2028 and U+2029 escaped too, for older parsers
const lit = (s: string) => JSON.stringify(s).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

// The test of a lead as TypeScript on fast-check's commands and scheduler. Text only: the tool does not
// depend on fast-check. The model side comes from the table; the real side is a marked place.
export type Runner = "node" | "vitest" | "jest" | "bun";
const TEST_IMPORT: Record<Runner, string | null> = { node: 'import { test } from "node:test";', vitest: 'import { test } from "vitest";', bun: 'import { test } from "bun:test";', jest: null };
export function outlineFastCheck(l: J, ref: string, runner: Runner = "node"): string {
  const { m, lead, run, why, rule, start, steps, stateName } = plan(l, ref);
  const first = start ?? { state: null, label: "the lead names no state" };
  const o: string[] = [];
  o.push("// Test for " + cm(m.id + "/" + lead.id) + ": " + cm(lead.text));
  if (run && rule) o.push("// From the bug path of the run " + cm(run.config) + " (rule " + cm(rule.id) + ": " + cm(rule.says) + ").");
  else o.push("// From the lead's own cells and states: " + cm(why ?? "") + "; the model has checked none of these steps.");
  o.push("// Ask the owner before adding fast-check to the project. The scheduler orders only the waits this test");
  o.push("// wraps with it (s.schedule, s.scheduleFunction), not another process.");
  const assumed = steps.map((s, k) => [s, k] as const).filter(([s]) => s.assumed);
  if (lead.assumes || assumed.length) {
    o.push("// ASSUMED: prove this in the real code first:");
    if (lead.assumes) o.push("//   " + cm(lead.assumes));
    for (const [s, k] of assumed) o.push("//   step " + (k + 1) + " (" + cm(s.step) + "): " + s.assumed);
  }
  const testImport = TEST_IMPORT[runner];
  o.push('import assert from "node:assert/strict";', ...(testImport ? [testImport] : ["// jest gives test as a global"]), 'import fc, { type AsyncCommand } from "fast-check";', "");
  if (m.model) o.push("// TODO(model): add the variables of the hand part of " + cm(m.model.spec) + " to Model, each with its value at the start, and set them in each step");
  o.push("type Model = { state: string | null };");
  o.push("type Real = Record<string, unknown>; // TODO(real code): the project's objects under test", "");
  steps.forEach((s, k) => {
    o.push("// step " + (k + 1) + ": " + cm(s.step) + (s.events.length ? " (event: " + cm(s.events.join(" or ")) + ")" : "") + (s.lines.length ? "; code: " + cm(s.lines.join(", ")) : ""));
    if (s.assumed) o.push("// ASSUMED: prove this in the real code first; " + s.assumed + ".");
    o.push("class Step" + (k + 1) + " implements AsyncCommand<Model, Real> {");
    o.push("  check(m: Readonly<Model>): boolean {");
    o.push("    return m.state === " + (s.before.state === null ? "null" : lit(s.before.state)) + "; // " + cm(stateName(s.before.state, s.before.label)));
    o.push("  }");
    o.push("  async run(m: Model, real: Real): Promise<void> {");
    o.push("    // TODO(real code): " + cm(s.step) + ": call the project's code here, through the scheduler for each wait");
    o.push("    void real;");
    o.push("    m.state = " + (s.after.state === null ? "null" : lit(s.after.state)) + "; // " + cm(stateName(s.after.state, s.after.label)));
    o.push("  }");
    o.push("  toString(): string {");
    o.push("    return " + lit(s.step) + ";");
    o.push("  }");
    o.push("}", "");
  });
  o.push("// the loss to assert on: " + cm(m.loss));
  o.push("function lossHappened(real: Real): boolean {");
  o.push('  throw new Error("TODO(real code): read from the project whether the loss happened: " + JSON.stringify(real));');
  o.push("}", "");
  o.push("test(" + lit(lead.text) + ", async () => {");
  o.push("  await fc.assert(");
  o.push("    fc.asyncProperty(fc.scheduler(), async (s) => {");
  o.push("      const model: Model = { state: " + (first.state === null ? "null" : lit(first.state)) + " }; // " + cm(stateName(first.state, first.label)));
  o.push("      const real: Real = {}; // TODO(real code): set up the project's objects in that state");
  o.push("      const commands = [" + steps.map((_, k) => "new Step" + (k + 1) + "()").join(", ") + "];");
  o.push("      await fc.scheduledModelRun(s, () => ({ model, real }), commands);");
  o.push("      assert.equal(lossHappened(real), false, " + lit(m.loss) + ");");
  o.push("    }),");
  o.push("  );");
  o.push("});");
  return o.join("\n") + "\n";
}

// ---------- questions ----------
// A question is ready when it has no answer and every question in its after has one.
export function ready(l: J): string[] {
  const answered = new Set(l.questions.filter((q: J) => q.answer !== null).map((q: J) => q.id));
  return l.questions.filter((q: J) => q.answer === null && (q.after ?? []).every((x: string) => answered.has(x))).map((q: J) => q.id);
}

// What a reader sees as the recommendation: with options, the words of the option that recommended names.
export function recommendedText(q: J): string {
  const o = (q.options ?? []).find((x: J) => x.id === q.recommended);
  return o ? o.text : q.recommended;
}

export type Choice = { option: string } | { text: string } | { keep: true };
// One answer, checked. Returns the next ledger (the input is not changed) and the machines and leads it names.
export function applyAnswer(l: J, id: string, c: Choice): { error: string } | { ledger: J; report: string } {
  const qi = l.questions.findIndex((q: J) => q.id === id);
  if (qi < 0) return { error: "answer: no question " + show(id) + " in the ledger" };
  const q = l.questions[qi];
  let text: string;
  if ("option" in c) {
    const o = (q.options ?? []).find((x: J) => x.id === c.option);
    if (!o) return { error: "answer: question " + show(id) + " has no option " + show(c.option) };
    text = o.text;
  } else if ("text" in c) {
    if (c.text.trim() === "") return { error: "answer: the text of the answer to " + show(id) + " is empty" };
    text = c.text;
  } else text = "keep";
  const next = JSON.parse(JSON.stringify(l));
  next.questions[qi].answer = text;
  const machines = [...new Set(q.leads.map((r: string) => r.split("/")[0]))];
  return { ledger: next, report: q.id + " (" + text + "): machines " + machines.join(", ") + "; leads " + q.leads.join(", ") };
}

// ---------- changed ----------
// The changed line ranges of the old side (the ledger's commit) of each file, from 'git diff -U0 -M'.
export type FileChange = { path: string; status: "modified" | "added" | "deleted" | "renamed"; to?: string; old: [number, number][] };
// The changed files since a commit, with the changed line ranges of the old side (the commit's lines).
// Paths come from 'git diff -z --name-status -M', whose fields git separates with NUL and never quotes;
// the hunks of each file come from its own 'git diff -U0', of which only the @@ lines are read.
// '--end-of-options' keeps the commit from being read as an option.
export function changesSince(commit: string, git: (args: string[]) => string): FileChange[] {
  // paths are literal paths, not patterns: a folder like app/[id] matches only itself
  const base = ["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "-M"];
  const f = git([...base, "-z", "--name-status", "--end-of-options", commit, "--"]).split("\0");
  const out: FileChange[] = [];
  for (let i = 0; i + 1 < f.length && f[i] !== ""; ) {
    const status = f[i];
    if (status.startsWith("R")) {
      out.push({ path: f[i + 1], status: "renamed", to: f[i + 2], old: [] });
      i += 3;
    } else if (status.startsWith("C")) {
      out.push({ path: f[i + 2], status: "added", old: [] });
      i += 3;
    } else {
      out.push({ path: f[i + 1], status: status === "D" ? "deleted" : status === "A" ? "added" : "modified", old: [] });
      i += 2;
    }
  }
  for (const c of out) {
    if (c.status === "deleted" || c.status === "added") continue;
    const paths = c.status === "renamed" ? [c.path, c.to as string] : [c.path];
    c.old = parseHunks(git([...base, "-U0", "--end-of-options", commit, "--", ...paths]));
  }
  return out;
}

// The old-side line ranges of the @@ lines of a diff.
export function parseHunks(diff: string): [number, number][] {
  const old: [number, number][] = [];
  for (const line of diff.split("\n")) {
    const h = /^@@ -([0-9]+)(?:,([0-9]+))? \+[0-9]+(?:,[0-9]+)? @@/.exec(line);
    if (!h) continue;
    const start = Number(h[1]);
    const n = h[2] === undefined ? 1 : Number(h[2]);
    // n = 0: lines inserted after old line 'start'; it touches the old lines on either side
    old.push(n === 0 ? [start, start + 1] : [start, start + n - 1]);
  }
  return old;
}

export type MachineChange = { id: string; lines: string[]; files: string[] };
// For each machine: the citations whose own lines changed (or whose file was deleted or renamed),
// and the changed files of which no cited line changed.
export function classify(l: J, changes: FileChange[], added: string[]): MachineChange[] {
  const byPath = new Map(changes.map((c) => [c.path, c]));
  const out: MachineChange[] = [];
  for (const m of l.machines) {
    const cites: string[] = [];
    JSON.stringify(m, (k, v) => {
      if ((k === "at" || k === "clearedBy") && Array.isArray(v)) cites.push(...v);
      else if (k === "at" && typeof v === "string") cites.push(v);
      return v;
    });
    const lines = new Set<string>();
    const fileHit = new Set<string>();
    for (const at of cites) {
      const mm = /^(.+):([0-9]+)(?:-([0-9]+))?$/.exec(at);
      if (!mm) continue;
      const [file, from, to] = [mm[1], Number(mm[2]), Number(mm[3] ?? mm[2])];
      const c = byPath.get(file);
      if (added.includes(file)) lines.add(at + " (file not in the ledger's commit)");
      if (!c) continue;
      if (c.status === "added") lines.add(at + " (file not in the ledger's commit)");
      else if (c.status === "deleted") lines.add(at + " (file deleted)");
      else if (c.status === "renamed") {
        // a renamed file counts as cited lines changed, so that the citation's path gets fixed
        const hit = c.old.some(([a, b]) => a <= to && from <= b);
        lines.add(at + " (file renamed to " + c.to + (hit ? ", and the cited lines changed)" : "; check the citation)"));
      } else if (c.old.some(([a, b]) => a <= to && from <= b)) lines.add(at);
      else fileHit.add(file);
    }
    const linesFiles = new Set([...lines].map((x) => x.replace(/:[0-9].*$/, "")));
    const files = [...fileHit].filter((f) => !linesFiles.has(f));
    if (lines.size || files.length) out.push({ id: m.id, lines: [...lines].sort(), files: files.sort() });
  }
  return out;
}
