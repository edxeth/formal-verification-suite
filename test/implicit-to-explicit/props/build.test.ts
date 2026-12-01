// Properties 28-32 (pictures), 41-44 (report), 47-48 and 50 (page) on the pure core.
import { test } from "node:test";
import * as fs from "node:fs";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import * as pele from "pele";
import { marked } from "marked";
import { machineMermaid, machineMap, renderReport, buildPage, parseStatechart, plainLegend, splitStep } from "../../../skills/implicit-to-explicit/scripts/build.ts";
import { drawLedger } from "./gen.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
const TEMPLATE = fs.readFileSync(new URL("../../../skills/implicit-to-explicit/assets/viewer.html", import.meta.url), "utf8");
const drawn = (m: J) => m.cells.flatMap((c: J) => c.results.filter((r: J) => r.outcome === "moves" || r.outcome === "unspecified").map((r: J) => ({ c, r })));

// The real Pele of the development dependencies: the same version statechart/references/render.md names.
const graphOf = (text: string) => {
  const g = (pele.parse(text) as J).graph;
  return { nodes: g.nodes.map((n: J) => n.id), edges: g.edges.map((e: J) => ({ id: e.id, start: e.start, end: e.end })) };
};
const svgOf = (text: string) => pele.render(text, { limit: 1_000_000, outputLimit: 8_000_000, maxEdges: 10_000 }).svg as string;
// expected arrows, computed from the ledger: pairs of different states joined by a drawn result
function expectedArrows(m: J): Map<string, { events: Set<string>; undecided: boolean }> {
  const out = new Map<string, { events: Set<string>; undecided: boolean }>();
  for (const { c, r } of drawn(m)) {
    if (r.to === c.state) continue;
    const k = c.state + " " + r.to;
    if (!out.has(k)) out.set(k, { events: new Set(), undecided: false });
    const a = out.get(k) as { events: Set<string>; undecided: boolean };
    a.events.add(c.event);
    if (r.outcome === "unspecified") a.undecided = true;
  }
  return out;
}
const xmlText = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, "");

test("28, 29 and 30 picture: the map Pele reports has one arrow per pair of states, with exactly its events", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    for (const m of g.ledger.machines) {
      if (!m.cells?.length) continue;
      const d = machineMermaid(m);
      const svg = svgOf(d.text);
      const map = machineMap(m.id, d, graphOf(d.text), svg);
      const want = expectedArrows(m);
      const got = new Map(map.edges.map((e) => [e.from + " " + e.to, e]));
      if (got.size !== want.size || map.edges.length !== want.size) throw new Error("arrows " + show([...got.keys()]) + " want " + show([...want.keys()]));
      for (const [k, a] of want) {
        const e = got.get(k);
        if (!e || show([...a.events].sort()) !== show([...e.events].sort()) || e.undecided !== a.undecided) throw new Error("arrow " + k + ": " + show(e));
        if (!svg.includes('data-id="' + e.id + '"')) throw new Error("edge id not in svg");
      }
      // the edge ids are the ones Pele draws for these two nodes: no assumed order
      const byId = new Map(graphOf(d.text).edges.map((e: J) => [e.id, e]));
      for (const e of map.edges) {
        const pe = byId.get(e.id) as J;
        if (map.nodes[pe.start] !== e.from || map.nodes[pe.end] !== e.to) throw new Error("edge " + e.id + " maps to the wrong states");
      }
    }
  }, { testCases: 60 }));

