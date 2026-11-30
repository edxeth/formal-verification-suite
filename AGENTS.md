# AGENTS.md

The owner's formal-verification setup for agents: TLA+ models checked with everystate (no Java), using Lauren Tan's (poteto) pstack skills from `cursor/plugins`.

- `skills/create-formal-verification-skill/` is a fork of poteto's skill. It is symlinked as `~/.agents/skills/create-formal-verification-skill`, so an edit here is live in every new session. Upstream text stays unchanged; this repository's additions sit in the section "A TLA+ model is checked with everystate".
- `statechart` and `maintain-formal-verification-skill` are poteto's skills, installed globally with the skills CLI and not stored here. Never edit their files in `~/.agents/skills/`: `npx skills update` replaces them. To change one, move it into `skills/` as a fork, record it in `upstream.json`, and remove it from the skills CLI (`npx skills remove -g <name>`).
- `bin/everystate-java` and `bin/statechart-everystate-check` are symlinked into `~/.local/bin`. statechart runs `everystate-java` in place of Java because `~/.zshenv` sets `JAVA` and `TLA2TOOLS`. Never print `~/.zshenv`: it holds secrets. Change only its `TLA2TOOLS` line, with `sed`.
- `bin/everystate-java` runs the everystate that the spec's repository pins in `node_modules`, or else the fallback everystate, the binary `~/.local/share/everystate/everystate` (not in git; its `--version` names its version). It stays off PATH so that work in a repository uses that repository's pin. Upgrading the fallback means replacing that file; no script changes.
- `upstream.json` records, for each pstack skill, the upstream commit it is on; the fv-upkeep skill reads it to find what is new upstream. The fallback everystate's version is what its `--version` reports. Update `upstream.json` in the same commit as the change it describes.
- Run `statechart-everystate-check` after any change to statechart, the stand-in or the global everystate pin. It must print `{"pass":33,"fail":0}` (statechart's own corpus, compared with output recorded from Java TLC).
- `.agents/skills/fv-upkeep/` holds the upkeep procedure. It is a project skill, so it exists only in sessions started in this repository.
- Commit here when a change passes its check. Never push without the owner's approval.
