# ctor-idx

Lean v4.36.0 and v4.37.0 give an inductive `T` with 2 or more constructors a `T.ctorIdx` with
`@[implemented_by T.ctorIdx._impl]`, and a derived `DecidableEq` or `BEq` reaches it. Before the fork took upstream's
`generatedCtorIdx` (pi-pstack 41a969c), `check` reported that pair as an implemented_by finding. Read by the
`ctor-idx-*` cases of `test/lean-check/e2e.sh`: each copies one folder's modules into the example's
`Checks/Discount/`, and the model reaches `Checks.Discount.Tier.ctorIdx` through `tierGate` (`false` in the kernel), on
the input `priceCents = 987654321` only, which the generator never makes: a compiled `tierGate` that is `true` changes
no compared output, so only the audit of the pair can find it.

- `deceq`, `beq`: the pair as Lean generates it, reached through a derived `DecidableEq` and `=`, or `BEq` and `==`.
  Exit 0.
- `hand`: Lean's pair switched off (`genCtorIdx false`), and a hand-written `@[implemented_by]` on `Tier.ctorIdx`.
- `impl`: `Tier.ctorIdx` has the generated value, but `Tier.ctorIdx._impl` is not `getObjTagNat`.
- `value`: `Tier.ctorIdx._impl` is the generated one, but `Tier.ctorIdx` swaps the indices: the kernel and the
  compiled runner disagree.
- `module`: Lean's own `mkCtorIdx` makes the pair, in another module than the inductive's.
- `impl-redirect` (review F1): the pair with exactly the generated values, but `Tier.ctorIdx._impl` has its own
  `@[implemented_by Tier.evil]`. The runner prints 0 for `{"priceCents":987654321,"percent":50,"capCents":600000000}`,
  the model's value in the kernel is 493827161. Exit 0 before the fix.
- `impl-extern` (review F1): the same, with `@[extern]` on `Tier.ctorIdx._impl` to an exported function that returns 0.
  Same divergence; exit 0 before the fix.
- `extern`: the same, with `@[extern]` on `Tier.ctorIdx` itself beside its `implemented_by`. Lean's runner
  still uses `_impl` here (it prints 493827161); the pair is still not as Lean generates it. Exit 0 before the fix.

All but `deceq` and `beq` must stay findings (exit 1). With the same files written in the inductive's module and the generated
`_impl`, `impl` and `value` pass, and so does `module` with `run_meta Lean.mkCtorIdx` in the inductive's module:
each differs from the generated pair in one point only.
