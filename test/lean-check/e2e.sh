#!/usr/bin/env bash
# End to end on the example project that ships with the skill (local/skills/lean-check/references/example: one
# TypeScript discount function, its Lean model, runners, generator, wrong versions and two claims), with the real
# Lean v4.37.1 and the shipped statechart. check exits 0 once the approvals are in; then each break below must give
# exit 1 with its named finding. The breaks include every attack of the independent review that once passed the gate.
# The example is built once; each case runs on its own copy of the built project. Prints PASS.
# Needs elan's lean and lake on PATH with v4.37.1 installed, and node. Usage: e2e/lean-check.sh   (CASES="name ..." runs only those cases)
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
# A run that fails leaves $work, with the folders of the cases that failed, and prints its path (review F15 of 2026-12-18).
trap 'rc=$?; if [ "$rc" -eq 0 ]; then rm -rf "$work"; else echo "e2e: the folders of this failed run are in $work; remove it when done." >&2; fi' EXIT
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
# /tmp is often a tmpfs with a per-user quota, and each copy of the built project holds about 130 MB: a case that
# passed takes its folders with it; one that failed keeps them, past the end of a failed run (the EXIT trap above).
passed() { rm -rf "$work/$1" "$work/$1".*; }
passed step3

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
    passed "$name"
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
# Snapshot review F1: a byte-identical link target can change the applicable pin even with all verdicts cached.
case_ retarget-cached-spec "4.37.0" '
  mkdir good bad
  cp "$S" good/Spec.lean
  cp "$S" bad/Spec.lean
  cp lean-check/lean/lean-toolchain good/
  echo leanprover/lean4:v4.37.0 > bad/lean-toolchain
  ln -sf "$PWD/good/Spec.lean" "$S"
  export OTHER_SPEC="$PWD/bad/Spec.lean"
  cat "$repo/test/lean-check/fixtures/isolation/retarget.mjs" >> lean-check/discount/gen.mjs
' 2
# F2: a build finding is not a verdict on a different input or an unsupported setup.
case_ failed-build-edit "Lean sources changed" '
  cp "$M" good
  echo "this is not valid Lean syntax" >> "$M"
  mkdir bin
  cp "$repo/test/lean-check/fixtures/isolation/restore-model.sh" bin/lake
  chmod +x bin/lake
  REAL_LAKE=$(command -v lake)
  export REAL_LAKE GOOD_MODEL="$PWD/good" LIVE_MODEL="$PWD/$M" PATH="$PWD/bin:$PATH"
' 2
case_ failed-build-pin "4.37.0" '
  echo leanprover/lean4:v4.37.0 > lean-check/lean/Checks/Discount/lean-toolchain
  echo "this is not valid Lean syntax" >> "$M"
' 2
# F3: a quoted name may refer to a real hidden library, not an editor lock.
case_ hidden-library "check: everything holds" '
  cp "$repo/test/lean-check/fixtures/isolation/.Hidden.lean" lean-check/lean/
  printf "\\n[[lean_lib]]\\nname = \"«.Hidden»\"\\n" >> "$LK"
  { echo "import «.Hidden»"; cat "$S"; } > with-hidden
  mv with-hidden "$S"
' 0
# The generator edits the working model. The real runner restores it after Lake has run the model.
case_ model-edit-undo "check: everything holds" '
  cp "$repo/test/lean-check/fixtures/edit-model.mjs" .
  printf "\\nprocess.argv[2] = \"edit\"; await import(\"../../edit-model.mjs\");\\n" >> lean-check/discount/gen.mjs
  printf "\\nif (!name) await import(\"../../edit-model.mjs\");\\n" >> lean-check/discount/real.ts
