// Properties of the helper merge (contract: helper merge for the ledger tool, property list 1 to 14):
// init PART --from FILE --machine ID... and merge FILE PART..., as pure functions and through main().
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { mergeLedgers, partOf, sameJson, type Part } from "../../../skills/implicit-to-explicit/scripts/merge.ts";
import { replaySnapshot } from "../../../skills/implicit-to-explicit/scripts/source.ts";
import { validate } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { drawLedger, ctxOf, words, type Gen } from "./gen.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const PURE = { testCases: 100 };
const CASES = { testCases: 25 };
const FILE = "docs/state-machines.json";
const SOURCE = "a".repeat(64);

// The generator shares question Q1 across machines; a part must be valid alone, so each machine gets its
// own question with its own leads.
function splitQuestions(l: J): void {
  const q1 = l.questions.find((q: J) => q.id === "Q1");
  if (!q1) return;
  const out: J[] = [];
  l.machines.forEach((m: J, i: number) => {
    const leads = q1.leads.filter((x: string) => x.startsWith(m.id + "/"));
    if (!leads.length) return;
    const id = "Q" + (10 + i);
    for (const lead of m.leads) if (lead.question === "Q1") lead.question = id;
    out.push({ ...copy(q1), id, leads });
  });
  l.questions = out;
}

const ownerOf = (q: J) => q.leads[0].split("/")[0];

type Case = { g: Gen; L: J; main: J; parts: Part[]; groups: string[][] };

// A complete valid ledger L; disjoint groups of its machines go to parts. main = L with those machines
// pending and their questions removed; part k = partOf(main, group k) filled with the group's work from L.
function drawCase(tc: TestCase): Case {
  const g = drawLedger(tc, { minMachines: 1 });
  const L = g.ledger;
  splitQuestions(L);
  const e = validate(L, ctxOf(g)).errors;
  if (e.length) throw new Error("L not valid: " + show(e));
  const nParts = tc.draw(gs.integers({ minValue: 1, maxValue: 3 }), "parts");
  const of = L.machines.map((_: J, i: number) => tc.draw(gs.integers({ minValue: i === 0 ? 1 : 0, maxValue: nParts }), "group"));
  const groups: string[][] = [];
  for (let k = 1; k <= nParts; k++) {
    const ids = L.machines.filter((_: J, i: number) => of[i] === k).map((m: J) => m.id);
    if (ids.length) groups.push(ids);
  }
  const handed = new Set(groups.flat());
  const main = copy(L);
  main.machines = L.machines.map((m: J) => (handed.has(m.id) ? { id: m.id, name: m.name, loss: m.loss, treatment: "pending", why: "found, not traced yet" } : copy(m)));
  main.questions = L.questions.filter((q: J) => !handed.has(ownerOf(q)));
  const em = validate(main, ctxOf(g)).errors;
  if (em.length) throw new Error("main not valid: " + show(em));
  const parts = groups.map((ids, k) => {
    const r = partOf(main, ids, SOURCE, []);
    if ("errors" in r) throw new Error(show(r.errors));
    const p = r.ledger;
    p.machines = p.machines.map((m: J) => copy(L.machines.find((x: J) => x.id === m.id)));
    p.questions = L.questions.filter((q: J) => ids.includes(ownerOf(q)));
    const ep = validate(p, ctxOf(g)).errors;
    if (ep.length) throw new Error("part not valid: " + show(ep));
    return { name: "docs/state-machines.p" + k + ".json", ledger: p };
  });
  return { g, L, main, parts, groups };
}

const merged = (c: { main: J; parts: Part[] }) => {
  const r = mergeLedgers(FILE, c.main, c.parts);
  if ("clashes" in r) throw new Error("clashes: " + r.clashes.join("; "));
  return r;
};
const clashesOf = (main: J, parts: Part[]): string[] => {
  const r = mergeLedgers(FILE, main, parts);
  if (!("clashes" in r)) throw new Error("merge accepted a clash");
  return r.clashes;
};
const byId = (xs: J[]) => [...xs].sort((a, b) => (a.id < b.id ? -1 : 1));

test("1 round trip: merging all parts into main gives L", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    const out = merged(c).ledger;
    const { questions: q1, ...rest1 } = out;
    const { questions: q2, ...rest2 } = c.L;
    if (!sameJson(rest1, rest2)) throw new Error("merged differs from L:\n" + show(rest1) + "\n" + show(rest2));
    if (!sameJson(byId(q1), byId(q2))) throw new Error("questions differ as a set");
    if (!sameJson(q1.slice(0, c.main.questions.length), c.main.questions)) throw new Error("main's questions lost their order");
    if (validate(out, ctxOf(c.g)).errors.length) throw new Error("merged ledger has errors");
  }, PURE));

