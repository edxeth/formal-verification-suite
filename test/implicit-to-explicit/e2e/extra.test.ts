// Section 3 tests that the first part left open: the 100,000-state bound, a checker error, a Pele error,
// hostile SVG in the page block (in a browser), and a run with the network blocked.
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseStatechart, buildPage, machineMermaid, machineMap } from "../../../skills/implicit-to-explicit/scripts/build.ts";
import { realPele } from "../props/pele.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const STATECHART = process.env.STATECHART_SKILL ?? path.join(os.homedir(), ".agents", "skills", "statechart");
const ENV = { HOME: os.homedir(), USER: process.env.USER ?? "", LOGNAME: process.env.USER ?? "", TERM: "dumb", SHELL: "/bin/zsh" };
const q = (a: string) => "'" + a.replace(/'/g, "'\\''") + "'";


// the ledger's commit: the fixture as committed (a fixed date gives one hash), so that check can count the files
function commitFixture(shop: string): void {
  const env = { ...process.env, GIT_AUTHOR_DATE: "2026-11-30T12:00:00Z", GIT_COMMITTER_DATE: "2026-11-30T12:00:00Z", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["add", "-A"], { cwd: shop, env });
  execFileSync("git", ["commit", "-qm", "fixture"], { cwd: shop, env });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: shop, encoding: "utf8" }).trim();
  const lf = path.join(shop, "docs", "state-machines.json");
  fs.writeFileSync(lf, fs.readFileSync(lf, "utf8").replace('"commit": "0000000000"', '"commit": "' + head + '"'));
}

function setup(): { dir: string; shop: string; ledger: string; tool: string } {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-extra-")));
  fs.mkdirSync(path.join(dir, "skills"));
  fs.cpSync(path.join(REPO, "skills", "implicit-to-explicit"), path.join(dir, "skills", "implicit-to-explicit"), { recursive: true });
  fs.symlinkSync(STATECHART, path.join(dir, "skills", "statechart"));
  const shop = path.join(dir, "shop");
  fs.cpSync(path.join(REPO, "test", "implicit-to-explicit", "fixture", "shop"), shop, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: shop });
  commitFixture(shop);
  return { dir, shop, ledger: path.join(shop, "docs", "state-machines.json"), tool: path.join(dir, "skills", "implicit-to-explicit", "scripts", "ledger") };
}
const zsh = (cmd: string, prefix: string[] = []) => {
  const r = spawnSync(prefix.length ? prefix[0] : "/bin/zsh", [...prefix.slice(1), ...(prefix.length ? ["/bin/zsh"] : []), "-l", "-c", cmd + " 2>&1"], { env: ENV, encoding: "utf8", timeout: 600_000 });
  return { status: r.status ?? 1, out: r.stdout + r.stderr };
};

test("differential: after the first break, a rule past the 100,000-state bound is under Rules not checked", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-bound-"));
  fs.writeFileSync(path.join(dir, "S.tla"), "---- MODULE S ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = IF x < 150000 THEN x + 1 ELSE x\nEarly == x < 3\nLate == x # 140000\n====\n");
  fs.writeFileSync(path.join(dir, "S.cfg"), "INIT Init\nNEXT Next\nINVARIANTS\n  Early\n  Late\n");
  fs.writeFileSync(path.join(dir, "view.mjs"), "export const state = (v) => 'at ' + v.x;\n");
  const r = zsh("cd " + q(dir) + " && " + q(path.join(STATECHART, "scripts", "statechart")) + " S.tla --config S.cfg --view view.mjs --out out");
  const report = fs.readFileSync(path.join(dir, "out", "report.md"), "utf8");
  const p = parseStatechart(report, fs.readFileSync(path.join(dir, "out", "tlc.out"), "utf8"));
  if (p.verdicts.get("Early") !== "breaks" || p.verdicts.get("Late") !== "not checked") throw new Error(JSON.stringify([...p.verdicts]) + "\n" + report + r.out);
  // above the chart budget the report gives no count; the count is what tlc.out says TLC found
  if (!report.includes("TLC reached more states than") || p.states !== 4) throw new Error("states " + p.states + "\n" + report);
  fs.rmSync(dir, { recursive: true });
});