' 0
case_ theorem-after-inspect "Lean sources changed" \
  'cat "$repo/test/lean-check/fixtures/add-theorem.mjs" >> lean-check/discount/gen.mjs' 2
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
# Fork regression (upstream 41a969c): Lean v4.37.1 gives an inductive T with 2+ constructors a T.ctorIdx with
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
# Review F1 of 2026-12-18: with LAKE_OVERRIDE_LEAN and LEAN_SYSROOT, Lake builds and runs with another Lean while lean
# and lake on PATH say v4.37.1. other-lean stands for another release: v4.37.1's sysroot whose lean says 4.37.0 when
# asked its version. Exit 0 at 9a1c658 (every audit verdict reused, so statechart, which refuses it, never ran).
real_sysroot=$(cd "$work/base/lean-check/lean" && lake --dir "$work" env | sed -n 's/^LEAN_SYSROOT=//p')
mkdir -p "$work/other-lean/bin"
for f in "$real_sysroot"/*; do [ "$(basename "$f")" = bin ] || ln -s "$f" "$work/other-lean/"; done
for f in "$real_sysroot"/bin/*; do [ "$(basename "$f")" = lean ] || ln -s "$f" "$work/other-lean/bin/"; done
printf '#!/bin/sh
[ "$1" = --version ] && { echo "Lean (version 4.37.0, x86_64-unknown-linux-gnu, Release)"; exit 0; }
exec "%s/bin/lean" "$@"
' "$real_sysroot" > "$work/other-lean/bin/lean"
chmod +x "$work/other-lean/bin/lean"
# Since the reviews of 2026-12-18 (Astra F7), LAKE_OVERRIDE_LEAN is refused by name before lake runs; the check of the
# Lean that lake uses (lake env) is tested with stand-ins in test/lean-check/unit.test.ts.
case_ lake-override-lean "LAKE_OVERRIDE_LEAN is set" "export LAKE_OVERRIDE_LEAN=true LEAN_SYSROOT=$work/other-lean" 2
# Same review, inspect: lake env lean ran the first lean on Lake's PATH, which starts with the package's .lake/build/bin
# (where a lean_exe named lean lands), not the Lean Lake uses. Exit 2 at 9a1c658 (Inspect ran this lean, which exits 3).
# compare alone runs no statechart: at 9a1c658 it exited 0 with "compare: everything holds" on the model other-lean built.
if [ -z "${CASES:-}" ] || [[ " $CASES " == *" lake-override-lean "* ]]; then
  cp -R "$work/base" "$work/lake-override-compare"
  code=0
  out=$(cd "$work/lake-override-compare" && LAKE_OVERRIDE_LEAN=true LEAN_SYSROOT=$work/other-lean "$tool" compare discount 2>&1) || code=$?
  if [ "$code" -ne 2 ] || ! grep -q "LAKE_OVERRIDE_LEAN is set" <<<"$out"; then
    printf '%s\n' "$out" >&2; echo "FAIL lake-override-lean compare: wanted exit 2, got exit $code" >&2; exit 1
  fi
  echo "ok lake-override-lean compare (exit 2)"
  passed lake-override-compare
fi
# Review F4 of 2026-12-18, round 2: an inherited NODE_OPTIONS=--import of statechart's test preload with a replay
# variable made audit store a clean verdict for a sorry theorem, which a later audit without them reused (exit 0 at
# 5339a9f). The later audit must report the sorry.
if [ -z "${CASES:-}" ] || [[ " $CASES " == *" audit-preload "* ]]; then
  cp -R "$work/base" "$work/audit-preload"
  cp -R "$XDG_CACHE_HOME" "$work/audit-preload.cache"
  (
    cd "$work/audit-preload"
    export XDG_CACHE_HOME=$work/audit-preload.cache
    printf 'import Checks.Discount.Model\nnamespace Checks.Discount\ntheorem fake_thm : False := by sorry\nend Checks.Discount\n' > $S
    sed -e 's/Clean\.main/Checks.Discount.fake_thm/g' -e 's/Clean\.lean/Spec.lean/g' "$repo/skills/statechart/scripts/test/lean-corpus/Clean/facts.json" > "$work/audit-preload.facts.json"
    # Review F6 of 2026-12-18: node stops before lean-check runs, which is exit 2 ("cannot check"), not 1 (a finding).
    code=0
    NODE_OPTIONS="--import=$repo/skills/statechart/scripts/test/fake-lean.ts" STATECHART_LEAN_REPLAY="$work/audit-preload.facts.json" "$tool" audit discount >/dev/null 2>&1 || code=$?
    [ "$code" -eq 2 ] || { echo "FAIL audit-preload: the preloaded audit exited $code, wanted 2" >&2; exit 1; }
    code=0
    out=$("$tool" audit discount 2>&1) || code=$?
    if [ "$code" -ne 1 ] || ! grep -q "audit of fake_thm is not clean" <<<"$out"; then
      printf '%s\n' "$out" >&2; echo "FAIL audit-preload: wanted exit 1 and the sorry finding, got exit $code" >&2; exit 1
    fi
  ) || exit 1
  echo "ok audit-preload (exit 1)"
  passed audit-preload
fi
# Reviews of 2026-12-18 (Astra F4, Fable F7): a verdict that a stand-in Lean made is not reused by the real Lean. Both
# stand-ins print the real Lean's version and write clean facts for a sorry theorem. Exit 0 at 77c082a for the later
# runs: the audit key named Lean by its --version text and by LEAN_SYSROOT's text.
standin_lean() { # standin_lean DIR: DIR/bin/lean prints the real version, and its prefix; Extract gets clean facts
  mkdir -p "$1/bin"
  sed -e 's/Clean\.main/Checks.Discount.fake_thm/g' -e 's/Clean\.lean/Spec.lean/g' "$repo/skills/statechart/scripts/test/lean-corpus/Clean/facts.json" | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0,"utf8"))))' > "$1/facts.json"
  printf '#!/bin/sh\ncase "$1" in\n--version) echo "%s" ;;\n--print-prefix) cd -P "$(dirname "$0")/.." && pwd ;;\n--run) cp "%s/facts.json" "$4" ;;\n*) exit 3 ;;\nesac\n' "$("$real_sysroot/bin/lean" --version)" "$1" > "$1/bin/lean"
  chmod +x "$1/bin/lean"
}
fake_spec() { printf 'import Checks.Discount.Model\nnamespace Checks.Discount\ntheorem fake_thm : False := by sorry\nend Checks.Discount\n' > $S; }
later_audits_find_sorry() { # the audit from the checkout, then from the per-user store, must report the sorry
  local name=$1 code out
  for where in checkout store; do
    [ "$where" = store ] && rm -rf lean-check/audit
    code=0
    out=$("$tool" audit discount 2>&1) || code=$?
    if [ "$code" -ne 1 ] || ! grep -q "audit of fake_thm is not clean" <<<"$out"; then
      printf '%s\n' "$out" >&2; echo "FAIL $name ($where): wanted exit 1 and the sorry finding, got exit $code" >&2; return 1
    fi
  done
}
if [ -z "${CASES:-}" ] || [[ " $CASES " == *" sysroot-retarget "* ]]; then
  cp -R "$work/base" "$work/sysroot-retarget"
  (
    cd "$work/sysroot-retarget"
    export XDG_CACHE_HOME=$work/sysroot-retarget.cache
    fake_spec
    standin_lean "$work/sysroot-retarget.fake"
    ln -s "$real_sysroot/bin/lake" "$work/sysroot-retarget.fake/bin/lake"
    ln -s "$work/sysroot-retarget.fake" "$work/sysroot-retarget.current"
    export LEAN_SYSROOT=$work/sysroot-retarget.current
    "$tool" audit discount >/dev/null 2>&1 || { echo "FAIL sysroot-retarget: the stand-in audit did not pass, so it tests nothing" >&2; exit 1; }
    ln -sfn "$real_sysroot" "$work/sysroot-retarget.current"
    later_audits_find_sorry sysroot-retarget
  ) && { echo "ok sysroot-retarget (exit 1)"; passed sysroot-retarget; } || failed=1
fi
if [ -z "${CASES:-}" ] || [[ " $CASES " == *" path-standin "* ]]; then
  cp -R "$work/base" "$work/path-standin"
  (
    cd "$work/path-standin"
    export XDG_CACHE_HOME=$work/path-standin.cache
    fake_spec
    standin_lean "$work/path-standin.fake"
    # The real lake first, then a relative entry that leads to the stand-in Lean from lean-check/lean.
    mkdir -p "$work/path-standin.lake"
    ln -s "$real_sysroot/bin/lake" "$work/path-standin.lake/lake"
    # statechart runs the lake beside the Lean that --print-prefix names (final review F9 of 2026-12-18).
    ln -s "$real_sysroot/bin/lake" "$work/path-standin.fake/bin/lake"
    ln -s "$work/path-standin.fake/bin" lean-check/lean/standin
    export PATH="$work/path-standin.lake:standin:$PATH"
    "$tool" audit discount >/dev/null 2>&1 || { echo "FAIL path-standin: the stand-in audit did not pass, so it tests nothing" >&2; exit 1; }
    rm lean-check/lean/standin
    later_audits_find_sorry path-standin
  ) && { echo "ok path-standin (exit 1)"; passed path-standin; } || failed=1
fi
# Review F13 of 2026-12-18: a lakefile.toml beside the spec, whose library reads the imports from a folder where the lemma
# the theorem cites is proved, made statechart run Lake there: audit exited 0 for a theorem resting on a sorry, and the
# verdict was reused once the lakefile was gone. Now audit stops with exit 2, and the later audits find the sorry.
if [ -z "${CASES:-}" ] || [[ " $CASES " == *" nested-lakefile "* ]]; then
  cp -R "$work/base" "$work/nested-lakefile"
  (
    cd "$work/nested-lakefile"
    export XDG_CACHE_HOME=$work/nested-lakefile.cache
    D=lean-check/lean/Checks/Discount
    printf 'namespace Checks.Discount\ntheorem helper : (2 : Nat) + 2 = 4 := by sorry\nend Checks.Discount\n' > $D/Lemmas.lean
    printf 'import Checks.Discount.Model\nimport Checks.Discount.Lemmas\nnamespace Checks.Discount\ntheorem fake_thm : (2 : Nat) + 2 = 4 := helper\nend Checks.Discount\n' > $S
    "$tool" runner discount >/dev/null
    mkdir -p alt/Checks/Discount
    cp $M alt/Checks/Discount/Model.lean
    printf 'namespace Checks.Discount\ntheorem helper : (2 : Nat) + 2 = 4 := rfl\nend Checks.Discount\n' > alt/Checks/Discount/Lemmas.lean
    printf 'name = "nested"\n\n[[lean_lib]]\nname = "Checks"\nsrcDir = "../../../../alt"\n' > $D/lakefile.toml
    code=0
    out=$("$tool" audit discount 2>&1) || code=$?
    if [ "$code" -ne 2 ] || ! grep -q "statechart would run Lake for $S in .*/$D, not in lean-check/lean" <<<"$out"; then
      printf '%s\n' "$out" >&2; echo "FAIL nested-lakefile: wanted exit 2 and the run-folder refusal, got exit $code" >&2; exit 1
    fi
    rm -rf $D/lakefile.toml $D/.lake $D/lake-manifest.json alt
    later_audits_find_sorry nested-lakefile
  ) && { echo "ok nested-lakefile (exit 2, then 1)"; passed nested-lakefile; } || failed=1
