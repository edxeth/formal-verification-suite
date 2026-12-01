// Section 3 of the property list: end-to-end and differential tests against the real tools,
// /statechart (sibling skill) and Pele (installed by the tool into its cache), on the made-up shop fixture.
// /statechart runs in a fresh login shell so that it uses the system's current TLA+ engine.
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const STATECHART = process.env.STATECHART_SKILL ?? path.join(os.homedir(), ".agents", "skills", "statechart");
type J = Record<string, any>;

// A user's layout: skills/implicit-to-explicit beside skills/statechart, and the shop as its own repository.

// the ledger's commit: the fixture as committed (a fixed date gives one hash), so that check can count the files
function commitFixture(shop: string): void {
  const env = { ...process.env, GIT_AUTHOR_DATE: "2026-11-30T12:00:00Z", GIT_COMMITTER_DATE: "2026-11-30T12:00:00Z", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["add", "-A"], { cwd: shop, env });
  execFileSync("git", ["commit", "-qm", "fixture"], { cwd: shop, env });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: shop, encoding: "utf8" }).trim();
  const lf = path.join(shop, "docs", "state-machines.json");
  fs.writeFileSync(lf, fs.readFileSync(lf, "utf8").replace('"commit": "0000000000"', '"commit": "' + head + '"'));
}

function setup(opts: { worktree?: boolean } = {}): { dir: string; shop: string; ledger: string } {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-e2e-")));
  fs.mkdirSync(path.join(dir, "skills"));
  fs.cpSync(path.join(REPO, "skills", "implicit-to-explicit"), path.join(dir, "skills", "implicit-to-explicit"), { recursive: true });
  fs.symlinkSync(STATECHART, path.join(dir, "skills", "statechart"));
  const shop = path.join(dir, "shop");
  fs.cpSync(path.join(REPO, "test", "implicit-to-explicit", "fixture", "shop"), shop, { recursive: true });
  const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, stdio: "pipe" });
  git(shop, "init", "-q");
  commitFixture(shop);
  if (!opts.worktree) return { dir, shop, ledger: path.join(shop, "docs", "state-machines.json") };
  const wt = path.join(dir, "wt");
  git(shop, "worktree", "add", "-q", wt);
  fs.copyFileSync(path.join(shop, "docs", "state-machines.json"), path.join(wt, "docs", "state-machines.json"));
  return { dir, shop: wt, ledger: path.join(wt, "docs", "state-machines.json") };
}