test("runs exits 1 naming the machine and config when the checker fails on a config", () => {
  const s = setup();
  fs.writeFileSync(path.join(s.shop, "docs/state-machines/order/MC_code.cfg"), "SPECIFICATION Spec\nINVARIANTS\n  NoSuchRule\n");
  const r = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " runs docs/state-machines.json");
  if (r.status !== 1 || !r.out.includes('machine "order", config "MC_code.cfg"')) throw new Error(r.status + "\n" + r.out);
  fs.rmSync(s.dir, { recursive: true });
});

test("the real Pele throws a PeleError on Mermaid it cannot read, which runs turns into exit 1", async () => {
  const s = setup();
  const mod = await import(path.join(s.dir, "skills", "implicit-to-explicit", "scripts", "ledger.ts"));
  let err = "";
  try {
    await mod.realTools.renderMermaid("stateDiagram-v2\n  state x {\n");
  } catch (e) {
    err = (e as Error).name + ": " + (e as Error).message;
  }
  if (!/Pele/i.test(err)) throw new Error("no PeleError: " + JSON.stringify(err));
  fs.rmSync(s.dir, { recursive: true });
});

test("all succeeds with the network blocked once Pele is in its cache (sandbox-exec, outbound denied)", () => {
  const s = setup();
  const profile = path.join(s.dir, "nonet.sb");
  fs.writeFileSync(profile, '(version 1)\n(allow default)\n(deny network-outbound (remote ip "*:*"))\n');
  // Fork: Linux has no sandbox-exec; there unshare -rn (a user namespace with no network) blocks the same traffic.
  const block = process.platform === "darwin" ? ["/usr/bin/sandbox-exec", "-f", profile] : ["unshare", "-rn"];
  const probe = spawnSync(block[0], [...block.slice(1), "curl", "-sS", "-m", "5", "https://example.com", "-o", "/dev/null"]);
  if (probe.status === 0) throw new Error("the sandbox does not block the network");
  const r = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " all docs/state-machines.json", block);
  if (r.status !== 0) throw new Error(r.out);
  if (!fs.existsSync(path.join(s.shop, "docs/state-machines/index.html"))) throw new Error("no page");
  fs.rmSync(s.dir, { recursive: true });
});

