# csimp

A `@[csimp] theorem t : @f = @g` makes Lean's compiler call `g` wherever code compiled after it names `f`. Before
the fix (review F3 of 2026-12-15), the audit's walk did not follow it, so a `g` with `implemented_by` or `extern`, or a
lemma resting on `sorry`, let the compiled runner differ from the model with `check` at exit 0. Read by the `csimp-*`
cases of `test/lean-check/e2e.sh` through the same `tier_gate` setup as the `ctor-idx-*` cases (see
[../ctor-idx/README.md](../ctor-idx/README.md)): the model reaches `Tier.lean` through `tierGate`, false in the kernel,
on the input `priceCents = 987654321` only. For every negative case below the runner prints 0 for
`{"priceCents":987654321,"percent":50,"capCents":600000000}`, where the kernel's model gives 493827161, and `check`
exited 0 at 0606e56, on Lean v4.37.0 and v4.36.0 alike.

- `generic` (the reviewer's `pre-csimp-generic`): `@plainIdx = @plainIdx2`, `plainIdx2` has `@[implemented_by]`.
- `extern`: the same, `plainIdx2` has `@[extern]` to an exported function that returns 0.
- `toolchain`: a project lemma `@List.length = @myLen` on a toolchain function `tierGate` names; `myLen` has
  `@[implemented_by]`.
- `inline`: a project lemma on the toolchain's `Bool.decEq`, which `tierGate` meets only inside the
  `@[macro_inline]` instance `instDecidableEqBool`; local, so that only `tierGate`'s code changes.
- `local`: as `generic` with `attribute [local csimp]`, which the csimp extension does not keep for importers.
- `sorry`: a lemma to a plain function that is not equal, proved with `sorry`.
- `ctor-idx` (the reviewer's `atk-csimp-ctoridx`): a lemma on the generated `Tier.ctorIdx`, which the ctorIdx exception
  accepts, to a function with `@[implemented_by]`.
- `harmless`: a proved lemma to a plain safe function: the runner computes what the kernel does. Exit 0.
- `unsafe-lemma` (review F1 of ab09e01): the lemma is an `unsafe def` that proves itself, so it has no axioms, to a
  plain function that differs. Exit 0 at ab09e01 too.
- `unsafe-tag` (review F1 of ab09e01): an unsafe lemma `@getObjTagNat = @evilTag` before the inductive: the generated
  `Tier.ctorIdx._impl`, which the ctorIdx exception accepts and the walk never enters, calls `evilTag`. Exit 0 at
  ab09e01 too.
- `toolchain-harmless` (review F2 of ab09e01): a proved lemma `@List.length = @myLen` with a safe `myLen`. Exit 0.
