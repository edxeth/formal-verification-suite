// Eighth batch: questions asked in the session. ready, after and its cycles, and the command answer.
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { ready, recommendedText } from "../../../skills/implicit-to-explicit/scripts/agent.ts";
import { renderReport } from "../../../skills/implicit-to-explicit/scripts/build.ts";
import { next } from "../../../skills/implicit-to-explicit/scripts/next.ts";
import { validate } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { drawLedger, ctxOf } from "./gen.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
const quiet = () => {
  const o: string[] = [];
  return { io: { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) }, o };
};

// questions with an order that has no cycle: each may wait on earlier ones only; some answered
function drawQuestions(tc: TestCase, l: J): void {
  const n = tc.draw(gs.integers({ minValue: 1, maxValue: 6 }), "questions");
  // the drawn ledger's leads name Q1; keep that link
  const q1Leads: string[] = l.questions[0]?.leads ?? [];
  l.questions = [];
  for (let i = 0; i < n; i++) {
    const after = Array.from({ length: i }, (_, k) => "Q" + (k + 1)).filter(() => tc.draw(gs.booleans(), "after"));
    const q: J = { id: "Q" + (i + 1), leads: i === 0 ? q1Leads : [], asks: "a", recommended: "r", because: "b", answer: tc.draw(gs.booleans(), "answered") ? "keep" : null };
    if (after.length) q.after = after;
    if (tc.draw(gs.booleans(), "options")) {
      q.options = [{ id: "yes", text: "Yes." }, { id: "no", text: "No." }];
      q.recommended = "yes";
    }
    l.questions.push(q);
  }
}

test("ready is exactly the open questions whose after are all answered", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    drawQuestions(tc, g.ledger);
    if (validate(g.ledger, ctxOf(g)).errors.length) throw new Error("drawn questions refused: " + show(validate(g.ledger, ctxOf(g)).errors));
    const byId = new Map(g.ledger.questions.map((q: J) => [q.id, q]));
    const want = g.ledger.questions.filter((q: J) => q.answer === null && (q.after ?? []).every((a: string) => (byId.get(a) as J).answer !== null)).map((q: J) => q.id);
    if (show(ready(g.ledger)) !== show(want)) throw new Error("ready " + show(ready(g.ledger)) + " want " + show(want));
    // a ledger with open questions always has a ready one
    if (g.ledger.questions.some((q: J) => q.answer === null) && want.length === 0) throw new Error("open questions and none ready");
  }));

test("recommended: with options it is the id of one (rule 2 otherwise), and the report and next give that option's words", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    tc.assume(g.ledger.questions.length === 1 && validate(g.ledger, ctxOf(g)).errors.length === 0);
    const q = g.ledger.questions[0];
    q.options = [{ id: "cap-total", text: "Keep all refunds within what was paid" }, { id: "keep", text: "Keep it as it is" }];
    q.recommended = "cap-total";
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error("an option id is refused: " + show(f.errors));
    if (recommendedText(q) !== "Keep all refunds within what was paid") throw new Error(recommendedText(q));
    // a reader never sees the id
    const report = renderReport(g.ledger, "");
    if (!report.includes("- Recommended: Keep all refunds within what was paid") || report.includes("- Recommended: cap-total")) throw new Error("report: " + report.slice(report.indexOf("## Questions")).slice(0, 400));
    const n = next(g.ledger, f, "L.json");
    if ([n.do, ...n.also].some((s) => s.includes("Recommended: cap-total"))) throw new Error("next shows the id: " + n.do);
    // words where an id belongs: one rule 2 error at the field
    q.recommended = tc.draw(gs.sampledFrom(["Keep all refunds within what was paid", "cap", "keep it", "Cap-Total"]), "bad");
    const bad = validate(g.ledger, ctxOf(g)).errors;
    if (bad.length !== 1 || bad[0].rule !== 2 || bad[0].path !== "questions[0].recommended") throw new Error("words for an id: " + show(bad));
    // without options it is the recommendation in words
    delete q.options;
    q.recommended = "Refuse the second refund";
    if (validate(g.ledger, ctxOf(g)).errors.length || recommendedText(q) !== "Refuse the second refund") throw new Error("free text refused");
  }));