test("e2e 4: hostile SVG in the page block runs no script and loads nothing in a browser", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-page-"));
  // every way an SVG can run code or fetch: a load handler, a script, an outside image, a click handler, a javascript link, an HTML image inside
  const evil =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="window.__pwned=1"><script>window.__pwned=2</script><image href="https://example.com/x.png"/>' +
    '<g class="pele-node pele-state" data-id="s0" onclick="window.__pwned=4"><rect width="50" height="20"/><text>shop</text></g>' +
    '<a href="javascript:window.__pwned=5"><text y="40">link</text></a><foreignObject><img src="https://example.com/y.png" onerror="window.__pwned=6"/></foreignObject>' +
    // four ways past a list of banned elements: an HTML image outside a foreignObject, a quoted URL with no url(, a CSS escape that
    // spells url(, and a refresh that takes the tab elsewhere (hosts under .invalid never resolve, so a red run sends nothing out)
    '<img xmlns="http://www.w3.org/1999/xhtml" src="https://img.ledger-test.invalid/a.png"/>' +
    '<rect width="5" height="5" style="background-image:image-set(\'https://set.ledger-test.invalid/b.png\' 1x)"/>' +
    '<rect width="5" height="5" style="border-image-source:\\75 rl(https://esc.ledger-test.invalid/c.png)"/>' +
    '<meta xmlns="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="1;url=https://refresh.ledger-test.invalid/"/></svg>';
  const machine = {
    id: "m", name: "M <!--", treatment: "modelled", loss: "l", scores: { harm: "high" }, states: [{ id: "a", name: "A", means: "x" }], events: [], cells: [], kinds: [], leads: [], carriers: [], writers: [],
    model: { bounds: "b", leavesOut: "l", rules: [], runs: [{ config: "a.cfg", kind: "code", rules: [], checked: { verdicts: [], states: 1 } }] },
  };
  const data = {
    ledger: { schema: "implicit-to-explicit/ledger@1", project: "</script><script>window.__pwned=3</script>", scope: "s", commit: "abc1234", coverage: [], questions: [], machines: [machine] },
    maps: { m: { wide: { svg: evil, nodes: { a: "s0" }, edges: [] }, tall: { svg: evil, nodes: { a: "s0" }, edges: [] } } },
    charts: { "m/a.cfg": evil },
  };
  const page = path.join(dir, "index.html");
  fs.writeFileSync(page, buildPage(fs.readFileSync(path.join(REPO, "skills/implicit-to-explicit/assets/viewer.html"), "utf8"), data));
  const session = "ledger-e2e4-" + process.pid;
  const ab = (...a: string[]) => spawnSync("agent-browser", ["--session", session, ...a], { encoding: "utf8", timeout: 60_000 });
  try {
    // the machine's own view, where the page puts the drawing into the document
    const open = ab("open", "file://" + page + "#m");
    if (open.status !== 0) throw new Error(open.stdout + open.stderr);
    ab("wait", "--fn", "!!document.querySelector('svg [data-id=s0]')");
    // a click on the hostile state, as a reader would
    ab("click", "svg [data-id=s0]");
    const probe =
      "JSON.stringify({ pwned: String(window.__pwned), drawn: document.querySelectorAll('svg [data-id=s0]').length > 0 && document.body.textContent.includes('shop'), name: document.querySelector('h1').textContent, " +
      "bad: document.querySelectorAll('svg script, svg image, svg img, svg meta, svg foreignObject, [href^=javascript]').length + [...document.querySelectorAll('svg, svg *')].filter(e => [...e.attributes].some(a => /^on/i.test(a.name) || /ledger-test/.test(a.value))).length, at: location.protocol })";
    const state = ab("eval", probe).stdout.trim();
    const got = JSON.parse(JSON.parse(state));
    // drawn: the hostile drawing is really in the page, so the checks below are not empty
    // the refresh would fire after one second: wait past it, then the page must still be the file
    ab("wait", "1500");
    if (got.pwned !== "undefined" || got.drawn !== true || got.name !== "M <!--" || got.bad !== 0 || got.at !== "file:") throw new Error("page state: " + state);
    const still = ab("eval", "location.protocol").stdout.trim();
    if (!still.includes("file:")) throw new Error("the page left for " + still);
    const net = ab("network", "requests").stdout;
    if (/https?:\/\//.test(net.replace(/data:[^\s]*/g, ""))) throw new Error("network request: " + net.slice(0, 500));
  } finally {
    ab("close");
    fs.rmSync(dir, { recursive: true });
  }
});