function ledger(dir: string, args: string[], cwd: string): { status: number; out: string } {
  const cmd = [path.join(dir, "skills", "implicit-to-explicit", "scripts", "ledger"), ...args].map((a) => "'" + a.replace(/'/g, "'\\''") + "'").join(" ");
  const env = { HOME: os.homedir(), USER: process.env.USER ?? "", LOGNAME: process.env.USER ?? "", TERM: "dumb", SHELL: "/bin/zsh" };
  const r = spawnSync("/bin/zsh", ["-l", "-c", "cd '" + cwd + "' && " + cmd + " 2>&1"], { env, encoding: "utf8", timeout: 600_000 });
  return { status: r.status ?? 1, out: r.stdout + r.stderr };
}

test("e2e 1: runs against the real /statechart equals the facts of its own report.md and tlc.out", () => {
  const { dir, shop, ledger: file } = setup();
  const r = ledger(dir, ["runs", file], shop);
  if (r.status !== 0) throw new Error(r.out);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "sc-"));
  const spec = path.join(shop, "docs/state-machines/order/Order.tla");
  const sc = spawnSync("/bin/zsh", ["-l", "-c", "cd '" + path.dirname(spec) + "' && '" + path.join(STATECHART, "scripts", "statechart") + "' Order.tla --config MC_code.cfg --view view.mjs --out '" + out + "'"], {
    env: { HOME: os.homedir(), USER: process.env.USER ?? "", TERM: "dumb", SHELL: "/bin/zsh" },
    encoding: "utf8",
  });
  if (sc.status === null) throw new Error("statechart did not finish");
  const report = fs.readFileSync(path.join(out, "report.md"), "utf8");
  const tlc = fs.readFileSync(path.join(out, "tlc.out"), "utf8");
  const checked = JSON.parse(fs.readFileSync(file, "utf8")).machines[0].model.runs[0].checked;
  // the reference: lines of the report, read independently of the tool's parser
  if (checked.engine !== tlc.split("\n")[0].trim()) throw new Error("engine " + checked.engine);
  if (!report.includes("TLC reached " + checked.states + " states")) throw new Error("states " + checked.states);
  if (!report.includes("## RefundedOnce breaks")) throw new Error("fixture rule does not break");
  if (!/## Rules that hold\n.*TypeOK.*/.test(report) || !/## Rules that hold\n.*NoDeadlock/.test(report)) throw new Error("holds line");
  const want = [
    ["RefundedOnce", "breaks"],
    ["TypeOK", "holds"],
    ["NoDeadlock", "holds"],
  ];
  for (const [rule, v] of want) if (checked.verdicts.find((x: J) => x.rule === rule)?.verdict !== v) throw new Error(rule + " verdict");
  const steps = report.split("## RefundedOnce breaks")[1].split("\n").filter((l) => /^[0-9]+\. /.test(l));
  if (steps.length !== checked.path.length) throw new Error("path length");
  steps.forEach((l, i) => {
    const s = checked.path[i];
    if (l !== i + ". " + (s.step ? s.step + ": " : "") + s.label) throw new Error("step " + i + ": " + l);
  });
  const mmd = fs.readFileSync(path.join(shop, "docs/state-machines/order/charts/MC_code.mmd"), "utf8");
  if (mmd !== fs.readFileSync(path.join(out, "chart.mmd"), "utf8")) throw new Error("chart.mmd not copied byte for byte");
  // e2e 3: pele drew an SVG of the chart
  const svg = fs.readFileSync(path.join(shop, "docs/state-machines/order/charts/MC_code.svg"), "utf8");
  if (!svg.startsWith("<svg") || !svg.includes("Cancelled, refunded twice")) throw new Error("chart svg");
  // the reader's chart names no rule by its model id: the legend carries the rule's sentence from the ledger
  const rules: { id: string; says: string }[] = JSON.parse(fs.readFileSync(file, "utf8")).machines[0].model.rules;
  const words = svg.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const r of rules) if (new RegExp("\\b" + r.id + "\\b").test(words)) throw new Error("the chart shows the rule id " + r.id + ": " + words.slice(0, 300));
  if (!words.includes("A customer is refunded at most once")) throw new Error("the chart's legend lacks the rule's sentence: " + words.slice(0, 300));
  // the colors of statechart/references/render.md are in the SVG, so the bug marks show
  if (!svg.includes("<style>") || !svg.includes(".pele .bugPath rect")) throw new Error("chart svg has no render.md colors");
  fs.rmSync(dir, { recursive: true });
});

test("e2e 2: pictures draws each machine with the cache's Pele: Mermaid text, SVG and an exact map", () => {
  const { dir, shop, ledger: file } = setup();
  const r = ledger(dir, ["pictures", file], shop);
  if (r.status !== 0) throw new Error(r.out);
  const base = path.join(shop, "docs/state-machines/order/order");
  const mmd = fs.readFileSync(base + ".mmd", "utf8");
  const svg = fs.readFileSync(base + ".svg", "utf8");
  const both = JSON.parse(fs.readFileSync(base + ".map.json", "utf8"));
  const map = both.wide;
  // tenth batch: the tall drawing holds the same states and arrows, and its ids are in its own SVG
  const tallSvg = fs.readFileSync(base + ".tall.svg", "utf8");
  const pairs = (x: J) => JSON.stringify([Object.values(x.nodes).sort(), x.edges.map((e: J) => e.from + ">" + e.to + ":" + e.events.join(",")).sort()]);
  if (pairs(both.tall) !== pairs(both.wide)) throw new Error("tall and wide differ");
  const ratio = (x: string) => {
    const v = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(x) as RegExpExecArray;
    return Number(v[2]) / Number(v[1]);
  };
  if (!(ratio(tallSvg) > ratio(svg))) throw new Error("the tall drawing is not taller than the wide one");
  for (const id of [...Object.keys(both.tall.nodes), ...both.tall.edges.map((x: J) => x.id)]) if (!tallSvg.includes('data-id="' + id + '"')) throw new Error("tall svg lacks " + id);
  if (!mmd.startsWith("stateDiagram-v2\n  direction LR\n")) throw new Error("mmd " + mmd);
  // the reference: the ledger's own cells, read here independently of the tool
  const m = JSON.parse(fs.readFileSync(file, "utf8")).machines[0];
  const want = new Set<string>();
  for (const c of m.cells) for (const x of c.results) if ((x.outcome === "moves" || x.outcome === "unspecified") && x.to !== c.state) want.add(c.state + ">" + x.to);
  const got = new Set<string>(map.edges.map((x: J) => x.from + ">" + x.to));
  if (JSON.stringify([...want].sort()) !== JSON.stringify([...got].sort())) throw new Error("edges " + [...got]);
  for (const id of [...Object.keys(map.nodes), ...map.edges.map((x: J) => x.id)]) if (!svg.includes('data-id="' + id + '"')) throw new Error("svg lacks " + id);
  for (const s of m.states) if (!svg.includes(">" + s.name + "<")) throw new Error("svg lacks the name " + s.name);
  if (!svg.includes(".pele .bugPath rect")) throw new Error("svg has no render.md colors");
  fs.rmSync(dir, { recursive: true });
});

