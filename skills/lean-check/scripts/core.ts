// Pure parts of lean-check: hashing, reading Lean claims, comparing JSON outputs, the manifest and the exit rules.
import { createHash } from "node:crypto";

export const FORMAT = { format: "lean-check", version: 1 } as const;

/** A usage or setup error: exit 2. The message names the operation and the bad value. */
export class SetupError extends Error {}

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** Lines from..to (1-based, inclusive) without line endings, or undefined when the range is not inside the text. */
export function sliceLines(text: string, from: number, to: number): string | undefined {
  const lines = outputLines(text);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > lines.length) return undefined;
  return lines.slice(from - 1, to).join("\n");
}

export function hashLines(text: string, from: number, to: number): string | undefined {
  const slice = sliceLines(text, from, to);
  return slice === undefined ? undefined : sha256(slice);
}

export const fold = (s: string) => s.replace(/\s+/g, " ").trim();

export const isCompanion = (name: string) => /_(witness|rejects)$/.test(name);
export const shortName = (name: string) => name.split(".").pop() as string;

/** Fork: Lean's macro-generated names (`x._@.M.123._hygCtx._hyg.11`) carry counters that change between Lean versions.
Each distinct one is numbered by first appearance, so the hash keeps which names are the same, not their counters. */
const hygienic = /([A-Za-z0-9_'!?]+)\._@\.[^\s():,]*?\._hyg\.\d+/g;
export const normalizeHygiene = (s: string) => {
  const seen = new Map<string, number>();
  return s.replace(hygienic, (m: string, base: string) => {
    if (!seen.has(m)) seen.set(m, seen.size);
    return `${base}._@.${seen.get(m)}`;
  });
};

/** Statement hash (layout.md): sha256 of the folded sentence, a newline, and the folded fully explicit statement Lean
printed, with macro-generated names numbered by first appearance. */
export const statementHash = (sentence: string, explicit: string) => sha256(`${fold(sentence)}\n${fold(normalizeHygiene(explicit))}`);

/** Short names that more than one claim has: approvals are keyed by short name, so such claims are refused. */
export function duplicateShortNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  for (const n of names) seen.set(shortName(n), (seen.get(shortName(n)) ?? 0) + 1);
  return [...seen].filter(([, c]) => c > 1).map(([k]) => k);
}

export type ApprovalRecord = { hash: string; by: string; date: string };
export type Approval = "approved" | "changed" | "awaiting";
export function approvalOf(name: string, sentence: string, explicit: string, approved: Record<string, ApprovalRecord>): Approval {
  const recorded = approved[shortName(name)];
  if (recorded === undefined) return "awaiting";
  return recorded.hash === statementHash(sentence, explicit) ? "approved" : "changed";
}

/** How many times `ch` repeats at the start, or at the end, of `s`: plain scans, linear on any input. */
const leading = (s: string, ch: string) => {
  let n = 0;
  while (n < s.length && s[n] === ch) n++;
  return n;
};
const trailing = (s: string, ch: string) => {
  let n = 0;
  while (n < s.length && s[s.length - 1 - n] === ch) n++;
  return n;
};

/** The exponent text `(negative ? "-" : "") + magnitude` plus `delta`, as decimal text ("0" for zero). `magnitude` has no
leading zeros ("" is zero) and `|delta|` stays below 10^15 (it is bounded by the line length). Only the last 15 digits
and a run of carries or borrows change, so the cost is linear in the length. */
function addExponent(negative: boolean, magnitude: string, delta: number): string {
  const sign = negative ? -1 : 1;
  if (magnitude.length <= 15) {
    const sum = sign * Number(magnitude || "0") + delta;
    return sum === 0 ? "0" : String(sum);
  }
  // |exponent| >= 10^15 > |delta|: the sign stays, the magnitude moves by sign * delta.
  let high = magnitude.slice(0, -15);
  let low = Number(magnitude.slice(-15)) + sign * delta;
  if (low >= 1e15) {
    low -= 1e15;
    const nines = trailing(high, "9");
    const rest = high.slice(0, high.length - nines);
    high = (rest === "" ? "1" : rest.slice(0, -1) + String(Number(rest.at(-1)) + 1)) + "0".repeat(nines);
  } else if (low < 0) {
    low += 1e15;
    const zeros = trailing(high, "0");
    const rest = high.slice(0, high.length - zeros);
    high = rest.slice(0, -1) + String(Number(rest.at(-1)) - 1) + "9".repeat(zeros);
  }
  const text = high + String(low).padStart(15, "0");
  return `${negative ? "-" : ""}${text.slice(leading(text, "0"))}`;
}

/** The exact value of a JSON number token as text: "0", or the sign, the digits without leading or trailing zeros, "e"
and the exponent of the last digit. Equal values give equal text; a huge exponent costs its length, not its size. */
function exactNumber(token: string): string {
  const negative = token[0] === "-";
  const body = negative ? token.slice(1) : token;
  const e = body.search(/[eE]/);
  const mantissa = e < 0 ? body : body.slice(0, e);
  let exp = e < 0 ? "0" : body.slice(e + 1);
  const expNegative = exp[0] === "-";
  if (exp[0] === "-" || exp[0] === "+") exp = exp.slice(1);
  const dot = mantissa.indexOf(".");
  const frac = dot < 0 ? "" : mantissa.slice(dot + 1);
  const all = dot < 0 ? mantissa : mantissa.slice(0, dot) + frac;
  const zeros = trailing(all, "0");
  const digits = all.slice(leading(all, "0"), all.length - zeros);
  if (digits === "") return "0";
  // The value is digits * 10^(exp - frac.length + trailing zeros removed).
  return `${negative ? "-" : ""}${digits}e${addExponent(expNegative, exp.slice(leading(exp, "0")), zeros - frac.length)}`;
}

/** Parsed JSON whose every string, value or key, is tagged: `"s"` and the string, or `"n"` and a number's exact text. */
export type Json = null | boolean | string | Json[] | { [key: string]: Json };

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
/** Parses JSON text as JSON.parse does (the same texts refused with its SyntaxError, the last duplicate key wins), keeping
numbers exact: one scan tags each string token `"s…"` and replaces each number token with `"n<exact text>"`, and
JSON.parse reads the result. Tags keep a string from equalling a number and make every key an own data property. */
export function parseJson(text: string): Json {
  JSON.parse(text);
  const parts: string[] = [];
  let last = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      parts.push(text.slice(last, i + 1), "s");
      last = ++i;
      while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      i++;
    } else if (c === "-" || (c >= "0" && c <= "9")) {
      NUMBER.lastIndex = i;
      const token = NUMBER.exec(text)![0];
      parts.push(text.slice(last, i), `"n${exactNumber(token)}"`);
      i += token.length;
      last = i;
    } else i++;
  }
  parts.push(text.slice(last));
  return JSON.parse(parts.join("")) as Json;
}