test("e2e page: the page colours a machine's map itself, so a state with no meaning is readable in the dark theme too", async () => {
  // Pele writes the report's light colours into the drawing; on the page they must not win over the theme
  const machine = {
    id: "m", name: "M", treatment: "left as is", why: "w", loss: "l", scores: { harm: "low" }, carriers: [], writers: [], kinds: [], leads: [],
    states: [{ id: "a", name: "Open", means: "x", kind: "start" }, { id: "b", name: "Open and closed at once", means: "y", kind: "no meaning" }],
    events: [{ id: "e", name: "a clerk closes it", by: "user action" }],
    cells: [{ state: "a", event: "e", results: [{ outcome: "unspecified", to: "b", does: "d", at: "src/a.ts:1" }] }, { state: "b", event: "e", results: [{ outcome: "cannot happen", why: "w" }] }],
  };
  const maps: Record<string, unknown> = {};
  for (const [k, dir] of [["wide", "LR"], ["tall", "TB"]] as const) {
    const d = machineMermaid(machine, dir);
    const r = await realPele(d.text);
    maps[k] = machineMap("m", d, r.graph, r.svg);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-page-"));
  const page = path.join(dir, "index.html");
  const data = { ledger: { schema: "implicit-to-explicit/ledger@1", project: "p", scope: "s", commit: "abc1234", coverage: [], questions: [], machines: [machine] }, maps: { m: maps }, charts: {} };
  fs.writeFileSync(page, buildPage(fs.readFileSync(path.join(REPO, "skills/implicit-to-explicit/assets/viewer.html"), "utf8"), data));
  const session = "ledger-e2e-colours-" + process.pid;
  const ab = (...a: string[]) => spawnSync("agent-browser", ["--session", session, ...a], { encoding: "utf8", timeout: 60_000 });
  try {
    ab("set", "media", "dark");
    const open = ab("open", "file://" + page + "#m");
    if (open.status !== 0) throw new Error(open.stdout + open.stderr);
    ab("wait", "--fn", "!!document.querySelector('.map-svg .pele-node.nomeaning rect.box')");
    // the box takes the fill the theme gives (a probe with the same variable), and its text stands out from it
    const probe =
      "(() => { const b = document.querySelector('.map-svg .pele-node.nomeaning rect.box'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); p.style.fill = 'var(--amber-bg)'; b.ownerSVGElement.append(p); " +
      "const want = getComputedStyle(p).fill; p.remove(); return JSON.stringify({ fill: getComputedStyle(b).fill, want, inline: document.querySelectorAll('.map-svg .pele-node [style]').length }); })()";
    const state = ab("eval", probe).stdout.trim();
    const got = JSON.parse(JSON.parse(state));
    if (got.fill !== got.want || got.inline !== 0) throw new Error("the map keeps Pele's colours: " + state);
  } finally {
    ab("close");
    fs.rmSync(dir, { recursive: true });
  }
});

test("outline on the fixture after all: the path's steps, the assumed step, the rule and the loss", () => {
  const s = setup();
  const all = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " all docs/state-machines.json");
  if (all.status !== 0) throw new Error(all.out);
  const r = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " outline docs/state-machines.json order/L-double-cancel");
  if (r.status !== 0) throw new Error(r.out);
  // reference: the checked path of the finding run, from the ledger written by runs
  const m = JSON.parse(fs.readFileSync(s.ledger, "utf8")).machines[0];
  const path0 = m.model.runs.find((x: Record<string, any>) => x.config === "MC_finding_refunded_once.cfg").checked.path;
  let at = 0;
  for (let i = 1; i < path0.length; i++) {
    const k = r.out.indexOf("\n" + i + ". " + path0[i].step + " (event: ", at);
    if (k < 0) throw new Error("step " + i + " missing:\n" + r.out);
    at = k + 1;
  }
  // the late payment on a cancelled order is the unspecified cell: its steps are assumed
  if (!/a payment arrives \(event: the customer pays\): from Cancelled[^\n]*ASSUMED: prove this in the real code first/.test(r.out)) throw new Error(r.out);
  // outline --fast-check on the same lead: one command per step of that path
  const fc = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " outline docs/state-machines.json order/L-double-cancel --fast-check");
  if (fc.status !== 0 || (fc.out.match(/^class Step\d+ /gm) ?? []).length !== path0.length - 1) throw new Error(fc.out);
  if (!r.out.includes("The rule that must break: RefundedOnce") || !r.out.includes("The loss to assert on: " + m.loss)) throw new Error(r.out);
  const bad = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " outline docs/state-machines.json order/L-nope");
  if (bad.status !== 1 || !bad.out.includes('"L-nope"')) throw new Error(bad.out);
  fs.rmSync(s.dir, { recursive: true });
});

test("answer on the fixture: an unknown option is refused with the ledger unchanged; an option is written", () => {
  const s = setup();
  const before = fs.readFileSync(s.ledger, "utf8");
  const bad = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " answer docs/state-machines.json Q2 --option maybe");
  if (bad.status !== 1 || !bad.out.includes('"maybe"') || fs.readFileSync(s.ledger, "utf8") !== before) throw new Error(bad.out);
  const good = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " answer docs/state-machines.json Q2 --option lock");
  if (good.status !== 0 || !good.out.includes("order/L-double-cancel")) throw new Error(good.out);
  const qs = JSON.parse(fs.readFileSync(s.ledger, "utf8")).questions;
  if (qs.find((x: Record<string, unknown>) => x.id === "Q2")?.answer !== "No: lock the order while a cancel runs.") throw new Error(JSON.stringify(qs));
  fs.rmSync(s.dir, { recursive: true });
});

