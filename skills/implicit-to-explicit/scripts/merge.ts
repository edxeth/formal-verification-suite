// Work with helpers: hand pending machines to a helper as a part ledger, and put parts back into the
// main ledger, all or nothing. Pure: ledgers in, a ledger or a list of clashes out, no file system.
type J = Record<string, any>;

// deep equality of two JSON values; the order of an object's keys does not count
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameJson(x, (b as unknown[])[i]));
  const ka = Object.keys(a as J);
  const kb = Object.keys(b as J);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b as J, k) && sameJson((a as J)[k], (b as J)[k]));
}

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// A question may span machines. Its answer and the links to other machines stay in the main ledger.
function questionForPart(question: J, ids: Set<string>): J {
  return { ...copy(question), leads: question.leads.filter((ref: string) => ids.has(ref.split("/")[0])), answer: null };
}

function partQuestions(questions: J[], ids: Set<string>): J[] {
  const local = questions.map((question) => questionForPart(question, ids));
  const byId = new Map(local.map((question) => [question.id, question]));
  const needed = new Set(local.filter((question) => question.leads.length).map((question) => question.id));
  // Set iteration visits added prerequisites too, without recursing down long chains.
  for (const id of needed) for (const prior of byId.get(id)?.after ?? []) needed.add(prior);
  return local.filter((question) => needed.has(question.id));
}

/** Hand out pending machines with their linked questions, never the owner's answers. */
export function partOf(main: J, ids: string[], partSource: string, partFiles: string[]): { ledger: J } | { errors: string[] } {
  const want = new Set(ids);
  const errors: string[] = [];
  if (want.size === 0) errors.push("init --from: give at least one --machine ID");
  for (const id of want) {
    const m = (main.machines ?? []).find((x: J) => x.id === id);
    if (!m) errors.push("init --from: no machine " + JSON.stringify(id) + " in the main ledger");
    else if (m.treatment !== "pending") errors.push("init --from: machine " + JSON.stringify(id) + " is " + JSON.stringify(m.treatment) + "; only pending machines are handed out");
  }
  if (errors.length) return { errors };
  const ledger: J = {
    schema: main.schema,
    project: main.project,
    scope: main.scope,
    commit: main.commit,
    partSource,
    partFiles,
    ...("updated" in main ? { updated: main.updated } : {}),
    coverage: main.coverage.map((c: J) => ({ ...copy(c), machines: c.machines.filter((id: string) => want.has(id)) })),
    machines: main.machines.filter((m: J) => want.has(m.id)).map(copy),
    questions: partQuestions(main.questions, want),
  };
  return { ledger };
}

export type Part = { name: string; ledger: J };
export type Merged = { ledger: J; lines: string[]; changed: boolean };

const FULL = "in full";
const q = JSON.stringify;

