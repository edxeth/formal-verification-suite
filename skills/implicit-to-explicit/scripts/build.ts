// Pure builders: the picture config, the parse of /statechart output, the report and the page.
import { recommendedText } from "./agent.ts";

type J = Record<string, any>;

// ---------- pictures ----------
// Mermaid reads ":", ";", "#", "-->", newlines and more as syntax. Every character other than a
// letter, a digit or a space is written as a Mermaid entity code (#<code point>;), which Pele decodes.
export function mermaidText(s: string): string {
  return [...s].map((c) => (/[\p{L}\p{N} ]/u.test(c) && c !== "#" ? c : "#" + (c.codePointAt(0) as number) + ";")).join("");
}

export type Arrow = { from: string; to: string; events: string[]; undecided: boolean };
export type MachineDiagram = { text: string; nodes: Map<string, string>; arrows: Map<string, Arrow> };
const pairKey = (a: string, b: string) => a + "\u0000" + b;

// The machine as a Mermaid stateDiagram-v2: one node per state except 'broken only', one arrow per
// pair of states that a 'moves' or 'unspecified' result joins, none for a result that stays put.
// direction "LR" is the wide drawing (the report and GitHub show it), "TB" the tall one.
export function machineMermaid(m: J, direction: "LR" | "TB" = "LR"): MachineDiagram {
  const node = new Map<string, string>(); // state id -> Mermaid id
  const nodes = new Map<string, string>(); // Mermaid id -> state id
  m.states.forEach((s: J, i: number) => {
    if (s.kind === "broken only") return;
    node.set(s.id, "s" + i);
    nodes.set("s" + i, s.id);
  });
  const eventName = new Map<string, string>(m.events.map((e: J) => [e.id, e.name]));
  const arrows = new Map<string, Arrow>();
  const undecidedEvents = new Map<string, Set<string>>();
  for (const c of m.cells)
    for (const r of c.results) {
      if ((r.outcome !== "moves" && r.outcome !== "unspecified") || r.to === c.state) continue;
      const k = pairKey(c.state, r.to);
      if (!arrows.has(k)) {
        arrows.set(k, { from: c.state, to: r.to, events: [], undecided: false });
        undecidedEvents.set(k, new Set());
      }
      const a = arrows.get(k) as Arrow;
      if (!a.events.includes(c.event)) a.events.push(c.event);
      if (r.outcome === "unspecified") {
        a.undecided = true;
        (undecidedEvents.get(k) as Set<string>).add(c.event);
      }
    }
  const o = ["stateDiagram-v2", "  direction " + direction, "  classDef nomeaning fill:#fff3e6,stroke:#e8730c", "  classDef end stroke-width:3px"];
  for (const s of m.states) if (node.has(s.id)) o.push("  " + node.get(s.id) + ": " + mermaidText(s.name));
  const start = m.states.find((s: J) => s.kind === "start");
  if (start) o.push("  [*] --> " + node.get(start.id));
  for (const [k, a] of arrows) {
    const label = a.events.map((ev) => mermaidText(eventName.get(ev) as string) + ((undecidedEvents.get(k) as Set<string>).has(ev) ? " (nobody decided)" : "")).join("<br/>");
    o.push("  " + node.get(a.from) + " --> " + node.get(a.to) + ": " + label);
  }
  for (const s of m.states) {
    if (s.kind === "no meaning") o.push("  class " + node.get(s.id) + " nomeaning");
    if (s.kind === "end") o.push("  class " + node.get(s.id) + " end");
  }
  return { text: o.join("\n") + "\n", nodes, arrows };
}

export type PeleGraph = { nodes: string[]; edges: { id: string; start: string; end: string }[] };
export type MachineMap = { svg: string; nodes: Record<string, string>; edges: { id: string; from: string; to: string; events: string[]; undecided: boolean }[] };