test("changed --lines on the fixture: a change inside a cited range exits 3; a change outside every cited line exits 3 only without --lines", () => {
  const s = setup();
  const git = (...a: string[]) => execFileSync("git", a, { cwd: s.shop, encoding: "utf8" });
  fs.mkdirSync(path.join(s.shop, "src/orders"), { recursive: true });
  for (const f of ["cancel.ts", "webhook.ts", "order.ts"]) fs.writeFileSync(path.join(s.shop, "src/orders", f), Array.from({ length: 50 }, (_, i) => "line " + (i + 1) + "\n").join(""));
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
  fs.writeFileSync(s.ledger, fs.readFileSync(s.ledger, "utf8").replace(/"commit": "[0-9a-f]+"/, '"commit": "' + git("rev-parse", "HEAD").trim() + '"'));
  const edit = (f: string, n: number) => {
    const p = path.join(s.shop, "src/orders", f);
    fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("line " + n + "\n", "edited " + n + "\n"));
  };
  const run = (extra: string) => zsh("cd " + q(s.shop) + " && " + q(s.tool) + " changed docs/state-machines.json" + extra);
  // webhook.ts: the ledger cites 5-40, 8, 12-20, 30-40 and 30, 32; line 45 lies outside all of them
  edit("webhook.ts", 45);
  let r = run("");
  if (r.status !== 3 || !r.out.includes("order: file changed, cited lines not: src/orders/webhook.ts")) throw new Error(r.out);
  r = run(" --lines");
  if (r.status !== 0) throw new Error("--lines: " + r.out);
  // cancel.ts line 10 is the first line of the cited range 10-18
  edit("cancel.ts", 10);
  r = run(" --lines");
  if (r.status !== 3 || !r.out.includes("src/orders/cancel.ts:10-18")) throw new Error(r.out);
  fs.rmSync(s.dir, { recursive: true });
});

test("try on the fixture with the real checker and a fixed seed: the same output twice, a break with its path, the ledger untouched", () => {
  const s = setup();
  const before = fs.readFileSync(s.ledger, "utf8");
  // Fork: JAVA is this checkout's stand-in and TLA2TOOLS is set, as bin/statechart-everystate-check sets them; try asks
  // $JAVA which everystate statechart runs, and statechart below runs the same $JAVA
  const standIn = "export JAVA=" + q(path.join(REPO, "bin", "everystate-java")) + " TLA2TOOLS=everystate && ";
  const run = () => zsh(standIn + "cd " + q(s.shop) + " && " + q(s.tool) + " try docs/state-machines.json --runs 200 --seed 7");
  const t0 = Date.now();
  const a = run();
  const took = Date.now() - t0;
  // Fork: the checker named in the output is the engine that statechart's own run on the same spec names in its
  // tlc.out (the shop pins no everystate, so both are the fallback), and it is quick
  const order = path.join(s.shop, "docs/state-machines/order");
  const sc = zsh(standIn + "cd " + q(order) + " && " + q(path.join(STATECHART, "scripts", "statechart")) + " Order.tla --config MC_code.cfg --view view.mjs --out " + q(path.join(s.dir, "sc")));
  const engine = /\(everystate ([^)]+)\)/.exec(fs.readFileSync(path.join(s.dir, "sc", "tlc.out"), "utf8").split("\n")[0])?.[1];
  if (!engine) throw new Error("statechart named no everystate: " + sc.out);
  const fallback = path.join(os.homedir(), ".local", "share", "everystate", "everystate");
  if (!a.out.startsWith("try: checker everystate " + engine + " at " + fallback + " (picked by " + path.join(REPO, "bin", "everystate-java") + ")\n")) throw new Error("which checker (statechart ran everystate " + engine + "): " + a.out);
  if (took > 2500) throw new Error("try took " + took + " ms with the installed checker");
  const b = run();
  if (a.status !== 0) throw new Error(a.out);
  if (a.out !== b.out) throw new Error("a fixed seed gave two outputs");
  if (!/order\/MC_finding_refunded_once.cfg: RefundedOnce breaks after \d+ steps, as the run expects:\n  0\. Waiting for payment\n/.test(a.out)) throw new Error(a.out);
  if (fs.readFileSync(s.ledger, "utf8") !== before) throw new Error("try wrote the ledger");
  fs.rmSync(s.dir, { recursive: true });
});

