import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import fc from "fast-check";
import { withSnapshot } from "../../skills/lean-check/scripts/snapshot.ts";
import { generated, printed } from "./fixtures/exact-json/input.mjs";
import { deep, quadratic, surrogates } from "./fixtures/exact-json/cases.mjs";
import {
  approvalOf, checkManifest, checkSource, checkSources, compareOutputs, duplicateShortNames, exitCode, generateRunner, hashLines, isLeanName, isLeanVersion, jsonEqual, leanExe, parseJson,
  moduleOfPath, type Outcome, outputLines, pathOfModule, sha256, statementHash, SUPPORTED_LEAN, supportedToolchain,
} from "../../skills/lean-check/scripts/core.ts";

const repo = resolve(import.meta.dir, "../..");
const scripts = join(repo, "skills/lean-check/scripts");
// Tests that run the tool and its stand-in commands as processes: about 1-3.5 s alone, past bun's 5 s default when other
// work loads the machine (load 70-150 seen on 2026-12-01). 30 s still catches a hang (the stdin hang of 73f6bc4 was endless).
const SPAWNS = { timeout: 30000 };
const temps: string[] = [];
afterAll(() => { for (const t of temps) rmSync(t, { recursive: true, force: true }); });
const temp = () => { const d = mkdtempSync(join(tmpdir(), "lean-check-test-")); temps.push(d); return d; };

const lineArb = fc.string({ unit: fc.constantFrom("a", "b", " ", "x", "=", "é", "😀"), maxLength: 8 });

describe("hashLines (source pin)", () => {
  test("mixed line endings, no trailing newline and an empty file follow the documented rule", () => {
    fc.assert(fc.property(fc.array(lineArb, { minLength: 1, maxLength: 10 }), fc.array(fc.boolean(), { minLength: 10, maxLength: 10 }), fc.boolean(), (lines, crlf, trailing) => {
      // Without a final newline, an empty last line cannot be told from no line: the text ends either way.
      fc.pre(trailing || lines[lines.length - 1] !== "");
      const text = lines.map((l, i) => l + (i < lines.length - 1 || trailing ? (crlf[i] ? "\r\n" : "\n") : "")).join("");
      expect(hashLines(text, 1, lines.length)).toBe(sha256(lines.join("\n")));
    }));
    expect(hashLines("", 1, 1)).toBeUndefined();
  });

  test("to before from, or a bound that is not a whole number, is undefined", () => {
    fc.assert(fc.property(fc.array(lineArb, { minLength: 2, maxLength: 8 }), fc.integer({ min: 2, max: 8 }), (lines, from) => {
      expect(hashLines(lines.join("\n"), from, from - 1)).toBeUndefined();
      expect(hashLines(lines.join("\n"), 1.5, 2)).toBeUndefined();
    }));
  });

  test("hashes exactly lines from..to joined by newline, whatever the line endings", () => {
    fc.assert(fc.property(fc.array(lineArb, { minLength: 1, maxLength: 12 }), fc.nat(), fc.nat(), fc.boolean(), (lines, a, b, crlf) => {
      const from = (a % lines.length) + 1;
      const to = from + (b % (lines.length - from + 1));
      const text = lines.join(crlf ? "\r\n" : "\n") + "\n";
      expect(hashLines(text, from, to)).toBe(sha256(lines.slice(from - 1, to).join("\n")));
    }));
  });

  test("changes when a line inside the range changes, not when one outside changes", () => {
    fc.assert(fc.property(fc.array(lineArb, { minLength: 3, maxLength: 12 }), fc.nat(), (lines, k) => {
      const from = 2, to = lines.length - 1;
      const base = hashLines(lines.join("\n"), from, to);
      const inside = [...lines]; inside[from - 1 + (k % (to - from + 1))] += "!";
      const outside = [...lines]; outside[0] += "!"; outside[lines.length - 1] += "!";
      expect(hashLines(inside.join("\n"), from, to)).not.toBe(base);
      expect(hashLines(outside.join("\n"), from, to)).toBe(base);
    }));
  });

  test("is undefined for a range outside the file", () => {
    fc.assert(fc.property(fc.array(lineArb, { minLength: 1, maxLength: 6 }), fc.nat(5), (lines, extra) => {
      const text = lines.join("\n") + "\n";
      expect(hashLines(text, 1, lines.length + 1 + extra)).toBeUndefined();
      expect(hashLines(text, 0, 1)).toBeUndefined();
    }));
  });
});

describe("statement hash and approval (layout.md)", () => {
  const text = fc.string({ unit: fc.constantFrom("a", "≤", " ", "\n", "(", "@", "x"), maxLength: 20 });
  test("is sha256 of the folded sentence, a newline and the folded explicit statement", () => {
    fc.assert(fc.property(text, text, (sentence, explicit) => {
      const fold = (x: string) => x.split(/\s+/).filter(Boolean).join(" ");
      expect(statementHash(sentence, explicit)).toBe(sha256(`${fold(sentence)}\n${fold(explicit)}`));
    }));
  });

  // Fork (Lean 4.36 upgrade, 2026-12-02): Lean renumbers macro-generated names (x._@.M.123._hygCtx._hyg.11) between
  // versions; an approval survives that, but not a change in which names are the same.
  test("renumbered macro-generated names keep the hash; merging two of them changes it", () => {
    const h = (base: string, mod: number, n: number) => `${base}._@.Checks.M.${mod}._hygCtx._hyg.${n}`;
    const three = fc.uniqueArray(fc.nat(500), { minLength: 3, maxLength: 3 });
    fc.assert(fc.property(three, three, fc.nat(99999999), fc.nat(99999999), (a, b, m, k) => {
      const stmt = (n: number[], mod: number) =>
        `fun (${h("x", mod, n[0])} : Char) => f ${h("x", mod, n[0])} (${h("head", mod, n[1])} :: ${h("head", mod, n[2])})`;
      expect(statementHash("s.", stmt(a, m))).toBe(statementHash("s.", stmt(b, k)));
      const merged = `fun (${h("x", m, a[0])} : Char) => f ${h("x", m, a[0])} (${h("head", m, a[1])} :: ${h("head", m, a[1])})`;
      expect(statementHash("s.", merged)).not.toBe(statementHash("s.", stmt(a, m)));
    }));
  });

  test("approval is approved for the recorded hash, changed for another, awaiting for none", () => {
    fc.assert(fc.property(text, text, (sentence, explicit) => {
      const rec = (hash: string) => ({ "N.t": undefined, t: { hash, by: "Owner", date: "2026-12-01" } });
      expect(approvalOf("N.t", sentence, explicit, rec(statementHash(sentence, explicit)) as never)).toBe("approved");
      expect(approvalOf("N.t", sentence, explicit, rec(sha256("other")) as never)).toBe("changed");
      expect(approvalOf("N.t", sentence, explicit, {})).toBe("awaiting");
    }));
  });
});