/** Structural equality of parsed JSON: object key order does not matter, array order does, numbers compare exactly.
It walks with its own stack, so any nesting JSON.parse reads compares. */
export function jsonEqual(a: Json, b: Json): boolean {
  const todo: [Json, Json][] = [[a, b]];
  while (todo.length > 0) {
    const [x, y] = todo.pop()!;
    if (x === y) continue;
    if (Array.isArray(x) || Array.isArray(y)) {
      if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) todo.push([x[i], y[i]]);
    } else if (x && y && typeof x === "object" && typeof y === "object") {
      const kx = Object.keys(x);
      if (kx.length !== Object.keys(y).length) return false;
      for (const k of kx) {
        if (!Object.hasOwn(y, k)) return false;
        todo.push([x[k], y[k]]);
      }
    } else return false;
  }
  return true;
}

/** Splits a command's output into lines; a trailing newline ends the last line rather than starting an empty one. */
export function outputLines(out: string): string[] {
  if (out === "") return [];
  const lines = out.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  if (out.endsWith("\n")) lines.pop();
  return lines;
}

export function parseLines(lines: string[], who: string): Json[] {
  return lines.map((line, i) => {
    try {
      return parseJson(line);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      throw new SetupError(`${who}: line ${i + 1} is not JSON: ${JSON.stringify(line.slice(0, 200))}`);
    }
  });
}

