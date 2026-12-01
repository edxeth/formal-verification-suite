// Properties 1-27 of the property list: check.
import { test } from "node:test";
import * as hegel from "@hegeldev/hegel";
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { validate, parseAt, areaOf } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { KINDS } from "../../../skills/implicit-to-explicit/scripts/kinds.ts";
import { drawLedger, ctxOf, type Gen } from "./gen.ts";

type J = Record<string, any>;
type Site = { rule: number; path: string; value?: string };
const show = (x: unknown) => JSON.stringify(x);
const pick = <T>(tc: TestCase, xs: T[], label: string): T => xs[tc.draw(gs.integers({ minValue: 0, maxValue: xs.length - 1 }), label)];

function sites(l: J, pred: (m: J) => boolean): number[] {
  return l.machines.flatMap((m: J, i: number) => (pred(m) ? [i] : []));
}
const withCells = (m: J) => Array.isArray(m.cells) && m.cells.length > 0;
const modelled = (m: J) => m.model;

// Mutation catalogue (section 2): each breaks exactly one rule at one path, or returns null when V has no site.
const MUTATIONS: Record<string, (tc: TestCase, l: J) => Site | null> = {
  unknownEnum: (tc, l) => {
    const ms = sites(l, () => true);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    l.machines[i].treatment = "not modelled";
    return { rule: 1, path: "machines[" + i + "].treatment", value: "not modelled" };
  },
  unknownKey: (tc, l) => {
    const ms = sites(l, () => true);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    l.machines[i].clearedby = "x";
    return { rule: 1, path: "machines[" + i + "].clearedby" };
  },
  emptyResults: (tc, l) => {
    const ms = sites(l, withCells);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    const c = pick<number>(tc, l.machines[i].cells.map((_: J, k: number) => k), "c");
    l.machines[i].cells[c].results = [];
    return { rule: 1, path: "machines[" + i + "].cells[" + c + "].results" };
  },
  badAt: (tc, l) => {
    const ms = sites(l, (m) => Array.isArray(m.carriers));
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    const v = pick(tc, ["a.ts", "a.ts:0", "a.ts:5-3", "a.ts:60/80", "a.ts:1,2", "/abs/a.ts:1", "../a.ts:1", "./a.ts:1", ""], "at");
    l.machines[i].carriers[0].at[0] = v;
    return { rule: 1, path: "machines[" + i + "].carriers[0].at[0]", value: v };
  },
  danglingTo: (tc, l) => {
    const ms = sites(l, (m) => withCells(m) && m.cells.some((c: J) => c.results.some((r: J) => r.to !== undefined)));
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    const m = l.machines[i];
    const c = m.cells.findIndex((c: J) => c.results.some((r: J) => r.to !== undefined));
    const r = m.cells[c].results.findIndex((r: J) => r.to !== undefined);
    m.cells[c].results[r].to = "excuted";
    return { rule: 2, path: "machines[" + i + "].cells[" + c + "].results[" + r + "].to", value: "excuted" };
  },
  duplicateStateName: (tc, l) => {
    const ms = sites(l, (m) => Array.isArray(m.states) && m.states.length > 1);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    l.machines[i].states[1].name = l.machines[i].states[0].name;
    return { rule: 2, path: "machines[" + i + "].states[1].name" };
  },
  unspecifiedWithoutLead: (tc, l) => {
    const ms = sites(l, (m) => withCells(m));
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    const r = { outcome: "unspecified", to: "s0", does: "x", at: [l.machines[i].carriers[0].at[0]] };
    l.machines[i].cells[0].results = [r];
    return { rule: 3, path: "machines[" + i + "].cells[0].results[0].lead" };
  },
  replayedWithoutReplay: (tc, l) => {
    const ms = sites(l, withCells);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    l.machines[i].leads[0].mark = "replayed (fault)";
    l.machines[i].leads[0].clearedBy = [l.machines[i].carriers[0].at[0]];
    return { rule: 4, path: "machines[" + i + "].leads[0].replay" };
  },
  differsMissing: (tc, l) => {
    const ms = sites(l, (m) => modelled(m) && m.model.runs.length > 1);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    delete l.machines[i].model.runs[1].differs;
    return { rule: 5, path: "machines[" + i + "].model.runs[1].differs" };
  },
  modelSyntax: (tc, l) => {
    const ms = sites(l, () => true);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    const t = pick(tc, ["|->", "<<", "@@", "TRUE", "FALSE", "order_status", "MAX_RETRIES"], "token");
    l.machines[i].loss = "loses " + t + " here";
    return { rule: 6, path: "machines[" + i + "].loss", value: t };
  },
  verdictMismatch: (tc, l) => {
    const ms = sites(l, modelled);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    l.machines[i].model.runs[0].checked.verdicts[0].verdict = "breaks";
    return { rule: 7, path: "machines[" + i + "].model.runs[0].checked.verdicts[0].verdict", value: "breaks" };
  },
  prefixArea: (tc, l) => {
    const ms = sites(l, (m) => Array.isArray(m.carriers));
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    const v = "src/" + l.machines[i].id + "bb/f.ts:1";
    l.machines[i].carriers[0].at[0] = v;
    return { rule: 8, path: "machines[" + i + "].carriers[0].at[0]" };
  },
};