test("6 nothing of main is lost: what no part names stays deep-equal, in its relative order", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    const out = merged(c).ledger;
    const named = new Set(c.parts.flatMap((p) => p.ledger.machines.map((m: J) => m.id)));
    const keep = (xs: J[], key: string, skip: (x: J) => boolean) => xs.filter((x) => !skip(x)).map((x) => x[key]);
    const mainIds = keep(c.main.machines, "id", (m) => named.has(m.id));
    const outIds = keep(out.machines, "id", (m) => named.has(m.id));
    if (show(mainIds) !== show(outIds)) throw new Error("order of untouched machines " + show(outIds));
    for (const m of c.main.machines) if (!named.has(m.id) && !sameJson(m, out.machines.find((x: J) => x.id === m.id))) throw new Error("machine " + m.id + " changed");
    for (const q of c.main.questions) if (!sameJson(q, out.questions.find((x: J) => x.id === q.id))) throw new Error("question " + q.id + " changed");
    if (show(out.questions.slice(0, c.main.questions.length).map((q: J) => q.id)) !== show(c.main.questions.map((q: J) => q.id))) throw new Error("question order");
    const partAreas = new Set(c.parts.flatMap((p) => p.ledger.coverage.map((a: J) => a.area)));
    for (const a of c.main.coverage) if (!partAreas.has(a.area) && !sameJson(a, out.coverage.find((x: J) => x.area === a.area))) throw new Error("area " + a.area + " changed");
    if (show(out.coverage.slice(0, c.main.coverage.length).map((a: J) => a.area)) !== show(c.main.coverage.map((a: J) => a.area))) throw new Error("area order");
  }, PURE));

test("8 clash, machines: a changed copy of a non-pending machine, or two parts with one id, is refused naming id and files", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    const field = tc.draw(gs.sampledFrom(["name", "loss"]), "field");
    const done = c.main.machines.filter((m: J) => m.treatment !== "pending");
    if (done.length && tc.draw(gs.booleans(), "against main")) {
      const m: J = copy(tc.draw(gs.sampledFrom(done), "machine"));
      m[field] += " changed";
      const parts = copy(c.parts);
      parts[0].ledger.machines.push(m);
      const cl = clashesOf(c.main, parts);
      if (!cl.some((x) => x.includes(show(m.id)) && x.includes(FILE) && x.includes(parts[0].name))) throw new Error("clash not named: " + show(cl));
      return;
    }
    const a = c.parts[0];
    const m: J = copy(tc.draw(gs.sampledFrom(a.ledger.machines as J[]), "machine"));
    m[field] += " changed";
    const b = { name: "docs/state-machines.other.json", ledger: { ...copy(a.ledger), machines: [m] } };
    const cl = clashesOf(c.main, [a, b]);
    if (!cl.some((x) => x.includes(show(m.id)) && x.includes(a.name) && x.includes(b.name))) throw new Error("clash not named: " + show(cl));
  }, PURE));

test("9 clash, questions: two files with one question id and different content are refused, naming the id", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    const q: J = { id: "Q99", leads: ["x/L1"], asks: "Which one?", recommended: "this one", because: "it is simpler", at: ["src/x.ts:1"], answer: null };
    const other = { ...q, [tc.draw(gs.sampledFrom(["asks", "because", "recommended"]), "field")]: "something else" };
    const main = copy(c.main);
    const parts = copy(c.parts);
    let names: string[];
    if (tc.draw(gs.booleans(), "main and part")) {
      main.questions.push(q);
      parts[0].ledger.questions.push(other);
      names = [FILE, parts[0].name];
    } else {
      const b = { name: "docs/state-machines.other.json", ledger: { ...copy(parts[0].ledger), machines: [], questions: [other] } };
      parts[0].ledger.questions.push(q);
      parts.push(b);
      names = [parts[0].name, b.name];
    }
    const cl = clashesOf(main, parts);
    if (!cl.some((x) => x.includes('"Q99"') && names.every((n) => x.includes(n)))) throw new Error("clash not named: " + show(cl));
  }, PURE));

test("no part can supply an owner answer, regardless of its position or the answer text", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    const part = tc.draw(gs.sampledFrom(c.parts), "answering part");
    const answer = tc.draw(gs.booleans(), "keep") ? "keep" : words(tc, "answer");
    part.ledger.questions.push({ id: "Q99", leads: [], asks: "Keep it?", recommended: "yes", because: "Same rule.", answer });
    const clashes = clashesOf(c.main, c.parts);
    if (!clashes.some((x) => x.includes(part.name) && x.includes("Q99") && x.includes("answer"))) throw new Error(show(clashes));
  }, PURE));

