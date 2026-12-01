// The result "fixed" end to end (contract "A finding that was fixed", section End to end): the shop fixture's
// reproduced finding turned into a fixed lead, run through all with the real checker, read in a browser from the
// shipped page template. FIXED_SHOTS=<folder> also saves a screenshot of the fixed lead in the light and the dark theme.
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const STATECHART = process.env.STATECHART_SKILL ?? path.join(os.homedir(), ".agents", "skills", "statechart");
const ENV = { HOME: os.homedir(), USER: process.env.USER ?? "", LOGNAME: process.env.USER ?? "", TERM: "dumb", SHELL: "/bin/zsh" };
const q = (a: string) => "'" + a.replace(/'/g, "'\\''") + "'";
type J = Record<string, any>;
const FIXED_IN = "1a2b3c4d";

function commitFixture(shop: string): void {
  const env = { ...process.env, GIT_AUTHOR_DATE: "2026-11-30T12:00:00Z", GIT_COMMITTER_DATE: "2026-11-30T12:00:00Z", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["add", "-A"], { cwd: shop, env });
  execFileSync("git", ["commit", "-qm", "fixture"], { cwd: shop, env });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: shop, encoding: "utf8" }).trim();
  const lf = path.join(shop, "docs", "state-machines.json");
  fs.writeFileSync(lf, fs.readFileSync(lf, "utf8").replace('"commit": "0000000000"', '"commit": "' + head + '"'));
}

// a copy of the shop with the skill beside the statechart skill; fix() edits the copy before it is committed
function setup(dir: string, name: string, fix?: (shop: string) => void): { shop: string; ledger: string } {
  const shop = path.join(dir, name);
  fs.cpSync(path.join(REPO, "test", "implicit-to-explicit", "fixture", "shop"), shop, { recursive: true });
  if (fix) fix(shop);
  execFileSync("git", ["init", "-q"], { cwd: shop });
  commitFixture(shop);
  return { shop, ledger: path.join(shop, "docs", "state-machines.json") };
}

// the bug of lead L1 fixed: a payment on a cancelled order no longer refunds, so RefundedOnce holds on the code
// keepChecked: leave the stored verdicts that no longer match, as an agent does who edits only the expect (A3)
function fixFinding(shop: string, keepChecked = false): void {
  const spec = path.join(shop, "docs/state-machines/order/Order.tla");
  const before = fs.readFileSync(spec, "utf8");
  const after = before.replace(/^Pay == .*$/m, "Pay == Ev_pay /\\ UNCHANGED refunds");
  if (after === before) throw new Error("the fixture's Pay action changed; update this test");
  fs.writeFileSync(spec, after);
  const lf = path.join(shop, "docs", "state-machines.json");
  const l: J = JSON.parse(fs.readFileSync(lf, "utf8"));
  const m = l.machines.find((x: J) => x.id === "order");
  const lead = m.leads.find((x: J) => x.id === "L1");
  if (lead.result !== "finding") throw new Error("the fixture's L1 is no longer a finding");
  lead.result = "fixed";
  lead.fixedIn = FIXED_IN;
  for (const run of m.model.runs) {
    if (run.kind === "finding") run.kind = "code";
    if (run.kind !== "code") continue;
    for (const r of run.rules) if (r.rule === "RefundedOnce") r.expect = "holds";
    if (!keepChecked) delete run.checked; // the checker writes it again
  }
  fs.writeFileSync(lf, JSON.stringify(l, null, 2) + "\n");
}

function ledger(dir: string, args: string[], cwd: string): { status: number; out: string } {
  const cmd = [path.join(dir, "skills", "implicit-to-explicit", "scripts", "ledger"), ...args].map(q).join(" ");
  const r = spawnSync("/bin/zsh", ["-l", "-c", "cd " + q(cwd) + " && " + cmd + " 2>&1"], { env: ENV, encoding: "utf8", timeout: 600_000 });
  return { status: r.status ?? 1, out: r.stdout + r.stderr };
}

