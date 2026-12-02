---
name: lean-check
description: "Prove in Lean 4 that one small pure function keeps its rule for every input, and leave a check in the project that fails when the code drifts. Use it without being asked when a task adds or changes such a function whose wrong result costs money, access or data: money, fee, payout, ledger and rounding arithmetic; permission and access checks; size caps, truncation, quotas and rate limits; parsers, encoders and validators of untrusted input. Not for code with I/O, the clock, randomness or floating point, nor for UI or glue code."
---

# Lean check

Tie one small pure function to a Lean model and a few proved claims, so that the owner reads plain sentences and charts, and a later change that breaks any link fails a check.

`scripts/lean-check` runs `scripts/lean-check.ts` with Node 22.18 to 22.x, Node 23.6 or later, or Bun 1.1.5 or later. Run it from the project root. The folder layout, the manifest, the hashes and what Lean reports are in [references/layout.md](references/layout.md); read it before step 1. A complete, tested project is in [references/example/](references/example/): copy its shape.

## When to use it

Pick a function when a wrong result would be expensive, tests would likely miss the case that breaks it, its rule fits one sentence, and it is small enough to model exactly. Those cases cluster at boundaries: a cap and one past it, rounding at half a step, bytes against characters, an empty input, a permission combined with another. Good targets: money and ledger arithmetic, permission checks (a combined permission never exceeds either part), size caps and truncation, quotas, and parsers or encoders of untrusted input. A promise about the order of events, retries or several actors is a model-checking question: use `/create-formal-verification-skill` for it, not this skill.

A full `check` reviews every proof again, while `lean-check drift` only compares the pinned source. Run `check` once per change set, before you hand off, when `drift` reports a change or the change touched `lean-check/` or a file the model copies.

**Never run `approve` on your own.** Run it only after the owner said yes to that exact statement. In a session without the owner, do steps 1 to 8 with the claims awaiting approval, and end your report with each claim's sentence for the owner to accept or reject.

## Before you start

- Lean `v4.34.1` only: `lean --version` and `lake --version` on PATH must both name exactly 4.34.1. When either is missing or another version, stop and tell the owner: "lean-check needs Lean v4.34.1 on PATH (lean and lake)". Installing it is the owner's decision.
- The `statechart` skill must sit beside this one (`<skills>/statechart`): `audit` runs its Lean mode.

## Steps

1. **Target.** Pick one function and say its rule in one plain sentence. The source range covers the whole function, from its signature to its closing line; a helper it calls is inside the range or a target of its own. Refuse a target, and give the reason, when it is not pure (I/O, time, randomness, shared state), when its result depends on floating-point arithmetic (a fraction times an amount, then rounded: an exact model cannot match it and no claim about floats can be proved), when the model could not be read beside the source branch by branch, or when its rule does not fit one sentence. Write the manifest entry's `rule` and `source`, then run `lean-check pin TARGET` (it needs only `source`). Done when `lean-check drift` names the target as unchanged (`drift` reads only `source`).
2. **Model.** Write `Model.lean` as a second implementation that keeps the source's structure: the same branches in the same order, the same names ([Model.lean](references/example/lean-check/lean/Checks/Discount/Model.lean)). The model function takes one input and returns one output, each a type with Lean's JSON conversions: a `structure` with `deriving Lean.FromJson, Lean.ToJson`, or a toolchain type (`Int`, `String`, `Bool`, `List`); `check` rejects a hand-written instance. Use exact types where bugs hide: `Int` for money in cents, `Nat` for counts, the UTF-16 length for a JavaScript string's `length`, and the source's own rounding. Set up the package as [references/layout.md](references/layout.md) "Files" lists, and fill in `spec` and `model` in the manifest. Done when `lake build` of the model module (`lake build Checks.Discount.Model` in the example) passes in `lean-check/lean`.
3. **Compare.** Write two JSON-lines filters, one input or output per line:
   - the generator ([gen.mjs](references/example/lean-check/discount/gen.mjs)) prints inputs aimed at the boundaries: zero, negative, empty, at a cap and one off it, exactly half a rounding step, multi-byte and emoji text. Each line is the JSON of the model's input type (`{"priceCents": 1999, "percent": 50, "capCents": 500}` for the example's structure);
   - the real runner ([real.ts](references/example/lean-check/discount/real.ts)) reads those lines, calls the unchanged source function and prints its result as the JSON that Lean's `ToJson` gives the output type: integers as JSON numbers, a structure as an object with its field names (key order does not matter; array order does). When Node's type stripping cannot run the source (enums, parameter properties, `.js` imports of `.ts` files, path aliases), run the real runner with the project's own runner, `tsx` or `bun`; it still imports and calls the unchanged source.

   Then write wrong versions of the real code, each one changed behaviour ([wrong.ts](references/example/lean-check/discount/wrong.ts)): for each boundary the generator aims at, one wrong version that only that boundary can catch (`>` to `>=` at the cap, floor for round-half-up at half a step). Write each one again as a Lean function with the model's type in `Wrong.lean` ([Wrong.lean](references/example/lean-check/lean/Checks/Discount/Wrong.lean)), the module named in `model.wrongModule`, and list each under `wrong` with both: `"no-cap": { "real": [command], "lean": "Checks.Discount.Wrong.noCap" }`. Run `lean-check runner TARGET`: it writes the model runner ([Main.lean](references/example/lean-check/lean/Checks/Discount/Main.lean)), the root of the `lean_exe` named in `model.runner`, from the manifest. The runner imports only `model.wrongModule`, so `Wrong.lean` imports the model, and nothing here needs `Spec.lean` yet. Rerun it after every change to `model` or `wrong`; the tool owns that file, and `check` fails when it differs. Run `lean-check compare TARGET`; it builds and runs the runner through `lake exe`. On a difference, decide which side is wrong; change the model only when the model is wrong. Done when compare shows no difference, each wrong version's Lean function prints what its real command prints, and every wrong version differs from the model.
