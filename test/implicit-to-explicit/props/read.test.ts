// Eighth batch: show and list read small parts and write nothing.
import { test } from "node:test";
import * as fs from "node:fs";
import { execFileSync } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { partText } from "../../../skills/implicit-to-explicit/scripts/read.ts";
import { validate } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { drawLedger, ctxOf } from "./gen.ts";

type J = Record<string, any>;
const quiet = () => {
  const o: string[] = [];
  return { io: { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) }, o };
};
function repo(l: J, files: Set<string>) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-read-")));
  fs.mkdirSync(path.join(root, ".git"));
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), "x\n");
  }
  const file = path.join(root, "docs", "state-machines.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(l, null, 2) + "\n");
  return { root, file };
}

test("show --json of a part equals that part; an unknown id is named with exit 1; list --open lists exactly the machines with something open; nothing is written", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    const l = g.ledger;
    // sometimes a machine whose only problem is an error
    if (tc.draw(gs.booleans(), "error")) l.machines.push({ id: "broken", name: "Broken", loss: "loses the order_id", treatment: "left as is", why: "w", scores: { harm: "low", interleavings: 0, noMeaning: 0, modules: 1 }, carriers: [], writers: [], states: [], events: [], cells: [], kinds: [], leads: [] });
    const { root, file } = repo(l, g.files);
    const before = fs.readFileSync(file, "utf8");
    // every part a show id can name
    const parts: [string, J][] = [];
    for (const m of l.machines) {
      parts.push([m.id, m]);
      for (const ld of m.leads ?? []) parts.push([m.id + "/" + ld.id, ld]);
      for (const r of m.model?.runs ?? []) parts.push([m.id + "/" + r.config, r]);
      for (const s of m.states ?? []) parts.push([m.id + "/state/" + s.id, s]);
    }
    for (const q of l.questions) parts.push([q.id, q]);
    const [id, want] = parts[tc.draw(gs.integers({ minValue: 0, maxValue: parts.length - 1 }), "part")];
    const q = quiet();
    if ((await main(["show", file, id, "--json"], {} as Tools, q.io)) !== 0 || JSON.stringify(JSON.parse(q.o.join(""))) !== JSON.stringify(want)) throw new Error("show " + id);
    const t = quiet();
    if ((await main(["show", file, id], {} as Tools, t.io)) !== 0 || !t.o.join("").includes(want.id ?? want.config)) throw new Error("show text " + id);
    const bad = tc.draw(gs.sampledFrom(["nope", l.machines[0].id + "/Lnope", l.machines[0].id + "/state/zz", "Q99", l.machines[0].id + "/x.cfg"]), "bad");
    const b = quiet();
    if ((await main(["show", file, bad], {} as Tools, b.io)) !== 1 || !b.o.join("").includes(JSON.stringify(bad))) throw new Error("unknown " + bad + ": " + b.o.join(""));
    const f = validate(l, ctxOf(g));
    const wantOpen = l.machines.filter((_m: J, i: number) => [...f.errors, ...f.open].some((x) => x.path.startsWith("machines[" + i + "]"))).map((m: J) => m.id);
    const o = quiet();
    await main(["list", file, "--open", "--json"], {} as Tools, o.io);
    const got = JSON.parse(o.o.join("")).map((r: J) => r.id);
    if (JSON.stringify(got) !== JSON.stringify(wantOpen)) throw new Error("list --open " + JSON.stringify(got) + " want " + JSON.stringify(wantOpen));
    const all = quiet();
    await main(["list", file], {} as Tools, all.io);
    if (all.o.join("").split("\n").filter(Boolean).length !== l.machines.length) throw new Error("list lines");
    if (fs.readFileSync(file, "utf8") !== before || fs.readdirSync(path.dirname(file)).length !== 1 + (fs.existsSync(path.join(root, "docs/state-machines")) ? 1 : 0)) throw new Error("something was written");
    fs.rmSync(root, { recursive: true });
  }, { testCases: 60 }));

test("note prints one line naming the ledger and changed, and writes nothing", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 0 });
    const { root, file } = repo(g.ledger, g.files);
    const before = fs.readFileSync(file, "utf8");
    const listing = () => JSON.stringify(fs.readdirSync(root, { recursive: true }).sort());
    const was = listing();
    const q = quiet();
    if ((await main(["note", file], {} as Tools, q.io)) !== 0) throw new Error("exit");
    const out = q.o.join("");
    if (out.split("\n").filter(Boolean).length !== 1 || !out.includes("docs/state-machines.json") || !out.includes("ledger changed")) throw new Error(out);
    if (fs.readFileSync(file, "utf8") !== before || listing() !== was) throw new Error("note wrote something");
    fs.rmSync(root, { recursive: true });
  }, { testCases: 10 }));

