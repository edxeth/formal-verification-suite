// conform leaves out the rules that the code run expects to break: withoutInvariants takes those names out of
// the INVARIANT sections of a TLC config and keeps every other byte, also the same names in comments, strings
// and other sections. The expected text is built from the same pieces, without the cut names.
import { test } from "node:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { withoutInvariants } from "../../../skills/implicit-to-explicit/scripts/conform.ts";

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