// The page's map of one machine, taken from the graph Pele reports and checked against the SVG it drew.
// Throws when Pele lost or added a node or an arrow: there is no partial picture.
export function machineMap(machineId: string, d: MachineDiagram, graph: PeleGraph, svg: string): MachineMap {
  const fail = (what: string) => {
    throw new Error("picture of machine " + JSON.stringify(machineId) + ": " + what);
  };
  const inSvg = (id: string) => svg.includes('data-id="' + id + '"');
  const nodes: Record<string, string> = {};
  for (const [mid, sid] of d.nodes) {
    if (!graph.nodes.includes(mid) || !inSvg(mid)) fail("the renderer dropped the state " + JSON.stringify(sid));
    nodes[mid] = sid;
  }
  const edges: MachineMap["edges"] = [];
  const seen = new Set<string>();
  for (const e of graph.edges) {
    if (e.start === "root_start") continue;
    const from = d.nodes.get(e.start);
    const to = d.nodes.get(e.end);
    const a = from !== undefined && to !== undefined ? d.arrows.get(pairKey(from, to)) : undefined;
    if (!a || seen.has(pairKey(a.from, a.to))) fail("the renderer drew an arrow the machine does not have: " + e.start + " to " + e.end);
    const arrow = a as Arrow;
    seen.add(pairKey(arrow.from, arrow.to));
    if (!inSvg(e.id)) fail("the renderer dropped the arrow " + JSON.stringify(e.id));
    edges.push({ id: e.id, from: arrow.from, to: arrow.to, events: [...arrow.events], undecided: arrow.undecided });
  }
  if (seen.size !== d.arrows.size) fail("the renderer dropped " + (d.arrows.size - seen.size) + " of " + d.arrows.size + " arrows");
  return { svg, nodes, edges };
}

// ---------- /statechart output ----------
export type Parsed = {
  engine: string;
  states: number;
  verdicts: Map<string, "holds" | "breaks" | "not checked">;
  paths: Map<string, { step: string | null; text: string }[]>;
  stopped: boolean;
};

export function parseStatechart(report: string, tlcOut: string): Parsed {
  const engine = tlcOut.split("\n")[0].replace(/\r$/, "");
  if (engine === "") throw new Error("parse tlc.out: the first line is empty");
  // "TLC reached N states ..." gives the count; when TLC stopped at the first break above the chart
  // budget the report says "TLC reached more states than ...", and the count is the last
  // "N distinct states found" of tlc.out: the states found by then
  const reached = /TLC reached ([0-9,]+) states?/.exec(report);
  const found = [...tlcOut.matchAll(/([0-9,]+) distinct states? found/g)].pop();
  const count = reached ? reached[1] : found ? found[1] : null;
  if (count === null) throw new Error("parse report.md and tlc.out: no state count (no \"TLC reached N states\", no \"N distinct states found\")");
  const states = Number(count.replaceAll(",", ""));
  const verdicts = new Map<string, "holds" | "breaks" | "not checked">();
  const paths = new Map<string, { step: string | null; text: string }[]>();
  let stopped = false;
  const lines = report.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m = /^## (\S+) breaks$/.exec(line);
    if (m) {
      verdicts.set(m[1], "breaks");
      const steps: { step: string | null; text: string }[] = [];
      for (let j = i + 1; j < lines.length && !lines[j].startsWith("## "); j++) {
        const s = /^([0-9]+)\. (.*)$/.exec(lines[j]);
        if (s) steps.push({ step: null, text: s[2] });
      }
      if (steps.length) paths.set(m[1], steps);
      continue;
    }
    if (line === "## Rules that hold" || line === "## Rules not checked") {
      const v = line === "## Rules that hold" ? "holds" : "not checked";
      for (const r of (lines[i + 1] ?? "").split(", ")) if (r !== "") verdicts.set(r, v);
    }
    if (line === "## TLC stopped") stopped = true;
  }
  return { engine, states, verdicts, paths, stopped };
}

// Each path line after the first is "<step>: <label>". The step text may hold ": " itself, so
// the split is the one whose label is a chart label; with none, the line is reported as unknown.
export function splitStep(text: string, first: boolean, labels: Set<string>): { step: string | null; label: string } | null {
  if (first) return { step: null, label: text };
  let at = text.indexOf(": ");
  while (at >= 0) {
    const label = text.slice(at + 2);
    if (labels.has(label)) return { step: text.slice(0, at), label };
    at = text.indexOf(": ", at + 1);
  }
  return null;
}

