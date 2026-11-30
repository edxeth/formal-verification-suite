---
name: fv-upkeep
description: "Bring the owner's formal-verification setup up to date with upstream: a new everystate release, and changes to poteto's create-formal-verification-skill (forked here), statechart and maintain-formal-verification-skill. Use when the owner asks to do the upkeep, update the FV setup, or check for upstream changes."
---

# Upkeep of the formal-verification setup

The owner reads no changelogs and no skills, so you decide what is safe, test it, and explain the result in plain words. Read `AGENTS.md` and `upstream.json` first. Do the three parts in order. Each ends as **no change**, **updated** or **stopped: needs the owner**.

## 1. everystate

1. `npm view everystate version`. If it equals `everystate.globalPin` in `upstream.json`, this part is no change.
2. Read the changelog entries after the pin: `curl -sL https://raw.githubusercontent.com/mattzcarey/everystate/main/CHANGELOG.md`. Upgrade when an entry fixes a wrong result (a missed or false violation, a wrong state count or exit status) or changes the `java` stand-in, `conform`, the command line or anything statechart reads. When every entry says results are unchanged, report the release as optional and upgrade only if the owner asks.
3. To upgrade to version V:
   - Download and verify: compare `npm view everystate@V dist.integrity` with `sha512-` plus the base64 SHA-512 of `https://registry.npmjs.org/everystate/-/everystate-V.tgz`. Install `package/native/linux-x64/everystate` with `install -m 755` as `~/.local/bin/everystate-V`.
   - Set `global="$HOME/.local/bin/everystate-V"` in `bin/everystate-java`. Change only the `export TLA2TOOLS=` line of `~/.zshenv` to that path, with `sed -i`; never print that file.
   - Run `zsh -c statechart-everystate-check`. It must print `{"pass":33,"fail":0}`. Otherwise restore both lines, delete the new binary, and stop with the failing case names.
   - Then delete the old `~/.local/bin/everystate-<old>`, set `globalPin` and `binary` in `upstream.json`, and commit.
4. List the repositories that pin an older everystate: `grep -H '"everystate"' ~/projects/*/package.json`. Do not change them. Tell the owner they keep working on their own pin, and that upgrading one means `bun add -d -E everystate@V`, that repository's lockfile rules, and its model check, where the real configuration must pass and every broken variant must still fail.

## 2. statechart and maintain-formal-verification-skill (skills CLI)

1. For each, list upstream commits: `gh api "repos/cursor/plugins/commits?path=<upstreamPath>&per_page=5"`. If the newest equals `installedCommit`, this skill is no change.
2. Read what changed: `gh api repos/cursor/plugins/compare/<installedCommit>...<newest> --jq '.files[] | select(.filename | startswith("<upstreamPath>")) | .filename + "\n" + (.patch // "")'`. Stop and ask the owner when a statechart change touches how it finds or calls Java or TLC (`scripts/run.ts`: `findTlc`, `JAVA`, `TLA2TOOLS`, the arguments of its Java runs): the stand-in may need work first.
3. Back up the installed folder (`cp -a ~/.agents/skills/<name> "$(mktemp -d)"`), then `npx skills update -g <name>`. Run `skills-sync check -g`: it must report no collisions and no drift. For statechart, run `zsh -c statechart-everystate-check`. On any failure, restore the backup and stop.
4. Set `installedCommit` in `upstream.json` and commit.

## 3. create-formal-verification-skill (the fork in this repository)

1. `gh api "repos/cursor/plugins/commits?path=pstack/skills/create-formal-verification-skill/SKILL.md&per_page=5"`. If the newest equals `baseCommit`, this part is no change.
2. Merge three ways. Fetch the base and the new upstream file with `gh api "repos/cursor/plugins/contents/pstack/skills/create-formal-verification-skill/SKILL.md?ref=<commit>" --jq .content | base64 -d`, then run `git merge-file -p skills/create-formal-verification-skill/SKILL.md <base> <new>` into a temporary file. Its exit status is the number of conflicts.
3. Stop and ask the owner, writing nothing, when there is a conflict, when upstream changed the paragraph under "## Let the question choose the tool" or the `/statechart` paragraph under "## Generate the verify skill" (this fork's section builds on both), or when upstream now names a TLA+ checker, Java or a tool to install. Describe the upstream change in plain words.
4. Otherwise write the merged file, check with `git diff` that the section "### A TLA+ model is checked with everystate" is unchanged, set `baseCommit` in `upstream.json`, and commit.

## Report

One plain line per part: what changed upstream, what you did, and the check you ran with its result. Then anything the owner must decide or do, such as repositories on an older everystate. Never push. One commit per part that changed.
