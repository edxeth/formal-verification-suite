// next: the one table of what to do about each kind of open item, and the choice of the next item.
import { ready, recommendedText } from "./agent.ts";
import type { Findings, Item } from "./validate.ts";

type J = Record<string, any>;

// Each kind in the order a run works through it. {file}, {machine}, {path}, {message}, {lead}, {question}
// are filled in. references/ledger.md cites every text of this table.
export const NEXT: { kind: string; does: string }[] = [
  { kind: "error", does: "Fix the error at {path}: {message} Then run ledger check {file}." },
  { kind: "run failed", does: "The run at {path} did not give a result: {message} Fix what made it fail (the model, its bounds, its view or the chartStates), then run ledger runs {file} --machine {machine} again. Do not edit checked: only runs writes it." },
  { kind: "empty", does: "Start the sweep: read the code the scope names, add a coverage entry for each area (ledger areas {file} prints the file counts) and a machine for each state machine you find." },
  { kind: "no model", does: "Run ledger scaffold {file} {machine}, then add outside the markers what the table cannot hold." },
  { kind: "pending", does: "Trace machine {machine}: read its code, fill its states, events and cells, and set its treatment. Then run ledger page {file}: it draws the machine." },
  { kind: "left as is does not hold", does: "Machine {machine} is left as is, but {message} Set its treatment to modelled, then run ledger next {file} again." },
  { kind: "not analysed", does: "Read the code for {message} and write the cell's result: moves, refused, unspecified or cannot happen." },
  { kind: "kind not considered", does: "Look for this kind of state bug in machine {machine} ({message}) and add its kinds entry: the leads, or why none can occur." },
  { kind: "lead without result", does: "Decide lead {lead}: a finding (replay it), cleared (cite the line that stops it), or a question for the owner." },
  { kind: "run not checked", does: "Run ledger runs {file} --machine {machine}. When it gave no result before, its output named the cause (a parse error is in the model): fix that first." },
  { kind: "project check fails", does: "Run the project's own check of machine {machine} again, and fix the code until it passes; when you cannot, report the machine as blocked." },
  { kind: "never seen to fail", does: "For machine {machine}: {message} Add the run (a broken-on-purpose copy of the config, or a reaches run), then run ledger runs {file} --machine {machine}." },
  { kind: "no attempt", does: "For lead {machine}/{lead}: run ledger outline {file} {machine}/{lead} --fast-check (or without it), write the test in the project and record its attempt: a test that shows the behaviour counts as reproduced, also when the owner may decide to keep the behaviour; when the attempt exists and its test does not show the loss yet, make the test assert on the loss and set harmShown." },
  { kind: "area not read in full", does: "Read the area in full, then set its read to \"in full\": {message}" },
  { kind: "ready question", does: "Ask the owner question {question}: {message} Then run ledger answer {file} {question} (--option ID | --text TEXT | --keep)." },
  { kind: "nothing open", does: "Nothing is open. Run ledger all {file} for the report and the page." },
];
const ORDER = new Map(NEXT.map((n, i) => [n.kind, i]));

export function kindOf(i: Item, isError: boolean): string {
  if (isError) {
    if (/^machines\[\d+\]\.model$/.test(i.path) && i.message.includes("missing: required when treatment is \"modelled\"")) return "no model";
    return /\.checked(\.|$)/.test(i.path) ? "run failed" : "error";
  }
  if (i.rule === 14 && i.path === "machines") return "empty";
  if (i.rule === 9) return "not analysed";
  if (i.rule === 10) return i.path.endsWith(".treatment") ? (i.message.includes(" is left as is, but ") ? "left as is does not hold" : "pending") : i.path.endsWith(".result") ? "lead without result" : "ready question";
  if (i.rule === 11) return "never seen to fail";
  if (i.rule === 12) return i.path.endsWith(".kinds") ? "kind not considered" : "no attempt";
  if (i.rule === 13) return i.path.endsWith(".verify.checked.result") ? "project check fails" : "run not checked";
  return "area not read in full";
}

export type Next = { kind: string; path: string | null; do: string; remaining: Record<string, number>; also: string[] };
const machineOf = (p: string) => {
  const m = /^machines\[(\d+)\]/.exec(p);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
};