fi
# Review F16 of 2026-12-18, round 3: the same lakefile, written after lean-check asked where statechart would run Lake
# and before statechart starts (here at the first elan call, through an elan first on PATH), gave exit 0. With the
# lakefile removed again once statechart's Lake ran beside the spec ("transient"), the verdict was also stored and
# reused. statechart now refuses a Lake folder other than lean-check/lean with exit 2, and nothing is kept.
for mode in stays transient; do
  name=lakefile-during-run-$mode
  if [ -n "${CASES:-}" ] && [[ " $CASES " != *" $name "* ]]; then continue; fi
  cp -R "$work/base" "$work/$name"
  (
    cd "$work/$name"
    export XDG_CACHE_HOME=$work/$name.cache
    D=lean-check/lean/Checks/Discount
    printf 'namespace Checks.Discount\ntheorem helper : (2 : Nat) + 2 = 4 := by sorry\nend Checks.Discount\n' > $D/Lemmas.lean
    printf 'import Checks.Discount.Model\nimport Checks.Discount.Lemmas\nnamespace Checks.Discount\ntheorem fake_thm : (2 : Nat) + 2 = 4 := helper\nend Checks.Discount\n' > $S
    "$tool" runner discount >/dev/null
    mkdir -p alt/Checks/Discount
    cp $M alt/Checks/Discount/Model.lean
    printf 'namespace Checks.Discount\ntheorem helper : (2 : Nat) + 2 = 4 := rfl\nend Checks.Discount\n' > alt/Checks/Discount/Lemmas.lean
    printf 'name = "nested"\n\n[[lean_lib]]\nname = "Checks"\nsrcDir = "%s/alt"\n' "$PWD" > "$work/$name.toml"
    mkdir "$work/$name.bin"
    # Inject into the package Lake actually uses. Each setup picks its folder before asking elan in the spec folder.
    REAL_ELAN=$(command -v elan)
    export REAL_ELAN INJECT="$work/$name" MODE="$mode" LIVE_SPEC_DIR="$PWD/$D"
    cat > "$work/$name.bin/elan" <<'SH'
#!/bin/sh
set -eu
case "$PWD" in
  */lean-check/lean/Checks/Discount)
    if [ "$PWD" = "$LIVE_SPEC_DIR" ]; then exec "$REAL_ELAN" "$@"; fi
    if [ ! -e "$INJECT.injected" ]; then
      cp "$INJECT.toml" lakefile.toml
      touch "$INJECT.injected"
    elif [ "$MODE" = transient ] && [ -f lakefile.toml ]; then
      rm lakefile.toml
      touch "$INJECT.removed"
    fi ;;