// ---------- the checker's chart, for a reader ----------
// /statechart names rules by their model ids in the legend of its chart. A reader gets each rule's sentence
// from the ledger instead. Only the legend's lines change; a rule the ledger does not list keeps its name.
export function plainLegend(mmd: string, rules: { id: string; says: string }[]): string {
  const says = new Map(rules.map((r) => [r.id, r.says.trim().replace(/[.!?]+$/, "")]));
  // letters, digits and plain punctuation stay; everything else becomes a Mermaid entity code
  const label = (s: string) => [...s].map((c) => (/[\p{L}\p{N} ,.'()/-]/u.test(c) ? c : "#" + c.codePointAt(0) + ";")).join("");
  const names = (list: string) => list.split(" or ").map((n) => (says.has(n) ? label(says.get(n) as string) : n)).join(" / ");
  const forms: [RegExp, string][] = [
    [/^Breaks (.+) in some cases$/, "Breaks in some cases#58; "],
    [/^Breaks (.+)$/, "Breaks#58; "],
    [/^Path to the (.+) bug$/, "Path to the break of#58; "],
    [/^Repeats forever, so (.+) breaks$/, "Repeats for ever and breaks#58; "],
  ];
  return mmd.replace(/^(\s+lg\d+: )(.*)$/gm, (all: string, head: string, text: string) => {
    for (const [re, lead] of forms) {
      const m = re.exec(text);
      if (m) return head + lead + names(m[1]);
    }
    return all;
  });
}

// ---------- report ----------
export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]|#$~])/g, "\\$1")
    .replace(/\r\n|\r|\n|\u2028|\u2029/g, "<br>")
    .split("\u0000")
    .join("&#xFFFD;");
}

export function relLink(fromDir: string, to: string): string {
  const a = fromDir === "" ? [] : fromDir.split("/");
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].map(encodeURIComponent).join("/");
}