describe("outputLines", () => {
  test("lines with and without a trailing newline, LF or CRLF, read the same", () => {
    fc.assert(fc.property(fc.array(fc.stringMatching(/^[a-z0-9{}":,]*$/), { minLength: 1, maxLength: 8 }), fc.boolean(), fc.boolean(), (lines, trailing, crlf) => {
      fc.pre(trailing || lines[lines.length - 1] !== "");
      const nl = crlf ? "\r\n" : "\n";
      expect(outputLines(lines.join(nl) + (trailing ? nl : ""))).toEqual(lines);
    }));
    expect(outputLines("")).toEqual([]);
  });
});

describe("isLeanVersion and leanExe", () => {
  test("accepts exactly the version asked for", () => {
    expect(isLeanVersion("Lean (version 4.34.1, arm64-apple-darwin, commit abc)", "4.34.1")).toBe(true);
    expect(isLeanVersion("Lake version 5.0.0-src (Lean version 4.34.1)", "4.34.1")).toBe(true);
    expect(isLeanVersion("Lake version 5.0.0-src+611c117 (Lean version 4.37.1)", "4.37.1")).toBe(true);
    for (const v of ["4.34.10", "4.34.11", "4.34.1-rc1", "4.34.1.2", "4.34.0", "14.34.1", "4.37.1", "4x34x1"]) expect(isLeanVersion(`Lean (version ${v}, x)`, "4.34.1"), v).toBe(false);
    expect(isLeanVersion("Lean (version 4.37.0, x)", "4.37.1")).toBe(false);
  });
  // Version selection: the project's lean-toolchain names the version, when lean-check supports it.
  test("reads a supported version from a lean-toolchain file and refuses any other", () => {
    for (const v of SUPPORTED_LEAN)
      for (const text of [`leanprover/lean4:v${v}\n`, `v${v}`, `\n  ${v}\r\n`]) expect(supportedToolchain(text, "t"), text).toBe(v);
    // v4.37.0 and v4.36.0 ran before 2026-12-18; they are refused now like any other version.
    for (const text of ["leanprover/lean4:v4.37.0\n", "leanprover/lean4:v4.36.0\n", "4.37.0", "leanprover/lean4:v4.35.0\n", "leanprover/lean4:stable", "leanprover/lean4:v4.37.1-rc1", "leanprover/lean4:v4.37.2", "leanprover/lean4:nightly-2026-11-01", "4.37", "4.37.01", "4.37.10", "", "other/lean4:v4.37.1"])
      expect(() => supportedToolchain(text, "lean-check/lean/lean-toolchain"), text).toThrow(/lean-check\/lean\/lean-toolchain names .*lean-check runs Lean v4\.37\.1 \(write leanprover\/lean4:v4\.37\.1\)/);
  });
  test("reads the root and exe name of the named [[lean_exe]]", () => {
    const toml = 'name = "x"\n[[lean_lib]]\nname = "L"\n[[lean_exe]]\nname = "a"\nroot = "A.Main"\n[[lean_exe]]\nname = "b"\nroot = "B.Main"\nexeName = "bee"\n';
    expect(leanExe(toml, "a")).toEqual({ root: "A.Main", exeName: "a" });
    expect(leanExe(toml, "b")).toEqual({ root: "B.Main", exeName: "bee" });
    expect(leanExe(toml, "L")).toBeUndefined();
    expect(leanExe('[[lean_exe]]\nname = "c"\n', "c")).toBeUndefined();
  });
});

describe("compareOutputs (JSON lines)", () => {
  const one = (real: string, model: string) => compareOutputs(["0"], [real], [model], "real", "model").length;
  const fixtures = join(import.meta.dir, "fixtures/exact-json");
  const shuffleKeys = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(shuffleKeys) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, shuffleKeys(x)])) : v;

  test("equal JSON with keys in another order and other spacing is no difference", () => {
    fc.assert(fc.property(fc.array(fc.jsonValue(), { minLength: 1, maxLength: 10 }), (vals) => {
      const inputs = vals.map((_, i) => String(i));
      const real = vals.map((v) => JSON.stringify(v));
      const model = vals.map((v) => JSON.stringify(shuffleKeys(v), null, 1).replace(/\n/g, " "));
      expect(compareOutputs(inputs, real, model, "real", "model")).toEqual([]);
    }));
  });

  test("reports exactly the cases whose values differ, with input and both outputs", () => {
    fc.assert(fc.property(fc.array(fc.integer(), { minLength: 1, maxLength: 20 }), fc.array(fc.boolean(), { minLength: 20, maxLength: 20 }), (vals, flip) => {
      const inputs = vals.map((v) => JSON.stringify([v]));
      const real = vals.map((v) => JSON.stringify(v));
      const model = vals.map((v, i) => JSON.stringify(flip[i] ? { v } : v));
      const diffs = compareOutputs(inputs, real, model, "real", "model");
      expect(diffs.map((d) => d.index)).toEqual(vals.flatMap((_, i) => (flip[i] ? [i] : [])));
      for (const d of diffs) expect([d.input, d.real, d.model]).toEqual([inputs[d.index], real[d.index], model[d.index]]);
    }));
  });

  test("a different number of lines or a non-JSON line is a setup error naming the command", () => {
    fc.assert(fc.property(fc.array(fc.integer(), { minLength: 1, maxLength: 8 }), (vals) => {
      const lines = vals.map(String);
      expect(() => compareOutputs(lines, lines.slice(1), lines, "real code", "model")).toThrow(/real code: printed/);
      expect(() => compareOutputs(lines, lines, [...lines, "1"], "real code", "model")).toThrow(/model: printed/);
      expect(() => compareOutputs(lines, lines, [...lines.slice(1), "{nope"], "real code", "model")).toThrow(/model: line \d+ is not JSON/);
    }));
  });

  // Reference: equal exactly when the texts with keys sorted at every level are equal.
  const canonical = (v: unknown): string =>
    JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
  test("jsonEqual agrees with comparing key-sorted JSON text", () => {
    const parse = (v: unknown) => parseJson(JSON.stringify(v));
    fc.assert(fc.property(fc.jsonValue(), fc.jsonValue(), (a, b) => {
      expect(jsonEqual(parse(a), parse(b))).toBe(canonical(a) === canonical(b));
      expect(jsonEqual(parse(a), parse(shuffleKeys(a)))).toBe(true);
      expect(jsonEqual(parse(a), parse([a]))).toBe(false);
    }));
  });

  // F15: parseJson reads what JSON.parse reads, with every string (value or key) tagged "s" and every number replaced by
  // "n" and its exact decimal text; code units include lone surrogates.
  const codeUnit = fc.integer({ min: 0, max: 0xffff }).map((c) => String.fromCharCode(c));
  const decode = (v: unknown): unknown =>
    typeof v === "string" ? (v[0] === "s" ? v.slice(1) : v[0] === "n" ? Number(v.slice(1)) : expect.unreachable(v))
    : Array.isArray(v) ? v.map(decode) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [decode(k), decode(x)])) : v;
  test("parseJson gives JSON.parse's value, strings and keys of any code units, numbers exact", () => {
    fc.assert(fc.property(fc.jsonValue({ stringUnit: fc.oneof(codeUnit, fc.constantFrom("\ud800", "\udfff", "\ufffd", '"', "\\")) }), fc.boolean(), (v, spaced) => {
      const text = spaced ? JSON.stringify(v, null, "\t \r\n").replace(/\t \r\n/g, " \t\r\n") : JSON.stringify(v);
      expect(decode(parseJson(text))).toEqual(JSON.parse(text));
    }));
  });
  test("F15 review F4: two strings or keys are equal exactly when their code units are", () => {
    const str = fc.string({ unit: fc.oneof(codeUnit, fc.constantFrom("\ud800", "\udc00", "\ufffd")), maxLength: 4 });
    fc.assert(fc.property(str, str, fc.boolean(), (x, y, key) => {
      const enc = (s: string) => (key ? `{${JSON.stringify(s)}:0}` : JSON.stringify(s));
      expect(one(enc(x), enc(y))).toBe(x === y ? 0 : 1);
    }));
    for (const [real, model, diffs] of surrogates) expect(one(real, model), `${real} ${model}`).toBe(diffs);
  });
  test("F15 review F3: valid nesting 100000 deep is compared like JSON.parse reads it, without a stack overflow", () => {
    for (const [real, model, diffs] of deep(100_000)) expect(one(real, model)).toBe(diffs);
  });
  test("F15 review F2: long digit runs in a mantissa and before a carry or borrow of the exponent stay linear", () => {
    const t = performance.now();
    for (const [real, model, diffs] of quadratic(1_000_000)) expect(one(real, model)).toBe(diffs);
    expect(performance.now() - t).toBeLessThan(3000);
    // The same shapes, short, across the 15-digit split of the exponent.
    for (const n of [0, 1, 14, 15, 16, 40]) for (const [real, model, diffs] of quadratic(n)) expect(one(real, model), `${real} ${model}`).toBe(diffs);
  });
  // F15 review F1: compare reads the printed text only. JSON.stringify of a number past 2^53 prints the shortest decimal
  // that rounds to the double, so the integer the source computed is gone before compare runs; BigInt(result) keeps it.
  test("F15 review F1: a runner's JSON.stringify of an unsafe integer hides the value; an exact encoding shows it", () => {
    const run = (mode: string) => {
      const r = spawnSync("node", [join(fixtures, "real.mjs"), mode], { input: "0\n", encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      return outputLines(r.stdout);
    };
    const stringified = run("stringify");
    const exact = run("exact");
    expect(stringified).toEqual(["1000000000000000100"]);
    expect(exact).toEqual(["1000000000000000128"]);
    // The double holds ...128: a model of the exact result differs from the stringified text, the lost value passes.
    expect(compareOutputs(["0"], stringified, ["1000000000000000128"], "real", "model")).toHaveLength(1);
    expect(compareOutputs(["0"], stringified, ["1000000000000000100"], "real", "model")).toHaveLength(0);
    expect(compareOutputs(["0"], exact, ["1000000000000000128"], "real", "model")).toHaveLength(0);
    expect(compareOutputs(["0"], exact, ["1000000000000000100"], "real", "model")).toHaveLength(1);
  });

  test("a lossy input adapter can hide a wrong model despite exact output comparison", () => {
    const wrongModel = (BigInt(generated) - 1n).toString();
    for (const result of printed) {
      expect(result).toBe("9007199254740992");
      expect(one(result, wrongModel)).toBe(0);
      expect(one(generated, wrongModel)).toBe(1);
    }
  });

  // F15: numbers compare as exact decimal values, not as the doubles JSON.parse rounds them to.
  test("F15: adjacent integers beyond 2^53 differ, also inside objects and arrays", () => {
    expect(one("9007199254740993", "9007199254740992")).toBe(1);
    expect(one("-9007199254740993", "-9007199254740992")).toBe(1);
    expect(one('{"a":[12345678901234567890]}', '{"a":[12345678901234567891]}')).toBe(1);
    expect(one('{"a":[12345678901234567890]}', '{"a":[12345678901234567890]}')).toBe(0);
  });
  test("F15: numbers that round to the same double, to 0 or to Infinity differ", () => {
    expect(one("0.1", "0.10000000000000000001")).toBe(1);
    expect(one("1e-400", "0")).toBe(1);
    expect(one("1e400", "2e400")).toBe(1);
    expect(one("1e400", "1e+400")).toBe(0);
  });
  test("F15: the same value in another notation is no difference; -0 equals 0", () => {
    for (const [a, b] of [["100", "1e2"], ["100", "1.00E+2"], ["1.5", "15e-1"], ["0", "-0"], ["0", "0.000e7"], ["-0.0", "0e-9"], ["12", "0.12e002"], ["7", "7.000"]])
      expect(one(a, b), `${a} ${b}`).toBe(0);
  });
  test("F15: a string never equals a number", () => {
    expect(one('"1"', "1")).toBe(1);
    expect(one('["9007199254740993"]', "[9007199254740993]")).toBe(1);
    // A string that looks like the tagged form of a number stays a string.
    expect(one('"n1e0"', "1")).toBe(1);
    expect(one('"n0"', "0")).toBe(1);
    expect(one('{"k":"n0"}', '{"k":0}')).toBe(1);
  });
  test("F15: object keys keep JSON.parse's meaning: order ignored, last duplicate wins, __proto__ is a plain key", () => {
    expect(one('{"a":1,"b":2}', '{"b":2,"a":1}')).toBe(0);
    expect(one('{"a":1,"a":2}', '{"a":2}')).toBe(0);
    expect(one('{"a":1,"a":2}', '{"a":1}')).toBe(1);
    expect(one('{"__proto__":1}', '{"__proto__":2}')).toBe(1);
    expect(one('{"__proto__":1}', "{}")).toBe(1);
    expect(one('{"a":1}', '{"a":1,"b":2}')).toBe(1);
    expect(one("[1,2]", "[2,1]")).toBe(1);
  });
  test("F15: an exponent of a million digits is compared without building the number", () => {
    const big = "1".repeat(1_000_000);
    const t = performance.now();
    expect(one(`1e${big}`, `10e${big.slice(0, -1)}0`)).toBe(0);
    expect(one(`1e${big}`, `1e${big.slice(0, -1)}2`)).toBe(1);
    expect(one(`1e-${big}`, `0.1e-${big.slice(0, -1)}0`)).toBe(0);
    expect(one(`1e${big}`, `1e-${big}`)).toBe(1);
    expect(performance.now() - t).toBeLessThan(2000);
  });
  test("F15: exponents just across a power of ten compare by value (carry and borrow in the exponent text)", () => {
    for (const nines of [15, 16, 30, 100]) {
      const n9 = "9".repeat(nines);
      const p10 = `1${"0".repeat(nines)}`;
      for (const [a, b] of [[`10e${n9}`, `1e${p10}`], [`1e${n9}`, `0.1e${p10}`], [`1e-${p10}`, `0.1e-${n9}`], [`10e-${p10}`, `1e-${n9}`], [`10e1${n9}`, `1e2${p10.slice(1)}`], [`10e-2${p10.slice(1)}`, `1e-1${n9}`]]) {
        expect(one(a, b), `${a} ${b}`).toBe(0);
        expect(one(a, `-${b}`), `${a} -${b}`).toBe(1);
      }
      expect(one(`1e${n9}`, `1e${p10}`)).toBe(1);
    }
  });
  test("F15: malformed numbers and trailing text are a setup error", () => {
    for (const bad of ["01", "1.", ".5", "+1", "1e", "1e+", "-", "NaN", "Infinity", "0x10", "1 2", "[1,]", '{"a":1,}', "1_000"])
      expect(() => compareOutputs(["0"], ["1"], [bad], "real", "model"), bad).toThrow(/model: line 1 is not JSON/);
  });

  // A number as an integer m times 10^k, written in random equivalent notations.
  type Scaled = { m: bigint; k: bigint };
  const notation = (m: bigint, k: bigint, shift: number, lead: number, upper: boolean, plus: boolean): string => {
    const neg = m < 0n;
    const digits = (neg ? -m : m).toString();
    // Move the decimal point shift places left and add shift to the exponent: the same value.
    const padded = digits.padStart(shift + 1, "0");
    const int = padded.slice(0, padded.length - shift);
    const frac = padded.slice(padded.length - shift);
    const e = k + BigInt(shift);
    const abs = e < 0n ? -e : e;
    const exp = e === 0n && !plus && lead === 0 ? "" : `${upper ? "E" : "e"}${e < 0n ? "-" : plus ? "+" : ""}${"0".repeat(lead)}${abs}`;
    return `${neg ? "-" : ""}${int}${frac ? `.${frac}` : ""}${exp}`;
  };
  // Exponents near +-10^n (n 13 to 40) reach the carries and borrows of long exponent text; small ones the plain cases.
  const exponent = fc.oneof(
    fc.integer({ min: -30, max: 30 }).map(BigInt),
    fc.tuple(fc.integer({ min: 13, max: 40 }), fc.integer({ min: -60, max: 60 }), fc.boolean()).map(([n, off, neg]) => (neg ? -1n : 1n) * (10n ** BigInt(n) + BigInt(off))),
  );
  const scaled = fc.record({
    m: fc.oneof(fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n }), fc.bigInt({ min: -1000n, max: 1000n }), fc.constantFrom(2n ** 53n, 2n ** 53n + 1n, -(2n ** 53n) - 1n, 0n)),
    k: exponent,
  });
  const written = (v: Scaled) =>
    fc.tuple(fc.nat(40), fc.nat(3), fc.boolean(), fc.boolean()).map(([shift, lead, upper, plus]) => notation(v.m, v.k, shift, lead, upper, plus));
  // Independent oracle: m1 * 10^k1 and m2 * 10^k2 compared as BigInt integers scaled to the smaller exponent; with
  // |m| <= 10^30 two nonzero values whose exponents differ by more than 40 are never equal.
  const sameValue = (a: Scaled, b: Scaled) => {
    if (a.m === 0n || b.m === 0n) return a.m === b.m;
    const d = a.k - b.k;
    if (d > 40n || d < -40n) return false;
    return d >= 0n ? a.m * 10n ** d === b.m : a.m === b.m * 10n ** -d;
  };
  test("F15: two written numbers are no difference exactly when their exact values are equal", () => {
    const pair = fc.oneof(
      fc.tuple(scaled, scaled),
      scaled.map((a) => [a, a] as const),
      scaled.map((a) => [a, { m: a.m * 10n, k: a.k - 1n }] as const),
      scaled.map((a) => [a, { m: a.m * 1000n, k: a.k - 3n }] as const),
      scaled.map((a) => [a, { m: a.m + 1n, k: a.k }] as const),
      scaled.map((a) => [a, { m: a.m, k: a.k + 1n }] as const),
      scaled.map((a) => [a, { m: -a.m, k: a.k }] as const),
    );
    fc.assert(fc.property(pair.chain(([a, b]) => fc.tuple(fc.constant(a), fc.constant(b), written(a), written(b), fc.boolean())), ([a, b, wa, wb, wrap]) => {
      const [ra, rb] = wrap ? [`{"x":[${wa}]}`, `{"x":[${wb}]}`] : [wa, wb];
      expect(() => JSON.parse(ra)).not.toThrow();
      expect(one(ra, rb)).toBe(sameValue(a, b) ? 0 : 1);
    }));
  });
});