test("31 picture: one node per state except broken-only ones, showing the state's name; classes for no meaning and end", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    for (const m of g.ledger.machines) {
      if (!m.cells?.length) continue;
      const d = machineMermaid(m);
      const svg = svgOf(d.text);
      const map = machineMap(m.id, d, graphOf(d.text), svg);
      const shown = m.states.filter((s: J) => s.kind !== "broken only");
      if (show(Object.values(map.nodes).sort()) !== show(shown.map((s: J) => s.id).sort())) throw new Error("nodes " + show(map.nodes));
      for (const [nid, sid] of Object.entries(map.nodes)) {
        const s = m.states.find((x: J) => x.id === sid);
        const node = new RegExp('<g class="pele-node pele-state([^"]*)" data-id="' + nid + '"[^>]*>([\\s\\S]*?)</g>').exec(svg);
        if (!node) throw new Error("no node " + nid);
        if (xmlText(node[2]) !== s.name.replace(/\s+/g, "")) throw new Error("node " + nid + " shows " + show(xmlText(node[2])) + " not " + show(s.name));
        if (/\bnomeaning\b/.test(node[1]) !== (s.kind === "no meaning") || /\bend\b/.test(node[1]) !== (s.kind === "end")) throw new Error("class of " + sid + ": " + node[1]);
      }
      const start = m.states.find((s: J) => s.kind === "start");
      if (!graphOf(d.text).edges.some((e: J) => e.start === "root_start" && map.nodes[e.end] === start.id)) throw new Error("start arrow");
    }
  }, { testCases: 60 }));

test("32 picture: each arrow's label lists its events' names, an undecided one marked", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    for (const m of g.ledger.machines) {
      if (!m.cells?.length) continue;
      const d = machineMermaid(m);
      const svg = svgOf(d.text);
      const map = machineMap(m.id, d, graphOf(d.text), svg);
      for (const e of map.edges) {
        const lab = new RegExp('<g class="pele-edge-label" data-id="' + e.id + '"[^>]*>([\\s\\S]*?)</g>').exec(svg);
        if (!lab) throw new Error("no label for " + e.id);
        const text = xmlText(lab[1]);
        const name = (id: string) => m.events.find((x: J) => x.id === id).name.replace(/\s+/g, "");
        const undecided = (ev: string) => drawn(m).some(({ c, r }: J) => c.state === e.from && r.to === e.to && c.event === ev && r.outcome === "unspecified");
        const want = e.events.map((ev) => name(ev) + (undecided(ev) ? "(nobodydecided)" : "")).join("");
        if (text !== want) throw new Error("label " + show(text) + " want " + show(want));
      }
    }
  }, { testCases: 60 }));

test("no partial picture: a dropped arrow or node fails and names the machine", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    const m = g.ledger.machines.find((x: J) => x.cells?.length && expectedArrows(x).size > 0);
    tc.assume(m !== undefined);
    const d = machineMermaid(m);
    const graph = graphOf(d.text);
    const drop = tc.draw(gs.booleans(), "drop node") ? "node" : "edge";
    if (drop === "edge") graph.edges = graph.edges.filter((e: J) => e.start === "root_start" || e !== graph.edges.find((x: J) => x.start !== "root_start"));
    else graph.nodes = graph.nodes.slice(1);
    let msg = "";
    try {
      machineMap(m.id, d, graph, svgOf(d.text));
    } catch (e) {
      msg = (e as Error).message;
    }
    if (!msg.includes('"' + m.id + '"')) throw new Error("no failure naming the machine, got " + show(msg));
  }));

// Reader-text keys whose values the report prints (G19: every field except stored, schema and the tool paths).
const READER = new Set(["scope", "project", "commit", "updated", "area", "note", "name", "loss", "why", "what", "means", "when", "does", "none", "kind", "text", "assumes", "harm", "bounds", "leavesOut", "label", "says", "differs", "chartNote", "inSync", "summary", "notCovered", "asks", "recommended", "because", "answer", "replay", "command", "engine"]);