export type Difference = { index: number; input: string; real: string; model: string };

/** Compares two output streams case by case. A different number of lines is a setup error, not a difference. */
export function compareOutputs(inputs: string[], realLines: string[], modelLines: string[], realName: string, modelName: string): Difference[] {
  if (realLines.length !== inputs.length) throw new SetupError(`${realName}: printed ${realLines.length} lines for ${inputs.length} inputs`);
  if (modelLines.length !== inputs.length) throw new SetupError(`${modelName}: printed ${modelLines.length} lines for ${inputs.length} inputs`);
  const real = parseLines(realLines, realName);
  const model = parseLines(modelLines, modelName);
  const diffs: Difference[] = [];
  for (let i = 0; i < inputs.length; i++) {
    if (!jsonEqual(real[i], model[i])) diffs.push({ index: i, input: inputs[i], real: realLines[i], model: modelLines[i] });
  }
  return diffs;
}

export type Outcome = "ok" | "finding" | "error";
/** Exit rule: any error gives 2, else any finding gives 1, else 0. */
export const exitCode = (outcomes: Outcome[]): 0 | 1 | 2 =>
  outcomes.includes("error") ? 2 : outcomes.includes("finding") ? 1 : 0;

export type Command = string[];
/** A wrong version: the real-code command and the Lean function of the wrong module that must print the same. */
export type WrongVersion = { real: Command; lean: string };
export type Range = { file: string; from: number; to: number; sha256?: string };
/** The pinned function, and the ranges of other files whose code or constants the model copies (`also`, optional). */
export type Source = Range & { also?: Range[] };
export type Target = {
  rule: string;
  source: Source;
  spec: string;
  model: { function: string; runner: string; wrongModule: string };
  generator: Command;
  real: Command;
  wrong: Record<string, WrongVersion>;
  approved: Record<string, ApprovalRecord>;
};
export type Manifest = { format: "lean-check"; version: 1; targets: Record<string, Target> };

const isCommand = (v: unknown): v is Command => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === "string" && s !== "");
/** A full Lean name of plain identifiers (letters, digits, `_`, `'`, `!`, `?`, not starting with a digit), dot-separated:
the generated runner writes it verbatim, so a name Lean would read differently never gets there. */
export const isLeanName = (v: unknown): v is string =>
  typeof v === "string" && /^[\p{L}_][\p{L}\p{N}_'!?]*(\.[\p{L}_][\p{L}\p{N}_'!?]*)*$/u.test(v);
const bad = (field: string, value: unknown): never => {
  throw new SetupError(`read lean-check/manifest.json: bad ${field}: ${JSON.stringify(value)}`);
};

/** Checks the format, the version and that the target exists; returns the raw targets. */
function checkHead(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) bad("manifest", raw);
  const m = raw as Record<string, unknown>;
  if (m.format !== FORMAT.format) bad("format", m.format);
  if (m.version !== FORMAT.version) bad("version", m.version);
  if (!m.targets || typeof m.targets !== "object" || Array.isArray(m.targets)) bad("targets", m.targets);
  for (const name of Object.keys(m.targets as object)) if (!/^[A-Za-z0-9_-]+$/.test(name)) bad("target name", name);
  return m.targets as Record<string, unknown>;
}

/** Validates only a target's source: all that pin needs. */
export function checkSource(raw: unknown, name: string): Source {
  const t = checkHead(raw)[name];
  if (!t || typeof t !== "object") bad(`targets.${name}`, t);
  const s = (t as Record<string, unknown>).source as Record<string, unknown> | undefined;
  const range = (r: Record<string, unknown> | undefined, field: string) => {
    if (!r || typeof r !== "object" || typeof r.file !== "string" || r.file === "" || !Number.isInteger(r.from) || !Number.isInteger(r.to) || (r.from as number) < 1 || (r.to as number) < (r.from as number))
      bad(field, r);
    if (r!.sha256 !== undefined && (typeof r!.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(r!.sha256))) bad(`${field}.sha256`, r!.sha256);
  };
  range(s, `targets.${name}.source`);
  if (s!.also !== undefined) {
    if (!Array.isArray(s!.also)) bad(`targets.${name}.source.also`, s!.also);
    (s!.also as Record<string, unknown>[]).forEach((r, i) => range(r, `targets.${name}.source.also[${i}]`));
  }
  return s as unknown as Source;
}