function draw(tc: TestCase, min = 0): Gen {
  return drawLedger(tc, { minMachines: min });
}
const key = (x: { rule: number; path: string }) => x.rule + " " + x.path;

test("1 check accepts every valid ledger", () =>
  hegel.test((tc) => {
    const g = draw(tc);
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error("false errors: " + show(f.errors));
  }));

test("2 and 4 each single mutation is named exactly, with the bad value", () =>
  hegel.test((tc) => {
    const g = draw(tc, 1);
    const name = tc.draw(gs.sampledFrom(Object.keys(MUTATIONS)), "mutation");
    const site = MUTATIONS[name](tc, g.ledger);
    tc.assume(site !== null);
    const s = site as Site;
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length !== 1 || key(f.errors[0]) !== key(s)) throw new Error(name + ": expected " + key(s) + ", got " + show(f.errors));
    if (!f.errors[0].message.includes(s.path)) throw new Error("message lacks the path: " + f.errors[0].message);
    if (s.value !== undefined && !f.errors[0].message.includes(show(s.value).slice(1, -1))) throw new Error("message lacks the value: " + f.errors[0].message);
  }));

test("3 every broken rule is named, not only the first", () =>
  hegel.test((tc) => {
    const g = draw(tc, 2);
    const names = Object.keys(MUTATIONS);
    const a = tc.draw(gs.sampledFrom(names), "first");
    const b = tc.draw(gs.sampledFrom(names), "second");
    // two mutations on different machines are disjoint sites
    const n = g.ledger.machines.length;
    const one = { ...g.ledger, machines: g.ledger.machines.slice(0, 1) };
    const s1 = MUTATIONS[a](tc, one);
    const rest = { ...g.ledger, machines: g.ledger.machines.slice(1) };
    const s2 = MUTATIONS[b](tc, rest);
    tc.assume(s1 !== null && s2 !== null && n >= 2);
    const shift = (s: Site) => ({ rule: s.rule, path: s.path.replace(/^machines\[([0-9]+)\]/, (_m, k) => "machines[" + (Number(k) + 1) + "]") });
    g.ledger.machines = [...one.machines, ...rest.machines];
    const want = new Set([key(s1 as Site), key(shift(s2 as Site))]);
    const got = new Set(validate(g.ledger, ctxOf(g)).errors.map(key));
    if (show([...want].sort()) !== show([...got].sort())) throw new Error("want " + show([...want]) + " got " + show([...got]));
  }));

test("5 a change to a field the rules do not read keeps the ledger clean", () =>
  hegel.test((tc) => {
    const g = draw(tc, 1);
    const l = g.ledger;
    const m = l.machines[0];
    m.loss = "another loss " + tc.draw(gs.integers({ minValue: 0, maxValue: 9 }));
    if (m.scores) m.scores.modules = tc.draw(gs.integers({ minValue: 0, maxValue: 99 }));
    l.updated = "2027-01-01";
    l.commit = "abcdef0";
    for (const s of m.states ?? []) s.stored = "ANY_thing stored";
    const f = validate(l, ctxOf(g));
    if (f.errors.length) throw new Error(show(f.errors));
  }));

