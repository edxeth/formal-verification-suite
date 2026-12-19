# lean-check layout and manifest

The tool works on one folder, `lean-check/`, at the root of the project under check. Run every command from the project root: the tool reads `lean-check/manifest.json` there and runs the project's commands with the project root as working directory. Every path in the manifest is relative to the project root. [example/](example/) is a complete project in this layout.

## Files

```
lean-check/
  manifest.json                    targets, commands, pins and approvals (format below)
  lean/                            one Lean package for all targets
    lean-toolchain                 leanprover/lean4:v4.37.1: the Lean version lean-check runs
    lakefile.toml                  a lean_lib for the models and claims, one lean_exe (with root) per model runner
    <Lib>.lean                     the root library file: imports every Spec module (before step 4, the Model module)
    <Lib>/<Target>/Model.lean      the model: a second implementation in the source's structure, one input type to one output type
    <Lib>/<Target>/Wrong.lean      the wrong versions, as Lean functions with the model's type; imports the model
    <Lib>/<Target>/Spec.lean       the claims and their companions (the manifest's spec)
    <Lib>/<Target>/Main.lean       the model runner, written by `lean-check runner TARGET`: JSON lines in, JSON lines out
  <target>/                        the project's own commands, any language
    gen.*                          the generator
    real.*                         the real-code runner (and the wrong versions of the real code)
  audit/<target>/<theorem>/        written by audit: lemmas.mmd, proof.mmd (when the proof has tactic steps), report.md
  audit/<target>/verdicts.json     written by audit: one verdict and key per theorem
```

The lakefile must be `lakefile.toml` (no `lakefile.lean` beside it): the tool reads the runner's `root` from it, and the runner file is `lean-check/lean/<root as a path>.lean`. The tool reads only these keys: in the package `name`, `version`, `defaultTargets`, `buildDir`; in `[[lean_lib]]` `name`, `roots`; in `[[lean_exe]]` `name`, `root`, `exeName`; each value a one-line string (`"…"` or `'…'`), boolean or array of strings. Any other key, table or form stops it with exit 2 and names the line. `srcDir` is refused: it makes lake compile files from another folder than the ones the tool checks. `root`, each entry of `roots`, and the module of the `spec` path are plain dotted names (letters, digits, `_`, `'`, `!`, `?`); a «»-quoted name is refused for the same reason. The tool runs the runner with `lake exe <runner>` in the Lake package, so Lake builds it first. `<Lib>` and the file names under it are the project's choice; the spec module name comes from the spec path (`lean-check/lean/Checks/Discount/Spec.lean` is `Checks.Discount.Spec`).

For `check` and `audit`, all targets build, inspect and audit in one temporary copy of `lean-check/lean`, without the working build or inherited `LEAN_PATH` and `LEAN_SRC_PATH`. The copy includes `.lean` files (even hidden modules), Lake configuration and toolchain pins, following links but excluding `buildDir` and dangling `.#` editor locks. An absolute or escaping `buildDir`, or a library or executable name containing `/`, stops verification with exit 2. Before reporting a target, even on a failed build or a cache hit, the tool checks the original spec's pins again and compares both trees with the bytes it copied; a refusal or mismatch is exit 2. A working edit undone by then cannot affect the copied sources. Files are read one at a time, not locked. The generator, real code and wrong versions still run in the working project. This does not isolate arbitrary file reads by code, changes to the toolchain, edits to the private copy or saves after the comparison.

## manifest.json

```json
{
  "format": "lean-check",
  "version": 1,
  "targets": {
    "discount": {
      "rule": "The discount is the percent of the price, rounded half up, and never more than the cap.",
      "source": { "file": "src/discount.ts", "from": 4, "to": 10, "sha256": "<written by pin>",
                  "also": [{ "file": "src/limits.ts", "from": 2, "to": 2, "sha256": "<written by pin>" }] },
      "spec": "lean-check/lean/Checks/Discount/Spec.lean",
      "model": { "function": "Checks.Discount.discountCents", "runner": "discount-model", "wrongModule": "Checks.Discount.Wrong" },
      "generator": ["node", "lean-check/discount/gen.mjs"],
      "real": ["node", "lean-check/discount/real.ts"],
      "wrong": { "no-cap": { "real": ["node", "lean-check/discount/real.ts", "no-cap"], "lean": "Checks.Discount.Wrong.noCap" } },
      "approved": { "discount_le_cap": { "hash": "<statement hash>", "by": "Owner", "date": "2026-12-01" } }
    }
  }
}
```

