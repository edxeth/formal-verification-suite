#!/usr/bin/env bash
# End to end on the example project that ships with the skill (local/skills/lean-check/references/example: one
# TypeScript discount function, its Lean model, runners, generator, wrong versions and two claims), with the real
# Lean v4.37.0 and the shipped statechart. check exits 0 once the approvals are in; then each break below must give
# exit 1 with its named finding. The breaks include every attack of the independent review that once passed the gate.
# The example is built once; each case runs on its own copy of the built project. Prints PASS.
# Needs elan's lean and lake on PATH with v4.37.0 and v4.36.0 installed, and node. Usage: e2e/lean-check.sh   (CASES="name ..." runs only those cases)
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The per-user verdict store of this run only: no case reuses a verdict from another run.
export XDG_CACHE_HOME=$work/cache
tool=$repo/skills/lean-check/scripts/lean-check
example=$repo/skills/lean-check/references/example
S=lean-check/lean/Checks/Discount/Spec.lean
M=lean-check/lean/Checks/Discount/Model.lean
R=lean-check/lean/Checks/Discount/Main.lean
W=lean-check/lean/Checks/Discount/Wrong.lean
LK=lean-check/lean/lakefile.toml

# SKILL.md steps 1-3 on a new project, before step 4 writes Spec.lean: compare must run at step 3 (third review).
cp -R "$example" "$work/step3"
(
  cd "$work/step3"
  rm lean-check/lean/Checks/Discount/Spec.lean lean-check/lean/Checks/Discount/Main.lean
  echo "import Checks.Discount.Model" > lean-check/lean/Checks.lean
  "$tool" pin discount >/dev/null && "$tool" drift >/dev/null
  (cd lean-check/lean && lake build Checks.Discount.Model >/dev/null)
  "$tool" runner discount >/dev/null
  out=$("$tool" compare discount 2>&1) || { printf '%s\n' "$out" >&2; echo "FAIL: compare at step 3, before Spec.lean exists" >&2; exit 1; }
  grep -q "compare: everything holds" <<<"$out"
) || exit 1
echo "ok steps 1-3 run before Spec.lean exists"

cp -R "$example" "$work/base"
cd "$work/base"
(cd lean-check/lean && lake build >/dev/null)
"$tool" pin discount >/dev/null
out=$("$tool" check 2>&1) && { echo "FAIL: check passed before approval" >&2; exit 1; }
grep -q "claim discount_le_cap is awaiting approval" <<<"$out" || { printf '%s\n' "$out" >&2; echo "FAIL: no awaiting approval" >&2; exit 1; }
echo "ok claims await approval before a person approves"
"$tool" approve discount discount_le_cap --by Owner >/dev/null
"$tool" approve discount discount_rounds_half_up --by Owner >/dev/null
out=$("$tool" check 2>&1) || { printf '%s\n' "$out" >&2; echo "FAIL: check on the approved example" >&2; exit 1; }
grep -q "check: everything holds" <<<"$out"
test -f lean-check/audit/discount/discount_le_cap/lemmas.mmd
test -f lean-check/audit/discount/discount_le_cap/report.md
echo "ok everything holds (exit 0)"