test("e2e fixed: a fixed lead reads Fixed with its commit, is not the overview's finding, and counts one finding less", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-fixed-")));
  fs.mkdirSync(path.join(dir, "skills"));
  fs.cpSync(path.join(REPO, "skills", "implicit-to-explicit"), path.join(dir, "skills", "implicit-to-explicit"), { recursive: true });
  fs.symlinkSync(STATECHART, path.join(dir, "skills", "statechart"));
  const plain = setup(dir, "shop");
  const fixed = setup(dir, "shop-fixed", fixFinding);
  for (const s of [plain, fixed]) {
    const r = ledger(dir, ["all", s.ledger], s.shop);
    if (r.status !== 0) throw new Error("all on " + s.shop + ": " + r.out);
  }
  const check = ledger(dir, ["check", fixed.ledger, "--json"], fixed.shop);
  const found = JSON.parse(check.out);
  if (found.errors.length) throw new Error("the fixed copy has errors: " + check.out);
  // the checker itself says the rule holds on the fixed code
  const runs = JSON.parse(fs.readFileSync(fixed.ledger, "utf8")).machines[0].model.runs;
  if (!runs.filter((r: J) => r.kind === "code").every((r: J) => r.checked.verdicts.find((v: J) => v.rule === "RefundedOnce").verdict === "holds")) throw new Error("RefundedOnce does not hold");

  const session = "ledger-e2e-fixed-" + process.pid;
  const ab = (...a: string[]) => {
    const r = spawnSync("agent-browser", ["--session", session, ...a], { encoding: "utf8", timeout: 60_000 });
    if (r.status !== 0) throw new Error("agent-browser " + a.join(" ") + ": " + r.stdout + r.stderr);
    return r.stdout.trim();
  };
  const evalJson = (js: string) => JSON.parse(JSON.parse(ab("eval", js)));
  // what the overview shows: the reproduced findings counted in the machine rows, and the overview's lead card
  const overview = "JSON.stringify({ count: [...document.querySelectorAll('.mtable .mark')].map(e => /^([0-9]+) reproduced finding/.exec(e.textContent.trim())).filter(Boolean).reduce((n, m) => n + Number(m[1]), 0), " +
    "anchor: document.querySelector('.ov-anchor').textContent, row: document.querySelector('.mtable').textContent })";
  const page = (s: { shop: string }) => "file://" + path.join(s.shop, "docs/state-machines/index.html");
  try {
    ab("open", page(plain));
    ab("wait", "--fn", "!!document.querySelector('.ov-anchor') && !!document.querySelector('.mtable')");
    const before = evalJson(overview);
    ab("open", page(fixed));
    ab("wait", "--fn", "!!document.querySelector('.ov-anchor') && !!document.querySelector('.mtable')");
    ab("errors", "--clear");
    ab("console", "--clear");
    ab("network", "requests", "--clear");
    ab("reload");
    ab("wait", "--fn", "!!document.querySelector('.ov-anchor') && !!document.querySelector('.mtable')");
    const after = evalJson(overview);
    if (after.count !== before.count - 1) throw new Error("findings counted: " + before.count + " before, " + after.count + " after");
    if (/Reproduced in the real code/.test(after.anchor)) throw new Error("the overview presents the fixed lead as a finding: " + after.anchor);
    if (!/finding fixed/.test(after.row)) throw new Error("the machine's row does not show it as fixed: " + after.row);
    // a reader's clicks: the machine, then the lead
    ab("click", ".mtable a[href='#order']");
    ab("wait", "#lead-L1");
    ab("click", "#lead-L1 summary");
    ab("wait", "--fn", "document.querySelector('#lead-L1').open");
    const lead = evalJson("(() => { const d = document.querySelector('#lead-L1'); const dt = [...d.querySelectorAll('dt')].find(e => e.textContent === 'Fixed in'); " +
      "return JSON.stringify({ chip: d.querySelector('summary .chip').textContent, icon: !!d.querySelector('summary .chip svg'), green: d.querySelector('summary .chip').classList.contains('green'), mark: d.querySelector('summary .small').textContent, fixedIn: dt && dt.nextElementSibling.textContent, " +
      "order: [...document.querySelectorAll('#leads details.lead')].map(e => e.querySelector('summary .chip').textContent) }); })()");
    if (lead.chip !== "Fixed" || !lead.icon || !lead.green) throw new Error("the lead's label: " + JSON.stringify(lead));
    if (lead.fixedIn !== FIXED_IN) throw new Error("the lead's commit: " + JSON.stringify(lead));
    if (!lead.mark.startsWith("Was reproduced in the real code")) throw new Error("the lead's mark: " + lead.mark);
    // after findings and questions, before cleared leads
    const at = (t: string) => lead.order.indexOf(t);
    if (!(at("Fixed") > at("Question for you") && at("Fixed") < at("Cleared"))) throw new Error("the lead order: " + lead.order);
    if (process.env.FIXED_SHOTS) {
      fs.mkdirSync(process.env.FIXED_SHOTS, { recursive: true });
      ab("scrollintoview", "#lead-L1");
      ab("set", "media", "light");
      ab("wait", "--fn", "matchMedia('(prefers-color-scheme: light)').matches");
      ab("screenshot", path.join(process.env.FIXED_SHOTS, "fixed-lead-light.png"));
      ab("set", "media", "dark");
      ab("wait", "--fn", "matchMedia('(prefers-color-scheme: dark)').matches");
      ab("screenshot", path.join(process.env.FIXED_SHOTS, "fixed-lead-dark.png"));
    }
    const errors = ab("errors");
    const consoleOut = ab("console");
    if (/error/i.test(errors) && !/no (page )?errors/i.test(errors)) throw new Error("page errors: " + errors);
    if (/\[error\]/i.test(consoleOut)) throw new Error("console errors: " + consoleOut);
    const net = ab("network", "requests");
    const others = net.split("\n").filter((l) => /[a-z]+:\/\//i.test(l) && !l.includes(page(fixed)) && !/data:/.test(l));
    if (others.length) throw new Error("requests besides the page: " + others.join("\n"));
  } finally {
    spawnSync("agent-browser", ["--session", session, "close"], { encoding: "utf8", timeout: 60_000 });
    fs.rmSync(dir, { recursive: true });
  }
});