test("41 report: every printed field appears, only in its own machine's section, and nothing else is invented", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc);
    let n = 0;
    const owner = new Map<string, number>(); // token -> machine index, -1 outside machines
    let current = -1;
    const tokenize = (v: unknown, key: string): unknown => {
      // enums, paths and agent fields stay as they are
      if (typeof v === "string" && READER.has(key) && !["kind", "engine", "command", "replay", "area", "project", "commit", "updated"].includes(key)) {
        const tok = "tok" + n++ + "x";
        owner.set(tok, current);
        return tok;
      }
      if (Array.isArray(v)) return v.map((x) => tokenize(x, key));
      if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tokenize(x, k)]));
      return v;
    };
    const l: J = { ...g.ledger };
    l.scope = tokenize(l.scope, "scope");
    l.machines = g.ledger.machines.map((m: J, i: number) => ((current = i), tokenize(m, "")));
    current = -1;
    l.questions = tokenize(g.ledger.questions, "");
    l.coverage = tokenize(g.ledger.coverage, "");
    const md = renderReport(l, "docs");
    const found = new Set(md.match(/tok[0-9]+x/g) ?? []);
    if (show([...found].sort()) !== show([...owner.keys()].sort())) throw new Error("missing " + show([...owner.keys()].filter((k) => !found.has(k)).slice(0, 5)) + " invented " + show([...found].filter((k) => !owner.has(k))));
    const heads = [...md.matchAll(/^## [0-9]+\. .*$/gm)].map((x) => x.index as number);
    const qs = md.indexOf("## Questions");
    for (const [tok, mi] of owner) {
      if (mi < 0) continue;
      const lo = heads[mi];
      const hi = mi + 1 < heads.length ? heads[mi + 1] : qs;
      for (const x of md.matchAll(new RegExp(tok, "g"))) if ((x.index as number) < lo || (x.index as number) > hi) throw new Error(tok + " of machine " + mi + " outside its section");
    }
  }));

