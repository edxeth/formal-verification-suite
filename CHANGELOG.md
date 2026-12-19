# Changelog

All notable changes to this project are recorded here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.4.0] - 2026-12-19

### Breaking Changes

- `lean-check check` and `lean-check audit TARGET` now exit 2 if `buildDir` is absolute, names the package folder itself or points outside it, or if a library or executable name contains `/`. In `lean-check/lean/lakefile.toml`, use a relative build folder such as `out` and plain names. If you maintain a local copy of lean-check, include the new `scripts/snapshot.ts` when updating.

### Fixed

#### Lean checks use the same sources throughout verification
Refs: `01db275`, `ce009ad`

Lean-check could report "everything holds" after a theorem was added too late to be checked. A temporary edit could also affect the result even if you undid it before the check finished.

`check` and `audit` now build and verify a private copy of the Lean package. Before reporting a target, they recheck the toolchain pins and compare the files with the copied inputs, even after a failed build or a cache hit. If the files differ or the setup is no longer valid, the command exits 2 without publishing new verdicts for that target. Save your edits and rerun the command.

The clean build added about 1.3 seconds to an unchanged `check` on the example project. Audit verdicts are still reused. See [Lean package layout](skills/lean-check/references/layout.md).

## [0.3.0] - 2026-12-19

### New Features

- **Lean v4.37.1**: lean-check and statechart's Lean mode run Lean `v4.37.1`, now the one supported version. See [skills/lean-check/SKILL.md](skills/lean-check/SKILL.md).

### Breaking Changes