esac
exec "$REAL_ELAN" "$@"
SH
    chmod +x "$work/$name.bin/elan"
    code=0
    out=$(PATH="$work/$name.bin:$PATH" "$tool" audit discount 2>&1) || code=$?
    test -f "$work/$name.injected" || exit 1
    [ "$mode" != transient ] || test -f "$work/$name.removed" || exit 1
    if [ "$code" -ne 2 ] || ! grep -q "statechart would run Lake in .*/$D for .*/$S, not in .*/lean-check/lean, the Lake package that STATECHART_LEAN_RUN_DIR names" <<<"$out"; then
      printf '%s\n' "$out" >&2; echo "FAIL $name: wanted exit 2 and statechart's run-folder refusal, got exit $code" >&2; exit 1
    fi
    rm -rf $D/lakefile.toml $D/.lake $D/lake-manifest.json alt
    later_audits_find_sorry $name
  ) && { echo "ok $name (exit 2, then 1)"; passed "$name"; } || failed=1
done
# Review F18 of 2026-12-19, round 4: a lakefile.lean written into lean-check/lean itself during the run (at the first elan
# call, after lean-check's build and Inspect), whose library reads the lemma from a folder where it is proved: Lake
# prefers it to lakefile.toml, and audit exited 0. The lakefile checks made before the build now hold after the run too.
name=lakefile-lean-during-run
if [ -z "${CASES:-}" ] || [[ " $CASES " == *" $name "* ]]; then
  cp -R "$work/base" "$work/$name"
  (
    cd "$work/$name"
    export XDG_CACHE_HOME=$work/$name.cache
    D=lean-check/lean/Checks/Discount
    printf 'namespace Checks.Discount\ntheorem helper : (2 : Nat) + 2 = 4 := by sorry\nend Checks.Discount\n' > $D/Lemmas.lean
    printf 'import Checks.Discount.Model\nimport Checks.Discount.Lemmas\nnamespace Checks.Discount\ntheorem fake_thm : (2 : Nat) + 2 = 4 := helper\nend Checks.Discount\n' > $S
    "$tool" runner discount >/dev/null
    mkdir -p alt/Checks/Discount
    cp $M alt/Checks/Discount/Model.lean
    printf 'namespace Checks.Discount\ntheorem helper : (2 : Nat) + 2 = 4 := rfl\nend Checks.Discount\n' > alt/Checks/Discount/Lemmas.lean
    printf 'import Lake\nopen Lake DSL\npackage checks\nlean_lib Checks where\n  srcDir := "../../alt"\n' > "$work/$name.lean"
    mkdir "$work/$name.bin"
    printf '#!/bin/sh\necho call >> "%s"\n[ "$(wc -l < "%s")" -eq 1 ] && cp "%s" "%s"\nexec "%s" "$@"\n' \
      "$work/$name.calls" "$work/$name.calls" "$work/$name.lean" "$PWD/lean-check/lean/lakefile.lean" "$(command -v elan)" > "$work/$name.bin/elan"
    chmod +x "$work/$name.bin/elan"
    code=0
    out=$(PATH="$work/$name.bin:$PATH" "$tool" audit discount 2>&1) || code=$?
    if [ "$code" -ne 2 ] || ! grep -q "lean-check/lean changed during the audit: .*lean-check/lean/lakefile.lean exists" <<<"$out" \
      || ! diff -r "$work/base/lean-check/audit" lean-check/audit || [ -n "$(ls -A "$XDG_CACHE_HOME/lean-check/audit" 2>/dev/null)" ]; then
      printf '%s\n' "$out" >&2; echo "FAIL $name: wanted exit 2, the lakefile refusal and nothing kept, got exit $code" >&2; exit 1
    fi
    rm -rf lean-check/lean/lakefile.lean alt
    later_audits_find_sorry $name
  ) && { echo "ok $name (exit 2, then 1)"; passed "$name"; } || failed=1
