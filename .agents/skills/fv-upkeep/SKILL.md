---
name: fv-upkeep
description: "Upkeep of the owner's formal-verification setup: a new everystate release, or upstream changes to poteto's create-formal-verification-skill or statechart (both forked here) or maintain-formal-verification-skill, or to FasalZein's lean-check or implicit-to-explicit (both forked here). Use when the owner asks to do the upkeep or to check for upstream changes."
---

# Upkeep

The owner reads neither changelogs nor skills: you judge what is safe, prove it, and report in plain words. Read `AGENTS.md` and `upstream.json` first; they say where each piece lives and what it is on. Each part below ends as **no change**, **updated** (its check green) or **held** (waiting for the owner).

## everystate

Compare npm's latest release with the fallback everystate (`~/.local/share/everystate/everystate --version`), which statechart uses outside a repository pin. Upgrade when a release after the pin fixes a wrong result (a missed or false violation, a wrong state count or exit status) or changes what statechart or the stand-in relies on, such as the `java` stand-in or the command line. Report a release whose entries keep results unchanged as optional.

An upgrade first checks the integrity-checked npm binary as a candidate with `statechart-everystate-check <candidate>`; only when that ends `ok` does the candidate replace the fallback, and then the check runs once more without an argument and must end `ok`, else the old binary returns. Nothing in this repository changes for an upgrade.

Repositories keep their own pins. Every run, compare each repository pin (`~/projects/*/package.json`) with the changelog: a pin older than a release that fixed a wrong result is **affected**, even when the fallback needs no upgrade. List each affected repository under "Other repositories" (see Close).

## maintain-formal-verification-skill

Compare upstream with `lastUpstreamChange` and read the change. Update through the skills CLI with both the old folder and its entry in the skills CLI lock file backed up. Done when `skills-sync check -g` reports no collisions and no drift; on any failure both the folder and the lock entry return.

## statechart

Compare upstream with `baseCommit` and merge the upstream change three ways into `skills/statechart/`. Hold on a conflict, or when upstream changes how TLA+ mode finds or runs Java or TLC (`findTlc` in `scripts/run.ts`): the stand-in may need work first. Done when `statechart-everystate-check` ends `ok`, `bun run test` passes and `bash test/lean-check/e2e.sh` ends `PASS` (lean-check runs statechart's Lean mode).

## create-formal-verification-skill

Compare upstream with `baseCommit` and merge the upstream change three ways into the fork. Hold on a conflict, on an upstream change to the paragraph that this fork's section builds on (under "Let the question choose the tool") or to the paragraph about statechart, or when upstream starts naming a checker, Java or a tool install. Done when the merged file keeps the section "A TLA+ model is checked with everystate" unchanged.

## lean-check

Compare upstream (`upstreamPath` and `upstreamTests` in `upstream.json`) with `baseCommit`, and merge the change three ways into `skills/lean-check/` and `test/lean-check/`. Hold on a conflict, on an upstream change to the frontmatter, or when upstream moves to another Lean version (see "Lean"). Done when the fork still has its description and its section "When to use it", `bun run test` passes and `bash test/lean-check/e2e.sh` ends `PASS`.

## Lean

lean-check and statechart's Lean mode run the Lean versions they list (`SUPPORTED_LEAN` in `skills/lean-check/scripts/core.ts`; `SUPPORTED_LEANS` in `skills/statechart/scripts/lean/ir.ts`, with each release's asset checksums, GitHub's sha256 digests, in `toolchain.ts`); a project picks one in its `lean-toolchain`, and elan runs it. Every run, compare the latest stable Lean release with that list and report a newer one. Adding it is the owner's decision: hold. Once approved, install it and make it elan's default (`elan toolchain install leanprover/lean4:vX.Y.Z`, then `elan default leanprover/lean4:vX.Y.Z`). The list holds one version (owner, 2026-12-18): an addition replaces the old one, moves the example, the fixtures and statechart's Lean corpus to the new version, and is done when `bun run test` passes, `bash test/lean-check/e2e.sh` ends `PASS` and statechart's `test/lean-live.test.ts` passes with `LEAN_SYSROOT` set to the new toolchain. Every run, list each project whose `~/projects/*/lean-check/lean/lean-toolchain` names another version under "Other repositories".

## implicit-to-explicit

Compare upstream (`upstreamPath` and `upstreamTests` in `upstream.json`) with `baseCommit`, and merge the change three ways into `skills/implicit-to-explicit/` and `test/implicit-to-explicit/` (with the paths one folder deeper) and its dev dependencies into `package.json`. Hold on a conflict, on an upstream change to how `try` picks its checker, when upstream drops `disable-model-invocation: true`, or when its tests start to need a statechart other than poteto's. Done when `bun run test` passes.

## Close

Never change another repository, not even in a worktree: the owner updates them with their own agents.

Record each updated skill in `upstream.json` and commit it on its own. Report one plain line per part: what changed upstream, what you did, and the check with its result. Then put each held decision as a question the owner can answer without reading the change.

End with "Other repositories": each repository that is behind, and for it one prompt in a fenced Markdown block that the owner pastes to an agent working there. The agent knows nothing of this run, so the prompt says in plain words what is behind and why it matters (the fix, or the Lean version this setup now runs, which refuses any other), what to change, and when it is done:
- everystate: the pin, under that repository's own lockfile rules; done when each model check passes, with the real configuration clean and every broken variant failing. A verdict that changes is a finding to report, never a model to edit.
- Lean: `lean-toolchain`, any Lean the repository installs itself, and any copy of lean-check or statechart it keeps (refreshed from `/home/devkit/projects/formal-verification` as its own notes say); done when `lean-check check` passes. A claim shown "changed after approval" goes to the owner, who alone approves it again.
