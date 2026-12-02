// conform leaves out the rules that the code run expects to break: withoutInvariants takes those names out of
// the INVARIANT sections of a TLC config and keeps every other byte, also the same names in comments, strings
// and other sections. The expected text is built from the same pieces, without the cut names.
import { test } from "node:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { actionsOf, conformConfig, definitions, withoutInvariants } from "../../../skills/implicit-to-explicit/scripts/conform.ts";

const NAMES = ["TypeOK", "RefundedOnce", "Safe", "INVARIANTx", "Spec"];
const KEYWORDS = ["INVARIANT", "INVARIANTS", "PROPERTY", "PROPERTIES", "CONSTANTS", "SPECIFICATION"];
const SEPS = [" ", "\n", "\n  ", "\t", "\r\n"];

test("withoutInvariants cuts exactly the named invariants of INVARIANT sections", () =>
  hegel.test((tc) => {
    const cut = new Set(tc.draw(gs.arrays(gs.sampledFrom(NAMES), { maxSize: 3 }), "cut"));
    const sections = tc.draw(gs.integers({ minValue: 1, maxValue: 5 }), "sections");
    let cfg = "";
    let want = "";
    for (let s = 0; s < sections; s++) {
      const keyword = tc.draw(gs.sampledFrom(KEYWORDS), "keyword");
      const head = (s ? "\n" : "") + keyword;
      cfg += head;
      want += head;
      const items = tc.draw(gs.integers({ minValue: 0, maxValue: 4 }), "items");
      for (let i = 0; i < items; i++) {
        const sep = tc.draw(gs.sampledFrom(SEPS), "sep");
        const name = tc.draw(gs.sampledFrom(NAMES), "name");
        // a constant's value may be a string or a model value that spells a name, or a string that holds a keyword
        const item = keyword === "CONSTANTS" ? name + " = " + tc.draw(gs.sampledFrom(['"' + name + '"', name, "{1, 2}", '"x INVARIANTS ' + name + '"']), "value") : name;
        const comment = tc.draw(gs.sampledFrom(["", " \\* " + name + " INVARIANT TypeOK", " (* " + name + " PROPERTY *)"]), "comment");
        const gone = (keyword === "INVARIANT" || keyword === "INVARIANTS") && cut.has(name);
        // a line comment runs to the end of its line, so the next item starts on a new line
        const end = comment.startsWith(" \\*") ? "\n" : "";
        cfg += sep + item + comment + end;
        want += sep + (gone ? "" : item) + comment + end;
      }
    }
    const got = withoutInvariants(cfg, [...cut]);
    if (got !== want) throw new Error("cut " + JSON.stringify([...cut]) + " from " + JSON.stringify(cfg) + ": got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
  }, { testCases: 300 }));

// conform checks each walked event as a step of LedgerConformNext: conformConfig points the code run's config there and
// names the model's next-state action, from NEXT or from the SPECIFICATION's definition Init /\ [][Next]_vars, and
// keeps every other byte, also those names in comments and strings. A SPECIFICATION of another form gives null.
test("conformConfig replaces only the config's next-state action, and finds the model's", () =>
  hegel.test((tc) => {
    const comment = tc.draw(gs.sampledFrom(["", "\\* NEXT Old SPECIFICATION Old\n", "(* SPECIFICATION Old *)\n", "\\* BEGIN ledger scaffold sha256=00\n"]), "comment");
    const consts = tc.draw(gs.sampledFrom(["", "CONSTANTS\n  DoneOn = TRUE\n  Tag = \"NEXT Old\"\n"]), "constants");
    const tail = tc.draw(gs.sampledFrom(["", "INVARIANTS\n  TypeOK\n", "INVARIANTS\nCONSTRAINT\n  Bound\n"]), "tail");
    const sep = tc.draw(gs.sampledFrom([" ", "\n  ", "\t"]), "sep");
    const next = tc.draw(gs.sampledFrom(["Next", "HandNext", "N2"]), "next");
    const init = tc.draw(gs.sampledFrom(["Init", "Start"]), "init");
    if (tc.draw(gs.booleans(), "init and next")) {
      const got = conformConfig(comment + consts + "INIT" + sep + init + "\nNEXT" + sep + next + "\n" + tail, "");
      const want = comment + consts + "INIT" + sep + init + "\nNEXT" + sep + "LedgerConformNext\n" + tail;
      if (got?.text !== want || got.next !== next) throw new Error("INIT/NEXT: got " + JSON.stringify(got));
      return;
    }
    const spec = tc.draw(gs.sampledFrom(["Spec", "MySpec"]), "spec");
    const form = tc.draw(gs.sampledFrom(["plain", "split", "fair", "bulleted", "other"]), "form");
    // review F3: a Spec written as a list of conjuncts that starts with Init
    const body = form === "bulleted" ? "\n  /\\ " + init + "\n  /\\ [][" + next + "]_vars" : form === "plain" ? init + " /\\ [][" + next + "]_vars" : form === "split" ? init + "\n    /\\ [][" + next + "]_<<state, x>>" : form === "fair" ? init + " /\\ [][" + next + "]_vars /\\ WF_vars(" + next + ")" : "[][" + next + "]_vars /\\ " + init;
    const module = "---- MODULE M ----\nOther == 1\n" + spec + " == " + body + "\n====\n";
    const got = conformConfig(comment + consts + "SPECIFICATION" + sep + spec + "\n" + tail, module);
    if (form === "other") {
      if (got !== null) throw new Error("a SPECIFICATION of another form: got " + JSON.stringify(got));
      return;
    }
    const want = comment + consts + "INIT " + init + "\nNEXT LedgerConformNext\n" + tail;
    if (got?.text !== want || got.next !== next) throw new Error("SPECIFICATION " + form + ": got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
  }, { testCases: 300 }));

// review F1: conform checks an event's step against the actions of Next that name its operator, so it must find those
// actions: Next's disjuncts, each disjunction of names expanded, down to the actions; null for any other shape.
test("actionsOf lists the named actions under Next, through disjunctions of names, and gives null for other shapes", () => {
  const mod = (next: string) => "---- MODULE M ----\n\\* Next == Fake\nEv_a ==\n    \\/ state = \"x\" /\\ state' = \"y\"\nEv_b == state' = \"z\"\nDone == FALSE\nTableNext == Ev_a \\/ Ev_b \\/ Done\nPay == Ev_a /\\ (* Ev_b *) p' = 1\nHand ==\n  \\/ Pay\n  \\/ Stay\nStay == Done /\\ UNCHANGED p\nAct(x) == x\nVARIABLE q\n" + next + "\n====\n";
  const cases: [string, string[] | null][] = [
    ["Next == TableNext", ["Ev_a", "Ev_b", "Done"]],
    ["Next == Hand \\/ Ev_b", ["Pay", "Stay", "Ev_b"]],
    ["Next ==\n  \\/ Pay\n  \\/ Hand", ["Pay", "Stay"]],
    ["Next == Pay \\/ (Ev_b /\\ q' = 1)", null],
    ["Next == \\E x \\in {1}: Act(x)", null],
    ["Next == Pay \\/ Act", null],
    ["Next == Pay \\/ Missing", null],
  ];
  for (const [next, want] of cases) {
    const got = actionsOf(definitions(mod(next)), "Next");
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(JSON.stringify(next) + ": got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
  }
  // a comment that names an operator is not a reference
  if (/Ev_b/.test(definitions(mod("Next == Pay")).get("Pay")?.body ?? "")) throw new Error("the comment in Pay counts");
});