test("10 a part with another commit or schema is refused", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    const parts = copy(c.parts);
    const k = tc.draw(gs.integers({ minValue: 0, maxValue: parts.length - 1 }), "part");
    const f = tc.draw(gs.sampledFrom(["commit", "schema"]), "field");
    parts[k].ledger[f] = f === "commit" ? "fff0000" : "implicit-to-explicit/ledger@2";
    const cl = clashesOf(c.main, parts);
    if (!cl.some((x) => x.includes(f) && x.includes(parts[k].name))) throw new Error("clash not named: " + show(cl));
  }, PURE));

test("11 coverage: files or inScope differ is refused; one side in full wins with its by and note; two non-full values clash; machines are the union", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    const parts = copy(c.parts);
    const p = parts[0];
    const i = tc.draw(gs.integers({ minValue: 0, maxValue: p.ledger.coverage.length - 1 }), "area");
    const area = p.ledger.coverage[i];
    const mine = c.main.coverage.find((a: J) => a.area === area.area);
    const how = tc.draw(gs.sampledFrom(["files", "inScope", "full", "notes", "union"]), "how");
    if (how === "files" || how === "inScope") {
      if (how === "files") area.files += 1;
      else area.inScope = !area.inScope;
      const cl = clashesOf(c.main, parts);
      if (!cl.some((x) => x.includes(show(area.area)) && x.includes(how) && x.includes(FILE) && x.includes(p.name))) throw new Error("clash not named: " + show(cl));
      return;
    }
    if (how === "notes") {
      tc.assume(mine.read !== "in full");
      area.note = (area.note ?? "") + " other";
      const cl = clashesOf(c.main, parts);
      if (!cl.some((x) => x.includes(show(area.area)) && x.includes("note"))) throw new Error("clash not named: " + show(cl));
      return;
    }
    if (how === "full") {
      // exactly one side in full: that side's read, by and note win, whichever file it is
      const partFull = mine.read !== "in full";
      if (partFull) {
        area.read = "in full";
        area.by = "helper";
        if (tc.draw(gs.booleans(), "note")) area.note = "read by the helper";
        else delete area.note;
      } else {
        area.read = "in part";
        area.by = "helper";
        area.note = "only one file";
      }
      const out = merged({ main: c.main, parts }).ledger.coverage.find((a: J) => a.area === area.area);
      const win = partFull ? area : mine;
      for (const f of ["read", "by", "note"]) if (!sameJson(out[f], win[f])) throw new Error(f + ": " + show(out[f]) + " want " + show(win[f]));
      return;
    }
    const extra = p.ledger.machines[0].id;
    area.machines = [...area.machines.filter((x: string) => x !== extra), extra];
    const out = merged({ main: c.main, parts }).ledger.coverage.find((a: J) => a.area === area.area);
    const want = [...mine.machines, ...area.machines.filter((x: string) => !mine.machines.includes(x))];
    if (show(out.machines) !== show(want)) throw new Error("machines " + show(out.machines) + " want " + show(want));
  }, PURE));

test("12 a part machine whose id main lacks is appended after main's machines and named in the output", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    const parts = copy(c.parts);
    const k = tc.draw(gs.integers({ minValue: 0, maxValue: parts.length - 1 }), "part");
    const m = { id: "zz-new", name: "a new machine", loss: "nothing yet", treatment: "pending", why: "found by the helper" };
    parts[k].ledger.machines.push(m);
    const r = merged({ main: c.main, parts });
    const n = c.main.machines.length;
    if (r.ledger.machines.length !== n + 1 || !sameJson(r.ledger.machines[n], m)) throw new Error("not appended: " + show(r.ledger.machines.map((x: J) => x.id)));
    if (!r.lines.some((x) => x.includes('"zz-new"') && x.includes(parts[k].name) && x.includes("new"))) throw new Error("output: " + r.lines.join("\n"));
  }, PURE));

test("14 order of parts: merge(A, B) and merge(B, A) agree on replaced machines, question and area sets", () =>
  hegel.test((tc) => {
    const c = drawCase(tc);
    tc.assume(c.parts.length >= 2);
    const ab = merged(c).ledger;
    const ba = merged({ main: c.main, parts: [...c.parts].reverse() }).ledger;
    c.main.machines.forEach((_: J, i: number) => {
      if (!sameJson(ab.machines[i], ba.machines[i])) throw new Error("machine at " + i + " differs");
    });
    if (!sameJson(byId(ab.questions), byId(ba.questions))) throw new Error("question sets differ");
    if (show(ab.coverage.map((a: J) => a.area).sort()) !== show(ba.coverage.map((a: J) => a.area).sort())) throw new Error("area sets differ");
  }, PURE));