/** Validates the format and every target's source only: all that drift needs, so it runs right after step 1. */
export function checkSources(raw: unknown): Record<string, Source> {
  const out: Record<string, Source> = {};
  for (const name of Object.keys(checkHead(raw))) out[name] = checkSource(raw, name);
  return out;
}

/** Validates a parsed manifest. Every problem is a setup error naming the field and its value. */
export function checkManifest(raw: unknown): Manifest {
  const targets = checkHead(raw);
  for (const [name, t] of Object.entries(targets)) {
    checkSource(raw, name);
    const x = t as Record<string, unknown>;
    if (typeof x.rule !== "string" || x.rule.trim() === "") bad(`targets.${name}.rule`, x.rule);
    // The spec's module must be a plain dotted name: with «» quoting, the file the tool reads is not the one lake compiles.
    if (typeof x.spec !== "string" || !isLeanName(moduleOfPath(x.spec))) bad(`targets.${name}.spec`, x.spec);
    const mo = x.model as Record<string, unknown> | undefined;
    if (!mo || typeof mo !== "object" || Array.isArray(mo)) bad(`targets.${name}.model`, mo);
    if (!isLeanName(mo!.function)) bad(`targets.${name}.model.function`, mo!.function);
    if (typeof mo!.runner !== "string" || !/^[A-Za-z0-9_-]+$/.test(mo!.runner)) bad(`targets.${name}.model.runner`, mo!.runner);
    if (!isLeanName(mo!.wrongModule)) bad(`targets.${name}.model.wrongModule`, mo!.wrongModule);
    for (const f of ["generator", "real"]) if (!isCommand(x[f])) bad(`targets.${name}.${f}`, x[f]);
    const w = x.wrong as Record<string, unknown> | undefined;
    if (!w || typeof w !== "object" || Array.isArray(w) || Object.keys(w).length === 0) bad(`targets.${name}.wrong`, w);
    for (const [k, v] of Object.entries(w!)) {
      if (!/^[A-Za-z0-9_-]+$/.test(k)) bad(`targets.${name}.wrong name`, k);
      const e = v as Record<string, unknown> | undefined;
      if (!e || typeof e !== "object" || Array.isArray(e) || !isCommand(e.real) || !isLeanName(e.lean)) bad(`targets.${name}.wrong.${k} (want {"real": [command], "lean": "Lean.function"})`, v);
    }
    if (x.approved === undefined) x.approved = {};
    const a = x.approved as Record<string, unknown>;
    if (!a || typeof a !== "object" || Array.isArray(a)) bad(`targets.${name}.approved`, a);
    for (const [k, r] of Object.entries(a)) {
      const rec = r as Record<string, unknown>;
      if (!rec || typeof rec !== "object" || typeof rec.hash !== "string" || !/^[0-9a-f]{64}$/.test(rec.hash) || typeof rec.by !== "string" || rec.by.trim() === "" || typeof rec.date !== "string")
        bad(`targets.${name}.approved.${k}`, r);
    }
  }
  return raw as Manifest;
}

/** Lean module name of a file under lean-check/lean, e.g. lean-check/lean/Checks/A/Spec.lean -> Checks.A.Spec. */
export function moduleOfPath(rel: string): string | undefined {
  const prefix = "lean-check/lean/";
  if (!rel.startsWith(prefix) || !rel.endsWith(".lean")) return undefined;
  return rel.slice(prefix.length, -".lean".length).split("/").join(".");
}

type TomlValue = string | boolean | string[];
type TomlTable = Record<string, TomlValue>;
export type Lakefile = { package: TomlTable; lean_lib: TomlTable[]; lean_exe: TomlTable[] };

/**
 * The keys lean-check knows. Every other key, every other table and every TOML form outside this subset is refused: a key
 * such as `srcDir` moves the files lake compiles away from the paths the tool checks, and guessing would check the wrong file.
 */
