# formal-verification

My setup for having agents check designs with TLA+ models, using everystate (no Java).

- **Set up a model for a risky flow in a repo:** in that repo, type `/skill:create-formal-verification-skill <the flow>`.
- **See a model as a picture:** `/skill:statechart`. Small models get a full picture; big ones get a written report and pictures of the bug paths only. If it ever says it is installing Java, stop it: that session lacks the settings, so restart pi from a new terminal.
- **Bring a model back in step with changed code:** `/skill:maintain-formal-verification-skill` (every week or two, or after a big change).
- **Keep this setup up to date:** open pi in this folder and say "do the upkeep". The agent checks for new everystate releases and for changes to poteto's skills, updates what is safe, tests it, and tells you what it did.

What is here: my fork of poteto's `create-formal-verification-skill` (skills/), the small scripts that let statechart use everystate (bin/), and the upkeep procedure (.agents/skills/fv-upkeep/). `statechart` and `maintain-formal-verification-skill` are poteto's, installed with the skills CLI.