// ---- through main(), with a temp repository ----

const tools: Tools = {
  sourceSnapshot: () => ({ digest: SOURCE, files: [], added: [] }),
  statechart: async () => Promise.reject(new Error("statechart is not used here")),
  simulate: async () => Promise.reject(new Error("simulate is not used here")),
  renderMermaid: async () => Promise.reject(new Error("renderMermaid is not used here")),
};
const quiet = () => {
  const o: string[] = [];
  return { io: { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) }, o };
};
const write = (root: string, rel: string, l: J) => fs.writeFileSync(path.join(root, rel), JSON.stringify(l, null, 2) + "\n");

function repo(c: Case): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-merge-"));
  fs.mkdirSync(path.join(root, ".git"));
  for (const f of c.g.files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), "x\n");
  }
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  write(root, FILE, c.main);
  for (const p of c.parts) {
    // These parts were filled in memory rather than with the CLI's set.
    const paths = new Set<string>();
    for (const m of p.ledger.machines) for (const lead of m.leads ?? []) {
      if (lead.replay) paths.add(lead.replay);
      if (lead.attempt?.test) paths.add(lead.attempt.test);
    }
    const snapshot = replaySnapshot(root, [...paths]);
    if ("error" in snapshot) throw new Error(snapshot.error);
    write(root, p.name, paths.size ? { ...p.ledger, partReplays: snapshot.digest } : p.ledger);
  }
  return root;
}
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(path.relative(root, p), fs.readFileSync(p, "latin1"));
    }
  };
  walk(root);
  return out;
}
const same = (a: Map<string, string>, b: Map<string, string>) => show([...a].sort()) === show([...b].sort());
const at = (root: string, rel: string) => path.join(root, rel);