describe("exitCode", () => {
  // The documented table (SKILL.md "Exit codes"): any error gives 2; no error and any finding gives 1; else 0.
  test.each<[Outcome[], number]>([
    [[], 0], [["ok"], 0], [["ok", "ok"], 0], [["finding"], 1], [["ok", "finding"], 1], [["error"], 2],
    [["finding", "error"], 2], [["error", "finding"], 2], [["ok", "error", "ok"], 2],
  ])("%j gives %d", (os, code) => expect(exitCode(os)).toBe(code));
  test("does not depend on order", () => {
    fc.assert(fc.property(fc.array(fc.constantFrom<Outcome>("ok", "finding", "error")), (os) => {
      expect(exitCode([...os].reverse())).toBe(exitCode(os));
      expect(exitCode([...os].sort())).toBe(exitCode(os));
    }));
  });
});

describe("checkManifest", () => {
  const good = () => ({ format: "lean-check", version: 1, targets: { t: {
    rule: "r", source: { file: "a.ts", from: 1, to: 2 }, spec: "lean-check/lean/S.lean",
    model: { function: "N.f", runner: "f-model", wrongModule: "N.Wrong" }, generator: ["g"], real: ["r"], wrong: { w: { real: ["w"], lean: "N.Wrong.w" } }, approved: {},
  } } });
  test("accepts the documented shape and names the bad field otherwise", () => {
    expect(() => checkManifest(good())).not.toThrow();
    const cases: [(m: any) => void, RegExp][] = [
      [(m) => (m.version = 2), /bad version: 2/],
      [(m) => (m.format = "x"), /bad format/],
      [(m) => (m.targets = []), /bad targets/],
      [(m) => (m.targets["a b"] = m.targets.t), /bad target name: "a b"/],
      [(m) => (m.targets.t.wrong = {}), /bad targets.t.wrong/],
      // A wrong version names both its real-code command and its Lean function (repair: wrong-free).
      [(m) => (m.targets.t.wrong = { w: ["w"] }), /bad targets.t.wrong.w/],
      [(m) => (m.targets.t.wrong = { w: { real: ["w"] } }), /bad targets.t.wrong.w/],
      [(m) => (m.targets.t.wrong = { w: { real: ["w"], lean: "a b" } }), /bad targets.t.wrong.w/],
      [(m) => (m.targets.t.wrong = { "w x": { real: ["w"], lean: "N.w" } }), /bad targets.t.wrong name: "w x"/],
      [(m) => (m.targets.t.real = []), /bad targets.t.real/],
      [(m) => (m.targets.t.real = ["x", 3]), /bad targets.t.real/],
      [(m) => (m.targets.t.source.to = 0), /bad targets.t.source/],
      [(m) => (m.targets.t.source.sha256 = "abc"), /bad targets.t.source.sha256/],
      // Copied ranges (trial 2, problem 3): optional, each a range like source.
      [(m) => (m.targets.t.source.also = {}), /bad targets.t.source.also/],
      [(m) => (m.targets.t.source.also = [{ file: "b.ts", from: 3, to: 2 }]), /bad targets.t.source.also\[0\]/],
      [(m) => (m.targets.t.source.also = [{ file: "b.ts", from: 1, to: 2, sha256: "x" }]), /bad targets.t.source.also\[0\].sha256/],
      [(m) => (m.targets.t.spec = "S.txt"), /bad targets.t.spec/],
      // A spec path whose module is not a plain dotted name (fourth review: «» quoting) names another file than lake compiles.
      [(m) => (m.targets.t.spec = "lean-check/lean/N/«S».lean"), /bad targets.t.spec/],
      [(m) => (m.targets.t.spec = "N/S.lean"), /bad targets.t.spec/],
      [(m) => (m.targets.t.model = ["x"]), /bad targets.t.model/],
      [(m) => (m.targets.t.model.function = "a b"), /bad targets.t.model.function/],
      [(m) => (m.targets.t.model.runner = "a/b"), /bad targets.t.model.runner/],
      [(m) => (m.targets.t.approved.x = "nothex"), /bad targets.t.approved.x/],
      [(m) => (m.targets.t.approved.x = { hash: "a".repeat(64), date: "2026-12-01" }), /bad targets.t.approved.x/],
    ];
    for (const [edit, msg] of cases) {
      const m = good(); edit(m);
      expect(() => checkManifest(m)).toThrow(msg);
    }
    const m = good(); delete (m.targets.t as any).approved;
    expect(checkManifest(m).targets.t.approved).toEqual({});
  });
  test("checkSource needs only the source", () => {
    const raw = { format: "lean-check", version: 1, targets: { t: { source: { file: "a.ts", from: 2, to: 3 } } } };
    expect(checkSource(raw, "t")).toEqual({ file: "a.ts", from: 2, to: 3 });
    expect(() => checkSource(raw, "u")).toThrow(/bad targets.u/);
  });
  test("checkSources (drift) needs only every target's source, so drift runs right after step 1", () => {
    const raw = { format: "lean-check", version: 1, targets: { t: { rule: "r", source: { file: "a.ts", from: 2, to: 3 } } } };
    expect(checkSources(raw)).toEqual({ t: { file: "a.ts", from: 2, to: 3 } });
    expect(() => checkSources({ ...raw, version: 2 })).toThrow(/bad version/);
  });
});