// Puts the parts back into main. Every clash is listed; with a clash no ledger comes out.
export function mergeLedgers(mainName: string, main: J, parts: Part[]): Merged | { clashes: string[] } {
  const clashes: string[] = [];
  const paths = (ledger: J) => ledger.coverage.map((area: J) => area.area).sort();
  const coveragePaths = paths(main);
  if (Object.hasOwn(main, "partSource")) clashes.push("merge: " + mainName + " is a part, not the main ledger");
  for (const p of parts) {
    if (!Object.hasOwn(p.ledger, "partSource")) clashes.push("merge: " + p.name + " has no source snapshot; use init PART --from FILE for a fresh handoff");
    if (!sameJson(paths(p.ledger), coveragePaths))
      clashes.push("merge: coverage paths changed since " + p.name + " was assigned; start a fresh handoff and retrace the affected machines");
    for (const f of ["schema", "commit"])
      if (p.ledger[f] !== main[f]) clashes.push("merge: " + f + " " + q(p.ledger[f]) + " of " + p.name + " differs from " + q(main[f]) + " of " + mainName);
  }

  // machines: the first part that holds an id gives it; another part with other content is a clash
  const fromPart = new Map<string, { m: J; name: string }>();
  for (const p of parts)
    for (const m of p.ledger.machines) {
      const seen = fromPart.get(m.id);
      if (seen && !sameJson(seen.m, m)) clashes.push("merge: machine " + q(m.id) + " differs between " + seen.name + " and " + p.name);
      if (!seen) fromPart.set(m.id, { m, name: p.name });
    }
  for (const [id, { m, name }] of fromPart) {
    const mine = main.machines.find((x: J) => x.id === id);
    if (mine && mine.treatment !== "pending" && !sameJson(mine, m)) clashes.push("merge: machine " + q(id) + " is " + q(mine.treatment) + " in " + mainName + " and differs in " + name);
  }

  // questions: one id, one content, across every file
  const qs = new Map<string, { x: J; name: string }>();
  for (const x of main.questions) qs.set(x.id, { x, name: mainName });
  const newQuestions: J[] = [];
  for (const p of parts) {
    const ids = new Set<string>(p.ledger.machines.map((m: J) => m.id));
    for (const x of p.ledger.questions) {
      if (x.answer !== null) clashes.push("merge: " + p.name + " contains an answer to " + x.id + "; only the main ledger records owner decisions");
      const seen = qs.get(x.id);
      const expected = seen?.name === mainName ? questionForPart(seen.x, ids) : seen?.x;
      if (seen && !sameJson(expected, x)) clashes.push("merge: question " + q(x.id) + " differs between " + seen.name + " and " + p.name);
      if (!seen) {
        qs.set(x.id, { x, name: p.name });
        newQuestions.push(x);
      }
    }
  }

  // coverage: every pair of files that hold one area must agree, unless one side is read in full
  const holders = new Map<string, { c: J; name: string }[]>();
  for (const [name, l] of [[mainName, main], ...parts.map((p) => [p.name, p.ledger] as const)] as [string, J][])
    for (const c of l.coverage) holders.set(c.area, [...(holders.get(c.area) ?? []), { c, name }]);
  const areaOut = new Map<string, J>();
  for (const [area, hs] of holders) {
    for (let i = 0; i < hs.length; i++)
      for (let j = i + 1; j < hs.length; j++) {
        const a = hs[i];
        const b = hs[j];
        for (const f of ["inScope", "files"])
          if (!sameJson(a.c[f], b.c[f])) clashes.push("merge: area " + q(area) + ": " + f + " differs between " + a.name + " and " + b.name);
        if (a.c.read !== FULL && b.c.read !== FULL)
          for (const f of ["read", "by", "note"])
            if (!sameJson(a.c[f], b.c[f])) clashes.push("merge: area " + q(area) + ": " + f + " differs between " + a.name + " and " + b.name + ", and neither is read in full");
      }
    const base = hs.find((h) => h.c.read === FULL) ?? hs[0];
    const out: J = copy(hs[0].c);
    for (const f of ["read", "by", "note"]) delete out[f];
    out.read = base.c.read;
    out.by = base.c.by;
    if ("note" in base.c) out.note = base.c.note;
    const ids: string[] = [];
    for (const h of hs) for (const id of h.c.machines) if (!ids.includes(id)) ids.push(id);
    // keep the key order of the first holder
    const ordered: J = {};
    for (const k of Object.keys(hs[0].c)) if (k in out) ordered[k] = k === "machines" ? ids : out[k];
    for (const k of Object.keys(out)) if (!(k in ordered)) ordered[k] = out[k];
    areaOut.set(area, ordered);
  }
  if (clashes.length) return { clashes };

  const ledger: J = copy(main);
  const newMachines: { id: string; name: string }[] = [];
  ledger.machines = main.machines.map((m: J) => (m.treatment === "pending" && fromPart.has(m.id) ? copy(fromPart.get(m.id)!.m) : copy(m)));
  for (const [id, { m, name }] of fromPart)
    if (!main.machines.some((x: J) => x.id === id)) {
      ledger.machines.push(copy(m));
      newMachines.push({ id, name });
    }
  ledger.questions = [...copy(main.questions), ...copy(newQuestions)];
  ledger.coverage = [...areaOut.values()];

  const lines: string[] = [];
  for (const p of parts) {
    const ids = p.ledger.machines.map((m: J) => m.id);
    const nq = p.ledger.questions.filter((x: J) => !main.questions.some((y: J) => y.id === x.id)).length;
    const areas = p.ledger.coverage.filter((c: J) => !main.coverage.some((d: J) => d.area === c.area)).map((c: J) => c.area);
    lines.push("merge: " + p.name + ": machines " + (ids.length ? ids.join(", ") : "none") + "; " + nq + " new questions; new areas: " + (areas.length ? areas.join(", ") : "none"));
  }
  for (const n of newMachines) lines.push("merge: machine " + q(n.id) + " from " + n.name + " is new; put it in rank order");
  return { ledger, lines, changed: !sameJson(ledger, main) };
}
