// Eighth batch: show and list read small parts and write nothing.
import { test } from "node:test";
import * as fs from "node:fs";
import { execFileSync } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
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