test("next on the fixture names its first deliberately open item, and list --open and show read it", () => {
  const s = setup();
  const r = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " next docs/state-machines.json");
  // the order machine's "not analysed" cell comes before its other open kinds; check agrees that it is open
  if (r.status !== 0 || !r.out.startsWith("Next: not analysed at machines[0].cells[11].results[0]\nRead the code for state \"cancelled\" and event \"ship\" of \"order\"")) throw new Error(r.out);
  const c = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " check docs/state-machines.json --done");
  if (c.status !== 2 || !c.out.includes("machines[0].cells[11].results[0]")) throw new Error(c.out);
  const l = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " list docs/state-machines.json --open");
  if (l.status !== 0 || !l.out.startsWith("order  modelled")) throw new Error(l.out);
  const a = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " areas docs/state-machines.json");
  if (a.status !== 0 || !a.out.includes("src/orders: 3 non-test files\n") || a.out.includes("the ledger says")) throw new Error(a.out);
  fs.rmSync(s.dir, { recursive: true });
});

// Owner decision 2026-11-30: a question lead of a high-harm machine owes a replay attempt. Through the real
// launcher: decide the fixture's open lead L2 as a question from reading, follow next to its "no attempt" item,
// run the outline it names, record an attempt that could not build, and check no longer lists the item.
test("a question lead from reading: next asks for its attempt, the outline it names runs, and a could-not-build attempt closes it", () => {
  const s = setup();
  const run = (args: string) => zsh("cd " + q(s.shop) + " && " + q(s.tool) + " " + args);
  const edit = (f: (l: Record<string, any>) => void) => {
    const l = JSON.parse(fs.readFileSync(s.ledger, "utf8"));
    f(l);
    fs.writeFileSync(s.ledger, JSON.stringify(l, null, 2) + "\n");
  };
  const item = "machines[0].leads[1].attempt";
  let n = { status: 1, out: "" };
  for (let k = 0; k < 10; k++) {
    n = run("next docs/state-machines.json");
    if (n.status !== 0) throw new Error("next: " + n.out);
    const kind = /^Next: (.+?) at /.exec(n.out)?.[1];
    if (kind === "no attempt" && n.out.startsWith("Next: no attempt at " + item + "\n")) break;
    // do what next says, as an agent would
    if (kind === "not analysed") edit((l) => (l.machines[0].cells[11].results = [{ outcome: "cannot happen" }]));
    else if (kind === "lead without result")
      edit((l) => {
        Object.assign(l.machines[0].leads[1], { result: "question", question: "Q3" });
        l.questions.push({ id: "Q3", leads: ["order/L2"], asks: "Should a failed refund keep the order open?", recommended: "keep it paid", because: "The money is still taken.", at: ["src/orders/order.ts:10-30"], answer: null });
      });
    else if (kind === "run not checked") {
      const r = run("runs docs/state-machines.json --machine order");
      if (r.status !== 0) throw new Error("runs: " + r.out);
    } else throw new Error("unexpected item before the attempt: " + n.out);
  }
  if (!n.out.startsWith("Next: no attempt at " + item + "\n")) throw new Error("next never named the attempt: " + n.out);
  const c0 = run("check docs/state-machines.json --json");
  const open0 = JSON.parse(c0.out).open.find((i: Record<string, any>) => i.path === item);
  if (!open0 || !open0.message.includes("a question lead of a high-harm machine has no replay attempt")) throw new Error(c0.out);
  // the command it names, with the real tool: it exits 0 and gives the lead's own cell as the step
  const cmd = /run ledger (outline docs\/state-machines\.json order\/L2) --fast-check \(or without it\)/.exec(n.out);
  if (!cmd) throw new Error("no outline command: " + n.out);
  const o = run(cmd[1]);
  if (o.status !== 0 || !o.out.includes("1. ") || !o.out.includes("the model has not checked this step")) throw new Error("outline: " + o.out);
  const fc = run(cmd[1] + " --fast-check");
  if (fc.status !== 0 || !fc.out.includes("class Step1 ")) throw new Error("outline --fast-check: " + fc.out);
  edit((l) => (l.machines[0].leads[1].attempt = { outcome: "could not build", why: "The refund client has no test double.", harmShown: false }));
  const c = run("check docs/state-machines.json --json");
  const f = JSON.parse(c.out);
  if (f.errors.length || f.open.some((i: Record<string, any>) => i.path.startsWith("machines[0].leads[1]"))) throw new Error("after the attempt: " + c.out);
  fs.rmSync(s.dir, { recursive: true });
});