test("after: an unknown question and a cycle are rule 2 errors", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    drawQuestions(tc, g.ledger);
    const qs = g.ledger.questions;
    const cycle = tc.draw(gs.booleans(), "cycle");
    if (cycle) {
      // the last question waits on the first, and the first on the last
      qs[0].after = [qs[qs.length - 1].id];
      qs[qs.length - 1].after = [...(qs[qs.length - 1].after ?? []).filter((x: string) => x !== qs[0].id), qs[0].id];
      if (qs.length === 1) qs[0].after = ["Q1"];
    } else qs[0].after = ["Q99"];
    const errs = validate(g.ledger, ctxOf(g)).errors;
    const ok = cycle ? errs.some((e) => e.rule === 2 && e.message.includes("cycle")) : errs.some((e) => e.rule === 2 && e.path === "questions[0].after[0]" && e.message.includes('"Q99"'));
    if (!ok || errs.length !== 1) throw new Error((cycle ? "cycle" : "unknown") + ": " + show(errs));
  }));

async function repo(l: J, files: Set<string>) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-answer-")));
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

test("answer changes only that question's answer; each refusal names its value and leaves the ledger byte-identical", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    drawQuestions(tc, g.ledger);
    const { root, file } = await repo(g.ledger, g.files);
    const before = fs.readFileSync(file, "utf8");
    const qs = g.ledger.questions;
    const q = qs[tc.draw(gs.integers({ minValue: 0, maxValue: qs.length - 1 }), "q")];
    const how = tc.draw(gs.sampledFrom(["option", "text", "keep", "badQuestion", "badOption", "emptyText", "two", "none"]), "how");
    const args = {
      option: [q.id, "--option", q.options ? "no" : "yes"],
      text: [q.id, "--text", "Refuse when refund_status is TRUE."],
      keep: [q.id, "--keep"],
      badQuestion: ["Q77", "--keep"],
      badOption: [q.id, "--option", "maybe"],
      emptyText: [q.id, "--text", " "],
      two: [q.id, "--keep", "--text", "x"],
      none: [q.id],
    }[how] as string[];
    const r = quiet();
    const code = await main(["answer", file, ...args], {} as Tools, r.io);
    const good = how === "keep" || how === "text" || (how === "option" && q.options);
    if (!good) {
      if (code !== 1 || fs.readFileSync(file, "utf8") !== before) throw new Error(how + ": exit " + code + " or the ledger changed");
      const named = { badQuestion: '"Q77"', badOption: '"maybe"', option: '"yes"', emptyText: q.id, two: "--keep", none: "--keep" }[how as string] as string;
      if (!r.o.join("").includes(named)) throw new Error(how + " does not name " + named + ": " + r.o.join(""));
    } else {
      if (code !== 0) throw new Error(how + ": " + r.o.join(""));
      const after = JSON.parse(fs.readFileSync(file, "utf8"));
      const want = JSON.parse(before);
      want.questions.find((x: J) => x.id === q.id).answer = { option: "No.", text: "Refuse when refund_status is TRUE.", keep: "keep" }[how as string];
      if (show(after) !== show(want)) throw new Error(how + ": something else changed");
      if (validate(after, ctxOf(g)).errors.length) throw new Error("the answered ledger has errors");
    }
    fs.rmSync(root, { recursive: true });
  }, { testCases: 60 }));

// bird trial problem 2: the skill asks the owner before an ignore list changes; such a question names no lead
test("a question about the run itself (leads []) is valid, ready for next, and the report says that it has no lead", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    tc.assume(validate(g.ledger, ctxOf(g)).errors.length === 0);
    const id = "Q" + (g.ledger.questions.length + 1);
    g.ledger.questions.push({ id, leads: [], asks: "May the generated files go on the format check's ignore list?", recommended: "Yes", because: "The tool writes them byte for byte.", answer: null });
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error("refused: " + show(f.errors));
    if (!ready(g.ledger).includes(id)) throw new Error(id + " not ready: " + show(ready(g.ledger)));
    const report = renderReport(g.ledger, "docs");
    if (!report.includes("### " + id + ": May the generated files go on the format check's ignore list?\n\n- Leads: none, a question about the run itself\n")) throw new Error("report:\n" + report.slice(report.indexOf("## Questions")));
  }));
