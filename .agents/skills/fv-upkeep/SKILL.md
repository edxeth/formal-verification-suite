---
name: fv-upkeep
description: "Upkeep of the owner's formal-verification setup: a new everystate release, or upstream changes to poteto's create-formal-verification-skill (forked here), statechart or maintain-formal-verification-skill. Use when the owner asks to do the upkeep or to check for upstream changes."
---

# Upkeep

The owner reads neither changelogs nor skills: you judge what is safe, prove it, and report in plain words. Read `AGENTS.md` and `upstream.json` first; they say where each piece lives and what it is on. Each part below ends as **no change**, **updated** (its check green) or **held** (waiting for the owner).

## everystate

Compare npm's latest release with the fallback everystate (`~/.local/share/everystate/everystate --version`), which statechart uses outside a repository pin. Upgrade when a release after the pin fixes a wrong result (a missed or false violation, a wrong state count or exit status) or changes what statechart or the stand-in relies on, such as the `java` stand-in or the command line. Report a release whose entries keep results unchanged as optional.

An upgrade replaces that file with the integrity-checked npm binary, keeping the old one aside. It is done when `statechart-everystate-check` prints `{"pass":33,"fail":0}` in a fresh zsh; otherwise the old binary returns. Nothing in this repository changes for an upgrade. Repositories keep their own pins: list the ones behind, and how to bring one up (the pin bump, that repository's lockfile rules, and its model check, where the real configuration passes and every broken variant fails).

## statechart and maintain-formal-verification-skill

Compare upstream with `installedCommit` and read the change. Hold when a statechart change touches how it finds or runs Java or TLC: the stand-in may need work first. Otherwise update through the skills CLI with the old folder backed up. Done when `skills-sync check -g` reports no collisions and no drift and, for statechart, the corpus check is green; on any failure the backup returns.

## create-formal-verification-skill

Compare upstream with `baseCommit` and merge the upstream change three ways into the fork. Hold on a conflict, on an upstream change to the paragraph that this fork's section builds on (under "Let the question choose the tool") or to the `/statechart` paragraph, or when upstream starts naming a checker, Java or a tool install. Done when the merged file keeps the section "A TLA+ model is checked with everystate" unchanged.

## Close

Record each updated skill in `upstream.json` and commit it on its own. Report one plain line per part: what changed upstream, what you did, and the check with its result. Then put each held decision as a question the owner can answer without reading the change.