// Eleventh batch, P1: a table-only machine after scaffold and the real runs leaves no rule 11 item and no error.
test("scaffold then the real runs: the generated rules all close, nothing is left that no config can clear", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-p1-")));
  fs.mkdirSync(path.join(dir, "skills"));
  fs.cpSync(path.join(REPO, "skills", "implicit-to-explicit"), path.join(dir, "skills", "implicit-to-explicit"), { recursive: true });
  fs.symlinkSync(STATECHART, path.join(dir, "skills", "statechart"));
  const shop = path.join(dir, "shop");
  fs.mkdirSync(path.join(shop, "src"), { recursive: true });
  fs.writeFileSync(path.join(shop, "src", "door.ts"), Array.from({ length: 20 }, (_, i) => "// line " + (i + 1)).join("\n") + "\n");
  execFileSync("git", ["init", "-q"], { cwd: shop });
  const ledgerFile = path.join(shop, "docs", "state-machines.json");
  fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
  const at = ["src/door.ts:3"];
  const l = {
    schema: "implicit-to-explicit/ledger@1", project: "door", scope: "The door.", commit: "0000000000", updated: "2026-11-30",
    coverage: [{ area: "src", inScope: true, files: 1, read: "in full", by: "agent", machines: ["door"] }],
    machines: [{
      id: "door", name: "Door", loss: "Nobody gets in.", treatment: "modelled",
      scores: { harm: "low", interleavings: 0, noMeaning: 0, modules: 1 }, carriers: [{ what: "the door row", at }], writers: [],
      states: [{ id: "shut", name: "Shut", kind: "start", means: "m", stored: "s" }, { id: "open", name: "Open", kind: "normal", means: "m", stored: "s" }, { id: "gone", name: "Gone", kind: "end", means: "m", stored: "s" }],
      events: [{ id: "push", name: "a push", by: "user action", creates: false }, { id: "burn", name: "a fire", by: "other code", creates: false }],
      cells: [
        { state: "shut", event: "push", results: [{ outcome: "moves", to: "open", does: "d", at }] },
        { state: "shut", event: "burn", results: [{ outcome: "moves", to: "gone", does: "d", at }] },
        { state: "open", event: "push", results: [{ outcome: "moves", to: "shut", when: "it swings back", does: "d", at }, { outcome: "refused", when: "otherwise", does: "d", at }] },
        { state: "open", event: "burn", results: [{ outcome: "moves", to: "gone", does: "d", at }] },
        { state: "gone", event: "push", results: [{ outcome: "cannot happen" }] },
        { state: "gone", event: "burn", results: [{ outcome: "cannot happen" }] },
      ],
      kinds: [{"kind":"a combination with no meaning","leads":[],"none":"Not in a door."},{"kind":"a step that nothing checks","leads":[],"none":"Not in a door."},{"kind":"a case that nothing handles","leads":[],"none":"Not in a door."},{"kind":"a stuck state","leads":[],"none":"Not in a door."},{"kind":"events in another order","leads":[],"none":"Not in a door."},{"kind":"check, then act","leads":[],"none":"Not in a door."},{"kind":"a copy that drifts","leads":[],"none":"Not in a door."},{"kind":"life in the wrong order","leads":[],"none":"Not in a door."},{"kind":"stored state","leads":[],"none":"Not in a door."},{"kind":"retries and timers","leads":[],"none":"Not in a door."},{"kind":"a hidden mode","leads":[],"none":"Not in a door."},{"kind":"an error path","leads":[],"none":"Not in a door."},{"kind":"exits","leads":[],"none":"Not in a door."},{"kind":"siblings","leads":[],"none":"Not in a door."},{"kind":"pairs","leads":[],"none":"Not in a door."},{"kind":"suspensions","leads":[],"none":"Not in a door."},{"kind":"overlaps","leads":[],"none":"Not in a door."},{"kind":"cases","leads":[],"none":"Not in a door."}],
      leads: [], model: null, verify: null,
    }],
    questions: [],
  };
  fs.writeFileSync(ledgerFile, JSON.stringify(l, null, 2) + "\n");
  commitFixture(shop);
  const tool = q(path.join(dir, "skills", "implicit-to-explicit", "scripts", "ledger"));
  const sc = zsh("cd " + q(shop) + " && " + tool + " scaffold docs/state-machines.json door");
  if (sc.status !== 0) throw new Error(sc.out);
  const runs = zsh("cd " + q(shop) + " && " + tool + " runs docs/state-machines.json");
  if (runs.status !== 0) throw new Error("runs: " + runs.out);
  const c = zsh("cd " + q(shop) + " && " + tool + " check docs/state-machines.json --json");
  const f = JSON.parse(c.out);
  if (f.errors.length || f.open.length) throw new Error("left open: " + JSON.stringify([...f.errors, ...f.open]));
  const n = zsh("cd " + q(shop) + " && " + tool + " next docs/state-machines.json");
  if (!n.out.startsWith("Next: nothing open")) throw new Error(n.out);
  fs.rmSync(dir, { recursive: true });
});