test("e2e 5 and 6: all in a git worktree (.git is a file) writes a report and a page that load nothing from the network", () => {
  const { dir, shop, ledger: file } = setup({ worktree: true });
  if (!fs.statSync(path.join(shop, ".git")).isFile()) throw new Error("not a linked worktree");
  const r = ledger(dir, ["all", file], shop);
  if (r.status !== 0) throw new Error(r.out);
  const md = fs.readFileSync(path.join(shop, "docs/state-machines.md"), "utf8");
  // every relative link resolves from the report's folder
  for (const m of md.matchAll(/\]\(<([^>]+)>\)/g)) {
    const target = path.join(shop, "docs", decodeURIComponent(m[1]));
    if (!fs.existsSync(target)) throw new Error("dead link " + m[1]);
  }
  const html = fs.readFileSync(path.join(shop, "docs/state-machines/index.html"), "utf8");
  const block = html.split('<script id="ledger-data" type="application/json">')[1].split("</script>")[0];
  const data = JSON.parse(block);
  if (JSON.stringify(data.ledger) !== JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8")))) throw new Error("page ledger differs");
  if (!data.charts["order/MC_code"] || !data.charts["order/MC_finding_refunded_once"] || !data.charts["order/MC_reaches_shipped"] || !data.charts["order/MC_reaches_cancelled"]) throw new Error("page charts " + Object.keys(data.charts));
  if (Object.keys(data).join() !== "ledger,maps,charts" || Object.keys(data.maps).join() !== "order") throw new Error("page block keys " + Object.keys(data));
  const onDisk = JSON.parse(fs.readFileSync(path.join(shop, "docs/state-machines/order/order.map.json"), "utf8"));
  const o = data.maps.order;
  if (Object.keys(o).join() !== "wide,tall" || o.wide.svg !== fs.readFileSync(path.join(shop, "docs/state-machines/order/order.svg"), "utf8") || o.tall.svg !== fs.readFileSync(path.join(shop, "docs/state-machines/order/order.tall.svg"), "utf8") || JSON.stringify({ wide: { nodes: o.wide.nodes, edges: o.wide.edges }, tall: { nodes: o.tall.nodes, edges: o.tall.edges } }) !== JSON.stringify(onDisk)) throw new Error("page map differs from the pictures");
  // the report draws the machine as a Mermaid block, the same text as order.mmd
  if (!md.includes("```mermaid\n" + fs.readFileSync(path.join(shop, "docs/state-machines/order/order.mmd"), "utf8") + "```")) throw new Error("report lacks the Mermaid block");
  const outside = html.replace(block, "");
  // the SVG and XHTML namespace names are identifiers that a browser never fetches
  if (/https?:|@import|src=["']\/\//.test(outside.replaceAll(/http:\/\/www\.w3\.org\/(2000\/svg|1999\/xlink|1999\/xhtml)/g, ""))) throw new Error("network reference");
  const check = ledger(dir, ["check", file, "--done"], shop);
  if (check.status !== 2) throw new Error("fixture should have open work, exit " + check.status + "\n" + check.out);
  fs.rmSync(dir, { recursive: true });
});

test("e2e 5: a ledger with no .git above it exits 1 naming the folder", () => {
  const { dir, shop, ledger: file } = setup();
  fs.rmSync(path.join(shop, ".git"), { recursive: true });
  const r = ledger(dir, ["check", file], shop);
  if (r.status !== 1 || !r.out.includes("no .git above")) throw new Error(r.out);
  fs.rmSync(dir, { recursive: true });
});

// init without --date writes no "updated" (the field is optional): the run's last step must still work, and nothing may print "undefined".
test("e2e: a ledger with no date: all exits 0, and the report and the page name no date and print no 'undefined'", () => {
  const { dir, shop, ledger: file } = setup();
  const l = JSON.parse(fs.readFileSync(file, "utf8"));
  delete l.updated;
  fs.writeFileSync(file, JSON.stringify(l, null, 2) + "\n");
  const r = ledger(dir, ["all", file], shop);
  if (r.status !== 0) throw new Error("all on a ledger with no date: exit " + r.status + "\n" + r.out.slice(-600));
  const md = fs.readFileSync(path.join(shop, "docs/state-machines.md"), "utf8");
  if (/undefined|updated/i.test(md.split("\n").slice(0, 6).join("\n"))) throw new Error("report head: " + md.split("\n").slice(0, 6).join(" / "));
  const session = "ledger-nodate-" + process.pid;
  const ab = (...a: string[]) => spawnSync("agent-browser", ["--session", session, ...a], { encoding: "utf8", timeout: 60_000 });
  try {
    const open = ab("open", "file://" + path.join(shop, "docs/state-machines/index.html"));
    if (open.status !== 0) throw new Error(open.stdout + open.stderr);
    ab("wait", "--fn", "document.body.innerText.length > 200");
    const seen = JSON.parse(JSON.parse(ab("eval", "JSON.stringify({ undef: /undefined/.test(document.body.innerText), date: /Updated/.test(document.body.innerText), project: document.body.innerText.includes('made-up-shop') })").stdout.trim()));
    if (seen.undef || seen.date || !seen.project) throw new Error("page with no date: " + JSON.stringify(seen));
  } finally {
    ab("close");
  }
});

// "left as is" must hold (the review's sequence): two machines left as is with paperwork only, one with empty
// tables and 3 interleavings, one with a question lead from reading, cited in an area only searched. Before the
// rule, check --done exited 0 and next said nothing was open.
test("e2e: a ledger of left-as-is machines with empty tables, a question lead and an area searched is not done; next names one of them", () => {
  const { dir, shop } = setup();
  const file = path.join(shop, "docs", "new.json");
  const init = ledger(dir, ["init", file, "--scope", "the shop"], shop);
  if (init.status !== 0) throw new Error(init.out);
  const l = JSON.parse(fs.readFileSync(file, "utf8"));
  l.coverage = [
    { area: "src/orders", inScope: true, files: 3, read: "in full", by: "agent", machines: ["order"] },
    { area: "src/gift-cards", inScope: true, files: 1, read: "searched", by: "agent", note: "Searched for status writes only.", machines: ["gift-card"] },
  ];
  const base = { why: "Two phases.", carriers: [], writers: [], leads: [], model: null, verify: null };
  l.machines = [
    { ...base, id: "order", name: "Order", loss: "A paid order is lost.", treatment: "left as is", scores: { harm: "high", interleavings: 3, noMeaning: 0, modules: 1 }, carriers: [{ what: "the status", at: ["src/orders/order.ts:10-30"] }], states: [], events: [], cells: [], kinds: [] },
    { ...base, id: "gift-card", name: "Gift card", loss: "A card is spent twice.", treatment: "left as is", scores: { harm: "low", interleavings: 0, noMeaning: 0, modules: 1 },
      carriers: [{ what: "the balance", at: ["src/gift-cards/card.ts:1"] }],
      states: [{ id: "active", name: "Active", kind: "start", means: "It can be spent.", stored: "active" }],
      events: [{ id: "spend", name: "a customer spends it", by: "request", creates: false }],
      cells: [{ state: "active", event: "spend", results: [{ outcome: "moves", to: "active", does: "takes the amount", at: ["src/gift-cards/card.ts:1"] }] }],
      kinds: [],
      leads: [{ id: "L1", kind: "check, then act", text: "Two spends may both read the old balance.", result: "question", mark: "read", question: "Q1", gap: { at: "src/gift-cards/card.ts:1", what: "no lock" } }] },
  ];
  l.questions = [{ id: "Q1", leads: ["gift-card/L1"], asks: "May two spends overlap?", recommended: "No.", because: "The balance would be spent twice.", answer: null }];
  fs.writeFileSync(file, JSON.stringify(l, null, 2) + "\n");
  const check = ledger(dir, ["check", file], shop);
  if (check.status !== 0) throw new Error("the ledger is not valid: " + check.out);
  const done = ledger(dir, ["check", file, "--done"], shop);
  if (done.status !== 2) throw new Error("check --done: exit " + done.status + "\n" + done.out);
  const n = ledger(dir, ["next", file], shop);
  if (n.status !== 0 || n.out.includes("Nothing is open") || !/machines\[[01]\]/.test(n.out) || !/order|gift-card/.test(n.out)) throw new Error("next: " + n.out);
  fs.rmSync(dir, { recursive: true });
});