// A3: a stored verdict that no longer matches its run's expect does not stop runs from re-running that run;
// runs deletes that record first and writes the new one, after which check finds no error
test("e2e fixed: after a fix that changes a checked run's expect, runs re-runs it and check has no error", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-rerun-")));
  fs.mkdirSync(path.join(dir, "skills"));
  fs.cpSync(path.join(REPO, "skills", "implicit-to-explicit"), path.join(dir, "skills", "implicit-to-explicit"), { recursive: true });
  fs.symlinkSync(STATECHART, path.join(dir, "skills", "statechart"));
  const s = setup(dir, "shop");
  const first = ledger(dir, ["runs", s.ledger], s.shop);
  if (first.status !== 0) throw new Error("first runs: " + first.out);
  fixFinding(s.shop, true);
  const stale = ledger(dir, ["check", s.ledger, "--json"], s.shop);
  if (!JSON.parse(stale.out).errors.some((e: J) => e.rule === 7)) throw new Error("the stale verdict is not a rule 7 error: " + stale.out);
  const rerun = ledger(dir, ["runs", s.ledger, "--machine", "order"], s.shop);
  if (rerun.status !== 0) throw new Error("runs after the fix: " + rerun.out);
  const check = ledger(dir, ["check", s.ledger, "--json"], s.shop);
  if (JSON.parse(check.out).errors.length) throw new Error("check after the re-run: " + check.out);
  fs.rmSync(dir, { recursive: true });
});