// A real run in a linked worktree got a page titled with the worktree's folder name: the project is the repository.
test("init in a linked worktree names the project after the main checkout's folder, not the worktree's", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-wt-")));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env, encoding: "utf8" });
  const shop = path.join(dir, "shop");
  fs.mkdirSync(shop);
  git(shop, "init", "-q");
  git(shop, "commit", "-q", "--allow-empty", "-m", "c");
  const wt = path.join(dir, "fresh-run");
  git(shop, "worktree", "add", "-q", wt);
  const tool = path.join(REPO, "skills", "implicit-to-explicit", "scripts", "ledger");
  for (const root of [wt, shop]) {
    const file = path.join(root, "docs", "state-machines.json");
    execFileSync(tool, ["init", file, "--scope", "the orders of the shop"], { encoding: "utf8" });
    const project = JSON.parse(fs.readFileSync(file, "utf8")).project;
    if (project !== "shop") throw new Error("init in " + path.basename(root) + " wrote the project " + JSON.stringify(project) + ", expected \"shop\"");
  }
});

// A6: the line note offers says to run changed after an edit, when the diff exists, and before the ledger's commit moves
test("note prints the AGENTS.md line: run changed after you edit cited code, before you move the ledger's commit", () => {
  const s = setup();
  const r = zsh("cd " + q(s.shop) + " && " + q(s.tool) + " note docs/state-machines.json");
  const want = "- State machines: docs/state-machines.json is the ledger of this project's state machines (skill implicit-to-explicit). After you edit code that a machine cites, run that skill's scripts/ledger changed docs/state-machines.json and trace again each machine it names, before you move the ledger's commit.\n";
  if (r.status !== 0 || r.out !== want) throw new Error("note: " + r.status + " " + JSON.stringify(r.out));
  fs.rmSync(s.dir, { recursive: true });
});
