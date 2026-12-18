// Pure validation of a ledger (implicit-to-explicit/ledger@1). The rules are numbered as in references/ledger.md.
import { KINDS } from "./kinds.ts";

export type Item = { rule: number; path: string; message: string };
export type Findings = { errors: Item[]; open: Item[] };
export type Context = {
  // the folder of the ledger relative to the repository root, "" at the root
  ledgerDir: string;
  // whether a repo-relative path names an existing file
  exists: (path: string) => boolean;
  // the non-test files under an area at the ledger's commit; null when the area is not there; throws when
  // the commit is not in the repository. Absent: the counts are not checked (tests of the pure core).
  count?: (area: string) => number | null;
};

type J = Record<string, unknown>;

export const SCHEMA = "implicit-to-explicit/ledger@1";
export const BY = ["user action", "request", "worker", "webhook", "timer", "startup", "deploy", "configuration", "crash", "other code"];
export const ENUMS = {
  read: ["in full", "in part", "searched", "not read", "cited lines"],
  coverageBy: ["agent", "helper"],
  treatment: ["modelled", "left as is", "verify skill", "pending"],
  harm: ["high", "medium", "low"],
  stateKind: ["start", "normal", "end", "no meaning", "broken only"],
  outcome: ["moves", "refused", "unspecified", "cannot happen", "not analysed"],
  leadResult: ["finding", "cleared", "question", "fixed"],
  mark: ["read", "read (helper)", "checked", "checked under an assumption", "replayed", "replayed (fault)"],
  attemptOutcome: ["reproduced", "refused by the code", "could not build"],
  ruleKind: ["rule", "type", "deadlock"],
  runKind: ["code", "finding", "reaches", "lead", "broken on purpose", "possible fix"],
  expect: ["holds", "breaks"],
  verdict: ["holds", "breaks", "not checked"],
  verifyResult: ["pass", "fail"],
};
export const KEYS: Record<string, string[]> = {
  top: ["schema", "project", "scope", "commit", "partSource", "partFiles", "partReplays", "updated", "coverage", "machines", "questions"],
  coverage: ["area", "inScope", "files", "read", "by", "note", "machines"],
  machine: ["id", "name", "loss", "treatment", "why", "scores", "carriers", "writers", "states", "events", "cells", "kinds", "leads", "model", "verify", "picture"],
  scores: ["harm", "interleavings", "noMeaning", "modules"],
  carrier: ["what", "at"],
  writer: ["what", "by", "at"],
  state: ["id", "name", "kind", "means", "stored"],
  event: ["id", "name", "by", "creates"],
  cell: ["state", "event", "results"],
  result: ["outcome", "to", "when", "does", "at", "lead"],
  kind: ["kind", "leads", "none"],
  lead: ["id", "kind", "text", "states", "cells", "result", "mark", "assumes", "steps", "missing", "harm", "clearedBy", "replay", "fixedIn", "rule", "question", "attempt", "gap"],
  gap: ["at", "what"],
  attempt: ["outcome", "test", "at", "why", "harmShown"],
  option: ["id", "text"],
  leadCell: ["state", "event"],
  step: ["does", "at"],
  missing: ["does", "at"],
  model: ["spec", "view", "bounds", "leavesOut", "notInMachine", "chartStates", "rules", "runs"],
  chartState: ["label", "state", "note", "lead"],
  rule: ["id", "kind", "says"],
  run: ["config", "kind", "differs", "rules", "checked"],
  runRule: ["rule", "expect"],
  checked: ["engine", "states", "stopped", "verdicts", "path", "chart", "chartNote"],
  verdict: ["rule", "verdict"],
  pathStep: ["step", "label", "state"],
  verify: ["skill", "command", "inSync", "checked", "notCovered"],
  verifyChecked: ["result", "engine", "states", "summary"],
  question: ["id", "leads", "after", "asks", "options", "recommended", "because", "at", "answer"],
};

export const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const LEAD_ID = /^[A-Za-z][A-Za-z0-9-]*$/;
export const QUESTION_ID = /^Q[0-9]+$/;
export const RULE_ID = /^[A-Za-z][A-Za-z0-9]*$/;
// the kinds of references/state-bugs.md about two writers, a stale read, or a failure between two writes
export const OVERLAP_KINDS = ["check, then act", "suspensions", "overlaps", "stored state"];
export const COMMIT = /^[0-9a-f]{7,40}$/;
export const CONFIG = /^[A-Za-z0-9_.-]+\.cfg$/;
const MODEL_SYNTAX = [/\|->/, /<</, /@@/, /\bTRUE\b/, /\bFALSE\b/, /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/, /\b[a-z0-9]+(_[a-z0-9]+)+\b/];

export function modelSyntax(s: string): string | null {
  for (const re of MODEL_SYNTAX) {
    const m = re.exec(s);
    if (m) return m[0];
  }
  return null;
}