- lean-check and statechart's Lean mode now run only Lean `v4.37.1`. A project whose `lean-check/lean/lean-toolchain` names `v4.37.0` or `v4.36.0` stops with exit 2 until it writes `leanprover/lean4:v4.37.1`.
- Older implicit-to-explicit part ledgers can no longer be merged. Keep the main ledger and recreate each part with `ledger init PART --from FILE --machine ID`. Recheck the assigned work against the new snapshot before merging. See [Sharing the work](skills/implicit-to-explicit/references/ledger.md#sharing-the-work).
- Missing replay tests now block every implicit-to-explicit audit, including older solo audits. Restore each missing file or correct the `replay` or `attempt.test` path to the test that ran.

#### statechart and lean-check run on Node or Bun 1.4.3 or later
Refs: `6f9bf21`

`scripts/statechart` and `scripts/lean-check` run on Node 22.18 to 22.x, Node 23.6 or later, or Bun 1.4.3 or later. Bun 1.1.5 to 1.4.2 no longer works, and statechart no longer runs on Deno. With no usable runtime, statechart now exits 2 (it was 127).

Each launcher first tests the runtime with the real options and environment. A `node` that fails that start-up test, a `BUN_*` variable other than `BUN_INSTALL` or `BUN_OPTIONS=--no-env-file`, a `NODE_OPTIONS` entry outside a short list, or an argument such as `--env-file` stops the tool with exit 2. A runtime that crashes before the tool gives its result now exits 2, where it could exit 1 and look like a finding.

Use Node, or Bun 1.4.3 or later, and unset the setting or argument the message names.

### Changed

- Changed the `fv-upkeep` project skill: it no longer edits other repositories and instead ends with a ready-to-paste prompt for each repository that is behind; Lean keeps one supported version, and an approved one becomes elan's default.
- Changed implicit-to-explicit: delegation is optional, with one writer per checkout. The skill names related skills without loading their full instructions at startup.

### Fixed

#### Lean checks no longer pass without checking on Lean v4.37.1
Refs: `6f9bf21`

Fixed false passes in lean-check and statechart's Lean mode: a pin in a subfolder or behind a link, elan overrides, a Lake or Lean other than the pinned one, settings such as `LEAN_GITHASH`, an extra lakefile, and saved audit verdicts made with another Lean or Lake could all end with "everything holds". Each now stops with exit 2 and names the cause, and saved verdicts are tied to the Lean and Lake programs that produced them. Not covered: files changed by another program while a check runs; rerun after such edits. An unchanged `check` takes about 0.2 s longer.

#### Check the evidence before combining audits
Refs: `907c46e`, `67182d4`

A part could supply an answer the owner never gave or pass review against different working files. The ledger now keeps owner answers in the main audit and rejects a handoff if the covered source or recorded replay files have changed. The audit lead still needs to run the tests and confirm why they failed.

## [0.2.0] - 2026-12-15

### New Features

- **Lean v4.37.0**: lean-check and statechart's Lean mode run Lean `v4.37.0` as well as `v4.36.0`, and new projects start on `v4.37.0`. See [skills/lean-check/SKILL.md](skills/lean-check/SKILL.md).

### Added

#### lean-check and statechart run Lean v4.37.0
Refs: `db5176d`

lean-check and statechart's Lean mode now accept Lean `v4.37.0` as well as `v4.36.0`. A project picks one in `lean-check/lean/lean-toolchain`, and new projects are told to write `leanprover/lean4:v4.37.0`. A project pinned to one version still stops with exit 2 when it meets the other. Projects on `v4.36.0` keep working unchanged.

On `v4.37.0`, proofs that use `omega` also rest on `Classical.choice`, a standard axiom, so no verdict changes. If a project moves to `v4.37.0` and Lean prints an approved claim differently, the claim shows "changed after approval" and needs approval again.

### Fixed

#### lean-check no longer flags types that derive equality
Refs: `65cea74`

Fixed a false finding: a model that compared values of an inductive type with 2 or more constructors (derived `DecidableEq` with `=`, or `BEq` with `==`) failed `check` with "T.ctorIdx is implemented_by". Lean generates that `T.ctorIdx` / `T.ctorIdx._impl` pair itself. The audit now accepts it, but only when both match what Lean generates and neither carries another `implemented_by` or an `extern`. Any other `implemented_by` on a `ctorIdx` is still a finding.

#### lean-check audits what `@[csimp]` lemmas make the runner run
Refs: `75aaea3`

Fixed a false pass: a `@[csimp]` lemma `@f = @g` makes Lean's compiler run `g` where the code says `f`, and the audit ignored such lemmas. So a `g` with `implemented_by` or `extern`, a lemma written as `unsafe` code, or one resting on `sorry` let `check` exit 0 while the runner computed something other than the proved model.

The audit now takes every lemma of that form outside the Lean toolchain, with or without the attribute and also when `local` or `scoped`. It checks its `g` like code the runner reaches, refuses non-standard axioms, and reports an `unsafe` one. It may also report a bad `g` of a lemma nothing uses.

## [0.1.0] - 2026-12-07

First public release: forks of Lauren Tan's (poteto) pstack skills and of FasalZein's lean-check and implicit-to-explicit, set up so that TLA+ models are checked with everystate instead of Java TLC.

### New Features

- **TLA+ checks without Java**: `bin/everystate-java` runs the everystate version that a repository pins, or the fallback when no repository pins one, and stops with exit 2 rather than silently picking a different engine. `bin/statechart-everystate-check` tests a new everystate against statechart before you adopt it. See [README.md](README.md).
- **statechart fork**: never installs Java. It stops with exit 2 when `JAVA` or `TLA2TOOLS` is missing. See [skills/statechart/SKILL.md](skills/statechart/SKILL.md).
- **lean-check fork**: agents use it on their own to prove small money, permission and limit functions in Lean, and it reuses earlier audit results, so a repeat check takes seconds. See [skills/lean-check/SKILL.md](skills/lean-check/SKILL.md).
- **implicit-to-explicit fork**: finds the hidden state machines in a codebase, and `ledger conform` checks a rewritten XState machine against its TLA+ model. See [skills/implicit-to-explicit/SKILL.md](skills/implicit-to-explicit/SKILL.md).

### Added

- Added the `fv-upkeep` project skill: in a pi session opened in this repository, "do the upkeep" checks for new everystate releases and upstream skill changes, applies the safe ones, tests them and reports. `upstream.json` records the upstream commit each fork is based on.
- Added an MIT license for this repository, and the upstream MIT notice to `skills/create-formal-verification-skill/`.

#### Pinned everystate for every TLA+ check
Refs: `2e0558b`, `ee2a4a0`, `3721560`, `d744482`, `5e8f669`, `86f07d6`, `ce5da75`, `71fac4d`

Set `JAVA` to `everystate-java` and statechart runs everystate in place of Java TLC. For a spec inside a repository whose `package.json` declares everystate, it runs that installed copy only when the declared version, the installed package and the binary's `--version` agree. Anything else stops with exit 2 and names the file to fix. Outside such a repository it runs `~/.local/share/everystate/everystate`, which is kept off `PATH`.

`everystate-java --which FOLDER` prints which binary a run for that folder would use, by the same rules and refusals. `statechart-everystate-check [BINARY]` passes only when every case of statechart's corpus matches the output recorded from Java TLC.

#### create-formal-verification-skill checks TLA+ with everystate
Refs: `a2f9897`, `4d6c4b8`, `b4774e6`, `2641cdb`, `ddbaae8`, `71243ad`

The fork adds the section "A TLA+ model is checked with everystate". It covers pinning everystate in the repository, listing every actor and database constraint before modelling, modelling failures and backstops, broken variants that must fail, and tying the model to the code with `everystate conform`.

The generated skill goes to `.agents/skills/<name>/SKILL.md` and runs statechart on the model where the repository keeps it, so the repository's pin applies. It charts only failing configurations and passing ones of at most 500 states.

#### statechart runs repository models in place and never installs Java
Refs: `a89dd30`, `71243ad`, `71fac4d`

In TLA+ mode statechart runs `$JAVA` with `TLA2TOOLS` and exits 2 when either is empty or `JAVA` is not an absolute path. Upstream installs Java and TLC with mise instead. Run a model that a repository keeps where it lives, with `--out` outside the repository: statechart writes nothing beside the spec, and the repository's pinned everystate is used.

#### lean-check proves small functions in Lean
Refs: `96914a7`, `d1efa11`, `7b6ae60`, `71fac4d`, `266a6bb`, `fdd67ac`, `2a8f364`, `2848ea8`, `5135cc8`, `884bb25`, `f13aacb`

Agents pick lean-check without being asked for money and ledger arithmetic, permission checks, and caps, quotas, parsers or validators that decide money, access or stored data. A person approves every claim, and an agent never approves one on its own. When the owner agrees, claims can be approved against the project's written intent. Approvals survive Lean upgrades that only renumber generated names. Runner output with derived JSON types is accepted, and JSON numbers are compared by exact decimal value without rounding.

Audits run several theorems in one Lean run, and verdicts are reused per theorem when nothing they depend on changed. A per-user store under `$XDG_CACHE_HOME/lean-check/audit` (default `~/.cache`) lets a fresh checkout reuse them. A reused finding stays a finding.

lean-check and statechart's Lean mode need Lean `v4.36.0`, named in the project's `lean-check/lean/lean-toolchain` and run through elan. Any other version stops with exit 2.

#### implicit-to-explicit runs the pinned engine and checks XState rewrites
Refs: `ce5da75`, `2a74525`, `0f2c7f2`

`ledger try` runs the everystate that `"$JAVA" --which` picks for each spec folder, the same engine statechart uses. It refuses with exit 2 when `JAVA` or `TLA2TOOLS` is empty or `JAVA` is relative.

`ledger conform FILE --machine ID --xstate MODULE[#EXPORT]` walks a real XState 5 machine and checks each transition against the TLA+ model with `everystate conform`. It exits 0 when every transition is a step of the model, 1 on the first transition that is not, and 2 with a named refusal for what it cannot check, such as actors, delayed events or a transition the walk never took. [make-explicit.md](skills/implicit-to-explicit/references/make-explicit.md) states what it does not cover.

`ledger set FILE PATH VALUE` edits one part of a ledger. `ledger init` refuses a folder that a site publishes unless you pass `--published`. Every command reports invalid JSON with its line and column.

[Unreleased]: https://github.com/edxeth/formal-verification-suite/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/edxeth/formal-verification-suite/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/edxeth/formal-verification-suite/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/edxeth/formal-verification-suite/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/edxeth/formal-verification-suite/releases/tag/v0.1.0