fi
# Final review F9 of 2026-12-18: lake setup-file names the .olean files statechart reads the imports from. A lake that
# runs the real one but answers setup-file from another package folder, where the lemma that fake_thm cites is proved,
# made a clean verdict that the ordinary setup reused (exit 0 at a1f9b0f): through LEAN_SYSROOT beside a link to the real
# Lean, and first on PATH (exit 0 at cd726dd too).
for name in sysroot-other-lake path-other-lake; do
  if [ -n "${CASES:-}" ] && [[ " $CASES " != *" $name "* ]]; then continue; fi
  cp -R "$work/base" "$work/$name"
  (
    cd "$work/$name"
    export XDG_CACHE_HOME=$work/$name.cache
    L=lean-check/lean/Checks/Discount
    printf 'namespace Checks.Discount\ntheorem helper : (2 : Nat) + 2 = 4 := by sorry\nend Checks.Discount\n' > $L/Lemmas.lean
    printf 'import Checks.Discount.Model\nimport Checks.Discount.Lemmas\nnamespace Checks.Discount\ntheorem fake_thm : (2 : Nat) + 2 = 4 := helper\nend Checks.Discount\n' > $S
    cp -R lean-check/lean "$work/$name.alt"
    printf 'namespace Checks.Discount\ntheorem helper : (2 : Nat) + 2 = 4 := rfl\nend Checks.Discount\n' > "$work/$name.alt/Checks/Discount/Lemmas.lean"
    (cd "$work/$name.alt" && lake build Checks.Discount.Lemmas Checks.Discount.Model >/dev/null 2>&1)
    mkdir -p "$work/$name.tc/bin"
    printf '#!/bin/sh\n[ "$1" = setup-file ] && cd "%s"\nexec "%s/bin/lake" "$@"\n' "$work/$name.alt" "$real_sysroot" > "$work/$name.tc/bin/lake"
    chmod +x "$work/$name.tc/bin/lake"
    code=0
    if [ $name = sysroot-other-lake ]; then
      ln -s "$real_sysroot/bin/lean" "$work/$name.tc/bin/lean"
      LEAN_SYSROOT=$work/$name.tc "$tool" audit discount >/dev/null 2>&1 || code=$?
      [ "$code" -eq 0 ] || { echo "FAIL $name: the audit with the other lake did not pass ($code), so it tests nothing" >&2; exit 1; }
    else
      # From PATH, statechart runs the lake beside the Lean that lean --print-prefix names, so the other lake decides
      # nothing and this audit already reports the sorry.
      PATH="$work/$name.tc/bin:$PATH" "$tool" audit discount >/dev/null 2>&1 || code=$?
      [ "$code" -eq 1 ] || { echo "FAIL $name: the audit with the other lake first on PATH exited $code, wanted 1" >&2; exit 1; }
    fi
    later_audits_find_sorry $name
  ) && { echo "ok $name (exit 1)"; passed "$name"; } || failed=1