test("2, 4 and 5 merge: on exit 0 check finds no error, only FILE changed, and a second merge leaves it byte-identical", () =>
  hegel.testAsync(async (tc) => {
    const c = drawCase(tc);
    const root = repo(c);
    const before = snapshot(root);
    const q = quiet();
    const code = await main(["merge", at(root, FILE), ...c.parts.map((p) => at(root, p.name))], tools, q.io);
    if (code !== 0) throw new Error("merge exit " + code + ": " + q.o.join(""));
    if (!q.o.join("").includes("run ledger next " + at(root, FILE))) throw new Error("output: " + q.o.join(""));
    const check = quiet();
    if ((await main(["check", at(root, FILE)], tools, check.io)) !== 0 || !check.o.join("").includes("0 errors")) throw new Error("check after merge: " + check.o.join(""));
    const after = snapshot(root);
    for (const [k, v] of before) if (k !== FILE && after.get(k) !== v) throw new Error("merge changed " + k);
    if (show([...after.keys()].sort()) !== show([...before.keys()].sort())) throw new Error("merge added or removed a file");
    const again = await main(["merge", at(root, FILE), ...c.parts.map((p) => at(root, p.name))], tools, quiet().io);
    if (again !== 0 || !same(after, snapshot(root))) throw new Error("second merge not idempotent, exit " + again);
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("3 all or nothing: when merge exits 1, FILE and every part are byte-identical", () =>
  hegel.testAsync(async (tc) => {
    const c = drawCase(tc);
    const how = tc.draw(gs.sampledFrom(["commit", "machine", "question", "missing", "not json", "part error", "main error", "no part", "twice", "outside", "main as part"]), "how");
    const parts = copy(c.parts);
    const main0 = copy(c.main);
    let names = parts.map((p) => p.name);
    if (how === "commit") parts[0].ledger.commit = "fff0000";
    if (how === "machine") {
      const b = copy(parts[0]);
      b.name = "docs/state-machines.other.json";
      b.ledger.machines[0].loss += " changed";
      parts.push(b);
      names.push(b.name);
    }
    if (how === "question") {
      const q = { id: "Q99", leads: [parts[0].ledger.machines[0].id + "/L1"], asks: "a", recommended: "b", because: "c", at: ["src/x.ts:1"], answer: null };
      main0.questions.push({ ...q, asks: "another" });
      parts[0].ledger.questions.push(q);
    }
    if (how === "part error") parts[0].ledger.machines[0].treatment = "not modelled";
    if (how === "main error") main0.machines[0].treatment = "not modelled";
    const root = repo({ ...c, main: main0, parts });
    if (how === "missing") names.push("docs/state-machines.gone.json");
    if (how === "not json") fs.writeFileSync(at(root, parts[0].name), "{ not json");
    if (how === "no part") names = [];
    if (how === "twice") names.push(names[0]);
    if (how === "outside") {
      fs.writeFileSync(at(root, "outside.json"), fs.readFileSync(at(root, parts[0].name)));
      names = ["outside.json"];
    }
    if (how === "main as part") names.push(FILE);
    const before = snapshot(root);
    const q = quiet();
    const code = await main(["merge", at(root, FILE), ...names.map((n) => at(root, n))], tools, q.io);
    if (code !== 1) throw new Error(how + ": exit " + code);
    if (!same(before, snapshot(root))) throw new Error(how + ": a file changed");
    if (!q.o.join("").includes("merge")) throw new Error("message does not name the operation: " + q.o.join(""));
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("7 untouched part round trip: init --from per pending machine, merge with no edit, FILE byte-identical; each part has 0 errors", () =>
  hegel.testAsync(async (tc) => {
    const c = drawCase(tc);
    // an area that lists several machines, in an order other than the machines' own
    c.main.coverage[0].machines = c.main.machines.map((m: J) => m.id).reverse();
    const root = repo({ ...c, parts: [] });
    const before = fs.readFileSync(at(root, FILE), "utf8");
    const pending = c.main.machines.filter((m: J) => m.treatment === "pending").map((m: J) => m.id);
    const names: string[] = [];
    for (const id of pending) {
      const name = at(root, "docs/state-machines." + id + ".json");
      const q = quiet();
      if ((await main(["init", name, "--from", at(root, FILE), "--machine", id], tools, q.io)) !== 0) throw new Error("init --from " + id + ": " + q.o.join(""));
      const check = quiet();
      if ((await main(["check", name], tools, check.io)) !== 0) throw new Error("part " + id + " has errors: " + check.o.join(""));
      names.push(name);
    }
    const q = quiet();
    if ((await main(["merge", at(root, FILE), ...names], tools, q.io)) !== 0) throw new Error("merge: " + q.o.join(""));
    if (fs.readFileSync(at(root, FILE), "utf8") !== before) throw new Error("FILE changed by an untouched merge");
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("13 init --from refuses each bad case, naming the bad value, writing nothing", () =>
  hegel.testAsync(async (tc) => {
    const c = drawCase(tc);
    // every case of the contract's list, on the same drawn ledgers
    for (const how of ["exists", "other folder", "file itself", "unknown id", "not pending", "no machine", "scope", "file error"]) {
      // "not pending" needs a machine that is not pending: L is the complete ledger
      const main0 = copy(how === "not pending" ? c.L : c.main);
      if (how === "file error") main0.machines[0].treatment = "not modelled";
      const done = main0.machines.find((m: J) => m.treatment !== "pending");
      if (how === "not pending" && done === undefined) continue;
      const root = repo({ ...c, main: main0, parts: how === "exists" ? c.parts.slice(0, 1) : [] });
      fs.mkdirSync(at(root, "other"));
      let part = at(root, "docs/state-machines.part.json");
      let ids = [main0.machines[0].id];
      let extra: string[] = [];
      let named = "";
      if (how === "exists" || how === "other folder" || how === "file itself") {
        part = at(root, how === "exists" ? c.parts[0].name : how === "other folder" ? "other/part.json" : FILE);
        named = part;
      }
      if (how === "unknown id") {
        ids = ["no-such"];
        named = '"no-such"';
      }
      if (how === "not pending") {
        ids = [done.id];
        named = show(done.id);
      }
      if (how === "no machine") {
        ids = [];
        named = "--machine";
      }
      if (how === "scope") {
        extra = [tc.draw(gs.sampledFrom(["--scope", "--project", "--date"]), "flag"), "x"];
        named = extra[0];
      }
      if (how === "file error") named = "not modelled";
      const before = snapshot(root);
      const q = quiet();
      const code = await main(["init", part, "--from", at(root, FILE), ...ids.flatMap((id) => ["--machine", id]), ...extra], tools, q.io);
      const msg = q.o.join("");
      if (code !== 1) throw new Error(how + ": exit " + code);
      if (!msg.includes("init") || !msg.includes(named)) throw new Error(how + ": message does not name " + named + ": " + msg);
      if (!same(before, snapshot(root))) throw new Error(how + ": wrote a file");
      fs.rmSync(root, { recursive: true });
    }
  }, CASES));