const LAKE_KEYS: Record<keyof Lakefile, string[]> = {
  package: ["name", "version", "defaultTargets", "buildDir"],
  lean_lib: ["name", "roots"],
  lean_exe: ["name", "root", "exeName"],
};

const refuse = (line: number, why: string): never => {
  throw new SetupError(`read lean-check/lean/lakefile.toml: line ${line}: ${why} (lean-check reads only the keys ${Object.entries(LAKE_KEYS).map(([t, ks]) => `${t}: ${ks.join(", ")}`).join("; ")})`);
};

/** One TOML value of the subset at the start of `s`: a one-line basic or literal string, a boolean, or a one-line array of strings. */
function tomlValue(s: string, line: number): [TomlValue, string] {
  const str = (t: string): [string, string] | undefined => {
    if (t.startsWith('"""') || t.startsWith("'''")) refuse(line, "multi-line strings are not read");
    let m = t.match(/^'([^'\n]*)'/);
    if (m) return [m[1], t.slice(m[0].length)];
    m = t.match(/^"((?:[^"\\\n]|\\["\\bfnrt]|\\u[0-9A-Fa-f]{4})*)"/);
    if (m) return [JSON.parse(`"${m[1]}"`), t.slice(m[0].length)];
    return undefined;
  };
  const one = str(s);
  if (one) return one;
  const b = s.match(/^(true|false)(?![\w-])/);
  if (b) return [b[1] === "true", s.slice(b[0].length)];
  if (s.startsWith("[")) {
    const out: string[] = [];
    let rest = s.slice(1).trimStart();
    while (!rest.startsWith("]")) {
      const v = str(rest);
      if (!v) return refuse(line, `not a one-line array of strings: ${JSON.stringify(s)}`);
      out.push(v[0]);
      rest = v[1].trimStart();
      if (rest.startsWith(",")) rest = rest.slice(1).trimStart();
      else if (!rest.startsWith("]")) refuse(line, `not a one-line array of strings: ${JSON.stringify(s)}`);
    }
    return [out, rest.slice(1)];
  }
  return refuse(line, `value not read: ${JSON.stringify(s)}`);
}