export function renderReport(l: J, ledgerDir: string): string {
  const o: string[] = [];
  const e = esc;
  const link = (p: string) => "<" + relLink(ledgerDir, p) + ">";
  const list = (xs: string[] | undefined) => (xs ?? []).map((x) => "`" + x.replace(/`/g, "") + "`").join(", ");
  o.push("# State machines: " + e(l.project), "");
  o.push(e(l.scope), "");
  o.push("Commit " + e(l.commit) + (l.updated !== undefined ? ", updated " + e(l.updated) : "") + ".", "");
  o.push("## Coverage", "");
  const cov = [...l.coverage.filter((c: J) => c.read !== "in full"), ...l.coverage.filter((c: J) => c.read === "in full")];
  for (const c of cov) {
    o.push("- **" + e(c.read) + "**: " + e(c.area) + (c.inScope ? "" : ", outside the scope") + " (" + c.files + " files, by " + e(c.by) + ")" + (c.note !== undefined ? ". " + e(c.note) : "") + (c.machines.length ? " Machines: " + c.machines.map(e).join(", ") : " No machine found."));
  }
  o.push("");
  l.machines.forEach((m: J, i: number) => {
    o.push("## " + (i + 1) + ". " + e(m.name) + " (" + e(m.id) + ")", "");
    o.push("- Treatment: " + e(m.treatment) + (m.why !== undefined ? ". " + e(m.why) : ""));
    o.push("- What a user loses: " + e(m.loss));
    if (m.scores) o.push("- Scores: harm " + e(m.scores.harm) + ", interleavings " + m.scores.interleavings + ", no-meaning states " + m.scores.noMeaning + ", modules " + m.scores.modules);
    o.push("");
    if (m.cells?.length) o.push("```mermaid", machineMermaid(m).text.trimEnd(), "```", "");
    if (m.carriers?.length || m.writers?.length) {
      o.push("### Carriers and writers", "");
      for (const c of m.carriers ?? []) o.push("- Carrier: " + e(c.what) + " at " + list(c.at));
      for (const w of m.writers ?? []) o.push("- Writer (" + e(w.by) + "): " + e(w.what) + " at " + list(w.at));
      o.push("");
    }
    if (m.states?.length) {
      o.push("### States", "");
      for (const s of m.states) o.push("- **" + e(s.name) + "** (" + e(s.id) + ", " + e(s.kind) + "): " + e(s.means));
      o.push("", "### Events", "");
      for (const ev of m.events) o.push("- **" + e(ev.name) + "** (" + e(ev.id) + ", by " + e(ev.by) + (ev.creates ? ", creates it" : "") + ")");
      o.push("");
    }
    if (m.cells?.length && m.events?.length) {
      o.push("### Table", "", "| State | " + m.events.map((ev: J) => e(ev.name)).join(" | ") + " |", "|---|" + m.events.map(() => "---").join("|") + "|");
      const stateName = new Map(m.states.map((s: J) => [s.id, s.name]));
      for (const s of m.states) {
        const row = m.events.map((ev: J) => {
          const c = m.cells.find((x: J) => x.state === s.id && x.event === ev.id);
          if (!c) return "—";
          return c.results
            .map((r: J) => {
              const parts: string[] = [];
              if (r.when !== undefined) parts.push("when " + e(r.when) + ":");
              parts.push(e(r.outcome) + (r.to !== undefined ? " to " + e(stateName.get(r.to) as string) : ""));
              if (r.does !== undefined) parts.push("— " + e(r.does));
              if (r.lead !== undefined) parts.push("(" + e(r.lead) + ")");
              if (r.at !== undefined) parts.push(list(r.at));
              return parts.join(" ");
            })
            .join("<br>");
        });
        o.push("| " + e(s.name) + " | " + row.join(" | ") + " |");
      }
      o.push("");
    }
    if (m.kinds?.length) {
      o.push("### Kinds of state bug considered", "");
      for (const k of m.kinds) o.push("- " + e(k.kind) + ": " + (k.leads.length ? k.leads.map(e).join(", ") : "none. " + e(k.none)));
      o.push("");
    }
    if (m.leads?.length) {
      o.push("### Leads", "");
      for (const ld of m.leads) {
        o.push("- **" + e(ld.id) + "** (" + e(ld.kind) + ", " + (ld.result !== undefined ? e(ld.result) : "no result yet") + ", " + e(ld.mark) + "): " + e(ld.text));
        if (ld.states) o.push("  - States: " + ld.states.map(e).join(", "));
        if (ld.cells) o.push("  - Cells: " + ld.cells.map((c: J) => e(c.state) + " × " + e(c.event)).join(", "));
        if (ld.assumes !== undefined) o.push("  - Assumes: " + e(ld.assumes));
        if (ld.steps) {
          o.push("  - Steps:");
          ld.steps.forEach((s: J, k: number) => o.push("    " + (k + 1) + ". " + e(s.does) + " " + list([s.at])));
        }
        if (ld.gap) o.push("  - Gap: " + e(ld.gap.what) + " " + list([ld.gap.at]));
        if (ld.missing) o.push("  - Missing: " + e(ld.missing.does) + " " + list([ld.missing.at]));
        if (ld.harm !== undefined) o.push("  - Harm: " + e(ld.harm));
        if (ld.clearedBy) o.push("  - Cleared by: " + list(ld.clearedBy));
        if (ld.replay !== undefined) o.push("  - Replay: " + list([ld.replay]));
        if (ld.fixedIn !== undefined) o.push("  - Fixed in: " + list([ld.fixedIn]));
        if (ld.rule !== undefined) o.push("  - Rule: " + e(ld.rule));
        if (ld.question !== undefined) o.push("  - Question: " + e(ld.question));
        if (ld.attempt) {
          const a = ld.attempt;
          o.push("  - Replay attempt: " + e(a.outcome) + (a.test !== undefined ? " " + list([a.test]) : "") + (a.at !== undefined ? ", refused at " + list([a.at]) : "") + (a.why !== undefined ? ". " + e(a.why) : "") + (a.harmShown ? ". The test asserts on the loss." : ". The test does not assert on the loss."));
        }
      }
      o.push("");
    }
    if (m.model) {
      const md = m.model;
      o.push("### Model", "", "- Spec: [" + e(md.spec.split("/").pop()) + "](" + link(md.spec) + "), view: [" + e(md.view.split("/").pop()) + "](" + link(md.view) + ")");
      o.push("- Bounds: " + e(md.bounds), "- Leaves out: " + e(md.leavesOut));
      o.push("- Chart states: " + md.chartStates.map((c: J) => e(c.label) + " → " + (c.state === null ? "no single state (" + e(c.note) + ")" : e(c.state)) + (c.lead !== undefined ? ", lead " + e(c.lead) : "")).join("; "), "");
      for (const r of md.rules) o.push("- Rule **" + e(r.id) + "** (" + e(r.kind) + "): " + e(r.says));
      o.push("");
      for (const run of md.runs) {
        o.push("#### Run " + e(run.config) + " (" + e(run.kind) + ")", "");
        if (run.differs !== undefined) o.push("Differs: " + e(run.differs), "");
        for (const r of run.rules) {
          const v = run.checked?.verdicts.find((x: J) => x.rule === r.rule);
          o.push("- " + e(r.rule) + ": expect " + e(r.expect) + ", " + (v ? "verdict " + e(v.verdict) : "not checked yet"));
        }
        if (run.checked) {
          const c = run.checked;
          o.push("- Engine " + e(c.engine) + ", " + c.states + " distinct states");
          o.push(c.chart !== null ? "- Chart: [" + e(run.config) + "](" + link(c.chart) + ")" : "- No chart: " + e(c.chartNote));
          if (c.path?.length) {
            o.push("", "Bug path:", "");
            c.path.forEach((s: J, k: number) => o.push(k + 1 + ". " + (s.step !== null ? e(s.step) + ": " : "") + e(s.label) + (s.state !== null ? " (" + e(s.state) + ")" : "")));
          }
        }
        o.push("");
      }
    }
    if (m.verify) {
      const v = m.verify;
      o.push("### Verify skill", "", "- Skill: [" + e(v.skill) + "](" + link(v.skill) + "), command " + list([v.command]));
      o.push("- In sync: " + e(v.inSync));
      o.push("- Checked: " + e(v.checked.result) + ", " + e(v.checked.engine) + ", " + v.checked.states + " states. " + e(v.checked.summary));
      o.push("- Not covered: " + e(v.notCovered), "");
    }
  });
  o.push("## Questions", "");
  for (const q of l.questions) {
    o.push("### " + e(q.id) + ": " + e(q.asks), "");
    o.push("- Leads: " + (q.leads.length ? q.leads.map(e).join(", ") : "none, a question about the run itself"));
    for (const op of q.options ?? []) o.push("- Option " + e(op.id) + ": " + e(op.text));
    o.push("- Recommended: " + e(recommendedText(q)), "- Because: " + e(q.because));
    if (q.at) o.push("- At: " + list(q.at));
    o.push("- Answer: " + (q.answer === null ? "not answered" : e(q.answer)), "");
  }
  return o.join("\n") + "\n";
}

// ---------- page ----------
export const DATA_OPEN = '<script id="ledger-data" type="application/json">';
export function jsonForScript(v: unknown): string {
  return JSON.stringify(v)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
export function buildPage(template: string, data: unknown): string {
  const at = template.indexOf(DATA_OPEN);
  if (at < 0 || template.indexOf(DATA_OPEN, at + 1) >= 0) throw new Error("build page: the template must hold exactly one " + DATA_OPEN);
  const end = at + DATA_OPEN.length;
  if (!template.startsWith("</script>", end)) throw new Error("build page: the template's data element must be empty");
  return template.slice(0, end) + jsonForScript(data) + template.slice(end);
}