test("list counts by exact machine: machine 1 does not take the items of machines 10 to 19", async () => {
  const l = drawLedgerFixed();
  const { root, file } = repo(l, new Set());
  const o = quiet();
  await main(["list", file, "--json"], {} as Tools, o.io);
  const rows = JSON.parse(o.o.join(""));
  if (rows[1].errors !== 0 || rows[10].errors !== 1) throw new Error(JSON.stringify(rows.map((r: J) => [r.id, r.errors])));
  fs.rmSync(root, { recursive: true });
});
function drawLedgerFixed(): J {
  const machines = Array.from({ length: 12 }, (_, i) => ({ id: "m" + i, name: "M" + i, loss: "l", treatment: "pending", why: "w" }));
  (machines[10] as J).loss = "loses the order_id";
  return { schema: "implicit-to-explicit/ledger@1", project: "p", scope: "s", commit: "abc1234", coverage: [], machines, questions: [] };
}

test("init writes the first ledger once, with the commit from git, and next says to run it when there is none", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-init-")));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  git("init", "-q");
  const file = path.join(root, "docs", "state-machines.json");
  const n0 = quiet();
  await main(["next", file], {} as Tools, n0.io);
  if (!n0.o.join("").includes("ledger init " + file + " --scope ")) throw new Error("next on no file: " + n0.o.join(""));
  const q0 = quiet();
  if ((await main(["init", file, "--scope", "the orders of the shop"], {} as Tools, q0.io)) !== 1 || !q0.o.join("").includes("no commit")) throw new Error("init without a commit: " + q0.o.join(""));
  git("commit", "-q", "--allow-empty", "-m", "c");
  // the scope is the one thing only the agent knows: init asks for it and writes no ledger without it
  for (const args of [["init", file], ["init", file, "--scope", " "], ["init", file, "--scope"]]) {
    const q1 = quiet();
    if ((await main(args, {} as Tools, q1.io)) !== 1 || !q1.o.join("").includes("--scope") || fs.existsSync(file)) throw new Error("init without a scope: " + q1.o.join(""));
  }
  if ((await main(["init", file, "--scope", "the orders of the shop", "--date", "2026-12-01"], {} as Tools, quiet().io)) !== 0) throw new Error("init");
  const l = JSON.parse(fs.readFileSync(file, "utf8"));
  if (l.scope !== "the orders of the shop") throw new Error("scope: " + l.scope);
  if (l.commit !== git("rev-parse", "HEAD").trim() || l.project !== path.basename(root) || l.updated !== "2026-12-01" || l.machines.length || l.coverage.length) throw new Error(JSON.stringify(l));
  const before = fs.readFileSync(file, "utf8");
  const q2 = quiet();
  if ((await main(["init", file, "--scope", "other", "--project", "x"], {} as Tools, q2.io)) !== 1 || fs.readFileSync(file, "utf8") !== before) throw new Error("init overwrote");
  const c = quiet();
  await main(["check", file, "--json"], {} as Tools, c.io);
  const f = JSON.parse(c.o.join(""));
  if (f.errors.length || f.open.length !== 1 || f.open[0].rule !== 14) throw new Error("the new ledger: " + JSON.stringify(f));
  fs.rmSync(root, { recursive: true });
});