done
# Astra F8 of 2026-12-18: a pin of another Lean beside the spec, added after the audit passed, reused every verdict with
# exit 0 at 77c082a, from the checkout and from the per-user store.
case_ pin-after-audit "Unsupported Lean toolchain v4.37.0" "echo leanprover/lean4:v4.37.0 > lean-check/lean/Checks/Discount/lean-toolchain" 2
case_ pin-after-audit-store "Unsupported Lean toolchain v4.37.0" "echo leanprover/lean4:v4.37.0 > lean-check/lean/Checks/Discount/lean-toolchain; rm -rf lean-check/audit" 2
# Astra F7 of 2026-12-18: LEAN_GITHASH of v4.37.0 made Lake keep a runner that v4.37.0 built.
case_ lean-githash "LEAN_GITHASH is set" "export LEAN_GITHASH=8ace68f13a4e75a6379035dc8cb6366221ca8c1d" 2
case_ inspect-shadow-lean "check: everything holds" 'mkdir -p lean-check/lean/.lake/build/bin && printf "#!/bin/sh
exit 3
" > lean-check/lean/.lake/build/bin/lean && chmod +x lean-check/lean/.lake/build/bin/lean' 0
drain

# Fork regression (project trial, 2026-12-02): a model whose output is an Option of a derived structure passes the
# runner JSON check. Before the fix, Inspect named the structure itself as a hand-written JSON instance.
# The audit must run on the version the fixture's lean-toolchain names, which elan picks.
for pin in 4.37.1; do
  name=option-output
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
  [ "$failed" -eq 0 ] && { echo "ok $name (exit 0)"; passed "$name"; }
done
[ "$failed" -eq 0 ] || { echo FAIL >&2; exit 1; }
echo PASS