| Field | Meaning |
| --- | --- |
| `format`, `version` | Always `"lean-check"` and `1`. Any other value stops the tool with exit 2. |
| `targets` | One entry per checked function. The key is the target name: letters, digits, `-` and `_`. |
| `rule` | The function's rule in one plain sentence. |
| `source` | The whole function: `file`, `from` and `to` (1-based, inclusive). `sha256` is absent until `pin` writes it. `also` (optional): ranges of the same shape for code or constants of other files that the model copies; `pin` pins them too and `drift` and `check` report them as copied lines. `pin` and `drift` read only this field. |
| `spec` | The Lean file that holds the claims and their companions. |
| `model.function` | Full Lean name of the model function: one argument whose type has `FromJson`, a result whose type has `ToJson`. Every claim must mention it. |
| `model.runner` | Name of the `lean_exe` that runs the model. Its root file is generated (below); `compare` and `check` run it with `lake exe`. |
| `model.wrongModule` | The Lean module that defines the wrong versions' Lean functions. |
| `generator` | Command (an argument list, run without a shell) that prints one JSON input per line. |
| `real` | Command that reads JSON inputs on standard input, one per line, and prints one JSON output per line, from the real code. |
| `wrong` | Name (letters, digits, `-`, `_`) to a wrong version: `real`, a command with the contract of `real`, and `lean`, the full name of a function of `model.wrongModule` with the model's type. At least one. `compare` requires each `lean` function to print what its `real` command prints, line for line, and each to differ from the model; `T_rejects` may use only these functions. |
| `approved` | Theorem name to an approval: the statement hash, who said yes (`by`) and the date. |

An approval is a record that the agent writes, with `approve --by NAME`, after the person said yes. The tool cannot tell who ran `approve` or whether anyone edited the manifest by hand: the record is only as good as the agent's word. `approve` never removes an approval; an approval whose claim is gone is a finding until a person removes it.

## The generated runner

`lean-check runner TARGET` writes the runner's root file from the manifest; `compare` and `check` report a finding when the file on disk differs by one byte. It imports only `model.wrongModule` (which imports the model), so it builds before `Spec.lean` exists, and its `main` reads JSON lines from standard input, decodes each with `FromJson`, calls the model function (no argument) or the `lean` function of the wrong version named by the one argument, and prints `ToJson` of the result as compact JSON. Those instances must be the toolchain's or the ones `deriving` makes: Inspect derives each package instance again and compares the definitions (names aside), and a package instance for a toolchain type is a finding. A line that does not decode stops it with exit 1. [example/lean-check/lean/Checks/Discount/Main.lean](example/lean-check/lean/Checks/Discount/Main.lean) is the generated file for the example.

## Hashes