// The next thing to do about a ledger and its findings. file is the ledger's path as the agent typed it.
export function next(l: J, f: Findings, file: string): Next {
  const fill = (kind: string, vars: Record<string, string>) =>
    (NEXT[ORDER.get(kind) as number].does).replace(/\{(\w+)\}/g, (_, k) => (k === "file" ? file : vars[k] ?? "{" + k + "}"));
  const items = [...f.errors.map((i) => ({ i, kind: kindOf(i, true) })), ...f.open.map((i) => ({ i, kind: kindOf(i, false) }))];
  const remaining: Record<string, number> = {};
  for (const x of items) if (x.kind !== "ready question") remaining[x.kind] = (remaining[x.kind] ?? 0) + 1;
  const readyIds = ready(l);
  const questionsOpen = f.open.some((i) => kindOf(i, false) === "ready question");
  if (questionsOpen) remaining["ready question"] = readyIds.length;
  const vars = (i: Item, kind: string): Record<string, string> => {
    const mi = machineOf(i.path);
    const m = l.machines?.[mi];
    const li = /\.leads\[(\d+)\]/.exec(i.path);
    const ci = /\.cells\[(\d+)\]/.exec(i.path);
    // only "not analysed" reads "the code for <cell>"; every other kind keeps the item's own words
    const cell = kind === "not analysed" && ci && m ? m.cells[Number(ci[1])] : null;
    const missing = /no cell for state ("[^"]*") and event ("[^"]*")/.exec(i.message);
    const raw = i.message.slice(i.path.length + 2);
    // a machine left as is: the reason its treatment does not hold; or the table it lacks
    const reason = kind === "left as is does not hold" ? / is left as is, but (.*): give it the treatment "modelled"$/s.exec(raw) : null;
    const noTable = kind === "not analysed" && / has no table: /.test(raw);
    // a message the template goes on after is not ended; one that ends a sentence gets its full stop
    const message = reason
      ? reason[1] + "."
      : noTable && m
        ? "the states, events and cells of " + JSON.stringify(m.id)
        : cell
      ? "state " + JSON.stringify(cell.state) + " and event " + JSON.stringify(cell.event) + " of " + JSON.stringify(m.id)
      : missing && m
        ? "state " + missing[1] + " and event " + missing[2] + " of " + JSON.stringify(m.id)
        : /[.!?:]$/.test(raw) || i.path.endsWith(".kinds")
          ? raw
          : raw + ".";
    return { path: i.path, message, machine: m?.id ?? "?", lead: li && m ? m.leads[Number(li[1])]?.id : "?" };
  };
  // errors first, the first one; a missing model is the scaffold step
  if (f.errors.length) {
    // an error in what runs wrote comes after the others: fixing the model first may change the run
    const i = f.errors.find((x) => kindOf(x, true) !== "run failed") ?? f.errors[0];
    const kind = kindOf(i, true);
    return { kind, path: i.path, do: fill(kind, vars(i, kind)), remaining, also: [] };
  }
  // Parts inherit the entire sweep. Only the main ledger directs unrelated reading and owner decisions.
  const part = l.partSource !== undefined;
  const open = items.filter((x) => x.kind !== "ready question" && !(part && x.i.path.startsWith("coverage[")));
  if (open.length) {
    const first = [...open].sort((a, b) => machineOf(a.i.path) - machineOf(b.i.path) || (ORDER.get(a.kind) as number) - (ORDER.get(b.kind) as number))[0];
    const instruction = part && first.kind === "pending"
      ? "Trace machine " + vars(first.i, first.kind).machine + " in this part. Leave the page to the main ledger."
      : fill(first.kind, vars(first.i, first.kind));
    return { kind: first.kind, path: first.i.path, do: instruction, remaining, also: [] };
  }
  if (part) return { kind: "return part", path: null, do: "Return this part and its files to the main audit. Leave all questions unanswered.", remaining, also: [] };
  if (questionsOpen && readyIds.length) {
    const asks = readyIds.map((id) => {
      const q = l.questions.find((x: J) => x.id === id);
      return { id, path: "questions[" + l.questions.indexOf(q) + "]", text: q.asks + " Recommended: " + recommendedText(q) + " Because: " + q.because };
    });
    return { kind: "ready question", path: asks[0].path, do: fill("ready question", { question: asks[0].id, message: asks[0].text }), remaining, also: asks.slice(1).map((a) => fill("ready question", { question: a.id, message: a.text })) };
  }
  const unanswered = (l.questions ?? []).filter((q: J) => q.answer === null).length;
  return { kind: "nothing open", path: null, do: fill("nothing open", {}), remaining, also: unanswered ? [unanswered + " questions have no answer; no finding needs them. Ask the ready ones when the owner is here: " + readyIds.join(", ")] : [] };
}

export function nextText(n: Next): string {
  const o = ["Next: " + n.kind + (n.path ? " at " + n.path : ""), n.do, ...n.also];
  const left = Object.entries(n.remaining).map(([k, c]) => k + ": " + c);
  if (left.length) o.push("", "Open: " + left.join(", "));
  return o.join("\n") + "\n";
}