4. **Claims.** Write the claims the rule needs in `Spec.lean`, each a theorem about the model function with one plain sentence as its doc comment and `sorry` as its proof. A helper definition, abbrev or instance that a claim's statement names is part of what the person approves: show it too, and know that changing it later voids the approval. Run `lean-check statements TARGET` and show each sentence and statement to the owner. **A person approves every statement.** An approval is a record that you write after the person said yes: run `lean-check approve TARGET THEOREM --by NAME` with the name of the person who said it. The tool cannot tell who ran it, so it is a record of trust, not a proof of review. Unattended, leave the claims awaiting approval, say so in the report, and go on with steps 5 to 7; `check` fails until a person approves. To drop a claim, the person also drops its approval from the manifest.
5. **Companions.** For each claim `T`, write two theorems whose statements Lean derives from `T` ([Spec.lean](references/example/lean-check/lean/Checks/Discount/Spec.lean)):
   - `T_witness`: there exist values for all of `T`'s variables that satisfy all of `T`'s hypotheses together, as `∃ x y z, H1 ∧ H2`. A claim without hypotheses needs none.
   - `T_rejects`: `¬` followed by `T`'s whole statement, with the model function replaced by the Lean function of one `wrong` entry.

   `check` prints the expected statement when a companion differs. A claim that no wrong version breaks is too weak: go back to step 4. Done when both companions build.
6. **Prove.** Replace each `sorry`. Put helper lemmas in a module of their own (for example `Lemmas.lean` beside the spec, imported by it): every theorem of the spec module counts as a claim or a companion. Keep every approved statement as it is, add no axiom, and use `decide`, `omega` or `simp` for concrete cases; `native_decide` stays out of every claim and companion. A stuck proof whose goal points at a bad input becomes a finding only after the real, unchanged code shows the same wrong output on that input, through the real runner; otherwise the model is wrong: back to step 2.
7. **Audit.** Run `lean-check audit TARGET`. It runs statechart's Lean mode on every theorem declared in the spec module, `private` and `_`-named ones too, and keeps `lemmas.mmd`, `proof.mmd` and `report.md` under `lean-check/audit/TARGET/<theorem>/`. Done when every verdict is clean.
8. **Leave the check.** Run `lean-check check` until it exits 0, and add this line to the project's `AGENTS.md`, naming the pinned source file and every file whose code or constants the model copies: `After you change FILES or lean-check/, run <skills>/lean-check/scripts/lean-check check from the project root; on drift or a difference, update the model and redo the lean-check steps.` (with the real path to the skill).

## Exit codes

| Command | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `pin TARGET`, `runner TARGET`, `approve TARGET THEOREM --by NAME`, `statements TARGET [--json]` | done | (never) | usage, setup or file error, Lean build failed, a claim whose hypothesis names another hypothesis, two claims with one short name |
| `drift` | every target unchanged | a target's lines changed, or it is not pinned | setup error |
| `compare TARGET` | no difference, every wrong version agrees with its Lean function and differs from the model | a difference, a wrong version that differs from its Lean function or survived, a runner that is not the generated one or does not build | missing command, non-JSON line, wrong line count, failing command |
| `audit TARGET` | every theorem clean | a theorem not clean | Lean missing, statechart failed |
| `check` | everything holds | each finding named | usage, setup or file error, a `lakefile.toml` key or form the tool does not read (`srcDir` among them), a `lakefile.lean`, two claims with one short name |

`check` findings: build failed, drift, an `initialize` or `builtin_initialize` declaration outside the Lean toolchain, a JSON instance of the runner that is neither derived nor the toolchain's, runner not the generated one, difference, a wrong version whose Lean function prints something else, survivor, a `wrong` function that `model.wrongModule` does not define, claim awaiting approval or changed after approval (its statement, or a definition the statement reaches), approved claim gone, missing sentence, claim without the model function, missing or different companion, an `unsafe`, `implemented_by`, `partial`, `opaque` or `extern` declaration outside the Lean toolchain that the runner or a claim reaches, a theorem of the spec module that depends on `sorryAx` or another non-standard axiom, audit not clean.

## Hand to the owner

- The rule sentence and each claim's sentence, with who approved it and when.
- For each claim: `lemmas.mmd` first, `proof.mmd` as a drill-down (as `mermaid` blocks), and the verdict line of `report.md`.
- The case count of `compare` and the wrong versions it caught.
- Each confirmed finding: input, real output, expected output, and the claim it breaks.
- What the check does not cover: the comparison is evidence, not proof; Lean integers do not overflow; I/O and concurrency are outside the model; an approval records that the agent was told yes.