const OPEN: Record<string, (tc: TestCase, l: J) => Site | null> = {
  deleteCell: (tc, l) => {
    const ms = sites(l, (m) => withCells(m) && m.cells.length > 1);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    const c = l.machines[i].cells.length - 1;
    l.machines[i].cells.splice(c, 1);
    return { rule: 9, path: "machines[" + i + "].cells" };
  },
  notAnalysed: (tc, l) => {
    const ms = sites(l, withCells);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    l.machines[i].cells[0].results = [{ outcome: "not analysed" }];
    return { rule: 9, path: "machines[" + i + "].cells[0].results[0]" };
  },
  leadWithoutResult: (tc, l) => {
    const ms = sites(l, withCells);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    delete l.machines[i].leads[0].result;
    return { rule: 10, path: "machines[" + i + "].leads[0].result" };
  },
  deleteKind: (tc, l) => {
    const ms = sites(l, (m) => m.treatment === "modelled");
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    l.machines[i].kinds.pop();
    return { rule: 12, path: "machines[" + i + "].kinds" };
  },
  deleteChecked: (tc, l) => {
    const ms = sites(l, modelled);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    delete l.machines[i].model.runs[0].checked;
    return { rule: 13, path: "machines[" + i + "].model.runs[0].checked" };
  },
  deleteBrokenOnPurpose: (tc, l) => {
    const ms = sites(l, modelled);
    if (!ms.length) return null;
    const i = pick(tc, ms, "m");
    l.machines[i].model.runs.splice(1, 1);
    return { rule: 11, path: "machines[" + i + "].model.rules[1]" };
  },
};

test("6 each open-work injection gives exactly one open item and no error", () =>
  hegel.test((tc) => {
    const g = draw(tc, 1);
    const before = validate(g.ledger, ctxOf(g)).open.map(key);
    const name = tc.draw(gs.sampledFrom(Object.keys(OPEN)), "op");
    const site = OPEN[name](tc, g.ledger);
    tc.assume(site !== null);
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error(name + " gave errors " + show(f.errors));
    const added = f.open.map(key).filter((k) => !before.includes(k));
    if (added.length !== 1 || added[0] !== key(site as Site)) throw new Error(name + ": want " + key(site as Site) + " got " + show(added));
  }));

test("10 a lead reference resolves only inside its own machine", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 2 });
    const ms = sites(g.ledger, withCells);
    tc.assume(ms.length >= 1);
    const m = g.ledger.machines[ms[0]];
    // L7 exists only in a sibling machine
    const other = g.ledger.machines.find((x: J, i: number) => i !== ms[0]);
    other.leads ??= [];
    other.leads.push({ id: "L7", kind: "a stuck state", text: "t", result: "cleared", mark: "checked" });
    m.cells[0].results = [{ outcome: "refused", does: "x", at: [m.carriers[0].at[0]], lead: "L7" }];
    const f = validate(g.ledger, ctxOf(g));
    const want = "2 machines[" + ms[0] + "].cells[0].results[0].lead";
    if (!f.errors.map(key).includes(want)) throw new Error("want " + want + " got " + show(f.errors));
  }));

test("11 question lead references must be machine-id/lead-id", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    tc.assume(g.ledger.questions.length === 1);
    const bad = tc.draw(gs.sampledFrom(["L10", "m0/", "/L10", "m0/L10/x", "M0/L10", "nope/L10"]), "ref");
    g.ledger.questions[0].leads.push(bad);
    const f = validate(g.ledger, ctxOf(g));
    const want = "2 questions[0].leads[" + (g.ledger.questions[0].leads.length - 1) + "]";
    if (!f.errors.map(key).includes(want)) throw new Error(bad + ": want " + want + " got " + show(f.errors));
  }));

test("12 rule 6: tokens in reader text are errors, near misses and agent fields are not", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    const bad = tc.draw(gs.booleans(), "bad");
    const t = bad ? tc.draw(gs.sampledFrom(["|->", "<<", "@@", "TRUE", "FALSE", "is_paid", "MAX_RETRY"]), "tok") : tc.draw(gs.sampledFrom(["a < b", "TRUEST", "e-mail", "x-y", "API", "HTTP 500"]), "ok");
    g.ledger.scope = "scope " + t;
    const f = validate(g.ledger, ctxOf(g));
    const hit = f.errors.some((e) => e.rule === 6 && e.path === "scope");
    if (hit !== bad) throw new Error(show(t) + " bad=" + bad + " errors " + show(f.errors));
  }));