export function validPath(p: string): boolean {
  if (p === "" || p.startsWith("/") || p.endsWith("/") || p.includes("\\") || p.includes("\0")) return false;
  return p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

const AT = /^(.+):([0-9]+)(?:-([0-9]+))?$/;
export function parseAt(s: string): { file: string; from: number; to: number } | null {
  const m = AT.exec(s);
  if (!m) return null;
  const from = Number(m[2]);
  const to = m[3] === undefined ? from : Number(m[3]);
  if (from < 1 || to < from || !validPath(m[1])) return null;
  return { file: m[1], from, to };
}

// The area that decides for a file: the longest area that equals it or contains it segment-wise.
export function areaOf<A extends { area: string }>(file: string, areas: A[]): A | null {
  let best: A | null = null;
  for (const a of areas) {
    if (file === a.area || file.startsWith(a.area + "/")) {
      if (!best || a.area.length > best.area.length) best = a;
    }
  }
  return best;
}

export function generatedBase(ledgerDir: string): string {
  return ledgerDir === "" ? "state-machines" : ledgerDir + "/state-machines";
}

const show = (v: unknown) => JSON.stringify(v);
const isObj = (v: unknown): v is J => typeof v === "object" && v !== null && !Array.isArray(v);

export function validate(input: unknown, ctx: Context): Findings {
  const errors: Item[] = [];
  const open: Item[] = [];
  const err = (rule: number, path: string, message: string) => errors.push({ rule, path, message: path + ": " + message });
  const todo = (rule: number, path: string, message: string) => open.push({ rule, path, message: path + ": " + message });

  // Shape helpers. Each returns the value when it has the right type, else records a rule 1 error.
  const obj = (v: unknown, p: string, keys: string[]): J | null => {
    if (!isObj(v)) {
      err(1, p, "expected an object, got " + show(v));
      return null;
    }
    for (const k of Object.keys(v)) if (!keys.includes(k)) err(1, p + "." + k, "unknown key " + show(k));
    return v;
  };
  const has = (o: J, k: string) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;
  const need = (o: J, k: string, p: string, why = "required"): boolean => {
    if (!has(o, k)) {
      err(1, p + "." + k, "missing: " + why);
      return false;
    }
    return true;
  };
  const absent = (o: J, k: string, p: string, why: string, rule = 1) => {
    if (has(o, k)) err(rule, p + "." + k, "must be absent: " + why + ", got " + show(o[k]));
  };
  // a string that is not empty; reader text is also checked for model syntax (rule 6)
  const str = (o: J, k: string, p: string, reader: boolean, required = true): string | null => {
    if (!has(o, k)) {
      if (required) err(1, p + "." + k, "missing: required");
      return null;
    }
    const v = o[k];
    const q = p + "." + k;
    if (typeof v !== "string") return err(1, q, "expected a string, got " + show(v)), null;
    if (v === "") return err(1, q, "empty string"), null;
    if (reader) {
      const t = modelSyntax(v);
      if (t !== null) err(6, q, "model syntax or a code name " + show(t) + " in reader text " + show(v));
    }
    return v;
  };
  const re = (o: J, k: string, p: string, pattern: RegExp, what: string): string | null => {
    const v = str(o, k, p, false);
    if (v !== null && !pattern.test(v)) {
      err(1, p + "." + k, "not a valid " + what + ": " + show(v));
      return null;
    }
    return v;
  };
  const en = (o: J, k: string, p: string, values: string[], required = true): string | null => {
    if (!has(o, k)) {
      if (required) err(1, p + "." + k, "missing: required");
      return null;
    }
    const v = o[k];
    if (typeof v !== "string" || !values.includes(v)) {
      err(1, p + "." + k, "unknown value " + show(v) + "; expected one of " + values.map((x) => show(x)).join(", "));
      return null;
    }
    return v;
  };
  const arr = (o: J, k: string, p: string, required = true): unknown[] | null => {
    if (!has(o, k)) {
      if (required) err(1, p + "." + k, "missing: required");
      return null;
    }
    const v = o[k];
    if (!Array.isArray(v)) return err(1, p + "." + k, "expected a list, got " + show(v)), null;
    return v;
  };
  const int = (o: J, k: string, p: string): number | null => {
    if (!need(o, k, p)) return null;
    const v = o[k];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) return err(1, p + "." + k, "expected a whole number of 0 or more, got " + show(v)), null;
    return v;
  };
  const bool = (o: J, k: string, p: string) => {
    if (need(o, k, p) && typeof o[k] !== "boolean") err(1, p + "." + k, "expected true or false, got " + show(o[k]));
  };
  const path = (o: J, k: string, p: string, mustExist: boolean, required = true): string | null => {
    const v = str(o, k, p, false, required);
    if (v === null) return null;
    if (!validPath(v)) return err(1, p + "." + k, "not a repo-relative POSIX path: " + show(v)), null;
    if (mustExist && !ctx.exists(v)) err(1, p + "." + k, "no such file: " + show(v));
    return v;
  };
  // a list of "path:line" strings; returns the valid entries with their paths
  const ats = (o: J, k: string, p: string, required = true): { at: string; file: string; path: string }[] => {
    const list = arr(o, k, p, required);
    const out: { at: string; file: string; path: string }[] = [];
    if (!list) return out;
    if (required && list.length === 0) err(1, p + "." + k, "empty list");
    list.forEach((v, i) => {
      const q = p + "." + k + "[" + i + "]";
      const a = typeof v === "string" ? parseAt(v) : null;
      if (!a) err(1, q, "not a path:line or path:line-line: " + show(v));
      else out.push({ at: v as string, file: a.file, path: q });
    });
    return out;
  };
  const oneAt = (o: J, k: string, p: string): { at: string; file: string; path: string }[] => {
    if (!need(o, k, p)) return [];
    const v = o[k];
    const a = typeof v === "string" ? parseAt(v) : null;
    if (!a) return err(1, p + "." + k, "not a path:line or path:line-line: " + show(v)), [];
    return [{ at: v as string, file: a.file, path: p + "." + k }];
  };
  const unique = (items: { v: string; p: string }[], what: string, rule = 2) => {
    const seen = new Set<string>();
    for (const { v, p } of items) {
      if (seen.has(v)) err(rule, p, "duplicate " + what + " " + show(v));
      seen.add(v);
    }
  };

  const top = obj(input, "$", KEYS.top);
  if (!top) return { errors, open };
  if (need(top, "schema", "$") && top.schema !== SCHEMA) err(1, "schema", "expected " + show(SCHEMA) + ", got " + show(top.schema));
  str(top, "project", "$", false);
  str(top, "scope", "$", true);
  // the commit is data for git, never an option: a hexadecimal object name
  if (str(top, "commit", "$", false) !== null && !COMMIT.test(top.commit as string)) err(1, "$.commit", "not a commit hash of 7 to 40 hexadecimal digits: " + show(top.commit));
  if (has(top, "partSource")) {
    re(top, "partSource", "$", /^[a-f0-9]{64}$/, "source snapshot");
    const files = arr(top, "partFiles", "$") ?? [];
    files.forEach((v, i) => {
      if (typeof v !== "string" || !validPath(v)) err(1, "partFiles[" + i + "]", "expected a covered file path");
    });
    if (has(top, "partReplays")) re(top, "partReplays", "$", /^[a-f0-9]{64}$/, "replay snapshot");
  } else if (has(top, "partFiles") || has(top, "partReplays")) err(1, "partSource", "only a part keeps source and replay snapshots");
  str(top, "updated", "$", false, false);
  // paths below are written without the leading "$."
  const fix = (items: Item[], from: number) => {
    for (let i = from; i < items.length; i++) {
      items[i].path = items[i].path.replace(/^\$\./, "");
      items[i].message = items[i].message.replace(/^\$\./, "");
    }
  };
  fix(errors, 0);

  const coverage: { area: string; read: string | null; inScope: boolean }[] = [];
  const covList = arr(top, "coverage", "$") ?? [];
  let countable = typeof top.commit === "string" && COMMIT.test(top.commit);
  const machineIdsDeclared = new Set<string>();
  const rawMachines = (Array.isArray(top.machines) ? top.machines : []) as unknown[];
  for (const m of rawMachines) if (isObj(m) && typeof m.id === "string") machineIdsDeclared.add(m.id);
  // rule 14: in-scope areas not read in full; written after the machines' items
  const unread: { p: string; area: unknown; read: string }[] = [];
  covList.forEach((c, i) => {
    const p = "coverage[" + i + "]";
    const o = obj(c, p, KEYS.coverage);
    if (!o) return;
    const area = path(o, "area", p, false);
    bool(o, "inScope", p);
    int(o, "files", p);
    const read = en(o, "read", p, ENUMS.read);
    if (read === "cited lines" && o.inScope !== false) err(1, p + ".read", "\"cited lines\" is only for an area outside the scope (inScope false)");
    en(o, "by", p, ENUMS.coverageBy);
    if (read !== null && read !== "in full") {
      if (!has(o, "note")) err(1, p + ".note", "missing: required when read is " + show(read));
      if (o.inScope === true) unread.push({ p: p + ".read", area: o.area, read });
    }
    str(o, "note", p, true, false);
    const ms = arr(o, "machines", p) ?? [];
    ms.forEach((m, j) => {
      if (typeof m !== "string" || !machineIdsDeclared.has(m)) err(2, p + ".machines[" + j + "]", "no machine " + show(m));
    });
    if (area !== null) coverage.push({ area, read, inScope: o.inScope !== false });
    if (area !== null && ctx.count && countable && typeof o.files === "number") {
      let n: number | null;
      try {
        n = ctx.count(area);
      } catch (e) {
        countable = false;
        err(1, "commit", (e as Error).message);
        return;
      }
      if (n === null) err(1, p + ".area", "no file or folder " + show(area) + " at the ledger's commit");
      else if (n !== o.files) err(1, p + ".files", "the area " + show(area) + " holds " + n + " non-test files at the ledger's commit, not " + o.files + " (ledger areas prints the counts)");
    }
  });
  unique(covList.flatMap((c, i) => (isObj(c) && typeof c.area === "string" ? [{ v: c.area, p: "coverage[" + i + "].area" }] : [])), "area");

  // Leads of every machine, for the questions: machine id -> lead id -> { question, result }
  const leadIndex = new Map<string, Map<string, { question: unknown; result: unknown; path: string }>>();
  const findingQuestions = new Map<string, string>(); // question id -> path of a finding lead that names it

  const machines = arr(top, "machines", "$") ?? [];
  unique(machines.flatMap((m, i) => (isObj(m) && typeof m.id === "string" ? [{ v: m.id, p: "machines[" + i + "].id" }] : [])), "machine id");
  machines.forEach((mv, mi) => {
    const p = "machines[" + mi + "]";
    const m = obj(mv, p, KEYS.machine);
    if (!m) return;
    const mid = re(m, "id", p, ID, "machine id") ?? "?";
    str(m, "name", p, true);
    str(m, "loss", p, true);
    const treatment = en(m, "treatment", p, ENUMS.treatment);
    if (treatment !== null && treatment !== "modelled" && !has(m, "why")) err(1, p + ".why", "missing: required when treatment is " + show(treatment));
    str(m, "why", p, true, false);
    const pending = treatment === "pending";
    // with no known treatment, nothing else about the machine is required: the enum error says enough
    const lax = pending || treatment === null;
    // a machine left as is is traced like a modelled one: its table, its kinds, its areas read in full
    const traced = treatment === "modelled" || treatment === "left as is";
    if (has(m, "scores") || !lax) {
      const s = need(m, "scores", p) ? obj(m.scores, p + ".scores", KEYS.scores) : null;
      if (s) {
        en(s, "harm", p + ".scores", ENUMS.harm);
        int(s, "interleavings", p + ".scores");
        int(s, "noMeaning", p + ".scores");
        int(s, "modules", p + ".scores");
      }
    }
    const cites: { at: string; file: string; path: string }[] = [];
    const list = (k: string) => arr(m, k, p, !lax) ?? [];
    list("carriers").forEach((c, i) => {
      const q = p + ".carriers[" + i + "]";
      const o = obj(c, q, KEYS.carrier);
      if (!o) return;
      str(o, "what", q, true);
      cites.push(...ats(o, "at", q));
    });
    list("writers").forEach((c, i) => {
      const q = p + ".writers[" + i + "]";
      const o = obj(c, q, KEYS.writer);
      if (!o) return;
      str(o, "what", q, true);
      en(o, "by", q, BY);
      cites.push(...ats(o, "at", q));
    });

    // states and events
    const states = new Map<string, J>();
    const stateList = list("states");
    const stateObjs: J[] = [];
    stateList.forEach((s, i) => {
      const q = p + ".states[" + i + "]";
      const o = obj(s, q, KEYS.state);
      if (!o) return;
      const id = re(o, "id", q, ID, "state id");
      str(o, "name", q, true);
      en(o, "kind", q, ENUMS.stateKind);
      str(o, "means", q, true);
      str(o, "stored", q, false);
      if (id !== null && !states.has(id)) states.set(id, o);
      stateObjs.push(o);
    });
    unique(stateList.flatMap((s, i) => (isObj(s) && typeof s.id === "string" ? [{ v: s.id, p: p + ".states[" + i + "].id" }] : [])), "state id");
    unique(stateList.flatMap((s, i) => (isObj(s) && typeof s.name === "string" ? [{ v: s.name, p: p + ".states[" + i + "].name" }] : [])), "state name");
    const events = new Set<string>();
    let creator: string | null = null;
    const eventList = list("events");
    eventList.forEach((e, i) => {
      const q = p + ".events[" + i + "]";
      const o = obj(e, q, KEYS.event);
      if (!o) return;
      const id = re(o, "id", q, ID, "event id");
      str(o, "name", q, true);
      en(o, "by", q, BY);
      bool(o, "creates", q);
      if (o.creates === true) {
        if (creator !== null) err(1, q + ".creates", "at most one event creates the entity; " + show(creator) + " already does");
        else creator = String(o.id);
      }
      if (id !== null) events.add(id);
    });
    unique(eventList.flatMap((s, i) => (isObj(s) && typeof s.id === "string" ? [{ v: s.id, p: p + ".events[" + i + "].id" }] : [])), "event id");
    unique(eventList.flatMap((s, i) => (isObj(s) && typeof s.name === "string" ? [{ v: s.name, p: p + ".events[" + i + "].name" }] : [])), "event name");

    // leads first, so that cells can refer to them
    const leadList = list("leads");
    const leads = new Map<string, J>();
    leadList.forEach((l) => {
      if (isObj(l) && typeof l.id === "string" && !leads.has(l.id)) leads.set(l.id, l);
    });
    unique(leadList.flatMap((s, i) => (isObj(s) && typeof s.id === "string" ? [{ v: s.id, p: p + ".leads[" + i + "].id" }] : [])), "lead id");
    const stateRef = (v: unknown, q: string) => {
      if (typeof v !== "string" || !states.has(v)) err(2, q, "no state " + show(v) + " in machine " + show(mid));
    };
    const eventRef = (v: unknown, q: string) => {
      if (typeof v !== "string" || !events.has(v)) err(2, q, "no event " + show(v) + " in machine " + show(mid));
    };
    const leadRef = (v: unknown, q: string) => {
      if (typeof v !== "string" || !leads.has(v)) err(2, q, "no lead " + show(v) + " in machine " + show(mid));
    };

    const cellList = list("cells");
    const pairs = new Set<string>();
    cellList.forEach((c, i) => {
      const q = p + ".cells[" + i + "]";
      const o = obj(c, q, KEYS.cell);
      if (!o) return;
      if (need(o, "state", q)) stateRef(o.state, q + ".state");
      if (need(o, "event", q)) eventRef(o.event, q + ".event");
      const key = String(o.state) + "\u0000" + String(o.event);
      if (pairs.has(key)) err(2, q, "a second cell for state " + show(o.state) + " and event " + show(o.event));
      pairs.add(key);
      const results = arr(o, "results", q) ?? [];
      if (has(o, "results") && results.length === 0) err(1, q + ".results", "empty list");
      results.forEach((r, j) => {
        const rq = q + ".results[" + j + "]";
        const ro = obj(r, rq, KEYS.result);
        if (!ro) return;
        const outcome = en(ro, "outcome", rq, ENUMS.outcome);
        if (outcome === null) return;
        if (outcome === "moves" || outcome === "unspecified") {
          if (need(ro, "to", rq, "required for " + show(outcome))) stateRef(ro.to, rq + ".to");
          // the code never reaches a 'broken only' state, so no drawn arrow leads to it or from it
          if (states.get(ro.to as string)?.kind === "broken only") err(2, rq + ".to", "a result cannot reach the broken-only state " + show(ro.to));
          if (states.get(o.state as string)?.kind === "broken only") err(2, rq + ".outcome", "a result cannot leave the broken-only state " + show(o.state));
        } else absent(ro, "to", rq, "a " + show(outcome) + " result goes nowhere");
        if (ro.when === "otherwise" && j !== results.length - 1) err(1, rq + ".when", "\"otherwise\" is allowed only on the last result of a cell");
        if (results.length > 1 && !has(ro, "when")) err(1, rq + ".when", "missing: required when a cell has several results");
        str(ro, "when", rq, true, false);
        if (outcome !== "cannot happen" && outcome !== "not analysed" && !has(ro, "does")) err(1, rq + ".does", "missing: required for " + show(outcome));
        str(ro, "does", rq, true, false);
        if (outcome === "moves" || outcome === "refused" || outcome === "unspecified") cites.push(...ats(ro, "at", rq));
        else cites.push(...ats(ro, "at", rq, false));
        if (outcome === "unspecified" && !has(ro, "lead")) err(3, rq + ".lead", "missing: an unspecified result names a lead");
        if (has(ro, "lead")) leadRef(ro.lead, rq + ".lead");
      });
    });
    if (cellList.length > 0) {
      const starts = stateObjs.filter((s) => s.kind === "start").length;
      if (starts !== 1) err(1, p + ".states", "a machine with cells has exactly one start state, found " + starts);
    }

    // model, needed for lead.rule
    let model: J | null = null;
    const ruleIds = new Map<string, string>(); // id -> kind
    if (treatment === "modelled" && (!has(m, "model") || m.model === null)) err(1, p + ".model", "missing: required when treatment is \"modelled\"");
    if (treatment !== null && treatment !== "modelled" && has(m, "model") && m.model !== null) err(1, p + ".model", "must be null or absent: the treatment is " + show(treatment));
    if (treatment !== null && treatment !== "verify skill" && has(m, "verify") && m.verify !== null) err(1, p + ".verify", "must be null or absent: the treatment is " + show(treatment));
    if (has(m, "model") && m.model !== null && (treatment === "modelled" || treatment === null)) {
      model = obj(m.model, p + ".model", KEYS.model);
    }
    if (model) {
      for (const r of (Array.isArray(model.rules) ? model.rules : []) as unknown[])
        if (isObj(r) && typeof r.id === "string" && typeof r.kind === "string" && !ruleIds.has(r.id)) ruleIds.set(r.id, r.kind);
    }

    // leads
    leadList.forEach((l, i) => {
      const q = p + ".leads[" + i + "]";
      const o = obj(l, q, KEYS.lead);
      if (!o) return;
      re(o, "id", q, LEAD_ID, "lead id");
      en(o, "kind", q, [...KINDS]);
      str(o, "text", q, true);
      (arr(o, "states", q, false) ?? []).forEach((s, j) => stateRef(s, q + ".states[" + j + "]"));
      (arr(o, "cells", q, false) ?? []).forEach((c, j) => {
        const cq = q + ".cells[" + j + "]";
        const co = obj(c, cq, KEYS.leadCell);
        if (!co) return;
        if (need(co, "state", cq)) stateRef(co.state, cq + ".state");
        if (need(co, "event", cq)) eventRef(co.event, cq + ".event");
      });
      const result = en(o, "result", q, ENUMS.leadResult, false);
      if (result === null && !has(o, "result")) todo(10, q + ".result", "the lead has no result yet");
      const mark = en(o, "mark", q, ENUMS.mark);
      if (mark === "checked under an assumption" && !has(o, "assumes")) err(4, q + ".assumes", "missing: required for the mark \"checked under an assumption\"");
      str(o, "assumes", q, true, false);
      // a fixed lead keeps the story of the finding it was: it needs what a finding needs
      const found = result === "finding" || result === "fixed";
      if (result === "fixed") {
        if (!has(o, "fixedIn")) err(4, q + ".fixedIn", "missing: required for a fixed lead (the commit of the change that fixed it)");
      } else absent(o, "fixedIn", q, "only a fixed lead names the commit that fixed it", 4);
      if (str(o, "fixedIn", q, false, false) !== null && !COMMIT.test(o.fixedIn as string)) err(1, q + ".fixedIn", "not a commit hash of 7 to 40 lowercase hexadecimal digits: " + show(o.fixedIn));
      if (found) {
        if (mark !== null && mark !== "replayed" && mark !== "replayed (fault)") err(4, q + ".mark", "a finding needs the mark \"replayed\" or \"replayed (fault)\", got " + show(mark));
        if (!has(o, "steps")) err(4, q + ".steps", "missing: required for a finding");
        if (!has(o, "missing")) err(4, q + ".missing", "missing: required for a finding");
        if (!has(o, "harm")) err(4, q + ".harm", "missing: required for a finding");
      }
      const steps = arr(o, "steps", q, false);
      if (steps && steps.length === 0) err(1, q + ".steps", "empty list");
      (steps ?? []).forEach((s, j) => {
        const sq = q + ".steps[" + j + "]";
        const so = obj(s, sq, KEYS.step);
        if (!so) return;
        str(so, "does", sq, true);
        cites.push(...oneAt(so, "at", sq));
      });
      if (has(o, "missing")) {
        const mo = obj(o.missing, q + ".missing", KEYS.missing);
        if (mo) {
          str(mo, "does", q + ".missing", true);
          cites.push(...oneAt(mo, "at", q + ".missing"));
        }
      }
      str(o, "harm", q, true, false);
      if (result === "cleared" && mark !== "checked" && !has(o, "clearedBy")) err(4, q + ".clearedBy", "missing: required for a cleared lead unless the mark is \"checked\"");
      cites.push(...ats(o, "clearedBy", q, false));
      if ((mark === "replayed" || mark === "replayed (fault)") && !has(o, "replay")) err(4, q + ".replay", "missing: required for the mark " + show(mark));
      path(o, "replay", q, true, false);
      if (has(o, "rule")) {
        if (re(o, "rule", q, RULE_ID, "rule id") !== null && model && !ruleIds.has(o.rule as string)) err(2, q + ".rule", "no rule " + show(o.rule) + " in the model of " + show(mid));
      }
      if (result === "question" && !has(o, "question")) err(4, q + ".question", "missing: required for a question");
      // a lead about two actors overlapping, a stale read or a failure between writes names the gap they need
      const overlap = typeof o.kind === "string" && OVERLAP_KINDS.includes(o.kind.toLowerCase());
      if (overlap && result !== "cleared" && !has(o, "gap")) err(4, q + ".gap", "missing: a lead of the kind " + show(o.kind) + " names the pause where the second actor or the failure gets in");
      if (has(o, "gap")) {
        const go = obj(o.gap, q + ".gap", KEYS.gap);
        if (go) {
          cites.push(...oneAt(go, "at", q + ".gap"));
          str(go, "what", q + ".gap", true);
        }
      }
      // a replay attempt: required (as open work) for a checked lead or a question lead of a high-harm machine
      const highHarm = isObj(m.scores) && m.scores.harm === "high";
      if (has(o, "attempt")) {
        const aq = q + ".attempt";
        const a = obj(o.attempt, aq, KEYS.attempt);
        if (a) {
          const outcome = en(a, "outcome", aq, ENUMS.attemptOutcome);
          path(a, "test", aq, true, outcome !== "could not build");
          if (outcome === "refused by the code") {
            if (!has(a, "at")) err(4, aq + ".at", "missing: required when the code refused the attempt");
            const at = has(a, "at") ? oneAt(a, "at", aq) : [];
            cites.push(...at);
            const cb = Array.isArray(o.clearedBy) ? o.clearedBy : [];
            if (at.length && !cb.includes(at[0].at)) err(4, q + ".clearedBy", "a lead refused by the code lists the attempt's line " + show(at[0].at) + " in clearedBy");
            if (result !== "cleared") err(4, q + ".result", "a lead whose attempt was refused by the code is \"cleared\", got " + show(o.result));
          } else if (outcome !== null) absent(a, "at", aq, "only an attempt refused by the code names the line that refused it", 4);
          if (outcome === "could not build") {
            if (!has(a, "why")) err(4, aq + ".why", "missing: required when the attempt could not build");
            if (result !== "question") err(4, q + ".result", "a lead whose attempt could not build stays a \"question\", got " + show(o.result));
          } else if (outcome !== null) absent(a, "why", aq, "only an attempt that could not build says why", 4);
          str(a, "why", aq, true, false);
          if (outcome === "reproduced" && (!found || (mark !== "replayed" && mark !== "replayed (fault)")))
            err(4, q + ".mark", "a reproduced attempt makes the lead a finding with the mark \"replayed\" or \"replayed (fault)\", got " + show(o.result) + " and " + show(o.mark));
          bool(a, "harmShown", aq);
          if (highHarm && result === "finding" && a.harmShown === false) todo(12, aq + ".harmShown", "the test of a finding of a high-harm machine does not assert on the loss yet");
        }
      } else if (highHarm && found) err(4, q + ".attempt", "missing: a finding of a high-harm machine needs a replay attempt");
      else if (highHarm && (mark === "checked" || mark === "checked under an assumption"))
        todo(12, q + ".attempt", "a checked lead of a high-harm machine has no replay attempt");
      else if (highHarm && result === "question") todo(12, q + ".attempt", "a question lead of a high-harm machine has no replay attempt");
      if (has(o, "question")) {
        const qid = re(o, "question", q, QUESTION_ID, "question id");
        if (qid !== null && found && !findingQuestions.has(qid)) findingQuestions.set(qid, q);
      }
      if (typeof o.id === "string") {
        if (!leadIndex.has(mid)) leadIndex.set(mid, new Map());
        const ix = leadIndex.get(mid) as Map<string, { question: unknown; result: unknown; path: string }>;
        if (!ix.has(o.id)) ix.set(o.id, { question: o.question, result: o.result, path: q });
      }
    });

    // rule 3: each 'broken only' state is the state of a chart label
    stateList.forEach((s, i) => {
      if (!isObj(s) || s.kind !== "broken only") return;
      const cs = isObj(m.model) && Array.isArray(m.model.chartStates) ? m.model.chartStates : [];
      if (!cs.some((c) => isObj(c) && c.state === s.id)) err(3, p + ".states[" + i + "]", "the broken-only state " + show(s.id) + " is the state of no chart label");
    });
    // rule 3: each 'no meaning' state is named by a lead
    stateList.forEach((s, i) => {
      if (!isObj(s) || s.kind !== "no meaning") return;
      const named = leadList.some((l) => isObj(l) && Array.isArray(l.states) && l.states.includes(s.id));
      if (!named) err(3, p + ".states[" + i + "]", "the no-meaning state " + show(s.id) + " is in the states of no lead");
    });

    // kinds
    const kindList = arr(m, "kinds", p, !lax) ?? [];
    const kindsSeen = new Set<string>();
    kindList.forEach((k, i) => {
      const q = p + ".kinds[" + i + "]";
      const o = obj(k, q, KEYS.kind);
      if (!o) return;
      const kind = en(o, "kind", q, [...KINDS]);
      if (kind !== null) {
        if (kindsSeen.has(kind)) err(2, q + ".kind", "duplicate kind " + show(kind));
        kindsSeen.add(kind);
      }
      const ls = arr(o, "leads", q) ?? [];
      ls.forEach((l, j) => leadRef(l, q + ".leads[" + j + "]"));
      if (has(o, "leads") && ls.length === 0 && !has(o, "none")) err(1, q + ".none", "missing: required when leads is []");
      str(o, "none", q, true, false);
    });
    if (traced) for (const k of KINDS) if (!kindsSeen.has(k)) todo(12, p + ".kinds", "no entry for the kind " + show(k));

    // model body
    if (model) {
      const q = p + ".model";
      const spec = path(model, "spec", q, true);
      path(model, "view", q, true);
      str(model, "bounds", q, true);
      str(model, "leavesOut", q, true);
      // the model's variables that an explicit machine does not hold; conform leaves them out of the comparison
      const notIn = arr(model, "notInMachine", q, false) ?? [];
      notIn.forEach((v, i) => {
        if (typeof v !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(v) || v === "state") err(1, q + ".notInMachine[" + i + "]", "expected a variable of the model other than state, got " + show(v));
      });
      unique(notIn.flatMap((v, i) => (typeof v === "string" ? [{ v, p: q + ".notInMachine[" + i + "]" }] : [])), "variable");
      const labels = new Map<string, string | null>();
      const csList = arr(model, "chartStates", q) ?? [];
      csList.forEach((c, i) => {
        const cq = q + ".chartStates[" + i + "]";
        const o = obj(c, cq, KEYS.chartState);
        if (!o) return;
        const label = str(o, "label", cq, true);
        // /statechart prints each path step on one line of report.md, so a label is one line
        if (label !== null && /[\r\n\u2028\u2029]/.test(label)) err(1, cq + ".label", "a chart label is one line: " + show(label));
        if (need(o, "state", cq)) {
          if (o.state === null) {
            if (!has(o, "note")) err(1, cq + ".note", "missing: required when the label maps to no state");
          } else {
            stateRef(o.state, cq + ".state");
            absent(o, "note", cq, "only a label that maps to no state has a note");
          }
        }
        str(o, "note", cq, true, false);
        if (has(o, "lead")) leadRef(o.lead, cq + ".lead");
        if (label !== null) {
          if (labels.has(label)) err(2, cq + ".label", "duplicate chart label " + show(label));
          else labels.set(label, o.state === null ? null : String(o.state));
        }
      });
      const rules = arr(model, "rules", q) ?? [];
      rules.forEach((r, i) => {
        const rq = q + ".rules[" + i + "]";
        const o = obj(r, rq, KEYS.rule);
        if (!o) return;
        re(o, "id", rq, RULE_ID, "rule id");
        en(o, "kind", rq, ENUMS.ruleKind);
        str(o, "says", rq, true);
      });
      unique(rules.flatMap((r, i) => (isObj(r) && typeof r.id === "string" ? [{ v: r.id, p: q + ".rules[" + i + "].id" }] : [])), "rule id");
      const runs = arr(model, "runs", q) ?? [];
      unique(runs.flatMap((r, i) => (isObj(r) && typeof r.config === "string" ? [{ v: r.config, p: q + ".runs[" + i + "].config" }] : [])), "config");
      const codeRuns = new Map<string, string>(); // rule -> expect on a code run
      const brokenOnPurpose = new Set<string>();
      const reachesRules = new Set<string>();
      let hasReaches = false;
      runs.forEach((r, i) => {
        const rq = q + ".runs[" + i + "]";
        const o = obj(r, rq, KEYS.run);
        if (!o) return;
        const config = re(o, "config", rq, CONFIG, "config file name");
        const kind = en(o, "kind", rq, ENUMS.runKind);
        if (kind === "code" || kind === "finding") absent(o, "differs", rq, "a " + show(kind) + " run changes nothing", 5);
        else if (kind !== null && !has(o, "differs")) err(5, rq + ".differs", "missing: required for a " + show(kind) + " run");
        str(o, "differs", rq, true, false);
        const rr = arr(o, "rules", rq) ?? [];
        if (has(o, "rules") && rr.length === 0) err(1, rq + ".rules", "empty list");
        const expect = new Map<string, string>();
        let breaking: string | null = null;
        rr.forEach((x, j) => {
          const xq = rq + ".rules[" + j + "]";
          const xo = obj(x, xq, KEYS.runRule);
          if (!xo) return;
          const id = str(xo, "rule", xq, false);
          const ex = en(xo, "expect", xq, ENUMS.expect);
          if (id === null) return;
          if (!ruleIds.has(id)) err(2, xq + ".rule", "no rule " + show(id) + " in the model of " + show(mid));
          if (expect.has(id)) err(2, xq + ".rule", "rule " + show(id) + " listed twice");
          if (ex !== null) expect.set(id, ex);
          if (ex === "breaks") {
            if (breaking !== null) err(1, xq + ".expect", "at most one rule of a run may expect \"breaks\"; " + show(breaking) + " already does");
            else breaking = id;
          }
          if (kind === "code" && ex !== null) codeRuns.set(id, ex);
          if (kind === "broken on purpose" && ex === "breaks") brokenOnPurpose.add(id);
          if (kind === "reaches") reachesRules.add(id);
        });
        if (kind === "reaches") {
          hasReaches = true;
          if (breaking === null) err(5, rq + ".rules", "a reaches run expects one rule to break: its path shows the outcome");
        }
        if (kind === "finding") {
          if (breaking === null) err(5, rq + ".rules", "a finding run expects one rule to break");
          else {
            const replayed = leadList.filter((l): l is J => isObj(l) && l.rule === breaking && (l.mark === "replayed" || l.mark === "replayed (fault)"));
            // a fixed lead's rule holds on the code now: it carries no finding run
            if (replayed.length === 0) err(5, rq, "no lead of " + show(mid) + " with rule " + show(breaking) + " is marked \"replayed\" or \"replayed (fault)\"");
            else if (replayed.every((l) => l.result === "fixed"))
              err(5, rq, "every lead of " + show(mid) + " with rule " + show(breaking) + " marked \"replayed\" or \"replayed (fault)\" is fixed: make this a \"code\" run that expects " + show(breaking) + " to hold");
          }
        }
        if (!has(o, "checked")) {
          todo(13, rq + ".checked", "the run " + show(config) + " has not been checked");
          return;
        }
        const co = obj(o.checked, rq + ".checked", KEYS.checked);
        if (!co) return;
        const cq = rq + ".checked";
        str(co, "engine", cq, false);
        int(co, "states", cq);
        if (has(co, "stopped")) {
          if (co.stopped !== true) err(1, cq + ".stopped", "expected true or absent, got " + show(co.stopped));
          else err(7, cq + ".stopped", "the checker stopped before it finished: machine " + show(mid) + ", config " + show(config));
        }
        const verdicts = arr(co, "verdicts", cq) ?? [];
        const seen = new Set<string>();
        let mismatch = false;
        verdicts.forEach((v, j) => {
          const vq = cq + ".verdicts[" + j + "]";
          const vo = obj(v, vq, KEYS.verdict);
          if (!vo) return;
          const id = str(vo, "rule", vq, false);
          const verdict = en(vo, "verdict", vq, ENUMS.verdict);
          if (id === null || verdict === null) return;
          if (seen.has(id)) return err(7, vq + ".rule", "a second verdict for rule " + show(id) + ": machine " + show(mid) + ", config " + show(config));
          seen.add(id);
          const where = "machine " + show(mid) + ", config " + show(config) + ", rule " + show(id);
          if (!expect.has(id)) err(7, vq + ".rule", "a verdict for a rule the run does not list: " + where);
          else if (verdict === "not checked") err(7, vq + ".verdict", "the checker did not check it: " + where);
          else if (verdict !== expect.get(id)) {
            mismatch = true;
            err(7, vq + ".verdict", "verdict " + show(verdict) + " differs from expect " + show(expect.get(id)) + ": " + where);
          }
        });
        for (const id of expect.keys()) if (!seen.has(id)) err(7, cq + ".verdicts", "no verdict for rule " + show(id) + " in machine " + show(mid) + ", config " + show(config));
        const pathList = arr(co, "path", cq, false) ?? [];
        pathList.forEach((s, j) => {
          const sq = cq + ".path[" + j + "]";
          const so = obj(s, sq, KEYS.pathStep);
          if (!so) return;
          if (!has(so, "step")) err(1, sq + ".step", "missing: required (null on the first step)");
          else if (so.step !== null) str(so, "step", sq, true);
          const label = str(so, "label", sq, true);
          if (label !== null && !labels.has(label)) err(7, sq + ".label", "the label " + show(label) + " is not in chartStates of " + show(mid) + " (config " + show(config) + ")");
          if (need(so, "state", sq) && label !== null && labels.has(label) && so.state !== labels.get(label))
            err(7, sq + ".state", "the label " + show(label) + " maps to " + show(labels.get(label)) + " in chartStates, not " + show(so.state));
        });
        const breaksSome = verdicts.some((v) => isObj(v) && v.verdict === "breaks");
        // a verdict that differs from its expect is the error to fix; the path follows from it
        if (mismatch) {
          // nothing more to report about the path
        } else if (breaksSome && Array.isArray(co.path) && co.path.length === 0) err(7, cq + ".path", "a rule breaks and the path is empty: machine " + show(mid) + ", config " + show(config));
        else if (breaksSome && !has(co, "path")) err(1, cq + ".path", "missing: required when a rule breaks");
        else if (!breaksSome && has(co, "path")) err(1, cq + ".path", "must be absent: no rule breaks");
        if (!has(co, "chart")) err(1, cq + ".chart", "missing: required (a path or null)");
        else if (co.chart === null) {
          if (!has(co, "chartNote")) err(1, cq + ".chartNote", "missing: required when chart is null");
        } else path(co, "chart", cq, false);
        str(co, "chartNote", cq, true, false);
      });
      // rule 5: the rule of a fixed lead holds on the code
      leadList.forEach((l, i) => {
        if (isObj(l) && l.result === "fixed" && typeof l.rule === "string" && ruleIds.has(l.rule) && codeRuns.get(l.rule) !== "holds")
          err(5, p + ".leads[" + i + "].rule", "the lead " + show(l.id) + " is fixed: a \"code\" run lists its rule " + show(l.rule) + " with expect \"holds\"");
      });
      // rule 11
      rules.forEach((r, i) => {
        if (!isObj(r) || typeof r.id !== "string") return;
        const rq = q + ".rules[" + i + "]";
        const code = codeRuns.get(r.id);
        const brokenNeeded = code === "holds" && !brokenOnPurpose.has(r.id);
        if (r.kind === "rule") {
          // a rule that only 'reaches' runs list says a wanted outcome never happens; it is not a rule about the code
          if (code === undefined && !reachesRules.has(r.id)) todo(11, rq, "the rule " + show(r.id) + " has no run on the code");
          else if (brokenNeeded) todo(11, rq, "the rule " + show(r.id) + " holds on the code and has no \"broken on purpose\" run that expects it to break");
        } else if (r.kind === "deadlock" && brokenNeeded) todo(11, rq, "the deadlock rule " + show(r.id) + " holds on the code and has no \"broken on purpose\" run that expects it to break");
      });
      if (treatment === "modelled" && !hasReaches) todo(11, q + ".runs", "no \"reaches\" run shows that the model reaches a wanted outcome");
      void spec;
    }

    // verify
    if (treatment === "verify skill" && (!has(m, "verify") || m.verify === null)) err(1, p + ".verify", "missing: required when treatment is \"verify skill\"");
    if (has(m, "verify") && m.verify !== null) {
      const q = p + ".verify";
      const v = obj(m.verify, q, KEYS.verify);
      if (v) {
        path(v, "skill", q, true);
        str(v, "command", q, false);
        str(v, "inSync", q, true);
        const c = need(v, "checked", q) ? obj(v.checked, q + ".checked", KEYS.verifyChecked) : null;
        if (c) {
          if (en(c, "result", q + ".checked", ENUMS.verifyResult) === "fail") todo(13, q + ".checked.result", "the project's own check of " + show(mid) + " fails");
          str(c, "engine", q + ".checked", false);
          int(c, "states", q + ".checked");
          str(c, "summary", q + ".checked", true);
        }
        str(v, "notCovered", q, true);
      }
    }
    path(m, "picture", p, false, false);

    // rule 8, and rule 14 once for each in-scope area not read in full that the machine cites
    const reported = new Set<string>();
    for (const c of cites) {
      const a = areaOf(c.file, coverage);
      if (!a) err(8, c.path, "the file " + show(c.file) + " lies in no coverage area");
      else if (traced && a.inScope && a.read !== null && a.read !== "in full" && !reported.has(a.area)) {
        reported.add(a.area);
        todo(14, c.path, "cites " + show(c.at) + " in the area " + show(a.area) + ", which was read " + show(a.read));
      }
    }

    // rule 9
    if (treatment === "left as is" && cellList.length === 0 && (states.size === 0 || events.size === 0))
      todo(9, p + ".cells", "the machine " + show(mid) + " is left as is and has no table: no cells, and no states or no events");
    if (cellList.length > 0 || traced) {
      for (const [s, so] of states)
        if (so.kind !== "broken only") for (const e of events) if (!pairs.has(s + "\u0000" + e)) todo(9, p + ".cells", "no cell for state " + show(s) + " and event " + show(e));
      cellList.forEach((c, i) => {
        if (!isObj(c) || !Array.isArray(c.results)) return;
        c.results.forEach((r, j) => {
          if (isObj(r) && r.outcome === "not analysed") todo(9, p + ".cells[" + i + "].results[" + j + "]", "not analysed yet");
        });
      });
    }
    if (pending) todo(10, p + ".treatment", "the machine " + show(mid) + " is pending");
    // rule 10: "left as is" holds only for two phases, no point where other code runs between a read and a
    // write, and no lead that is a finding or a question; one item for each reason
    if (treatment === "left as is") {
      const reasons: string[] = [];
      const inter = isObj(m.scores) ? m.scores.interleavings : undefined;
      if (typeof inter === "number" && inter > 0) reasons.push("its interleavings score is " + inter + ", above 0");
      if (states.size > 2) reasons.push("it has " + states.size + " states, more than two");
      const open = leadList.filter((l): l is J => isObj(l) && (l.result === "finding" || l.result === "question"));
      if (open.length) reasons.push("its " + (open.length === 1 ? "lead " : "leads ") + open.map((l) => show(l.id) + " is a " + l.result).join(", ") + (open.length === 1 ? ", not cleared or fixed" : ", none cleared or fixed"));
      for (const r of reasons) todo(10, p + ".treatment", "the machine " + show(mid) + " is left as is, but " + r + ": give it the treatment \"modelled\"");
    }
  });

  // an empty ledger is the start of a run, not its end
  for (const u of unread) todo(14, u.p, "the sweep is not done in the area " + show(u.area) + ", which is in the scope and was read " + show(u.read) + ": read the area in full, or take it out of the scope and say so in the scope text");
  if (machines.length === 0 && covList.length === 0) todo(14, "machines", "the ledger has no machine and no coverage area yet");

  // questions
  const qList = arr(top, "questions", "$") ?? [];
  const questionLeads = new Map<string, Set<string>>();
  unique(qList.flatMap((x, i) => (isObj(x) && typeof x.id === "string" ? [{ v: x.id, p: "questions[" + i + "].id" }] : [])), "question id");
  qList.forEach((x, i) => {
    const q = "questions[" + i + "]";
    const o = obj(x, q, KEYS.question);
    if (!o) return;
    const id = re(o, "id", q, QUESTION_ID, "question id");
    const ls = arr(o, "leads", q) ?? [];
    const set = new Set<string>();
    ls.forEach((l, j) => {
      const lq = q + ".leads[" + j + "]";
      const parts = typeof l === "string" ? l.split("/") : [];
      const lead = parts.length === 2 ? leadIndex.get(parts[0])?.get(parts[1]) : undefined;
      if (!lead) return err(2, lq, "no lead " + show(l) + "; write machine-id/lead-id");
      set.add(l as string);
      if (id !== null && lead.question !== id) err(2, lq, "the lead " + show(l) + " does not name the question " + show(id));
    });
    str(o, "asks", q, true);
    const opts = arr(o, "options", q, false) ?? [];
    opts.forEach((x, j) => {
      const oq = q + ".options[" + j + "]";
      const oo = obj(x, oq, KEYS.option);
      if (!oo) return;
      re(oo, "id", oq, ID, "option id");
      str(oo, "text", oq, true);
    });
    unique(opts.flatMap((x, j) => (isObj(x) && typeof x.id === "string" ? [{ v: x.id, p: q + ".options[" + j + "].id" }] : [])), "option id");
    str(o, "recommended", q, true);
    // with options, the recommendation is one of them, named by its id; readers get that option's words
    const optionIds = opts.flatMap((x: unknown) => (isObj(x) && typeof x.id === "string" ? [x.id] : []));
    if (optionIds.length && typeof o.recommended === "string" && o.recommended !== "" && !optionIds.includes(o.recommended))
      err(2, q + ".recommended", "no option " + JSON.stringify(o.recommended) + " in this question; with options, recommended is the id of one of them: " + optionIds.join(", "));
    str(o, "because", q, true);
    ats(o, "at", q, false);
    if (!has(o, "answer")) err(1, q + ".answer", "missing: required (null until the owner answers)");
    else if (has(top, "partSource") && o.answer !== null) err(1, q + ".answer", "a part cannot record an answer to " + id + "; leave it null for the main ledger");
    // the owner's answer is the owner's text: rule 6 does not apply to it
    else if (o.answer !== null) str(o, "answer", q, false);
    if (id !== null) {
      if (!questionLeads.has(id)) questionLeads.set(id, set);
      if (o.answer === null && findingQuestions.has(id)) todo(10, q + ".answer", "a finding names the question " + show(id) + " and it has no answer");
    }
  });
  // after: the questions answered first; each resolves, and the order has no cycle
  const qids = new Set(qList.flatMap((x) => (isObj(x) && typeof x.id === "string" ? [x.id] : [])));
  const afterOf = new Map<string, string[]>();
  qList.forEach((x, i) => {
    if (!isObj(x)) return;
    const af = arr(x, "after", "questions[" + i + "]", false) ?? [];
    af.forEach((a, j) => {
      if (typeof a !== "string" || !qids.has(a)) err(2, "questions[" + i + "].after[" + j + "]", "no question " + show(a));
    });
    if (typeof x.id === "string") afterOf.set(x.id, af.filter((a): a is string => typeof a === "string" && qids.has(a)));
  });
  const state = new Map<string, number>(); // 1 visiting, 2 done
  const visit = (id: string, trail: string[]): string[] | null => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return [...trail.slice(trail.indexOf(id)), id];
    state.set(id, 1);
    for (const a of afterOf.get(id) ?? []) {
      const c = visit(a, [...trail, id]);
      if (c) return c;
    }
    state.set(id, 2);
    return null;
  };
  for (const id of afterOf.keys()) {
    const c = visit(id, []);
    if (c) {
      err(2, "questions[" + qList.findIndex((x) => isObj(x) && x.id === c[0]) + "].after", "the questions wait on each other in a cycle: " + c.join(" after "));
      break;
    }
  }
  for (const [mid, ix] of leadIndex)
    for (const [lid, l] of ix) {
      if (typeof l.question !== "string" || !QUESTION_ID.test(l.question)) continue;
      const set = questionLeads.get(l.question);
      if (!set) err(2, l.path + ".question", "no question " + show(l.question));
      else if (!set.has(mid + "/" + lid)) err(2, l.path + ".question", "the question " + show(l.question) + " does not list the lead " + show(mid + "/" + lid));
    }
  fix(errors, 0);
  fix(open, 0);
  return { errors, open };
}