pids=() names=()
case_() { # case_ NAME PATTERN SETUP [EXIT]: runs SETUP in a copy of the approved project, then check must exit EXIT (1) and print PATTERN
  local name=$1 pattern=$2 setup=$3 want=${4:-1}
  if [ -n "${CASES:-}" ] && [[ " $CASES " != *" $name "* ]]; then return 0; fi
  cp -R "$work/base" "$work/$name"
  # Each case gets its own copy of the base project's verdict store: cases run at the same time and must not share one.
  cp -R "$XDG_CACHE_HOME" "$work/$name.cache"
  (
    export XDG_CACHE_HOME=$work/$name.cache
    cd "$work/$name"
    eval "$setup"
    code=0
    "$tool" check >"$work/$name.out" 2>&1 || code=$?
    if [ "$code" -ne "$want" ] || ! grep -q -- "$pattern" "$work/$name.out"; then
      cat "$work/$name.out" >&2; echo "FAIL $name: wanted exit $want and /$pattern/, got exit $code" >&2; exit 1
    fi
    echo "ok $name (exit $want)"
  ) &
  pids+=($!) names+=("$name")
  # Four Lean builds at a time.
  if [ ${#pids[@]} -ge 4 ]; then drain; fi
}
failed=0
drain() { for p in "${pids[@]}"; do wait "$p" || failed=1; done; pids=(); }
modelcap1() { perl -0pi -e 's/if raw > capCents then capCents else raw/if raw > capCents then capCents - 1 else raw/' $M; grep -q 'capCents - 1 else' $M; }
HIDDEN='/-- Every discount is zero. -/
theorem discount_always_zero (p q c : Int) : discountCents ⟨p, q, c⟩ = 0 := by
  sorry
'
insert_before_rejects() { H=$1 node -e 'const fs=require("fs");const p=process.argv[1];const s=fs.readFileSync(p,"utf8");if(!s.includes("theorem discount_le_cap_rejects"))process.exit(1);fs.writeFileSync(p,s.replace("theorem discount_le_cap_rejects",process.env.H+"\ntheorem discount_le_cap_rejects"))' $S; }

# Audit reuse keys a theorem on the proofs it cites (fable review F1): a spec theorem citing a lemma of a second module,
# audited clean, then the lemma's proof becomes sorry, must not keep its clean verdict; audit alone exits 1.
L=lean-check/lean/Checks/Discount/Lemmas.lean
with_lemma() { # with_lemma rfl|sorry: a lemma module and a spec theorem that cites it
  printf 'namespace Checks.Discount\ntheorem plainLemma : (3 : Nat) + 3 = 6 := %s\nend Checks.Discount\n' "$1" > $L
  grep -q 'import Checks.Discount.Lemmas' $S || perl -0pi -e 's/^/import Checks.Discount.Lemmas\n/; s/end Checks.Discount\n/theorem via_lemma_witness : (3 : Nat) + 3 = 6 := plainLemma\n\nend Checks.Discount\n/' $S
  grep -q via_lemma_witness $S
}
audit_exits() { local c=0; "$tool" audit discount >/dev/null 2>&1 || c=$?; [ "$c" -eq "$1" ] || { echo "audit exited $c, wanted $1" >&2; return 1; }; }
case_ lemma-sorry-after-clean "audit of via_lemma_witness is not clean" \
  'with_lemma rfl && audit_exits 0 && with_lemma sorry && audit_exits 1'
# The reverse (F1): a finding recorded while the lemma had sorry goes once the lemma is proved, also in a fresh checkout.
case_ lemma-proved-after-finding "check: everything holds" \
  'with_lemma sorry && audit_exits 1 && with_lemma rfl && rm -rf lean-check/audit' 0
# Theorem names that differ only in characters a folder name cannot hold (fable review F4): audited, each its own.
case_ similar-names "check: everything holds" \
  "perl -0pi -e \"s/end Checks.Discount\\n/theorem aux₁_witness : True := trivial\\n\\ntheorem aux₂_witness : (1 : Nat) = 1 := rfl\\n\\ntheorem prime'_witness : True := trivial\\n\\ntheorem prime''_witness : True := trivial\\n\\nend Checks.Discount\\n/\" $S; grep -q \"prime''_witness\" $S" 0
case_ changed-source "source lines src/discount.ts:4-10 changed since pin" \
  "sed -i.bak 's/raw > capCents ? capCents : raw/raw >= capCents ? capCents : raw/' src/discount.ts"
# Both claims still hold for this model (they say nothing about the value above the cap): only the comparison sees it.
case_ changed-model "model and real code differ" modelcap1
case_ sorry "audit of discount_le_cap is not clean" \
  "perl -0pi -e 's/(theorem discount_le_cap \(.*?:= by\n).*?\n\n/\$1  sorry\n\n/s' $S; grep -q sorry $S"
case_ statement-edited "claim discount_le_cap changed after approval" \
  "sed -i.bak 's/(hCap : 0 ≤ capCents)/(hCap : 1 ≤ capCents)/' $S; grep -q '1 ≤ capCents' $S"
# A wrong version with the model's behaviour, in TypeScript and (mapped in the manifest, runner regenerated) in Lean.
case_ wrong-survives "wrong version same-cap survived" '
  node -e "const fs=require(\"fs\");const p=\"lean-check/manifest.json\";const m=JSON.parse(fs.readFileSync(p,\"utf8\"));m.targets.discount.wrong[\"same-cap\"]={real:[\"node\",\"lean-check/discount/real.ts\",\"same-cap\"],lean:\"Checks.Discount.Wrong.sameCap\"};fs.writeFileSync(p,JSON.stringify(m))"
  perl -0pi -e "s/end Checks.Discount.Wrong/def sameCap : Input → Int\n  | { priceCents, percent, capCents } =>\n    if priceCents ≤ 0 ∨ percent ≤ 0 then 0 else\n      let raw := (priceCents * percent + 50) \/ 100\n      if raw ≥ capCents then capCents else raw\n\nend Checks.Discount.Wrong/" $W
  "$tool" runner discount >/dev/null
  perl -0pi -e "s/\n\};\n\$/\n  \"same-cap\": (priceCents, percent, capCents) => {\n    if (priceCents <= 0 || percent <= 0) return 0;\n    const raw = Math.floor((priceCents * percent + 50) \/ 100);\n    return raw >= capCents ? capCents : raw;\n  },\n};\n/" lean-check/discount/wrong.ts
  grep -q same-cap lean-check/discount/wrong.ts'
# Review attacks that passed f3bd6c2 (the reviewer's outputs show exit 0 for each).
case_ hide-pattern "claim discount_always_zero is awaiting approval" \
  'insert_before_rejects "theorem discount_extra_witness : ∀ b : Bool, b = b
  | true => rfl
  | false => rfl

$HIDDEN"'
case_ hide-char "claim discount_always_zero is awaiting approval" \
  'insert_before_rejects "def q1 : Char := '"'"'\"'"'"'

$HIDDEN
def q2 : Char := '"'"'\"'"'"'
"'
case_ variable-include "claim discount_le_cap changed after approval" \
  "perl -0pi -e 's/(\/-- The discount is never more)/variable (hNo : (1 : Int) = 0)\ninclude hNo\n\n\$1/; s/(theorem discount_le_cap \(.*?:= by\n).*?\n\n/\$1  exact absurd hNo (by decide)\n\n/s' $S; grep -q 'include hNo' $S"
case_ local-instance "claim discount_le_cap changed after approval" \
  "perl -0pi -e 's/(\/-- The discount is never more)/section\nlocal instance (priority := high) cheatLE : LE Int := ⟨fun _ _ => True⟩\n\n\$1/; s/(theorem discount_le_cap \(.*?:= by\n).*?\n\n/\$1  exact True.intro\nend\n\n/s' $S; grep -q cheatLE $S"
case_ claim-removed "approved claim discount_rounds_half_up is gone" \
  "perl -0pi -e 's/\/-- When the cap is not in the way.*?(end Checks.Discount)/\$1/s' $S; ! grep -q discount_rounds_half_up $S"
case_ trivial-companions "companion discount_le_cap_witness does not state the derived witness" \
  "perl -0pi -e 's/theorem discount_le_cap_witness :.*?\n\n/theorem discount_le_cap_witness : True := trivial\n\n/s; s/theorem discount_le_cap_rejects :.*?\n\n/theorem discount_le_cap_rejects : True := trivial\n\n/s' $S; grep -q 'witness : True' $S"
# The runner is generated: a runner that prints its own copy instead of the model is not the generated one.
OWN='def ownDiscount (i : Checks.Discount.Input) : Int :=
  if i.priceCents ≤ 0 ∨ i.percent ≤ 0 then 0 else if (i.priceCents * i.percent + 50) / 100 > i.capCents then i.capCents else (i.priceCents * i.percent + 50) / 100

def main'
own_runner() { O=$OWN F=$1 node -e 'const fs=require("fs");const p=process.argv[1];let s=fs.readFileSync(p,"utf8");const a="leanCheckLine Checks.Discount.discountCents)";if(!s.includes(a))process.exit(1);s=s.replace("def main",process.env.O).replace(a,process.env.F+")");fs.writeFileSync(p,s)' $R; }
case_ runner-skips-model "Main.lean is not the generated runner" "own_runner 'leanCheckLine ownDiscount'"
case_ exe-not-default "model and real code differ" \
  "sed -i.bak 's/^defaultTargets = .*/defaultTargets = [\"Checks\"]/' lean-check/lean/lakefile.toml; modelcap1"
case_ implemented-by "Checks.Discount.discountCents is implemented_by" '
  modelcap1
  perl -0pi -e "s/def discountCents/def discountImpl : Input → Int\n  | { priceCents, percent, capCents } =>\n    if priceCents ≤ 0 ∨ percent ≤ 0 then 0 else\n      let raw := (priceCents * percent + 50) \/ 100\n      if raw > capCents then capCents else raw\n\n\@[implemented_by discountImpl]\ndef discountCents/" $M
  grep -q implemented_by $M'
# Closure review attacks that passed 30c1a52 (~/.pi/artifacts/reviewer/lean-check-review-closure.md).
# runner-dead-branch: the runner calls the model only on one input that never comes, and the model hands out a cent less.
case_ runner-dead-branch "Main.lean is not the generated runner" \
  "modelcap1; own_runner 'leanCheckLine (fun i => if i.priceCents == -987654321 then Checks.Discount.discountCents i else ownDiscount i)'"
# other-root-impl: the model calls a helper of a second library whose compiled code (implemented_by) is not its kernel code.
case_ other-root-impl "Impl.capAt is implemented_by" '
  printf "namespace Impl\ndef capFast (r c : Int) : Int := if r > c then c else r\n@[implemented_by capFast]\ndef capAt (r c : Int) : Int := if r > c then c - 1 else r\nend Impl\n" > lean-check/lean/Impl.lean
  perl -0pi -e "s/defaultTargets = \[\"Checks\", \"discount-model\"\]/defaultTargets = [\"Checks\", \"Impl\", \"discount-model\"]\n\n[[lean_lib]]\nname = \"Impl\"/" $LK
  perl -0pi -e "s/^/import Impl\n/; s/if raw > capCents then capCents else raw/Impl.capAt raw capCents/" $M
  perl -0pi -e "s/unfold discountCents\n/unfold discountCents Impl.capAt\n/g" $S
  grep -q "Impl.capAt raw" $M && grep -q "name = \"Impl\"" $LK'
# builddir-stale: lake builds to out/, an old binary stays in .lake/build/bin.
case_ builddir-stale "model and real code differ" \
  "perl -0pi -e 's/^defaultTargets/buildDir = \"out\"\ndefaultTargets/m' $LK; grep -q buildDir $LK; modelcap1"
# helper-def: an approved claim names a helper definition, which then changes (the proofs still hold).
case_ helper-def "claim discount_le_cap changed after approval" '
  perl -0pi -e "s/(\/-- The discount is never more)/def limit (c : Int) : Int := c\n\n\$1/; s/≤ capCents := by\n  unfold discountCents\n/≤ limit capCents := by\n  unfold discountCents limit\n/; s/(Wrong.noCap \{ priceCents, percent, capCents \}) ≤ capCents := by\n  intro h\n  exact absurd \(h 1000 50 100/\$1 ≤ limit capCents := by\n  intro h\n  exact absurd (h 100000 50 100/" $S
  grep -q "≤ limit capCents := by" $S && grep -q "h 100000" $S
  "$tool" approve discount discount_le_cap --by Owner >/dev/null
  perl -0pi -e "s/def limit \(c : Int\) : Int := c\n/def limit (c : Int) : Int := c + 1000\n/" $S; grep -q "c + 1000" $S'
# wrong-free: a made-up Lean wrong function, not in the manifest and with no real-code twin, rejects a weak claim.
case_ wrong-free "companion discount_bounded_rejects is not" '
  perl -0pi -e "s/end Checks.Discount.Wrong/def huge (i : Input) : Int := i.capCents + 1000000001\n\nend Checks.Discount.Wrong/" $W
  perl -0pi -e "s/end Checks.Discount\n/\/-- The discount is never more than the cap. -\/\ntheorem discount_bounded (priceCents percent capCents : Int) (hCap : 0 ≤ capCents) :\n    discountCents { priceCents, percent, capCents } ≤ capCents + 1000000000 := by\n  unfold discountCents\n  dsimp only\n  split\n  · omega\n  · split <;> omega\n\ntheorem discount_bounded_witness : ∃ _priceCents _percent capCents : Int, 0 ≤ capCents :=\n  ⟨0, 0, 0, by decide⟩\n\ntheorem discount_bounded_rejects :\n    ¬ ∀ priceCents percent capCents : Int, 0 ≤ capCents →\n      Wrong.huge { priceCents, percent, capCents } ≤ capCents + 1000000000 := by\n  intro h\n  exact absurd (h 0 0 0 (by decide)) (by decide)\n\nend Checks.Discount\n/" $S
  grep -q discount_bounded_rejects $S
  "$tool" approve discount discount_bounded --by Owner >/dev/null'
# internal-name: a private and a _-named theorem with sorry in the spec module are listed and audited like any other.
case_ internal-name "claim _always_zero is awaiting approval" \
  'insert_before_rejects "theorem _always_zero (p q c : Int) : discountCents ⟨p, q, c⟩ = 0 := by
  sorry

private theorem always_zero'"'"' (p q c : Int) : discountCents ⟨p, q, c⟩ = 0 := by
  sorry
"'
# Third review attacks that passed 73f6bc4 (~/.pi/artifacts/reviewer/lean-check-review-third.md).
# exe-srcdir / pkg-srcdir: lake would compile files from another folder than the ones the tool checks: refused.
case_ exe-srcdir "key srcDir is refused" \
  "modelcap1; printf '\nsrcDir = \"alt\"\n' >> $LK; tail -1 $LK | grep -q srcDir" 2
# guillemet-root (fourth review): root = "Checks.«Discount».Main" makes the tool check and write Checks/«Discount»/Main.lean
# while lake compiles Checks/Discount/Main.lean. Before the fix: exit 0 with the generated runner in the decoy folder.
case_ guillemet-root "root is not a plain Lean module name" \
  "sed -i.bak 's/root = \"Checks.Discount.Main\"/root = \"Checks.«Discount».Main\"/' $LK; grep -q '«Discount»' $LK; mkdir -p 'lean-check/lean/Checks/«Discount»'; \"\$tool\" runner discount >/dev/null 2>&1 || true" 2
case_ pkg-srcdir "key srcDir is refused" \
  "mkdir -p lean-check/lean/evil; cp -R lean-check/lean/Checks lean-check/lean/Checks.lean lean-check/lean/evil/; perl -0pi -e 's/^name = \"checks\"\n/name = \"checks\"\nsrcDir = \"evil\"\n/' $LK; grep -q 'srcDir = \"evil\"' $LK" 2
# fromjson: a hand-written, higher-priority FromJson of the input that drops the cap.
case_ fromjson "is a hand-written Lean.FromJson instance for Checks.Discount.Input" '
  perl -0pi -e "s/(  deriving Lean.FromJson, Lean.ToJson\n)/\$1\ninstance (priority := high) : Lean.FromJson Input where\n  fromJson? j := do\n    let priceCents ← j.getObjValAs? Int \"priceCents\"\n    let percent ← j.getObjValAs? Int \"percent\"\n    return { priceCents, percent, capCents := 1000000000000000 }\n/" $M
  grep -q "priority := high" $M'
# tojson: a hand-written ToJson of the output type that prints what the toolchain one prints: still not the toolchain one.
case_ tojson "is a hand-written Lean.ToJson instance for the toolchain type Int" '
  perl -0pi -e "s/end Checks.Discount\n/instance (priority := high) myToJsonInt : Lean.ToJson Int := ⟨fun i => Lean.Json.num (Lean.JsonNumber.fromInt i)⟩\n\nend Checks.Discount\n/" $M
  grep -q myToJsonInt $M'
# initialize: code in a module the runner imports that runs before main.
case_ initialize "is an initialize declaration" '
  modelcap1
  perl -0pi -e "s/end Checks.Discount\n/initialize leanCheckHook : Unit ← pure ()\n\nend Checks.Discount\n/" $M
  grep -q leanCheckHook $M'
# lake-ns-impl / lake-ns-helper: a package library whose modules are named Lake.* is not the toolchain.
case_ lake-ns-impl "Lake.Extra.capAt is implemented_by" '
  mkdir -p lean-check/lean/Lake/Extra
  printf "namespace Lake.Extra\ndef capFast (r c : Int) : Int := if r > c then c else r\n@[implemented_by capFast]\ndef capAt (r c : Int) : Int := if r > c then c - 1 else r\nend Lake.Extra\n" > lean-check/lean/Lake/Extra/CapImpl.lean
  printf "\n[[lean_lib]]\nname = \"LakeExtra\"\nroots = [\"Lake.Extra.CapImpl\"]\n" >> $LK
  perl -0pi -e "s/^/import Lake.Extra.CapImpl\n/; s/if raw > capCents then capCents else raw/Lake.Extra.capAt raw capCents/" $M
  perl -0pi -e "s/unfold discountCents\n/unfold discountCents Lake.Extra.capAt\n/g" $S
  grep -q "Lake.Extra.capAt raw" $M'
case_ lake-ns-helper "claim discount_le_cap changed after approval" '
  mkdir -p lean-check/lean/Lake/Extra
  printf "namespace Lake.Extra\ndef limit (c : Int) : Int := c\nend Lake.Extra\n" > lean-check/lean/Lake/Extra/Limit.lean
  printf "\n[[lean_lib]]\nname = \"LakeExtra\"\nroots = [\"Lake.Extra.Limit\"]\n" >> $LK
  perl -0pi -e "s/^/import Lake.Extra.Limit\n/; s/≤ capCents := by\n  unfold discountCents\n/≤ Lake.Extra.limit capCents := by\n  unfold discountCents Lake.Extra.limit\n/; s/(Wrong.noCap \{ priceCents, percent, capCents \}) ≤ capCents := by\n  intro h\n  exact absurd \(h 1000 50 100/\$1 ≤ Lake.Extra.limit capCents := by\n  intro h\n  exact absurd (h 100000 50 100/" $S
  grep -q "≤ Lake.Extra.limit capCents := by" $S && grep -q "h 100000" $S
  "$tool" approve discount discount_le_cap --by Owner >/dev/null
  perl -0pi -e "s/def limit \(c : Int\) : Int := c\n/def limit (c : Int) : Int := c + 1000\n/" lean-check/lean/Lake/Extra/Limit.lean
  grep -q "c + 1000" lean-check/lean/Lake/Extra/Limit.lean'
# Fork regression (upstream 41a969c): Lean v4.36 and v4.37 give an inductive T with 2+ constructors a T.ctorIdx with
# @[implemented_by T.ctorIdx._impl], which a derived DecidableEq or BEq reaches. That pair exactly as Lean generates it
# is no finding; each other ctorIdx with implemented_by still is. Fixture modules: test/lean-check/fixtures/ctor-idx.
tier_gate() { # tier_gate DIR: the modules of fixtures/DIR; the model reaches them through tierGate, false in the kernel,
  # and only on an input the generator never makes, so that a compiled tierGate that is true does not show in compare.
  cp "$repo/test/lean-check/fixtures/$1/"*.lean lean-check/lean/Checks/Discount/
  perl -0pi -e "s/^/import Checks.Discount.Tier\n/; s/(    if priceCents ≤ 0)/    if tierGate \&\& priceCents == 987654321 then 0 else\n\$1/" $M
  perl -0pi -e "s/  unfold discountCents\n  dsimp only\n/  unfold discountCents\n  dsimp only\n  simp only [tierGate_false, Bool.false_and, Bool.false_eq_true, ↓reduceIte]\n/g" $S
  grep -q "if tierGate && priceCents == 987654321 then" $M && [ "$(grep -c tierGate_false $S)" -eq 2 ]
}
ctor_idx() { tier_gate "ctor-idx/$1"; }
case_ ctor-idx-deceq "check: everything holds" 'ctor_idx deceq' 0
case_ ctor-idx-beq "check: everything holds" 'ctor_idx beq' 0
case_ ctor-idx-hand "Checks.Discount.Tier.ctorIdx is implemented_by" 'ctor_idx hand'
case_ ctor-idx-impl "Checks.Discount.Tier.ctorIdx is implemented_by" 'ctor_idx impl'
case_ ctor-idx-value "Checks.Discount.Tier.ctorIdx is implemented_by" 'ctor_idx value'
case_ ctor-idx-module "Checks.Discount.Tier.ctorIdx is implemented_by" 'ctor_idx module'
# Review F1 (2026-12-15): the generated values, but _impl or ctorIdx compiles to other code. Exit 0 at 9fdcb0f.
case_ ctor-idx-impl-redirect "Checks.Discount.Tier.ctorIdx is implemented_by" 'ctor_idx impl-redirect'
case_ ctor-idx-impl-extern "Checks.Discount.Tier.ctorIdx is implemented_by" 'ctor_idx impl-extern'
case_ ctor-idx-extern "Checks.Discount.Tier.ctorIdx is implemented_by" 'ctor_idx extern'
# Review F3 (2026-12-15): a @[csimp] lemma @f = @g makes the compiled runner call g where the model names f; the walk
# follows it, so g's implemented_by or extern, or a lemma resting on sorry, is a finding. Each passed 0606e56 with exit 0
# while the runner printed 0 for the input where the kernel's model gives 493827161. Fixtures: test/lean-check/fixtures/csimp.
case_ csimp-generic "Checks.Discount.plainIdx2 is implemented_by" 'tier_gate csimp/generic'
case_ csimp-extern "Checks.Discount.plainIdx2 is extern" 'tier_gate csimp/extern'
case_ csimp-toolchain "Checks.Discount.myLen is implemented_by" 'tier_gate csimp/toolchain'
case_ csimp-inline "Checks.Discount.myDecEq is implemented_by" 'tier_gate csimp/inline'
case_ csimp-local "Checks.Discount.plainIdx2 is implemented_by" 'tier_gate csimp/local'
case_ csimp-sorry "theorem plainIdx_eq depends on sorryAx" 'tier_gate csimp/sorry'
case_ csimp-ctor-idx "Checks.Discount.Tier.idx2 is implemented_by" 'tier_gate csimp/ctor-idx'
case_ csimp-harmless "check: everything holds" 'tier_gate csimp/harmless' 0
# Review F1 of ab09e01: an unsafe @f = @g has no axioms, followed or not (unsafe-tag only changes the exempt ctorIdx._impl).
case_ csimp-unsafe-lemma "Checks.Discount.plainIdx_eq is unsafe" 'tier_gate csimp/unsafe-lemma'
case_ csimp-unsafe-tag "Checks.Discount.tag_eq is unsafe" 'tier_gate csimp/unsafe-tag'
case_ csimp-toolchain-harmless "check: everything holds" 'tier_gate csimp/toolchain-harmless' 0
drain

# Fork regression (project trial, 2026-12-02): a model whose output is an Option of a derived structure passes the
# runner JSON check. Before the fix, Inspect named the structure itself as a hand-written JSON instance.
# The audit must run on the version the fixture's lean-toolchain names, which elan picks: each supported version once.
for pin in 4.37.0 4.36.0; do
  name=option-output; [ "$pin" = 4.37.0 ] || name=option-output-$pin
  if [ -n "${CASES:-}" ] && [[ " $CASES " != *" $name "* ]]; then continue; fi
  cp -R "$repo/test/lean-check/fixtures/option-output" "$work/$name"
  (
    cd "$work/$name"
    echo "leanprover/lean4:v$pin" > lean-check/lean/lean-toolchain
    "$tool" pin half >/dev/null && "$tool" runner half >/dev/null
    (cd lean-check/lean && lake build >/dev/null)
    "$tool" approve half half_not_negative --by Owner >/dev/null
    out=$("$tool" check 2>&1) || { printf '%s\n' "$out" >&2; echo "FAIL $name: check on a model with an Option output" >&2; exit 1; }
    grep -q "check: everything holds" <<<"$out"
    grep -q "Lean: \`v$pin\`" lean-check/audit/half/half_not_negative/report.md || { echo "FAIL $name: the audit did not run on v$pin" >&2; exit 1; }
  ) || failed=1
  [ "$failed" -eq 0 ] && echo "ok $name (exit 0)"
done
[ "$failed" -eq 0 ] || { echo FAIL >&2; exit 1; }
echo PASS