- Source hash: SHA-256 of lines `from` to `to` of `source.file`, each line without its line ending (`\n` or `\r\n`), joined by `\n`. An empty file has no lines. A range past the end of the file counts as changed.
- Statement hash: SHA-256 of the claim's sentence and its fully explicit statement, each with runs of white space folded to one space, joined by a newline. The explicit statement is the claim's type as Lean elaborated it, printed with every instance, implicit argument, universe and full name shown and no notation, followed by one line per constant outside the Lean toolchain that the type reaches, sorted by name: its name, type and, for a definition, abbrev or instance, its body (a theorem's proof is left out). The walk does not enter the model function: `compare` ties that one to the real code. A `variable`, an `include`, a local instance or notation, or a changed helper definition, abbrev or instance that changes what the claim means changes the hash; reformatting the source does not. Macro-generated names (`x._@.M.123._hygCtx._hyg.11`) count by first appearance, not by their counters, so a Lean upgrade that only renumbers them keeps the hash.

## What Lean reports

`scripts/Inspect.lean` runs in the Lake package (`lake env` with the Lean that Lake uses, `--run`) after the tool builds the spec module, the wrong module and the runner. The Lean toolchain is every module whose `.olean` lies under the sysroot's `lib/lean`, whatever its name: a package module named `Lake.*` is walked like any other. Inspect first imports the modules without running any initializer; when a module outside the toolchain declares an `initialize` or `builtin_initialize`, it prints only `initializers` (their names) and stops, since the runner would run that code before `main`. Otherwise it imports them again with initializers on and prints one JSON object (`format` `"lean-check-inspect"`, `version` 5):

- `theorems`: every theorem declared in the spec module, `private` and `_`-named ones included (a private one under the name it was written with), in source order: `name`, `line` and `endLine` (of the declaration), `key` (a 128-bit hash of every constant outside the toolchain that the theorem reaches through types, values, the proofs of the lemmas it cites, `opaque` values and constructors, itself included, each with its kind, flags, universe parameters, type and value), `doc`, `statement` (for a reader), `explicit` (for the hash), `claim` (false for names ending in `_witness` or `_rejects`). Theorems Lean makes itself (equation lemmas, abstracted proofs) have no declaration of their own and are left out.
- For each claim: `mentionsModel`; `witness` (`needed`, and when needed the `expected` statement, `present`, `matches`); `rejects` (`expected`, `present`, `matches`, and the `wrong` functions it matches).
- `wrongFunctions`: the manifest's `lean` functions that `model.wrongModule` defines; `wrongMissing`: the others.
- `axioms`: each theorem of the spec module, as compiled, and each `@f = @g` lemma outside the toolchain (see `unsafe`), that depends on an axiom other than `propext`, `Classical.choice` and `Quot.sound` (`sorryAx` among them), with those axioms.
- `json`: findings on the `FromJson` and `ToJson` instances the runner's `main` uses (see "The generated runner").
- `csimp`: each `@f = @g` lemma outside the toolchain that is `unsafe`. An unsafe constant may prove itself, so it has no axioms, and Lean accepts it as a csimp lemma.
- `initializers`: empty here.
- `unsafe`: every declaration outside the Lean toolchain (any library of the package or a dependency) that `main` or a claim reaches and that is `unsafe`, `implemented_by` (which covers `partial`), `opaque` or `extern`. One exception: `T.ctorIdx` with `@[implemented_by T.ctorIdx._impl]`, when both are exactly what Lean's `mkCtorIdx` generates for an inductive `T` declared in the same module (Inspect.lean rebuilds both values and compares). The walk also starts from the `g` of every constant outside the toolchain whose type is `@f = @g`, the form of a `@[csimp]` lemma, which makes Lean's compiler call `g` where code compiled after it names `f`. It does so whether or not anything reaches `f`, since `f` can sit in code the walk does not enter (a generated `T.ctorIdx._impl`, a toolchain `macro_inline` or matcher value), so such a `g` is a finding even when no compiled code calls it. Such constants are found by their type, so a `local` or `scoped` csimp attribute counts too (the csimp extension that importers see drops the one and keeps the other only inside its namespace), and so does a lemma of that form without the attribute. The toolchain's own csimp lemmas lead only to toolchain code, which stays trusted. The walk does not follow an `implemented_by` target (the attribute is a finding itself), and it sees only declarations: a metaprogram that edits compiler data of the environment directly is not covered.

A claim with a hypothesis that names another hypothesis has no derived witness: Inspect stops with exit 2 and names the claim (`derive the witness statement of claim <name>`).

A companion matches when its elaborated statement is the derived one exactly (binder names aside):

- `T_witness`: `∃` over all of `T`'s variables (binders whose type is not a proposition), of the conjunction of all of `T`'s hypotheses (binders whose type is a proposition), right-nested as Lean writes `∧`. A claim without hypotheses needs none.
- `T_rejects`: `¬ T`, with every occurrence of the model function replaced by the `lean` function of one `wrong` entry.

## Audit verdicts

`audit/<target>/verdicts.json`:

```json
{ "format": "lean-check-audit", "version": 2, "theorems": { "discount_le_cap": { "verdict": "clean", "detail": "...", "key": "<audit key>" } } }
```

`verdict` is `clean` (statechart exit 0), `finding` (exit 1: `sorry`, a failing step, an open goal, native code or a custom axiom) or `error` (exit 2 or any other failure). `detail` is the verdict line of statechart's `report.md`, or its error output. `audit` runs statechart once for all theorems it has to audit, which elaborates the spec once.

A theorem's `key` is the SHA-256 of the spec path, the theorem's name, sentence and lines, Inspect's `key`, the spec file outside every theorem's lines (white space folded), every file of statechart's `scripts/` (without `test/`) and of lean-check's `scripts/`, and the identity of each program that takes part: the Lean and Lake that statechart runs for the spec, as its own setup check finds them without running package code (with `lake setup-file`, that lake names the `.olean` files the imports are read from), and the `lake` and Lean that run Inspect. A program's identity is its real path, its `--version` and the SHA-256 of its file and of the shared libraries in its toolchain's `lib/lean`; the hashes are cached in `${XDG_CACHE_HOME:-~/.cache}/lean-check/file-hashes.json` by real path, device, inode, size, mtime and ctime. `audit` reuses and keeps nothing, and exits 2 naming the reason, when statechart's setup refuses the spec, when Lake would run in a folder other than `lean-check/lean` (a lakefile between the spec and it; the statechart that `audit` starts checks this again as it runs), or when an identity cannot be read. After statechart runs, the setup and identity are asked again: a refusal is exit 2, and a changed identity keeps nothing. Not in the key, so a verdict made with them is reused without them: the toolchain's `.olean` files and every other file besides those programs and libraries (Lean refuses an `.olean` that another Lean built, but not one edited in place inside a toolchain); for a `lean` or `lake` that is a wrapper, what it starts (only the wrapper's own file counts); and libraries that `LD_PRELOAD`, `LD_LIBRARY_PATH` or the system bring in. A theorem keeps its verdict and files when `verdicts.json` holds a `clean` or `finding` verdict under its key and its `report.md` is there, or else when the per-user store `${XDG_CACHE_HOME:-~/.cache}/lean-check/audit/<key>/` holds one (a fresh checkout); a finding stays a finding, and an error is never kept. Every other theorem is audited again. Two theorems of the spec with one short name stop the tool with exit 2 (verdicts and folders are keyed by short name). A reused `report.md` or `lemmas.mmd` can cite line numbers, and sentences of the lemmas it draws, that have since changed. The store and `file-hashes.json` are the user's own cache, outside the repository and unsigned: `audit` believes a `verdict.json` written there by hand (the `axioms` item of `check` is computed afresh each time) and a hash in `file-hashes.json` whose stat matches (checking it would read the toolchain's 250 MB on every run); nothing prunes them; delete the folder to start over. When `file-hashes.json` cannot be written, the run warns and keeps its verdict.