test("13 containment is segment-wise and the longest area decides", () =>
  hegel.test((tc) => {
    const seg = gs.sampledFrom(["a", "ab", "b", "a.b"]);
    const area = tc.draw(gs.arrays(seg, { minSize: 1, maxSize: 3 }), "area").join("/");
    const file = tc.draw(gs.arrays(seg, { minSize: 1, maxSize: 4 }), "file").join("/");
    const a = area.split("/");
    const f = file.split("/");
    const want = a.length <= f.length && a.every((s, i) => s === f[i]);
    const got = areaOf(file, [{ area }]) !== null;
    if (want !== got) throw new Error(area + " contains " + file + ": want " + want);
  }));

test("14 the at form is path:N or path:N-M with 1 <= N <= M", () =>
  hegel.test((tc) => {
    const n = tc.draw(gs.integers({ minValue: 0, maxValue: 5 }), "n");
    const m = tc.draw(gs.integers({ minValue: 0, maxValue: 5 }), "m");
    const p = tc.draw(gs.sampledFrom(["a.ts", "src/a.ts", "./a.ts", "../a.ts", "/a.ts", "a/", ""]), "p");
    const range = tc.draw(gs.booleans(), "range");
    const s = p + ":" + n + (range ? "-" + m : "");
    const okPath = ["a.ts", "src/a.ts"].includes(p);
    const want = okPath && n >= 1 && (!range || m >= n);
    if ((parseAt(s) !== null) !== want) throw new Error(show(s) + " valid=" + want);
    for (const x of ["a.ts", "a.ts:60/80", "a.ts:1,2"]) if (parseAt(x) !== null) throw new Error(x);
  }));

test("20 rule 9 counts missing pairs and not-analysed results exactly", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    const ms = sites(g.ledger, withCells);
    tc.assume(ms.length > 0);
    const m = g.ledger.machines[ms[0]];
    const total = m.states.filter((s: J) => s.kind !== "broken only").length * m.events.length;
    const keep = m.cells.filter(() => tc.draw(gs.booleans(), "keep"));
    tc.assume(keep.some((c: J) => c.state === "s0"));
    let notAnalysed = 0;
    for (const c of keep)
      if (tc.draw(gs.booleans(), "na")) {
        c.results = [{ outcome: "not analysed" }];
        notAnalysed++;
      }
    m.cells = keep;
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error(show(f.errors));
    const n = f.open.filter((o) => o.rule === 9 && o.path.startsWith("machines[" + ms[0] + "]")).length;
    if (n !== total - keep.length + notAnalysed) throw new Error("rule 9 items " + n + ", want " + (total - keep.length + notAnalysed));
  }));

test("22 rule 12 lists exactly the missing kinds; an unknown kind is an error", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    // rule 12 covers modelled machines only
    const ms = sites(g.ledger, (m) => m.treatment === "modelled");
    tc.assume(ms.length > 0);
    for (const x of g.ledger.machines) if (x.treatment !== "modelled" && x.kinds) x.kinds = [];
    const m = g.ledger.machines[ms[0]];
    m.kinds = m.kinds.filter(() => tc.draw(gs.booleans(), "keep"));
    const f = validate(g.ledger, ctxOf(g));
    const missing = KINDS.filter((k) => !m.kinds.some((x: J) => x.kind === k)).length;
    const n = f.open.filter((o) => o.rule === 12 && o.path === "machines[" + ms[0] + "].kinds").length;
    if (n !== missing) throw new Error("rule 12 items " + n + " want " + missing);
    m.kinds.push({ kind: "events twice", leads: [], none: "x" });
    if (!validate(g.ledger, ctxOf(g)).errors.some((e) => e.rule === 1 && e.path.endsWith(".kind"))) throw new Error("unknown kind accepted");
  }));

test("27 a machine id that could leave state-machines/ is rejected", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    const bad = tc.draw(gs.sampledFrom(["../x", "a/b", ".", "..", "", "a\\b", "a\u0000b", "A"]), "id");
    g.ledger.machines[0].id = bad;
    if (!validate(g.ledger, ctxOf(g)).errors.some((e) => e.path === "machines[0].id")) throw new Error(show(bad) + " accepted");
  }));