// what a reader sees of a Markdown cell or text: escapes undone, <br> as a line break
const seen = (raw: string) => raw.replace(/<br>/g, "\n").replace(/\\([\\`*_[\]|#$~])/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#xFFFD;/g, "\uFFFD").replace(/&amp;/g, "&");
const flat = (s: string) => s.replace(/\r\n|\r|\u2028|\u2029/g, "\n").split("\u0000").join("\uFFFD");

test("42 and 43 report: a GFM parser finds each table whole and no HTML from ledger text", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    const md = renderReport(g.ledger, "docs");
    const tokens = marked.lexer(md);
    const tables = tokens.filter((x) => x.type === "table") as J[];
    const withTable = g.ledger.machines.filter((m: J) => m.cells?.length && m.events?.length);
    if (tables.length !== withTable.length) throw new Error("tables " + tables.length + " want " + withTable.length);
    withTable.forEach((m: J, i: number) => {
      const tb = tables[i];
      if (tb.header.length !== m.events.length + 1 || tb.rows.length !== m.states.length) throw new Error("table shape " + tb.header.length + "x" + tb.rows.length);
      m.events.forEach((ev: J, k: number) => {
        if (seen(tb.header[k + 1].text) !== flat(ev.name)) throw new Error("header " + show(tb.header[k + 1].text) + " for " + show(ev.name));
      });
      m.states.forEach((s: J, k: number) => {
        if (seen(tb.rows[k][0].text) !== flat(s.name)) throw new Error("row " + show(tb.rows[k][0].text));
        m.events.forEach((ev: J, j: number) => {
          const c = m.cells.find((x: J) => x.state === s.id && x.event === ev.id);
          const cell = seen(tb.rows[k][j + 1].text);
          for (const r of c?.results ?? []) if (r.does !== undefined && !cell.includes(flat(r.does))) throw new Error("cell lacks " + show(r.does));
        });
      });
    });
    const walk = (ts: J[]) => {
      for (const x of ts) {
        if (x.type === "html" && x.raw !== "<br>") throw new Error("raw HTML " + show(x.raw));
        for (const k of ["tokens", "items"]) if (Array.isArray(x[k])) walk(x[k]);
        if (x.type === "table") for (const c of [...x.header, ...x.rows.flat()]) walk(c.tokens);
      }
    };
    walk(tokens as J[]);
  }));

const HOSTILE = gs.sampledFrom(["</script>", "</SCRIPT ", "</script/", "<!--", "<script>", "-->", "\u2028", "\u2029", "\u0000", "$&", "$'", "$" + "`", "$1", "$$", "plain"]);

test("47 and 48 page: the JSON block round-trips and the rest is the template", () =>
  hegel.test((tc) => {
    const parts = tc.draw(gs.arrays(HOSTILE, { maxSize: 6 }), "parts");
    const text = parts.join("");
    const data = { ledger: { scope: text, machines: [] }, pictures: { a: "<svg>" + text + "</svg>" }, charts: { "a/b": text } };
    const html = buildPage(TEMPLATE, data);
    const open = '<script id="ledger-data" type="application/json">';
    const start = html.indexOf(open) + open.length;
    const end = html.slice(start).search(/<\/script[\s/>]/i) + start;
    const block = html.slice(start, end);
    if (show(JSON.parse(block)) !== show(data)) throw new Error("round trip");
    if (html.slice(0, start) + html.slice(end) !== TEMPLATE) throw new Error("template changed");
    if (block.includes("<!--")) throw new Error("comment opener");
  }));

test("plain legend: every legend line of the checker's chart names its rules by the ledger's sentence, Pele reads the result, and nothing outside the legend changes", () =>
  hegel.test((tc) => {
    const n = tc.draw(gs.integers({ minValue: 1, maxValue: 3 }), "rules");
    // sentences with the characters that end or split a Mermaid label
    const tails = ["", ".", ": twice", '; "never"', " #1 [x] {y}", " -->", " or less"];
    const rules = Array.from({ length: n }, (_, i) => ({ id: "Rule" + String.fromCharCode(65 + i) + "Holds", says: "A customer is refunded " + i + " times" + tc.draw(gs.sampledFrom(tails), "tail" + i) }));
    const ids = rules.map((r) => r.id).join(" or ");
    const body = "  [*] --> s0\n  s0: Waiting for payment\n  s0 --> s1: a payment arrives\n  s1: Paid\n  class s1 breaks\n";
    const mmd = "stateDiagram-v2\n  state \"Legend\" as legend {\n    lg0: Breaks " + ids + "\n    lg1: Breaks " + ids + " in some cases\n    lg2: Path to the " + ids + " bug\n    lg3: Repeats forever, so " + ids + " breaks\n    lg4: Deciding\n  }\n  class lg0 breaks\n" + body;
    const out = plainLegend(mmd, rules);
    const lines = out.split("\n");
    for (const r of rules) if (lines.slice(2, 6).some((l) => l.includes(r.id))) throw new Error("a rule id is left: " + out);
    if (lines[6] !== "    lg4: Deciding" || !out.endsWith("  }\n  class lg0 breaks\n" + body) || lines.length !== mmd.split("\n").length) throw new Error("changed outside the rule lines: " + out);
    // Pele reads it, with the same states and arrows as before, and each sentence arrives whole
    const g = (pele.parse(out) as J).graph;
    const g0 = (pele.parse(mmd) as J).graph;
    if (show(g.nodes.map((x: J) => x.id)) !== show(g0.nodes.map((x: J) => x.id)) || g.edges.length !== g0.edges.length) throw new Error("the graph changed: " + out);
    const svg = (pele.render(out) as J).svg.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, "");
    for (const r of rules) if (!svg.includes(r.says.replace(/[.!?]+$/, "").replace(/\s+/g, ""))) throw new Error("the sentence of " + r.id + " is not in the drawing: " + svg.slice(0, 400));
    // a rule the ledger does not list keeps its name
    if (plainLegend(mmd, []) !== mmd.replace("Breaks " + ids + "\n", "Breaks#58; " + ids.replaceAll(" or ", " / ") + "\n").replace("Breaks " + ids + " in some cases", "Breaks in some cases#58; " + ids.replaceAll(" or ", " / ")).replace("Path to the " + ids + " bug", "Path to the break of#58; " + ids.replaceAll(" or ", " / ")).replace("Repeats forever, so " + ids + " breaks", "Repeats for ever and breaks#58; " + ids.replaceAll(" or ", " / "))) throw new Error("unlisted rules: " + plainLegend(mmd, []));
  }));

test("50 page template loads nothing from the network", () => {
  // the SVG and XHTML namespace names are identifiers that a browser never fetches
  const t = TEMPLATE.replaceAll(/http:\/\/www\.w3\.org\/(2000\/svg|1999\/xlink|1999\/xhtml)/g, "");
  if (/(https?:|\bsrc=["']\/\/|url\(\s*["']?\/\/|@import)/i.test(t)) throw new Error("network reference in viewer.html");
});

// A faithful fake of /statechart's report.md (backends/report.ts), pinned by the e2e differential test.
function fakeReport(rules: { name: string; v: string }[], path: string[], states: number): string {
  const o = ["# Spec", "", "TLC reached " + states.toLocaleString("en-US") + " states and 3 steps."];
  const breaks = rules.filter((r) => r.v === "breaks");
  for (const b of breaks) {
    o.push("", "## " + b.name + " breaks", "The shortest path has " + (path.length - 1) + " steps:");
    path.forEach((p, i) => o.push(i + ". " + p));
  }
  const holds = rules.filter((r) => r.v === "holds").map((r) => r.name);
  const not = rules.filter((r) => r.v === "not checked").map((r) => r.name);
  if (holds.length) o.push("", "## Rules that hold", holds.join(", "));
  if (not.length) o.push("", "## Rules not checked", not.join(", "));
  return o.join("\n") + "\n";
}

test("35 and 37 runs: verdicts, state count and the path are read exactly from /statechart output", () =>
  hegel.test((tc) => {
    const names = ["NoLost", "NoLostRows", "TypeOK", "NoDeadlock"];
    const rules = names.filter(() => tc.draw(gs.booleans(), "has")).map((name) => ({ name, v: tc.draw(gs.sampledFrom(["holds", "breaks", "not checked"]), name) }));
    const labels = ["Paid", "Paid: twice", "Cancelled, refunded"];
    const steps = tc.draw(gs.arrays(gs.sampledFrom(labels), { minSize: 1, maxSize: 5 }), "path");
    const lines = steps.map((l, i) => (i === 0 ? l : "a step: with colon: " + l));
    const states = tc.draw(gs.integers({ minValue: 0, maxValue: 2_000_000 }), "states");
    const p = parseStatechart(fakeReport(rules, lines, states), "TLC2 (everystate 0.4.3)\nmore\n");
    if (p.engine !== "TLC2 (everystate 0.4.3)" || p.states !== states) throw new Error("engine or states");
    for (const r of rules) if (p.verdicts.get(r.name) !== r.v) throw new Error(r.name + " read as " + p.verdicts.get(r.name));
    if (p.verdicts.size !== rules.length) throw new Error("extra verdicts");
    for (const r of rules.filter((r) => r.v === "breaks")) {
      const got = (p.paths.get(r.name) ?? []).map((s, i) => splitStep(s.text, i === 0, new Set(labels)));
      if (show(got.map((x) => x?.label)) !== show(steps)) throw new Error("path " + show(got));
    }
  }));

test("tenth batch: the wide and the tall drawing each map exactly, and hold the same states and arrows", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    for (const m of g.ledger.machines) {
      if (!m.cells?.length) continue;
      const maps = (["LR", "TB"] as const).map((dir) => {
        const d = machineMermaid(m, dir);
        if (!d.text.includes("\n  direction " + dir + "\n")) throw new Error("direction " + dir);
        const svg = svgOf(d.text);
        const map = machineMap(m.id, d, graphOf(d.text), svg);
        // exact: each edge id is the one Pele drew between these two nodes, in this drawing
        const byId = new Map(graphOf(d.text).edges.map((e: J) => [e.id, e]));
        for (const e of map.edges) {
          const pe = byId.get(e.id) as J;
          if (map.nodes[pe.start] !== e.from || map.nodes[pe.end] !== e.to || !svg.includes('data-id="' + e.id + '"')) throw new Error(dir + " edge " + e.id);
        }
        for (const nid of Object.keys(map.nodes)) if (!svg.includes('data-id="' + nid + '"')) throw new Error(dir + " node " + nid);
        return map;
      });
      const shape = (x: J) => show([Object.values(x.nodes).sort(), x.edges.map((e: J) => e.from + ">" + e.to + ":" + e.events.join(",") + ":" + e.undecided).sort()]);
      if (shape(maps[0]) !== shape(maps[1])) throw new Error("wide and tall differ");
    }
  }, { testCases: 40 }));