/** Parses the subset of TOML that lean-check reads; anything else is a setup error naming the line and the key. */
export function parseLakefile(toml: string): Lakefile {
  const out: Lakefile = { package: {}, lean_lib: [], lean_exe: [] };
  let table: TomlTable = out.package;
  let kind: keyof Lakefile = "package";
  toml.split("\n").forEach((raw, i) => {
    const n = i + 1;
    const l = raw.replace(/\r$/, "").trim();
    if (l === "" || l.startsWith("#")) return;
    const head = l.match(/^\[\[\s*([A-Za-z0-9_-]+)\s*\]\]\s*(#.*)?$/);
    if (head) {
      if (head[1] !== "lean_lib" && head[1] !== "lean_exe") refuse(n, `table [[${head[1]}]] is not read`);
      kind = head[1] as "lean_lib" | "lean_exe";
      table = {};
      out[kind].push(table);
      return;
    }
    if (l.startsWith("[")) refuse(n, `table ${l} is not read`);
    const kv = l.match(/^([A-Za-z0-9_-]+)\s*=\s*(.*)$/);
    if (!kv) return refuse(n, `not a plain key = value line: ${JSON.stringify(l)}`);
    const key = kv[1];
    if (key === "srcDir") refuse(n, `key srcDir is refused: lake would compile files outside the paths lean-check checks`);
    if (!LAKE_KEYS[kind].includes(key)) refuse(n, `key ${key} in ${kind === "package" ? "the package" : `[[${kind}]]`} is not read`);
    if (key in table) refuse(n, `key ${key} given twice`);
    const [value, rest] = tomlValue(kv[2], n);
    if (!/^\s*(#.*)?$/.test(rest)) refuse(n, `text after the value of ${key}: ${JSON.stringify(rest)}`);
    // A root with «» quoting names another file than the path lean-check checks: only plain dotted names.
    if ((key === "root" || key === "roots") && !(Array.isArray(value) ? value : [value]).every(isLeanName)) {
      refuse(n, `${key} is not a plain Lean module name: ${JSON.stringify(value)} (lean-check reads only letters, digits, _, ', !, ? and dots)`);
    }
    table[key] = value;
  });
  return out;
}

/** The [[lean_exe]] entry of a lakefile.toml with this name: its root module and executable file name. */
export function leanExe(toml: string, name: string): { root: string; exeName: string } | undefined {
  const exe = parseLakefile(toml).lean_exe.find((e) => e.name === name);
  if (!exe || typeof exe.root !== "string" || exe.root === "") return undefined;
  return { root: exe.root, exeName: typeof exe.exeName === "string" ? exe.exeName : name };
}

/** Path, relative to the project root, of the Lean file of a module in lean-check/lean. */
export const pathOfModule = (mod: string) => `lean-check/lean/${mod.split(".").join("/")}.lean`;

/**
 * The model runner lean-check owns (layout.md): JSON lines in, JSON lines out, through the model function, or through the
 * Lean function of a wrong version when its name is the one argument. `check` fails when the file on disk differs.
 */
export function generateRunner(target: string, t: Pick<Target, "model" | "wrong">): string {
  // Only the wrong module, which imports the model: the runner builds before Spec.lean exists (step 3 comes before step 4).
  const imports = `import ${t.model.wrongModule}`;
  const arms = Object.entries(t.wrong).map(([k, w]) => `  | [${JSON.stringify(k)}] => leanCheckRun (leanCheckLine ${w.lean})`).join("\n");
  return `-- Generated by lean-check from lean-check/manifest.json (target ${target}). Do not edit: \`lean-check runner ${target}\`
-- writes this file, and \`lean-check check\` fails when it differs.
import Lean.Data.Json
${imports}

open Lean

/-- One JSON input line to one compact JSON output line, through \`f\`. -/
def leanCheckLine {α β : Type} [FromJson α] [ToJson β] (f : α → β) (line : String) : Except String String := do
  let a ← fromJson? (← Json.parse line)
  return (toJson (f a)).compress

def leanCheckRun (f : String → Except String String) : IO UInt32 := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  repeat
    let line ← stdin.getLine
    if line.isEmpty then break
    let line := line.trimAsciiEnd.toString
    if line.isEmpty then continue
    match f line with
    | .ok out => stdout.putStrLn out
    | .error e => IO.eprintln s!"${t.model.runner}: {e}: {line}"; return 1
  return 0

def main (args : List String) : IO UInt32 :=
  match args with
  | [] => leanCheckRun (leanCheckLine ${t.model.function})
${arms}
  | _ => do IO.eprintln s!"${t.model.runner}: unknown wrong version {args}"; return 2
`;
}

/**
 * The Lean versions lean-check runs, newest first. A project names one in lean-check/lean/lean-toolchain; elan runs that
 * one for every lean and lake started in that folder. Inspect.lean must compile and behave the same on each.
 */
export const SUPPORTED_LEAN = ["4.37.0", "4.36.0"] as const;

/**
 * The version a lean-toolchain file names, when it is one of SUPPORTED_LEAN: `leanprover/lean4:v4.37.0`, `v4.37.0` or
 * `4.37.0` on its first line that is not empty. A channel (`stable`), a nightly, a release candidate or another
 * version is a setup error naming the file's text.
 */
export function supportedToolchain(text: string, file: string): string {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== "") ?? "";
  const m = line.match(/^(?:leanprover\/lean4:)?v?(\d+\.\d+\.\d+)$/);
  if (!m || !(SUPPORTED_LEAN as readonly string[]).includes(m[1]))
    throw new SetupError(`find Lean: ${file} names ${JSON.stringify(line)}; lean-check runs Lean ${SUPPORTED_LEAN.map((v) => `v${v}`).join(" or ")} (write leanprover/lean4:v${SUPPORTED_LEAN[0]})`);
  return m[1];
}

/** Lean's version line names exactly this version (for 4.34.1: not 4.34.10, not 4.34.1-rc1). */
export const isLeanVersion = (versionOutput: string, version: string) =>
  new RegExp(`\\bversion ${version.replaceAll(".", "\\.")}(?![0-9.\\-])`).test(versionOutput);