// bird trial problem 13: bird's docs/ is its GitHub Pages site (CNAME), so the ledger's page would have been published
test("init refuses a ledger folder that a published site serves, names the sign, and writes it with --published", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-init-site-")));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "c");
  // each sign of a published folder, in the ledger's folder or (mkdocs.yml) at the root for docs/
  // review F4: a site generator at the root publishes docs/ (Docusaurus, VitePress, mkdocs.yaml)
  for (const sign of ["docs/CNAME", "docs/.nojekyll", "docs/_config.yml", "docs/index.html", "mkdocs.yml", "mkdocs.yaml", "docusaurus.config.js", ".vitepress", "docs/docusaurus.config.js"]) {
    fs.writeFileSync(path.join(root, sign.includes("/") ? (fs.mkdirSync(path.join(root, "docs"), { recursive: true }), sign) : sign), "x\n");
    const file = path.join(root, "docs", "state-machines.json");
    const q = quiet();
    if ((await main(["init", file, "--scope", "s"], {} as Tools, q.io)) !== 1 || !q.o.join("").includes(sign) || !q.o.join("").includes("--published") || fs.existsSync(file)) throw new Error("init beside " + sign + ": " + q.o.join(""));
    // a folder deeper inside the site is published too
    const deep = path.join(root, "docs", "design", "state-machines.json");
    if ((await main(["init", deep, "--scope", "s"], {} as Tools, quiet().io)) !== 1 || fs.existsSync(deep)) throw new Error("init below " + sign);
    if ((await main(["init", file, "--scope", "s", "--published"], {} as Tools, quiet().io)) !== 0 || !fs.existsSync(file)) throw new Error("init --published beside " + sign);
    fs.rmSync(path.join(root, sign));
    fs.rmSync(file);
  }
  // an index.html at the root is an app's, not a site of docs/; another folder is free
  fs.writeFileSync(path.join(root, "index.html"), "x\n");
  for (const rel of ["docs/state-machines.json", "design/state-machines.json"])
    if ((await main(["init", path.join(root, rel), "--scope", "s"], {} as Tools, quiet().io)) !== 0) throw new Error("init " + rel);
  // review F4: an app's index.html beside its package.json (a Vite app in a monorepo) does not publish its docs/
  fs.mkdirSync(path.join(root, "apps", "web"), { recursive: true });
  for (const x of ["index.html", "package.json"]) fs.writeFileSync(path.join(root, "apps", "web", x), "{}\n");
  if ((await main(["init", path.join(root, "apps", "web", "docs", "state-machines.json"), "--scope", "s"], {} as Tools, quiet().io)) !== 0) throw new Error("init beside an app");
  // review F4: a GitHub Pages file at the root publishes every folder: only --published helps, and the message says so
  fs.writeFileSync(path.join(root, "CNAME"), "x\n");
  const q = quiet();
  if ((await main(["init", path.join(root, "notes", "state-machines.json"), "--scope", "s"], {} as Tools, q.io)) !== 1 || !q.o.join("").includes("the whole repository is published") || q.o.join("").includes("design/")) throw new Error("root CNAME: " + q.o.join(""));
  fs.rmSync(root, { recursive: true });
});

// bird trial problem 8: a 98 KB ledger broke a 50 KB read and the agent wrote invalid JSON; set edits one part in place
test("set writes one part by index, id, append or delete, formatted as the tool writes; a bad path or value writes nothing", async () => {
  const l = { schema: "implicit-to-explicit/ledger@1", project: "p", scope: "s", commit: "abc1234", coverage: [], machines: [{ id: "order", name: "Order", loss: "money", treatment: "pending", why: "found" }], questions: [] as J[] };
  const { root, file } = repo(l, new Set());
  const run = async (...a: string[]) => {
    const q = quiet();
    const code = await main(["set", file, ...a], {} as Tools, q.io);
    return { code, out: q.o.join("") };
  };
  const now = () => JSON.parse(fs.readFileSync(file, "utf8"));
  let r = await run("machines[0].why", '"found in the cancel path"');
  if (r.code !== 0 || now().machines[0].why !== "found in the cancel path" || !r.out.includes("0 errors")) throw new Error("set by index: " + r.out);
  r = await run("machines[order].name", '"The order"');
  if (r.code !== 0 || now().machines[0].name !== "The order") throw new Error("set by id: " + r.out);
  fs.writeFileSync(path.join(root, "q.json"), JSON.stringify({ id: "Q1", leads: [], asks: "a", recommended: "r", because: "b", answer: null }));
  r = await run("questions[+]", "@" + path.join(root, "q.json"));
  if (r.code !== 0 || now().questions[0]?.id !== "Q1") throw new Error("append: " + r.out);
  if (fs.readFileSync(file, "utf8") !== JSON.stringify(now(), null, 2) + "\n") throw new Error("not written as the tool writes");
  // a value that makes an error is written, and the error is named
  r = await run("machines[order].treatment", '"sideways"');
  if (r.code !== 0 || now().machines[0].treatment !== "sideways" || !r.out.includes("machines[0].treatment")) throw new Error("an error: " + r.out);
  r = await run("machines[order].treatment", '"pending"');
  r = await run("questions[Q1]", "--delete");
  if (r.code !== 0 || now().questions.length !== 0) throw new Error("delete: " + r.out);
  const before = fs.readFileSync(file, "utf8");
  for (const [args, says] of [[["machines[order].why", "found again"], "not JSON"], [["machines[refund].why", '"x"'], 'no "refund"'], [["machines[0].why.more", '"x"'], "not a list or an object"], [["machines[0].why"], "VALUE"], [["machines[[0]", '"x"'], "PATH"], [["", '"x"'], "PATH"]] as [string[], string][]) {
    r = await run(...args);
    if (r.code !== 1 || !r.out.includes(says) || fs.readFileSync(file, "utf8") !== before) throw new Error("set " + args.join(" ") + ": " + r.out);
  }
  fs.rmSync(root, { recursive: true });
});