describe("generateRunner (the runner lean-check owns)", () => {
  const leanName = fc.stringMatching(/^[A-Z][a-z]{0,4}(\.[a-z][A-Za-z]{0,4}){1,2}$/);
  const wrongs = fc.uniqueArray(fc.tuple(fc.stringMatching(/^[a-z][a-z0-9-]{0,6}$/), leanName), { selector: (x) => x[0], maxLength: 5 });
  test("main runs the model with no argument and exactly the mapped Lean function for each wrong name, nothing else", () => {
    fc.assert(fc.property(leanName, wrongs, (fn, ws) => {
      const t = { model: { function: fn, runner: "r-model", wrongModule: "N.Wrong" }, wrong: Object.fromEntries(ws.map(([k, l]) => [k, { real: ["x"], lean: l }])) };
      const text = generateRunner("t", t);
      const arms = text.split("\n").filter((l) => l.startsWith("  | "));
      expect(arms[0]).toBe(`  | [] => leanCheckRun (leanCheckLine ${fn})`);
      expect(arms.slice(1, -1)).toEqual(ws.map(([k, l]) => `  | ["${k}"] => leanCheckRun (leanCheckLine ${l})`));
      expect(arms.at(-1)).toMatch(/^  \| _ => do IO.eprintln/);
      // Only the wrong module: the runner builds at step 3, before Spec.lean exists (third review, step 3).
      expect(text).toContain("import Lean.Data.Json\nimport N.Wrong\n\n");
      expect(text).not.toContain("Spec");
      expect(generateRunner("t", t)).toBe(text);
    }));
  });
  // Third review property list: a name the manifest accepts is written verbatim and calls exactly that function.
  test("a model or wrong function name either fails checkManifest or is a plain Lean name the runner calls verbatim", () => {
    const unit = fc.constantFrom("a", "Z", "_", "'", "1", ".", " ", ")", "(", "-", "«", "»", "é", "π", "!", "?", "/");
    fc.assert(fc.property(fc.string({ unit, minLength: 0, maxLength: 10 }), (fn) => {
      const m = { format: "lean-check", version: 1, targets: { t: {
        rule: "r", source: { file: "a.ts", from: 1, to: 2 }, spec: "lean-check/lean/S.lean",
        model: { function: fn, runner: "f-model", wrongModule: "N.Wrong" }, generator: ["g"], real: ["r"], wrong: { w: { real: ["w"], lean: fn } }, approved: {},
      } } };
      let accepted = true;
      try { checkManifest(m); } catch { accepted = false; }
      expect(accepted).toBe(isLeanName(fn));
      if (!accepted) return;
      // A plain identifier part: a letter or _ first, then letters, digits, _ ' ! ?; parts joined by single dots.
      expect(fn.split(".").every((p) => /^[\p{L}_][\p{L}\p{N}_'!?]*$/u.test(p))).toBe(true);
      const text = generateRunner("t", m.targets.t as any);
      expect(text).toContain(`  | [] => leanCheckRun (leanCheckLine ${fn})\n`);
      expect(text).toContain(`  | ["w"] => leanCheckRun (leanCheckLine ${fn})\n`);
    }));
    for (const bad of ["a)", "x--y", "«a b»", "a..b", ".a", "a.", "1a", "a b"]) expect(isLeanName(bad), bad).toBe(false);
  });
});

describe("moduleOfPath and pathOfModule", () => {
  // Third review property list: the spec path and the module name map back and forth for dotted names.
  test("moduleOfPath(pathOfModule(m)) is m for every dotted module name", () => {
    const part = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_']{0,5}$/);
    fc.assert(fc.property(fc.array(part, { minLength: 1, maxLength: 5 }), (parts) => {
      const m = parts.join(".");
      expect(moduleOfPath(pathOfModule(m))).toBe(m);
    }));
    expect(moduleOfPath("src/A.lean")).toBeUndefined();
    expect(moduleOfPath("lean-check/lean/A.txt")).toBeUndefined();
  });
});

describe("duplicateShortNames (approvals are keyed by short name)", () => {
  // Third review: A.foo and B.foo would share one approval record, so such claims are refused.
  test("returns exactly the short names that more than one claim has", () => {
    const name = fc.tuple(fc.constantFrom("A", "B", "A.C"), fc.constantFrom("foo", "bar", "baz")).map(([ns, s]) => `${ns}.${s}`);
    fc.assert(fc.property(fc.array(name, { maxLength: 8 }), (names) => {
      const count = (s: string) => names.filter((n) => n.split(".").pop() === s).length;
      const expected = ["foo", "bar", "baz"].filter((s) => count(s) > 1).sort();
      expect(duplicateShortNames(names).sort()).toEqual(expected);
    }));
  });
});

describe("lakefile.toml (leanExe and the keys lean-check reads)", () => {
  // Third review property list: leanExe returns the root lake builds, for every quoting, spacing and comment form of the
  // subset; srcDir, unknown keys and TOML forms outside the subset are refused (exit 2) instead of guessed.
  const ident = fc.stringMatching(/^[A-Za-z][A-Za-z0-9_-]{0,6}$/);
  const modName = fc.array(fc.stringMatching(/^[A-Z][a-z]{0,4}$/), { minLength: 1, maxLength: 3 }).map((p) => p.join("."));
  const quote = (v: string, single: boolean) => (single ? `'${v}'` : JSON.stringify(v));
  const exeArb = fc.record({ name: ident, root: modName, exeName: fc.option(ident, { nil: undefined }), single: fc.boolean(), spaced: fc.boolean(), comment: fc.boolean() });
  const render = (pkg: string, exes: { name: string; root: string; exeName?: string; single: boolean; spaced: boolean; comment: boolean }[]) =>
    [`name = ${JSON.stringify(pkg)}`, 'defaultTargets = ["Checks", \'x\']', "", "[[lean_lib]]", 'name = "Checks"', "roots = ['Checks']",
      ...exes.flatMap((e) => [
        "", e.spaced ? "[[ lean_exe ]]" : "[[lean_exe]]", `name = ${quote(e.name, e.single)}`, ...(e.comment ? ["# a comment"] : []),
        `root${e.spaced ? "   =   " : " = "}${quote(e.root, !e.single)}${e.comment ? "  # the runner" : ""}`,
        ...(e.exeName ? [`exeName = ${quote(e.exeName, e.single)}`] : []),
      ])].join("\n") + "\n";
  test("leanExe returns the root and exe name of the first [[lean_exe]] with that name, in every form of the subset", () => {
    fc.assert(fc.property(ident, fc.array(exeArb, { maxLength: 4 }), ident, (pkg, exes, probe) => {
      const toml = render(pkg, exes);
      for (const name of [...exes.map((e) => e.name), probe]) {
        const e = exes.find((x) => x.name === name);
        expect(leanExe(toml, name)).toEqual(e ? { root: e.root, exeName: e.exeName ?? e.name } : undefined);
      }
    }));
  });
  test("srcDir anywhere, an unknown key or table, and TOML forms outside the subset are refused, naming the line", () => {
    const base = 'name = "checks"\ndefaultTargets = ["Checks"]\n\n[[lean_lib]]\nname = "Checks"\n\n[[lean_exe]]\nname = "m"\nroot = "Checks.Main"\n';
    expect(leanExe(base, "m")).toEqual({ root: "Checks.Main", exeName: "m" });
    const lines = base.split("\n");
    fc.assert(fc.property(fc.integer({ min: 1, max: lines.length - 1 }), fc.constantFrom('"alt"', "'alt'", '"."'), (at, v) => {
      const toml = [...lines.slice(0, at), `srcDir = ${v}`, ...lines.slice(at)].join("\n");
      expect(() => leanExe(toml, "m")).toThrow(/key srcDir is refused/);
    }));
    const refused: [string, RegExp][] = [
      ['moreLinkArgs = ["-x"]', /line 10: key moreLinkArgs in \[\[lean_exe\]\] is not read/],
      ['[[lean_exe]]\nname = "m2"\nroot = "A"\nsupportInterpreter = true', /key supportInterpreter in \[\[lean_exe\]\] is not read/],
      ['[[require]]\nname = "mathlib"', /table \[\[require\]\] is not read/],
      ["[leanOptions]\nautoImplicit = false", /table \[leanOptions\] is not read/],
      ['exeName = """\n[[lean_exe]]\nname = "m"\nroot = "Evil"\n"""', /multi-line strings are not read/],
      ["[[lean_lib]]\nname = 'L'\nroots = '''A'''", /multi-line strings are not read/],
      ['[[lean_exe]]\nname = "n"\nroot = { a = 1 }', /value not read/],
      ['lean_exe.root = "Evil"', /not a plain key = value line/],
      ['"name" = "y"', /not a plain key = value line/],
      ['[[lean_exe]]\nname = "n"\nroot = "A" "B"', /text after the value of root/],
      ['[[lean_exe]]\nname = "n"\nname = "o"', /key name given twice/],
      // Fourth review: a «»-quoted root names another file than the one lean-check checks.
      ['[[lean_exe]]\nname = "n"\nroot = "A.«B».Main"', /root is not a plain Lean module name/],
      ['[[lean_lib]]\nname = "L"\nroots = ["A", "«B»"]', /roots is not a plain Lean module name/],
    ];
    for (const [extra, msg] of refused) expect(() => leanExe(base + extra + "\n", "m"), extra).toThrow(msg);
    expect(() => leanExe(`moreLinkArgs = ["-x"]\n${base}`, "m")).toThrow(/line 1: key moreLinkArgs in the package is not read/);
  });
});

test("a private Lean input stays byte-identical across in-place edits and Undo, including linked sources", async () => {
  const bytes = fc.array(fc.integer({ min: 0, max: 255 }));
  await fc.assert(fc.asyncProperty(bytes, bytes, fc.boolean(), async (original, edit, linked) => {
    const dir = temp();
    writeFileSync(join(dir, "lakefile.toml"), 'name = "x"\n');
    const path = join(dir, "M.lean");
    if (linked) symlinkSync(join(dir, "target"), path);
    const before = Buffer.from(original);
    const during = Buffer.concat([before, Buffer.from([0, ...edit])]);
    writeFileSync(path, before);
    await withSnapshot(dir, async snapshot => {
      writeFileSync(path, during);
      expect(readFileSync(join(snapshot.dir, "M.lean"))).toEqual(before);
      expect(snapshot.changed()).toBe(true);
      writeFileSync(path, before);
      expect(snapshot.changed()).toBe(false);
    });
  }));
});

// ---- end to end, with stand-in project commands, a stand-in lean and lake, and a stand-in statechart.
// The stand-in lake answers `lake env lean --run Inspect.lean ...` with lean-check/lean/inspect.json, written here
// in the shape Inspect.lean prints for a real claim with a derived, matching companion (no `True` companions).

const claimFacts = () => ({
  format: "lean-check-inspect", version: 4, wrongFunctions: ["N.Wrong.triple"], wrongMissing: [] as string[],
  unsafe: [] as { name: string; kind: string }[], initializers: [] as string[], axioms: [] as { name: string; axioms: string[] }[], json: [] as string[], csimp: [] as string[],
  theorems: [
    { name: "N.f_doubles", line: 1, endLine: 2, key: "k1", doc: "f doubles.", claim: true, mentionsModel: true,
      statement: "∀ (x : Int), 0 ≤ x → N.f x = x + x",
      explicit: "∀ (x : Int), @LE.le Int Int.instLEInt 0 x → @Eq Int (N.f x) (@HAdd.hAdd Int Int Int (@instHAdd Int Int.instAdd) x x)",
      witness: { needed: true, name: "N.f_doubles_witness", expected: "∃ x, 0 ≤ x", present: true, matches: true },
      rejects: { name: "N.f_doubles_rejects", expected: "¬∀ (x : Int), 0 ≤ x → N.Wrong.triple x = x + x", present: true, matches: true, wrong: ["N.Wrong.triple"] } },
    { name: "N.f_doubles_witness", line: 5, endLine: 6, key: "k2", doc: null, claim: false, statement: "∃ x, 0 ≤ x", explicit: "Exists fun x => 0 ≤ x" },
    { name: "N.f_doubles_rejects", line: 7, endLine: 8, key: "k3", doc: null, claim: false, statement: "¬∀ (x : Int), 0 ≤ x → N.Wrong.triple x = x + x", explicit: "Not ..." },
  ],
});
type FactsJson = ReturnType<typeof claimFacts>;

type Run = { code: number; out: string };
type Project = {
  dir: string; base: string; run: (...args: string[]) => Run; write: (p: string, s: string, mode?: number) => void; facts: (f: (x: FactsJson) => void) => void;
  /** How many theorems the stand-in statechart audited, and how many times it ran. */
  runs: () => number; calls: () => number;
  /** run with these variables added to (or, when undefined, removed from) the environment. */
  runWith: (env: Record<string, string | undefined>, ...args: string[]) => Run;
};
function project(): Project {
  const base = temp();
  // The tool finds statechart beside its own folder: copy it and put a stand-in statechart next to it. statechart's
  // own Lean setup (lean/setup.ts, lean/run.ts), which lean-check asks before it reuses a verdict, is the real one.
  cpSync(scripts, join(base, "skills/lean-check/scripts"), { recursive: true });
  const statechartScripts = join(repo, "skills/statechart/scripts");
  cpSync(statechartScripts, join(base, "skills/statechart/scripts"), { recursive: true, filter: (src) => src !== join(statechartScripts, "test") });
  const write = (p: string, s: string, mode = 0o644) => { mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, s); chmodSync(p, mode); };
  // Stand-in statechart (its Lean mode, FILE THEOREM... --out DIR): a theorem is a finding when the spec holds sorry,
  // else clean; with one theorem the three files the owner reads go into DIR, with several into a folder each, named by
  // position, beside verdicts.json. Each audited theorem adds a line to base/statechart-runs and each run one to
  // base/statechart-calls (outside statechart's scripts, which are part of the audit key); base/statechart-error makes it
  // fail with exit 2 (an error, then its usage text, as statechart prints), base/statechart-touch makes it edit
  // N/Other.lean, a module beside the spec, while it runs, and base/statechart-touch-lakefile write N/lakefile.toml.
  // It writes the folder lean-check names in STATECHART_LEAN_RUN_DIR to base/statechart-run-dir, and runs
  // base/statechart-during with sh in lean-check/lean.
  write(join(base, "skills/statechart/scripts/statechart"), `#!/bin/sh
base=$(dirname "$0")/../../..
spec=$1; shift; ths=; while [ "$1" != --out ]; do ths="$ths $1"; shift; done; out=$2
echo call >> "$base/statechart-calls"
if [ -f "$base/edit-undo" ]; then
  live="$base/proj/lean-check/lean/N/S.lean"
  cp "$live" "$base/initial"
  echo '-- sorry' >> "$live"
fi
if [ -f "$base/statechart-error" ]; then printf 'boom\\n\\nUsage: statechart ...\\n' >&2; for i in 1 2 3 4 5 6 7 8 9 10 11; do echo "  usage line $i" >&2; done; exit 2; fi
if [ -f "$base/statechart-touch" ]; then echo "-- edited during the audit" >> "$(dirname "$spec")/Other.lean"; fi
if [ -f "$base/statechart-touch-lake" ]; then echo "# edited during the audit" >> "$base/bin/lake"; fi
if [ -f "$base/statechart-touch-lakefile" ]; then echo 'name = "nested"' > "$(dirname "$spec")/lakefile.toml"; fi
echo "\${STATECHART_LEAN_RUN_DIR-unset}" > "$base/statechart-run-dir"
if [ -f "$base/statechart-during" ]; then (cd "$STATECHART_LEAN_RUN_DIR" && sh "$base/statechart-during"); fi
n=$(echo $ths | wc -w); code=0; exits=; i=0
for th in $ths; do
  echo "$th" >> "$base/statechart-runs"
  d=$out; [ "$n" -eq 1 ] || d=$out/$i; i=$((i + 1)); mkdir -p "$d"
  printf 'flowchart TD\\n' > "$d/lemmas.mmd"; printf 'flowchart TD\\n' > "$d/proof.mmd"
  if grep -q sorry "$spec"; then printf '# %s\\n\\nUnproven gap (sorry).\\n' "$th" > "$d/report.md"; e=1; code=1
  else printf '# %s\\n\\nClean.\\n' "$th" > "$d/report.md"; e=0; fi
  exits="$exits\\"$th\\": $e, "
done
if [ -f "$base/edit-undo" ]; then mv "$base/initial" "$live"; fi
[ "$n" -eq 1 ] || printf '{%s"": 0}\\n' "$exits" > "$out/verdicts.json"
exit $code
`, 0o755);
  const bin = join(base, "bin");
  // Like elan, the stand-ins are the version that lean-toolchain in the working folder names, and the default 4.30.0
  // (no version lean-check runs) elsewhere. ./lean-version, when present, stands for another build (another toolchain).
  const tcVersion = "v=$(sed -n 's/^leanprover\\/lean4:v//p' lean-toolchain 2>/dev/null); v=${v:-4.30.0}";
  // lean --print-prefix names the toolchain folder above its own bin, links resolved, as Lean does.
  write(join(bin, "lean"), `#!/bin/sh\n[ "$1" = --print-prefix ] && { cd -P "$(dirname "$0")/.." && pwd; exit 0; }\n${tcVersion}\ncat "$(dirname "$0")/lean-version" 2>/dev/null || echo "Lean (version $v, stand-in)"\n`, 0o755);
  write(join(bin, "lake"), [
    "#!/bin/sh",
    tcVersion,
    "case \"$1\" in",
    "  --version) echo \"Lake version 5.0.0 (Lean version $v)\" ;;",
    // A build writes the spec module's Lake trace, whose depHash stands for the spec and its imports (here: N/S.lean).
    `  build) pwd > "$TEST_BASE/build-dir"; if [ -f "$TEST_BASE/proj/lean-check/lean/BUILD_FAIL" ]; then echo 'error: Spec.lean:3:2: type mismatch'; exit 1; fi`,
    "         mkdir -p .lake/build/lib/lean/N; printf '{\"depHash\": \"%s\"}' \"$(cksum < N/S.lean | cut -d' ' -f1)\" > .lake/build/lib/lean/N/S.trace ;;",
    // lake query MOD:olean prints where Lake keeps the module's .olean (the trace lies beside it).
    "  query) m=${2%:olean}; echo \"$PWD/.lake/build/lib/lean/$(echo \"$m\" | tr . /).olean\" ;;",
    // lake --dir EMPTY env prints the environment Lake runs with: LEAN is the Lean it builds, runs and inspects with
    // (../bin/lake-lean names another one; ../bin/lake-env-fail stands for a Lake that finds none).
    "  --dir) if [ -f \"$(dirname \"$0\")/lake-env-fail\" ]; then echo 'error: could not detect a Lean installation' >&2; exit 1; fi",
    "         echo \"LEAN=$(cat \"$(dirname \"$0\")/lake-lean\" 2>/dev/null || echo \"$(dirname \"$0\")/lean\")\" ;;",
    '  env) d="$TEST_BASE/proj/lean-check/lean"; cat "$d/inspect.json"; if [ -f "$d/after-inspect" ]; then cat "$d/after-inspect" >> "$d/N/S.lean"; fi ;;',
    // lake exe RUNNER [WRONG]: the model (factor in ./factor, default 2) or a wrong version's Lean function (./factor-WRONG).
    "  exe) shift; shift; cd \"$TEST_BASE/proj/lean-check/lean\" || exit 1; if [ -f MODEL_BAD ]; then cat >/dev/null; for i in 1 2 3 4 5 6 7; do echo '{nope'; done; exit 0; fi",
    "       f=factor${1:+-$1}; k=$(cat \"$f\" 2>/dev/null || echo 2); exec node ../../runner.mjs \"$k\" ;;",
    "esac", ""].join("\n"), 0o755);
  const dir = join(base, "proj");
  const w = (p: string, s: string, mode = 0o644) => write(join(dir, p), s, mode);
  w("src/f.ts", "// header\nexport const f = (x: number) => x * 2;\n// footer\n");
  w("gen.mjs", "for (let i = -3; i <= 3; i++) console.log(JSON.stringify({ x: i }));\n");
  // Runner: node runner.mjs FACTOR reads {x} lines and prints {y: x*FACTOR}.
  w("runner.mjs", "import { readFileSync } from 'node:fs';\nconst k = Number(process.argv[2]);\nfor (const l of readFileSync(0, 'utf8').split('\\n')) if (l) console.log(JSON.stringify({ y: JSON.parse(l).x * k }));\n");
  w("lean-check/lean/lakefile.toml", 'name = "x"\n\n[[lean_exe]]\nname = "f-model"\nroot = "N.Main"\n');
  w("lean-check/lean/lean-toolchain", "leanprover/lean4:v4.37.1\n");
  // What lake exe runs: the model doubles, like the real code; the Lean wrong version triple triples.
  w("lean-check/lean/factor-triple", "3");
  w("lean-check/lean/N/S.lean", "/-- f doubles. -/\ntheorem f_doubles (x : Int) (h : 0 ≤ x) : f x = x + x := by omega\n");
  w("lean-check/lean/inspect.json", JSON.stringify(claimFacts()));
  w("lean-check/manifest.json", JSON.stringify({ format: "lean-check", version: 1, targets: { f: {
    rule: "f doubles its input.", source: { file: "src/f.ts", from: 2, to: 2 }, spec: "lean-check/lean/N/S.lean",
    model: { function: "N.f", runner: "f-model", wrongModule: "N.Wrong" },
    generator: ["node", "gen.mjs"], real: ["node", "runner.mjs", "2"], wrong: { triple: { real: ["node", "runner.mjs", "3"], lean: "N.Wrong.triple" } }, approved: {},
  } } }, null, 2));
  const runWith = (extra: Record<string, string | undefined>, ...args: string[]): Run => {
    const env: NodeJS.ProcessEnv = { ...process.env, TEST_BASE: base, PATH: `${bin}:${process.env.PATH}`, XDG_CACHE_HOME: join(base, "cache") };
    for (const [k, v] of Object.entries(extra)) { if (v === undefined) delete env[k]; else env[k] = v; }
    const r = spawnSync(join(base, "skills/lean-check/scripts/lean-check"), args, { cwd: dir, encoding: "utf8", env });
    return { code: r.status ?? -1, out: r.stdout + r.stderr };
  };
  const run = (...args: string[]): Run => runWith({}, ...args);
  const facts = (f: (x: FactsJson) => void) => {
    const x = JSON.parse(readFileSync(join(dir, "lean-check/lean/inspect.json"), "utf8")); f(x);
    writeFileSync(join(dir, "lean-check/lean/inspect.json"), JSON.stringify(x));
  };
  if (run("runner", "f").code !== 0) throw new Error("runner f failed");
  const count = (f: string) => (existsSync(join(base, f)) ? readFileSync(join(base, f), "utf8").split("\n").filter(Boolean).length : 0);
  return { dir, base, run, runWith, write: w, facts, runs: () => count("statechart-runs"), calls: () => count("statechart-calls") };
}
const editManifest = (dir: string, f: (t: any) => void) => {
  const p = join(dir, "lean-check/manifest.json");
  const m = JSON.parse(readFileSync(p, "utf8")); f(m.targets.f); writeFileSync(p, JSON.stringify(m));
};
const modelFactor = (p: Project, k: number) => p.write("lean-check/lean/factor", String(k));
const addSame = (p: Project) => { editManifest(p.dir, (t) => (t.wrong.same = { real: ["node", "runner.mjs", "2"], lean: "N.Wrong.same" })); p.run("runner", "f"); };

describe("compare (end to end with stand-in commands)", () => {
  test("holds when model and real agree and every wrong version differs", SPAWNS, () => {
    const p = project();
    const r = p.run("compare", "f");
    expect(r.out).toContain("compare: 7 cases, no difference");
    expect(r.out).toContain("wrong version triple: real command and triple agree on 7 cases");
    expect(r.out).toContain("wrong version triple: 6 of 7 cases differ from the model");
    expect(r.code).toBe(0);
  });

  test("a model that differs gives exit 1 with input, real output and model output", SPAWNS, () => {
    const p = project();
    modelFactor(p, -2);
    const r = p.run("compare", "f");
    expect(r.code).toBe(1);
    expect(r.out).toContain('input {"x":-3}');
    expect(r.out).toContain('real: {"y":-6}');
    expect(r.out).toContain('model: {"y":6}');
  });

  // Regression: with the input on a pipe, a command that reads stdin with readFileSync(0) hung now and then
  // (macOS, Node 24, about 1 in 80 runs under load). A regular file as stdin cannot hang that way.
  test("the real command gets its input as a regular file, not a pipe", SPAWNS, () => {
    const p = project();
    p.write("file-stdin.mjs", "import { fstatSync } from 'node:fs';\nif (!fstatSync(0).isFile()) { console.error('stdin is not a file'); process.exit(3); }\nawait import('./runner.mjs');\n");
    editManifest(p.dir, (t) => (t.real = ["node", "file-stdin.mjs", "2"]));
    const r = p.run("compare", "f");
    expect(r.out).toContain("compare: 7 cases, no difference");
    expect(r.code).toBe(0);
  });

  test("a wrong version that no case tells apart gives exit 1 and names it", SPAWNS, () => {
    const p = project();
    addSame(p);
    const r = p.run("compare", "f");
    expect(r.code).toBe(1);
    expect(r.out).toContain("wrong version same survived");
  });

  test("a missing command, a non-JSON line, a wrong line count and a failing command each stop with exit 2", SPAWNS, () => {
    const cases: [(p: Project) => void, RegExp][] = [
      [(p) => editManifest(p.dir, (t) => (t.real = ["no-such-command-xyz"])), /command not found: no-such-command-xyz/],
      [(p) => editManifest(p.dir, (t) => (t.real = ["node", "-e", "console.log('hello')"])), /real code: printed 1 lines for 7 inputs/],
      [(p) => p.write("lean-check/lean/MODEL_BAD", ""), /model: line 1 is not JSON/],
      [(p) => editManifest(p.dir, (t) => (t.generator = ["node", "-e", "console.log('not json')"])), /generator: line 1 is not JSON/],
      [(p) => editManifest(p.dir, (t) => (t.real = ["node", "-e", "process.exit(3)"])), /real code: .* exited 3/],
      [(p) => editManifest(p.dir, (t) => (t.model.runner = "other")), /no \[\[lean_exe\]\] named "other"/],
    ];
    for (const [edit, msg] of cases) {
      const p = project();
      edit(p);
      const r = p.run("compare", "f");
      expect(r.out).toMatch(msg);
      expect(r.code).toBe(2);
    }
  });
});

describe("check (end to end with stand-ins)", () => {
  const ready = () => {
    const p = project();
    expect(p.run("pin", "f").code).toBe(0);
    expect(p.run("approve", "f", "f_doubles", "--by", "Owner").code).toBe(0);
    return p;
  };

  test("exits 0 when everything holds and keeps the owner's files", SPAWNS, () => {
    const p = ready();
    const r = p.run("check");
    expect(r.out).toContain("check: everything holds");
    expect(r.code).toBe(0);
    for (const f of ["lemmas.mmd", "proof.mmd", "report.md"]) expect(existsSync(join(p.dir, "lean-check/audit/f/f_doubles", f))).toBe(true);
    // Every theorem Lean lists is audited, companions too.
    expect(Object.keys(JSON.parse(readFileSync(join(p.dir, "lean-check/audit/f/verdicts.json"), "utf8")).theorems)).toEqual(["f_doubles", "f_doubles_witness", "f_doubles_rejects"]);
  });

  const findings: [string, (p: Project) => void, RegExp][] = [
    ["drift", (p) => p.write("src/f.ts", "// header\nexport const f = (x: number) => x * 3;\n// footer\n"), /f: source lines src\/f.ts:2-2 changed since pin/],
    ["explicit statement changed", (p) => p.facts((x) => (x.theorems[0].explicit += " extra")), /claim f_doubles changed after approval/],
    ["sentence changed", (p) => p.facts((x) => (x.theorems[0].doc = "f triples.")), /claim f_doubles changed after approval/],
    ["sorry", (p) => p.write("lean-check/lean/N/S.lean", "theorem f_doubles : True := by sorry\n"), /audit of f_doubles is not clean: Unproven gap/],
    ["missing companion", (p) => p.facts((x) => (x.theorems[0].rejects!.present = false)), /has no companion f_doubles_rejects/],
    ["companion with another statement", (p) => p.facts((x) => (x.theorems[0].witness!.matches = false)), /companion f_doubles_witness does not state the derived witness/],
    ["rejects with another statement", (p) => p.facts((x) => (x.theorems[0].rejects!.matches = false)), /companion f_doubles_rejects is not "not f_doubles"/],
    ["claim without the model", (p) => p.facts((x) => (x.theorems[0].mentionsModel = false)), /claim f_doubles does not mention the model function N.f/],
    // The runner is generated (repair: runner-dead-branch); an edited one is a finding and compare does not run.
    ["runner edited", (p) => p.write("lean-check/lean/N/Main.lean", readFileSync(join(p.dir, "lean-check/lean/N/Main.lean"), "utf8") + "\n-- mine\n"), /lean-check\/lean\/N\/Main.lean is not the generated runner/],
    ["runner missing", (p) => rmSync(join(p.dir, "lean-check/lean/N/Main.lean")), /N\/Main.lean is not the generated runner/],
    // A wrong version's Lean function must print what its real-code command prints (repair: wrong-free).
    ["Lean wrong version differs from its real command", (p) => p.write("lean-check/lean/factor-triple", "4"), /wrong version triple: real command and Lean function N.Wrong.triple differ on 6 of 7 cases/],
    ["mapped wrong function not in the wrong module", (p) => p.facts((x) => x.wrongMissing.push("N.Other.triple")), /wrong function N.Other.triple named in the manifest is not a definition of N.Wrong/],
    // Third review: proofs are judged on the compiled environment, the runner's JSON instances must be the derived or
    // toolchain ones, and an initializer outside the toolchain stops Inspect before it runs.
    ["axiom", (p) => p.facts((x) => x.axioms.push({ name: "N.f_doubles", axioms: ["sorryAx"] })), /theorem f_doubles depends on sorryAx/],
    ["runner JSON instance", (p) => p.facts((x) => x.json.push("N.instFromJsonIn is a hand-written Lean.FromJson instance for N.In")), /runner JSON: N.instFromJsonIn is a hand-written/],
    // Review F1 of ab09e01: an unsafe constant of the csimp form @f = @g is a finding, reached or not.
    ["unsafe csimp form", (p) => p.facts((x) => x.csimp.push("N.f_eq is unsafe and states @N.f = @N.g, the form of a @[csimp] lemma: compiled code may call N.g for N.f without proof")), /N.f_eq is unsafe and states @N.f = @N.g/],
    ["initializer", (p) => p.facts((x) => { x.initializers = ["N.hook"]; }), /N.hook is an initialize declaration/],
    ["implemented_by reached", (p) => p.facts((x) => x.unsafe.push({ name: "N.f", kind: "implemented_by (or partial)" })), /N.f is implemented_by/],
    ["approved claim gone", (p) => p.facts((x) => { x.theorems[0].name = "N.f_other"; }), /approved claim f_doubles is gone/],
    ["failed build", (p) => p.write("lean-check/lean/BUILD_FAIL", ""), /Lean build failed/],
    ["model differs", (p) => modelFactor(p, -2), /model and real code differ on 6 of 7 cases/],
    ["survivor", (p) => addSame(p), /wrong version same survived/],
  ];
  test.each(findings)("a finding gives exit 1 and is named: %s", (label, breakIt, msg) => {
    const p = ready();
    breakIt(p);
    const r = p.run("check");
    expect(r.out, label).toMatch(msg);
    expect(r.code, label).toBe(1);
  }, 20000);

  // Audit reuse, per theorem (layout.md "Audit verdicts"): a theorem whose key (its own lines and doc, the term closure
  // Inspect hashes, the spec outside every theorem, the toolchain, statechart and lean-check) is unchanged keeps its
  // verdict; the others are audited again, together in one statechart run.
  describe("audit reuse", () => {
    const audited = () => {
      const p = ready();
      expect(p.run("check").code).toBe(0);
      expect(p.runs()).toBe(3);
      return p;
    };
    const verdicts = (p: Project) => JSON.parse(readFileSync(join(p.dir, "lean-check/audit/f/verdicts.json"), "utf8"));

    test("one statechart run audits every theorem of a target", SPAWNS, () => {
      const p = audited();
      expect(p.calls()).toBe(1);
    });

    test("a second check with nothing changed runs statechart zero times, says so and keeps the owner's files", SPAWNS, () => {
      const p = audited();
      const r = p.run("check");
      expect(p.runs()).toBe(3);
      expect(r.out).toContain("audit: 3 of 3 verdicts reused");
      expect(r.out).toContain("check: everything holds");
      expect(r.code).toBe(0);
      for (const f of ["lemmas.mmd", "proof.mmd", "report.md"]) expect(existsSync(join(p.dir, "lean-check/audit/f/f_doubles", f))).toBe(true);
      expect(Object.keys(verdicts(p).theorems)).toEqual(["f_doubles", "f_doubles_witness", "f_doubles_rejects"]);
    });

    const everything: [string, (p: Project) => void][] = [
      ["the toolchain changed", (p) => writeFileSync(join(p.base, "bin/lean-version"), "Lean (version 4.37.1, other build)\n")],
      ["statechart's scripts changed", (p) => writeFileSync(join(p.base, "skills/statechart/scripts/statechart"), `${readFileSync(join(p.base, "skills/statechart/scripts/statechart"), "utf8")}# changed\n`)],
      ["lean-check's audit code changed", (p) => writeFileSync(join(p.base, "skills/lean-check/scripts/lean-check.ts"), `${readFileSync(join(p.base, "skills/lean-check/scripts/lean-check.ts"), "utf8")}// changed\n`)],
      ["the spec outside every theorem changed", (p) => p.write("lean-check/lean/N/S.lean", `${readFileSync(join(p.dir, "lean-check/lean/N/S.lean"), "utf8")}${"\n".repeat(8)}set_option pp.all true\n`)],
    ];
    test.each(everything)("every theorem is audited again when %s", (_label, change) => {
      const p = audited();
      change(p);
      const r = p.run("check");
      expect(r.out).not.toContain("verdicts reused");
      expect(p.runs()).toBe(6);
      expect(r.code).toBe(0);
    }, 20000);

    const one: [string, (p: Project) => void][] = [
      ["its lines changed", (p) => p.write("lean-check/lean/N/S.lean", "/-- f doubles. -/\ntheorem f_doubles (x : Int) (h : 0 ≤ x) : f x = x + x := by simp; omega\n")],
      ["its sentence changed", (p) => p.facts((x) => { x.theorems[0].doc = "f doubles, always."; })],
      ["something its proof reaches changed (Inspect's key)", (p) => p.facts((x) => { x.theorems[0].key = "k1 changed"; })],
    ];
    test.each(one)("only the theorem is audited again when %s", (_label, change) => {
      const p = audited();
      change(p);
      const r = p.run("check");
      expect(r.out).toContain("audit: 2 of 3 verdicts reused");
      expect(p.runs()).toBe(4);
      expect(readFileSync(join(p.base, "statechart-runs"), "utf8").split("\n").at(-2)).toBe("N.f_doubles");
    }, 20000);

    test("an added theorem alone is audited; a removed one takes its files with it", SPAWNS, () => {
      const p = audited();
      p.facts((x) => { x.theorems.push({ name: "N.f_extra", line: 9, endLine: 9, key: "k4", doc: null, claim: false, statement: "True", explicit: "True" }); });
      expect(p.run("check").out).toContain("audit: 3 of 4 verdicts reused");
      expect(p.runs()).toBe(4);
      expect(Object.keys(verdicts(p).theorems)).toContain("f_extra");
      p.facts((x) => { x.theorems.pop(); x.theorems.pop(); });
      expect(p.run("check").out).toContain("audit: 2 of 2 verdicts reused");
      expect(p.runs()).toBe(4);
      expect(existsSync(join(p.dir, "lean-check/audit/f/f_doubles_rejects"))).toBe(false);
    });

    test("a fresh checkout reuses the verdicts and files of the per-user store", SPAWNS, () => {
      const p = audited();
      rmSync(join(p.dir, "lean-check/audit"), { recursive: true });
      const r = p.run("check");
      expect(r.out).toContain("audit: 3 of 3 verdicts reused");
      expect(p.runs()).toBe(3);
      for (const f of ["lemmas.mmd", "proof.mmd", "report.md"]) expect(existsSync(join(p.dir, "lean-check/audit/f/f_doubles", f))).toBe(true);
      expect(r.code).toBe(0);
    });

    test("a reused finding stays a finding, from the checkout and from the per-user store", SPAWNS, () => {
      const p = ready();
      p.write("lean-check/lean/N/S.lean", "theorem f_doubles : True := by sorry\n");
      const first = p.run("check");
      expect(first.out).toMatch(/audit of f_doubles is not clean: Unproven gap/);
      expect(first.code).toBe(1);
      const runs = p.runs();
      for (const fresh of [false, true]) {
        if (fresh) rmSync(join(p.dir, "lean-check/audit"), { recursive: true });
        const again = p.run("check");
        expect(p.runs()).toBe(runs);
        expect(again.out).toContain("verdicts reused");
        expect(again.out).toMatch(/audit of f_doubles is not clean: Unproven gap/);
        expect(again.code).toBe(1);
      }
    });

    for (const args of [["check"], ["audit", "f"]]) {
      for (const cached of [false, true]) {
        test(`${args[0]} refuses a theorem added after inspection with ${cached ? "cached" : "fresh"} verdicts`, SPAWNS, () => {
          const p = cached ? audited() : ready();
          p.write("lean-check/lean/after-inspect", "theorem unapproved : True := trivial\n");
          const r = p.run(...args);
          expect(r.code).toBe(2);
          expect(r.out).toContain("Lean sources changed");
          expect(r.out).not.toContain("verdicts reused");
          expect(p.runs()).toBe(3);
          if (!cached) {
            expect(existsSync(join(p.dir, "lean-check/audit/f/verdicts.json"))).toBe(false);
            expect(existsSync(join(p.base, "cache/lean-check/audit"))).toBe(false);
          }
        });
      }
    }

    for (const args of [["audit", "f"], ["check"]]) {
      test(`${args[0]} uses the inspected spec during an edit undone before the final comparison`, SPAWNS, () => {
        const p = ready();
        writeFileSync(join(p.base, "edit-undo"), "");
        const r = p.run(...args);
        expect(r.code, r.out).toBe(0);
        expect(p.runs()).toBe(3);
        expect(p.run(...args).out).toContain("3 of 3 verdicts reused");
      });
    }

    test("a final setup refusal publishes neither fresh nor restored reports after a source edit", SPAWNS, () => {
      const p = audited();
      rmSync(join(p.dir, "lean-check/audit"), { recursive: true });
      p.facts((x) => { x.theorems[0].key = "different"; });
      p.write("lean-check/lean/N/lean-toolchain", "leanprover/lean4:v4.37.1\n");
      cpSync(join(import.meta.dir, "fixtures/refuse-after-inspect.sh"), join(p.base, "statechart-during"));
      const r = p.run("check");
      expect(p.runs()).toBe(4); // One fresh theorem, two in the per-user store.
      expect(r.code).toBe(2);
      expect(r.out).toContain("statechart's setup refused");
      expect(r.out).not.toContain("verdicts reused");
      expect(existsSync(join(p.dir, "lean-check/audit"))).toBe(false);
    });

    test("an audit cannot share build outputs outside the private package", SPAWNS, () => {
      const p = ready();
      const file = "lean-check/lean/lakefile.toml";
      const lake = readFileSync(join(p.dir, file), "utf8");
      for (const build of ["../out", join(p.dir, "out")]) {
        p.write(file, `buildDir = "${build}"\n${lake}`);
        const r = p.run("audit", "f");
        expect(r.code, r.out).toBe(2);
        expect(r.out).toContain(build);
      }
      p.write(file, `buildDir = "./out/"\n${lake}`);
      const r = p.run("audit", "f");
      expect(r.code, r.out).toBe(0);
    });

    test("copying a linked spec does not bypass the toolchain pin at its real path", SPAWNS, () => {
      const p = ready();
      const named = join(p.dir, "lean-check/lean/N/S.lean");
      const linked = join(p.base, "linked/S.lean");
      cpSync(named, linked);
      writeFileSync(join(p.base, "linked/lean-toolchain"), "leanprover/lean4:v4.37.0\n");
      rmSync(named);
      symlinkSync(linked, named);
      const r = p.run("check");
      expect(r.code, r.out).toBe(2);
      expect(r.out).toContain("4.37.0");
      expect(p.runs()).toBe(0);
    });

    test("a cached check refuses an edit that prevents the final source comparison", SPAWNS, () => {
      const p = audited();
      const gen = readFileSync(join(p.dir, "gen.mjs"), "utf8");
      p.write("gen.mjs", gen + 'import { writeFileSync } from "node:fs"; writeFileSync("lean-check/lean/lakefile.lean", "import Lake");\n');
      expect(p.run("check")).toMatchObject({ code: 2, out: expect.stringContaining("lakefile.lean exists") });
      expect(p.runs()).toBe(3);
    });

    // Fable review F5: a module edited while the audit runs is audited in its new state, so nothing is kept under a key.
    test("a Lean file edited while statechart runs keeps no verdict: the next check audits again", SPAWNS, () => {
      const p = ready();
      p.write("lean-check/lean/N/Other.lean", "-- a module beside the spec\n");
      writeFileSync(join(p.base, "statechart-touch"), "");
      expect(p.run("check")).toMatchObject({ code: 2, out: expect.stringContaining("Lean sources changed") });
      expect(p.runs()).toBe(3);
      rmSync(join(p.base, "statechart-touch"));
      expect(p.run("check").out).not.toContain("verdicts reused");
      expect(p.runs()).toBe(6);
      expect(existsSync(join(p.base, "cache/lean-check/audit"))).toBe(true);
      expect(p.run("check").out).toContain("audit: 3 of 3 verdicts reused");
    });

    // Fable closure review F9: an editor's lock file (Emacs .#Spec.lean, a dangling link) is not a Lean source.
    test("a dot-named entry such as an editor lock file is skipped, not read", SPAWNS, () => {
      const p = ready();
      symlinkSync("owner@host.1234:1700000000", join(p.dir, "lean-check/lean/N/.#S.lean"));
      const r = p.run("check");
      expect(r.out).toContain("check: everything holds");
      expect(r.code).toBe(0);
    });

    test("an error is never kept: the next check audits again", SPAWNS, () => {
      const p = ready();
      writeFileSync(join(p.base, "statechart-error"), "");
      const r = p.run("check");
      // The error line, not the tail of statechart's usage text (fable review F4).
      expect(r.out).toMatch(/audit of f_doubles failed: statechart exit 2: boom/);
      expect(r.out).not.toContain("usage line");
      expect(r.code).toBe(2);
      rmSync(join(p.base, "statechart-error"));
      expect(p.run("check").code).toBe(0);
      expect(p.runs()).toBe(3);
    });

    test("a stored error verdict, or a missing report.md, is not reused from the checkout", SPAWNS, () => {
      const p = audited();
      rmSync(join(p.base, "cache"), { recursive: true });
      const v = verdicts(p);
      v.theorems.f_doubles_witness = { ...v.theorems.f_doubles_witness, verdict: "error", detail: "boom" };
      writeFileSync(join(p.dir, "lean-check/audit/f/verdicts.json"), JSON.stringify(v));
      rmSync(join(p.dir, "lean-check/audit/f/f_doubles/report.md"));
      expect(p.run("check").out).toContain("audit: 1 of 3 verdicts reused");
      expect(p.runs()).toBe(5);
    });

    // Reviews of 2026-12-18 (Astra F4, Fable F7): a verdict is reused only for the same Lean program running statechart's
    // extraction (its real path and content), never for a Lean that only prints the same --version or LEAN_SYSROOT's text.
    /** A copy of the stand-in Lean and Lake as a toolchain folder DIR/bin; extra lines make it another build. */
    const toolchain = (p: Project, name: string, extra = "") => {
      const dir = join(p.base, name);
      mkdirSync(join(dir, "bin"), { recursive: true });
      for (const tool of ["lean", "lake"]) {
        writeFileSync(join(dir, "bin", tool), readFileSync(join(p.base, "bin", tool), "utf8") + extra);
        chmodSync(join(dir, "bin", tool), 0o755);
      }
      return dir;
    };
    test("a Lean on PATH with other content that prints the same version is audited again", SPAWNS, () => {
      const p = audited();
      writeFileSync(join(p.base, "bin/lean"), `${readFileSync(join(p.base, "bin/lean"), "utf8")}# another build, same --version\n`);
      const r = p.run("check");
      expect(r.out).not.toContain("verdicts reused");
      expect(p.runs()).toBe(6);
      expect(r.code).toBe(0);
    });

    test("a relative PATH entry that leads to another Lean where statechart runs is audited again", SPAWNS, () => {
      const p = ready();
      toolchain(p, "lean-a");
      toolchain(p, "lean-b", "# another build, same --version\n");
      const link = join(p.dir, "lean-check/lean/bin");
      symlinkSync(join(p.base, "lean-a/bin"), link);
      const relative = { PATH: `bin:${join(p.base, "bin")}:${process.env.PATH}` };
      expect(p.runWith(relative, "check").code).toBe(0);
      expect(p.runs()).toBe(3);
      expect(p.runWith(relative, "check").out).toContain("audit: 3 of 3 verdicts reused");
      rmSync(link);
      symlinkSync(join(p.base, "lean-b/bin"), link);
      const r = p.runWith(relative, "check");
      expect(r.out).not.toContain("verdicts reused");
      expect(p.runs()).toBe(6);
    });

    test("LEAN_SYSROOT naming a link retargeted to another Lean is audited again, from the checkout and from the store", SPAWNS, () => {
      const p = ready();
      toolchain(p, "lean-a");
      toolchain(p, "lean-b", "# another build, same --version\n");
      const current = join(p.base, "current");
      symlinkSync(join(p.base, "lean-a"), current);
      const sysroot = { LEAN_SYSROOT: current };
      expect(p.runWith(sysroot, "check").code).toBe(0);
      expect(p.runs()).toBe(3);
      expect(p.runWith(sysroot, "check").out).toContain("audit: 3 of 3 verdicts reused");
      rmSync(current);
      symlinkSync(join(p.base, "lean-b"), current);
      expect(p.runWith(sysroot, "check").out).not.toContain("verdicts reused");
      expect(p.runs()).toBe(6);
      rmSync(join(p.dir, "lean-check/audit"), { recursive: true });
      rmSync(current);
      symlinkSync(join(p.base, "lean-a"), current);
      // Back on the first Lean, the store has its verdicts again.
      expect(p.runWith(sysroot, "check").out).toContain("audit: 3 of 3 verdicts reused");
    });

    // Astra F8 of 2026-12-18: a pin of another Lean added after a clean audit was reused with exit 0.
    test("a pin of another Lean beside the spec after a clean audit is exit 2 naming it, from the checkout and from the store", SPAWNS, () => {
      const p = audited();
      p.write("lean-check/lean/N/lean-toolchain", "leanprover/lean4:v4.37.0\n");
      for (const fresh of [false, true]) {
        if (fresh) rmSync(join(p.dir, "lean-check/audit"), { recursive: true, force: true });
        const r = p.run("audit", "f");
        expect(r.out).toMatch(/v4\.37\.0/);
        expect(r.out).toContain("lean-check/lean/N/lean-toolchain");
        expect(r.out).not.toContain("verdicts reused");
        expect(r.code).toBe(2);
        expect(p.run("check").code).toBe(2);
      }
      expect(p.runs()).toBe(3);
    });
  });

  // Astra F7 of 2026-12-18: with LEAN_GITHASH inherited from v4.37.0, Lake kept a runner built by v4.37.0 and compare
  // passed. lean-check refuses statechart's list of variables that redirect Lean or its builds, before any build.
  test("LAKE_OVERRIDE_LEAN, LEAN, LEAN_GITHASH or LAKE_HOME set is exit 2 naming it, before any build", SPAWNS, () => {
    const p = project();
    for (const name of ["LAKE_OVERRIDE_LEAN", "LEAN", "LEAN_GITHASH", "LAKE_HOME"])
      for (const args of [["compare", "f"], ["check"], ["audit", "f"], ["statements", "f"]]) {
        const r = p.runWith({ [name]: "8ace68f13a4e75a6379035dc8cb6366221ca8c1d" }, ...args);
        expect(r.out, `${name} ${args.join(" ")}`).toContain(`${name} is set`);
        expect(r.code, `${name} ${args.join(" ")}`).toBe(2);
      }
    expect(existsSync(join(p.dir, "lean-check/lean/.lake"))).toBe(false);
    expect(p.runs()).toBe(0);
  });

  // Astra F6 of 2026-12-18: node failing before lean-check runs (a missing --import) exited 1, which means a finding.
  // Final review F10: so did node options under which node starts an empty script but cannot load lean-check.ts, and a
  // preload that ends the process before lean-check runs.
  test("node failing to start or to load lean-check is exit 2; a finding stays exit 1", SPAWNS, () => {
    const p = ready();
    p.write("exit1.mjs", "process.exit(1);\n");
    p.write("exit0.mjs", "process.exit(0);\n");
    for (const options of [`--import=${join(p.base, "missing.mjs")}`, "--no-experimental-strip-types", "--no-strip-types", "--permission", "--input-type=module", `--import=${join(p.dir, "exit1.mjs")}`, `--import=${join(p.dir, "exit0.mjs")}`]) {
      const r = p.runWith({ NODE_OPTIONS: options }, "check");
      expect(r.out, options).toContain("lean-check: NODE_OPTIONS holds");
      expect(r.code, options).toBe(2);
    }
    p.write("lean-check/lean/N/S.lean", "theorem f_doubles : True := by sorry\n");
    expect(p.run("check").code).toBe(1);
  });

  test("an unapproved claim is awaiting approval and fails the check; statements shows who approved", SPAWNS, () => {
    const p = project();
    p.run("pin", "f");
    const r = p.run("check");
    expect(r.out).toContain("claim f_doubles is awaiting approval");
    expect(r.code).toBe(1);
    expect(JSON.parse(p.run("statements", "f", "--json").out)[0]).toMatchObject({ theorem: "f_doubles", sentence: "f doubles.", approval: "awaiting", approvedBy: null });
    p.run("approve", "f", "f_doubles", "--by", "Owner");
    expect(JSON.parse(p.run("statements", "f", "--json").out)[0]).toMatchObject({ approval: "approved", approvedBy: "Owner" });
  });

  // Trial 2, problem 6: a doc comment over several lines prints as one indented sentence.
  test("statements folds the line breaks of a sentence", SPAWNS, () => {
    const p = project();
    p.facts((x) => { x.theorems[0].doc = "f doubles\nits   input."; });
    expect(p.run("statements", "f").out).toContain("\n  f doubles its input.\n");
  });

  test("usage and setup errors exit 2 and name the operation and the bad value; pin needs only the source", SPAWNS, () => {
    const p = ready();
    expect(p.run("compare", "nope")).toMatchObject({ code: 2, out: expect.stringContaining('compare: unknown target "nope"') });
    expect(p.run("approve", "f", "missing", "--by", "Owner")).toMatchObject({ code: 2, out: expect.stringContaining('approve: no claim "missing"') });
    expect(p.run("approve", "f", "f_doubles")).toMatchObject({ code: 2, out: expect.stringContaining("approve: --by NAME is missing") });
    expect(p.run("frobnicate")).toMatchObject({ code: 2, out: expect.stringContaining('unknown command "frobnicate"') });
    editManifest(p.dir, (t) => (t.source.file = "src"));
    expect(p.run("pin", "f")).toMatchObject({ code: 2, out: expect.stringContaining("pin: read source") });
    editManifest(p.dir, (t) => { t.source = { file: "src/f.ts", from: 0, to: 1 }; });
    expect(p.run("check")).toMatchObject({ code: 2, out: expect.stringContaining("bad targets.f.source") });
    const q = project();
    q.write("lean-check/manifest.json", JSON.stringify({ format: "lean-check", version: 1, targets: { f: { source: { file: "src/f.ts", from: 2, to: 2 } } } }));
    expect(q.run("pin", "f").code).toBe(0);
    // SKILL.md step 1's done condition: drift names the target unchanged with only rule and source written.
    expect(q.run("drift")).toMatchObject({ code: 0, out: expect.stringContaining("f: source lines src/f.ts:2-2 unchanged") });
  });

  // Trial 2, problem 3: lines the model copies from another file (a constant) are pinned beside the source, and drift
  // and check fail when they change.
  test("pin pins every copied range in source.also; drift and check name the target and fail when one changes", SPAWNS, () => {
    const p = project();
    p.write("src/k.ts", "export const K = 2;\n");
    editManifest(p.dir, (t) => { t.source.also = [{ file: "src/k.ts", from: 1, to: 1 }]; });
    const unpinned = p.run("drift");
    expect(unpinned.out).toContain("f: copied lines src/k.ts:1-1 are not pinned (run pin f)");
    expect(unpinned.code).toBe(1);
    expect(p.run("pin", "f").code).toBe(0);
    p.run("approve", "f", "f_doubles", "--by", "Owner");
    expect(p.run("drift")).toMatchObject({ code: 0, out: expect.stringContaining("f: copied lines src/k.ts:1-1 unchanged") });
    expect(p.run("check").code).toBe(0);
    p.write("src/k.ts", "export const K = 3;\n");
    for (const cmd of ["drift", "check"]) expect(p.run(cmd), cmd).toMatchObject({ code: 1, out: expect.stringContaining("f: copied lines src/k.ts:1-1 changed since pin") });
  });

  // Version selection: lean and lake are asked in lean-check/lean, where elan reads the project's lean-toolchain.
  test("runs with the supported version the project's lean-toolchain names, asked in lean-check/lean", SPAWNS, () => {
    const p = ready();
    for (const v of SUPPORTED_LEAN) {
      p.write("lean-check/lean/lean-toolchain", `leanprover/lean4:v${v}\n`);
      expect(p.run("statements", "f"), v).toMatchObject({ code: 0, out: expect.stringContaining("f_doubles") });
    }
  });

  test("an unsupported or missing lean-toolchain, or a Lean that is not the one it names, is exit 2", SPAWNS, () => {
    const p = ready();
    // A version lean-check ran before (v4.37.0) is refused like any other, naming the one it runs now.
    p.write("lean-check/lean/lean-toolchain", "leanprover/lean4:v4.37.0\n");
    expect(p.run("check")).toMatchObject({ code: 2, out: expect.stringContaining('lean-check/lean/lean-toolchain names "leanprover/lean4:v4.37.0"; lean-check runs Lean v4.37.1 (write leanprover/lean4:v4.37.1)') });
    rmSync(join(p.dir, "lean-check/lean/lean-toolchain"));
    expect(p.run("check")).toMatchObject({ code: 2, out: expect.stringContaining("lean-check/lean/lean-toolchain is missing") });
    p.write("lean-check/lean/lean-toolchain", "leanprover/lean4:v4.37.1\n");
    writeFileSync(join(p.base, "bin/lean-version"), "Lean (version 4.34.1, not elan)\n");
    expect(p.run("check")).toMatchObject({ code: 2, out: expect.stringContaining("names v4.37.1") });
    // The previous patch release, still installed for other projects, does not stand in for v4.37.1.
    writeFileSync(join(p.base, "bin/lean-version"), "Lean (version 4.37.0, not elan)\n");
    expect(p.run("check")).toMatchObject({ code: 2, out: expect.stringContaining("names v4.37.1") });
  });

  // Review F1 of 2026-12-18: with LAKE_OVERRIDE_LEAN and LEAN_SYSROOT, Lake built the model with Lean v4.37.0 while
  // lean --version and lake --version said v4.37.1, and compare exited 0. The Lean Lake uses must be the named version.
  test("a Lean that lake uses other than the one lean-toolchain names, or none, is exit 2 before any build", SPAWNS, () => {
    const p = ready();
    const other = join(p.base, "other-lean");
    writeFileSync(other, "#!/bin/sh\necho 'Lean (version 4.37.0, another toolchain)'\n");
    chmodSync(other, 0o755);
    writeFileSync(join(p.base, "bin/lake-lean"), other);
    for (const args of [["check"], ["compare", "f"], ["statements", "f"], ["audit", "f"]])
      expect(p.run(...args), args.join(" ")).toMatchObject({ code: 2, out: expect.stringContaining(`lake in lean-check/lean uses ${other}, whose --version says "Lean (version 4.37.0, another toolchain)", but lean-check/lean/lean-toolchain names v4.37.1`) });
    rmSync(join(p.base, "bin/lake-lean"));
    writeFileSync(join(p.base, "bin/lake-env-fail"), "");
    expect(p.run("compare", "f")).toMatchObject({ code: 2, out: expect.stringContaining("lake env in lean-check/lean names no Lean") });
    rmSync(join(p.base, "bin/lake-env-fail"));
    expect(p.run("compare", "f").code).toBe(0);
  });

  // Review F13 of 2026-12-18: a lakefile between the spec and lean-check/lean made statechart run Lake there, on imports
  // lean-check did not build; audit exited 0 for a theorem resting on a sorry, and the verdict was reused afterwards.
  test("a lakefile between the spec and lean-check/lean is exit 2, and no verdict is reused or kept", SPAWNS, () => {
    const p = ready();
    // The stand-ins read lean-toolchain in their working folder only (elan also reads the folders above).
    p.write("lean-check/lean/N/lean-toolchain", "leanprover/lean4:v4.37.1\n");
    for (const lakefile of ["lakefile.toml", "lakefile.lean"]) {
      p.write(`lean-check/lean/N/${lakefile}`, 'name = "nested"\n');
      for (const args of [["audit", "f"], ["check"]])
        expect(p.run(...args), `${lakefile} ${args.join(" ")}`).toMatchObject({ code: 2, out: expect.stringContaining("statechart would run Lake for lean-check/lean/N/S.lean in ") });
      expect(p.runs()).toBe(0);
      expect(existsSync(join(p.dir, "lean-check/audit/f/verdicts.json"))).toBe(false);
      rmSync(join(p.dir, `lean-check/lean/N/${lakefile}`));
    }
    expect(p.run("audit", "f").code).toBe(0);
    expect(p.runs()).toBe(3);
  });

  function expectPrivatePackage(p: Project) {
    const dir = readFileSync(join(p.base, "build-dir"), "utf8").trim();
    expect(dir).not.toBe(join(p.dir, "lean-check/lean"));
    expect(readFileSync(join(p.base, "statechart-run-dir"), "utf8")).toBe(`${dir}\n`);
    expect(existsSync(dir)).toBe(false);
  }

  // Review F16 of 2026-12-18, round 3: lean-check asked statechart's setup for its Lake folder before and after the run,
  // not for the run: a lakefile that appeared meanwhile gave exit 0. statechart is now told the folder (it refuses
  // another; statechart-fork.test.mjs), and a refusal when lean-check asks again after the run is exit 2.
  test("statechart is told to run Lake in lean-check/lean, and a lakefile that appears during the audit is exit 2", SPAWNS, () => {
    const p = ready();
    p.write("lean-check/lean/N/lean-toolchain", "leanprover/lean4:v4.37.1\n");
    writeFileSync(join(p.base, "statechart-touch-lakefile"), "");
    for (const args of [["audit", "f"], ["check"]]) {
      expect(p.run(...args), args.join(" ")).toMatchObject({ code: 2, out: expect.stringContaining("statechart's setup refused the spec after the audit: statechart would run Lake for lean-check/lean/N/S.lean in ") });
      expectPrivatePackage(p);
    }
    expect(p.runs()).toBe(6);
    rmSync(join(p.base, "statechart-touch-lakefile"));
    expect(p.run("audit", "f").code).toBe(0);
    expect(p.runs()).toBe(9);
  });

  // Review F18 of 2026-12-19, round 4: a lakefile.lean written into lean-check/lean during the audit (Lake prefers it to
  // lakefile.toml) gave exit 0 for a theorem resting on a sorry. The lakefile checks made before the build hold after it.
  test("lean-check/lean that fails the lakefile checks after statechart ran is exit 2, and no verdict is shown or kept", SPAWNS, () => {
    const p = ready();
    const lakefile = readFileSync(join(p.dir, "lean-check/lean/lakefile.toml"), "utf8");
    for (const [during, why] of [
      ["echo 'import Lake' > lakefile.lean", "lean-check/lean/lakefile.lean exists"],
      ["echo 'srcDir = \"x\"' >> lakefile.toml", "key srcDir is refused"],
    ]) {
      writeFileSync(join(p.base, "statechart-during"), during);
      for (const args of [["audit", "f"], ["check"]]) {
        const { code, out } = p.run(...args);
        expect({ code, out }, `${during}: ${args.join(" ")}`).toMatchObject({ code: 2, out: expect.stringContaining(`lean-check/lean changed during the audit: `) });
        expect(out).toContain(why);
        expect(out).not.toContain("verdicts reused");
        rmSync(join(p.dir, "lean-check/lean/lakefile.lean"), { force: true });
        writeFileSync(join(p.dir, "lean-check/lean/lakefile.toml"), lakefile);
      }
    }
    expect(p.runs()).toBe(12);
    rmSync(join(p.base, "statechart-during"));
    // Nothing was kept, in the checkout or the store: the next audit runs statechart again.
    expect(p.run("audit", "f").code).toBe(0);
    expect(p.runs()).toBe(15);
  });

  // Review F20 of 2026-12-19, round 4: lean-check removes an inherited STATECHART_LEAN_RUN_DIR, so that its own questions
  // to statechart's setup are not bound by it and the statechart it starts is told lean-check/lean.
  test("an inherited STATECHART_LEAN_RUN_DIR naming another folder changes nothing", SPAWNS, () => {
    const p = ready();
    const r = p.runWith({ STATECHART_LEAN_RUN_DIR: join(p.base, "elsewhere") }, "audit", "f");
    expect(r.code, r.out).toBe(0);
    expectPrivatePackage(p);
  });

  // Fable review F3: two theorems of the spec with one short name showed one verdict (a sorry one as clean).
  test("two theorems of the spec with the same short name are refused with exit 2 (audit folders are keyed by short name)", SPAWNS, () => {
    const p = ready();
    p.facts((x) => { x.theorems.push({ ...x.theorems[1], name: "M.f_doubles_witness" }); });
    for (const args of [["check"], ["audit", "f"]])
      expect(p.run(...args), args.join(" ")).toMatchObject({ code: 2, out: expect.stringContaining("theorems share the short name f_doubles_witness") });
  });

  test("two claims with the same short name are refused with exit 2 (approvals are keyed by short name)", SPAWNS, () => {
    const p = ready();
    p.facts((x) => { x.theorems.push({ ...x.theorems[0], name: "M.f_doubles" }); });
    for (const args of [["check"], ["statements", "f"], ["approve", "f", "f_doubles", "--by", "Owner"]])
      expect(p.run(...args), args.join(" ")).toMatchObject({ code: 2, out: expect.stringContaining("claims share the short name f_doubles") });
  });

  // Final review F11 of 2026-12-18: with a per-user cache folder that cannot be written and every verdict in the
  // checkout, check printed "everything holds" and exited 2, because file-hashes.json could not be saved.
  test("a cache folder that cannot be written keeps the verdict of a run that checked everything, with a warning", SPAWNS, () => {
    const p = ready();
    expect(p.run("check").code).toBe(0);
    const ro = join(p.base, "read-only-cache");
    mkdirSync(ro);
    chmodSync(ro, 0o555);
    const r = p.runWith({ XDG_CACHE_HOME: ro }, "check");
    chmodSync(ro, 0o755);
    expect(r.out).toContain("check: everything holds");
    expect(r.out).toContain("lean-check: warning: make cache folder");
    expect(r.code).toBe(0);
    // A theorem that has to be audited again is never passed.
    p.write("lean-check/lean/N/S.lean", "theorem f_doubles : True := by sorry\n");
    chmodSync(ro, 0o555);
    const sorry = p.runWith({ XDG_CACHE_HOME: ro }, "check");
    chmodSync(ro, 0o755);
    expect(sorry.code).not.toBe(0);
  });

  // Final review F9 of 2026-12-18: lake setup-file names the .olean files that statechart reads the imports from, but the
  // audit key held only the Lean programs, so a verdict made with LEAN_SYSROOT's other lake was reused without it.
  test("a verdict made with another lake beside the same Lean is not reused", SPAWNS, () => {
    const p = ready();
    const other = join(p.base, "other");
    mkdirSync(join(other, "bin"), { recursive: true });
    symlinkSync(join(p.base, "bin/lean"), join(other, "bin/lean"));
    writeFileSync(join(other, "bin/lake"), `${readFileSync(join(p.base, "bin/lake"), "utf8")}# another lake\n`, { mode: 0o755 });
    expect(p.runWith({ LEAN_SYSROOT: other }, "audit", "f").code).toBe(0);
    expect(p.runs()).toBe(3);
    rmSync(join(p.dir, "lean-check/audit"), { recursive: true, force: true });
    const r = p.run("audit", "f");
    expect(r.code).toBe(0);
    expect(r.out).not.toContain("verdicts reused");
    expect(p.runs()).toBe(6);
  });

  // Before the final review: Inspect computes the closure key, and the lake and Lean that run it counted only by
  // version, so another lake first on PATH could name the keys under which an audit stored its verdicts.
  test("a verdict stored under keys that another lake on PATH computed is not reused", SPAWNS, () => {
    const p = ready();
    const fake = join(p.base, "fake-bin");
    mkdirSync(fake);
    symlinkSync(join(p.base, "bin/lean"), join(fake, "lean"));
    writeFileSync(join(fake, "lake"), `${readFileSync(join(p.base, "bin/lake"), "utf8")}# a lake whose Inspect names other keys\n`, { mode: 0o755 });
    p.facts((x) => { for (const th of x.theorems) th.key = `chosen-${th.key}`; });
    expect(p.runWith({ PATH: `${fake}:${join(p.base, "bin")}:${process.env.PATH}` }, "audit", "f").code).toBe(0);
    expect(p.runs()).toBe(3);
    rmSync(join(p.dir, "lean-check/audit"), { recursive: true, force: true });
    const r = p.run("audit", "f");
    expect(r.code).toBe(0);
    expect(r.out).not.toContain("verdicts reused");
    expect(p.runs()).toBe(6);
  });

  // The re-check after statechart, before verdicts are stored, covers the lake that runs Inspect. The lake is written
  // back before the second audit (review F14 of 2026-12-18), so that audit has the first one's identity and would reuse
  // what the first stored without that re-check.
  test("verdicts are not stored when the lake on PATH changed while statechart ran", SPAWNS, () => {
    const p = ready();
    // statechart takes its Lean and lake from LEAN_SYSROOT, so only Inspect's lake on PATH changes.
    const sysroot = join(p.base, "sysroot");
    mkdirSync(join(sysroot, "bin"), { recursive: true });
    symlinkSync(join(p.base, "bin/lean"), join(sysroot, "bin/lean"));
    writeFileSync(join(sysroot, "bin/lake"), readFileSync(join(p.base, "bin/lake"), "utf8"), { mode: 0o755 });
    const lakeText = readFileSync(join(p.base, "bin/lake"), "utf8");
    writeFileSync(join(p.base, "statechart-touch-lake"), "");
    expect(p.runWith({ LEAN_SYSROOT: sysroot }, "audit", "f").code).toBe(0);
    rmSync(join(p.base, "statechart-touch-lake"));
    writeFileSync(join(p.base, "bin/lake"), lakeText);
    expect(p.runs()).toBe(3);
    rmSync(join(p.dir, "lean-check/audit"), { recursive: true, force: true });
    expect(p.runWith({ LEAN_SYSROOT: sysroot }, "audit", "f").code).toBe(0);
    expect(p.runs()).toBe(6);
  });

  test("a file-system error is exit 2, never 1", SPAWNS, () => {
    const p = ready();
    chmodSync(join(p.dir, "lean-check/manifest.json"), 0o444);
    const r = p.run("approve", "f", "f_doubles", "--by", "Owner");
    chmodSync(join(p.dir, "lean-check/manifest.json"), 0o644);
    expect(r).toMatchObject({ code: 2, out: expect.stringContaining("write manifest") });
  });
});
