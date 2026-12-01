// show and list: small reads of a ledger, so that an agent never loads the whole file.
import type { Findings } from "./validate.ts";

type J = Record<string, any>;
const show = (v: unknown) => JSON.stringify(v);

// The part of the ledger an id names: machine, machine/lead, machine/config, machine/state/<id>, or a question.
export function part(l: J, id: string): { kind: string; value: J } {
  const q = (l.questions ?? []).find((x: J) => x.id === id);
  if (q) return { kind: "question", value: q };
  const p = id.split("/");
  const m = (l.machines ?? []).find((x: J) => x.id === p[0]);
  if (m && p.length === 1) return { kind: "machine", value: m };
  if (m && p.length === 3 && p[1] === "state") {
    const s = (m.states ?? []).find((x: J) => x.id === p[2]);
    if (s) return { kind: "state", value: s };
  }
  if (m && p.length === 2) {
    const run = (m.model?.runs ?? []).find((x: J) => x.config === p[1]);
    if (run) return { kind: "run", value: run };
    const lead = (m.leads ?? []).find((x: J) => x.id === p[1]);
    if (lead) return { kind: "lead", value: lead };
  }
  throw new Error("show: no machine, lead, run, state or question " + show(id) + (m || !p[0] ? "" : " (no machine " + show(p[0]) + ")"));
}

const n = (x: unknown) => (Array.isArray(x) ? x.length : 0);

// compact text of a part: its scalar fields on one line each, and the size of each list
export function partText(kind: string, v: J): string {
  const o = [kind + ":"];
  for (const [k, x] of Object.entries(v)) {
    if (x === null || typeof x !== "object") o.push("  " + k + ": " + (typeof x === "string" ? x.replace(/[\r\n]+/g, " ") : show(x)));
    else if (Array.isArray(x)) o.push("  " + k + ": " + (x.every((y) => typeof y === "string") ? x.join(", ") : x.length + " entries"));
    else o.push("  " + k + ": " + Object.keys(x).join(", "));
  }
  return o.join("\n") + "\n";
}

export type Row = { id: string; treatment: string; states: number; events: number; cells: number; leads: number; runs: number; errors: number; open: number };
export function rows(l: J, f: Findings, onlyOpen: boolean): Row[] {
  const at = (items: { path: string }[], i: number) => items.filter((x) => x.path === "machines[" + i + "]" || x.path.startsWith("machines[" + i + "].")).length;
  return (l.machines ?? [])
    .map((m: J, i: number) => ({ id: m.id, treatment: m.treatment, states: n(m.states), events: n(m.events), cells: n(m.cells), leads: n(m.leads), runs: n(m.model?.runs), errors: at(f.errors, i), open: at(f.open, i) }))
    .filter((r: Row) => !onlyOpen || r.errors + r.open > 0);
}
export const rowText = (r: Row) => r.id + "  " + r.treatment + "  states " + r.states + ", events " + r.events + ", cells " + r.cells + ", leads " + r.leads + ", runs " + r.runs + ", errors " + r.errors + ", open " + r.open;