// bird trial problem 8: a ledger cut short is named as not JSON with its line, by every command, not a crash
test("a ledger that is not JSON: check names the line, and next, show and list exit 1 saying so", async () => {
  const { root, file } = repo({ schema: "x" }, new Set());
  fs.writeFileSync(file, '{\n  "schema": "implicit-to-explicit/ledger@1",\n  "machines": [\n    { "id": "or');
  for (const cmd of [["check", file], ["next", file], ["show", file, "order"], ["list", file]]) {
    const q = quiet();
    const code = await main(cmd, {} as Tools, q.io);
    if (code !== 1 || !q.o.join("").includes("not JSON") || !q.o.join("").includes("line 4")) throw new Error(cmd[0] + ": exit " + code + ": " + q.o.join(""));
  }
  fs.rmSync(root, { recursive: true });
});

// bird trial problem 11: show of a run printed "rules: 4 entries" and the names of checked's fields, not the verdicts
test("show of a run prints each rule with its expect and each verdict, the engine and the state count", () => {
  const run = { config: "MC_code.cfg", kind: "code", rules: [{ rule: "TypeOK", expect: "holds" }, { rule: "Refunded", expect: "breaks" }], checked: { engine: "everystate 0.4.5", states: 12, verdicts: [{ rule: "TypeOK", verdict: "holds" }, { rule: "Refunded", verdict: "breaks" }], path: [{ step: null, label: "A", state: "a" }, { step: "go", label: "B", state: "b" }], chart: null, chartNote: "no chart" } };
  const text = partText("run", run);
  for (const want of ["rules: TypeOK holds, Refunded breaks", "verdicts: TypeOK holds, Refunded breaks", "engine: everystate 0.4.5", "states: 12", "path: 2 entries"])
    if (!text.includes(want)) throw new Error("no " + JSON.stringify(want) + " in:\n" + text);
});

// review F5: an id of digits only names its entry; [N] that another entry's id also spells is refused, not guessed
test("set refuses a digit selector that is both an index and another entry's id", async () => {
  const l = { schema: "implicit-to-explicit/ledger@1", project: "p", scope: "s", commit: "abc1234", coverage: [], machines: [{ id: "1", name: "One", loss: "money", treatment: "pending", why: "found" }, { id: "0", name: "Zero", loss: "money", treatment: "pending", why: "found" }], questions: [] };
  const { root, file } = repo(l, new Set());
  const before = fs.readFileSync(file, "utf8");
  const q = quiet();
  if ((await main(["set", file, "machines[0].name", '"x"'], {} as Tools, q.io)) !== 1 || !q.o.join("").includes("ambiguous") || fs.readFileSync(file, "utf8") !== before) throw new Error("digits: " + q.o.join(""));
  fs.rmSync(root, { recursive: true });
});

// closure review F14: with ids "1", "2", "x", [1] and [2] are both ambiguous; [id=N] still reaches the entry whose id is N
test("set reaches an entry whose id is digits by [id=N], also where [N] is ambiguous", async () => {
  const m = (id: string) => ({ id, name: "M" + id, loss: "money", treatment: "pending", why: "found" });
  const l = { schema: "implicit-to-explicit/ledger@1", project: "p", scope: "s", commit: "abc1234", coverage: [], machines: [m("1"), m("2"), m("x")], questions: [] };
  const { root, file } = repo(l, new Set());
  const q = quiet();
  if ((await main(["set", file, "machines[2].name", '"x"'], {} as Tools, q.io)) !== 1 || !q.o.join("").includes("[id=2]")) throw new Error("ambiguous [2] does not name [id=2]: " + q.o.join(""));
  if ((await main(["set", file, "machines[id=2].name", '"Two"'], {} as Tools, q.io)) !== 0) throw new Error("[id=2]: " + q.o.join(""));
  const names = JSON.parse(fs.readFileSync(file, "utf8")).machines.map((x: J) => x.name);
  if (JSON.stringify(names) !== JSON.stringify(["M1", "Two", "Mx"])) throw new Error("[id=2] wrote " + JSON.stringify(names));
  const before = fs.readFileSync(file, "utf8");
  if ((await main(["set", file, "machines[id=3].name", '"x"'], {} as Tools, q.io)) !== 1 || fs.readFileSync(file, "utf8") !== before) throw new Error("[id=3] matched: " + q.o.join(""));
  fs.rmSync(root, { recursive: true });
});
