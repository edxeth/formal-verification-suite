# The ledger: `state-machines.json`

The ledger is the one data file of a run of this skill. You write it; `scripts/ledger` (a launcher for `scripts/ledger.ts`, run by Node 22.18 or later; on Node 23: 23.6 or later) checks it and generates everything else from it: the picture of each machine, the checker runs, the report `state-machines.md` and the page `state-machines/index.html`. Read this file before you write or change a ledger. The validator in `scripts/validate.ts` is the authority; a test keeps this file and the validator in step.

## Start here

With no ledger yet, run `scripts/ledger init FILE --scope TEXT` (FILE is usually `docs/state-machines.json`; TEXT says in plain words what part of the code this run covers and what it leaves out). Then run `scripts/ledger next FILE` and follow "The loop" in SKILL.md. `next` names the most important open item and the command or the instruction for it, then how many items of each kind remain; `--json` gives the same as data. Read one entry with `show FILE ID`, the machines that have errors or open items with `list FILE --open`, and all open work with `check FILE --done`, instead of loading the whole file.

To show that a rule can fail, copy the config (without its two marker lines, which belong to the generated file) and switch off the check that protects the rule, so that the copy can take the step the rule forbids. That check is a named constant of the model (`DoneOn` for the end states, or one you add to the hand part), and the copy sets it to `FALSE`. A generated `When_…` constant set to `FALSE` removes its branch of the table: the copy takes a step away and cannot add a forbidden one. Record the copy as a run of kind "broken on purpose" with `differs` saying what it switched off, and the rule expected to break.

### Sharing the work

Use the tools available to you. Without a separate Git copy containing the ledger's commit and the same working files, keep all writes yourself. A subagent can still return suggestions.

1. **Main audit:** assign distinct pending machines, question ids (say Q100 to Q199) and replay paths. Keep ledgers and generated models outside the coverage areas. New replays can live beside the source. Finish and run the test before recording its path with `set`. Create each part beside FILE: `scripts/ledger init PART --from FILE --machine A --machine B`. Check the ids printed. Give the subagent PART at the same relative path, this skill, scope, rules and assumptions.
2. **Subagent:** run `check PART` first and before returning. Use PART instead of FILE. Write only PART, the assigned models, charts and replay tests. Ask no owner questions and record no answers. On `next` → `return part`, return those files. Report new areas or source differences to the main audit instead of changing the snapshot.
3. **Main audit:** review and bring back only those files at their original paths, resolving overlaps first. Run `scripts/ledger merge FILE PART...` with all returned parts together beside FILE, then `check FILE` and `next FILE`. If the snapshot is missing or the coverage or source changed, make a fresh handoff and retrace the affected machines.
4. Recheck interactions across parts. Rerun each replay and the project checks in the combined checkout. Confirm the reason for each expected failure. Finish the normal loop: `all` runs the models, not the tests.

`partSource` is a SHA-256 digest of the coverage paths and working files there (names, executable bits and bytes, including tracked edits and new non-ignored files). Keep these inputs fixed. `partFiles` lists the initial paths. Only new files named by a returned part's `replay` or `attempt.test` may be added inside coverage. `partReplays` binds the paths, bytes and executable bits of all named tests, even outside coverage, when recorded. Restore the exact files if they differ on return. Linked or non-regular files can prevent a handoff. The check cannot see files outside coverage, ignored untracked files, changes undone between checks or who did the work. `merge` checks the returned part against the receiving checkout; it neither transfers files nor proves the other copy ran any test.

### What next says

| Kind | Instruction |
|---|---|
| error | Fix the error at {path}: {message} Then run ledger check {file}. |
| run failed | The run at {path} did not give a result: {message} Fix what made it fail (the model, its bounds, its view or the chartStates), then run ledger runs {file} --machine {machine} again. Do not edit checked: only runs writes it. |
| empty | Start the sweep: read the code the scope names, add a coverage entry for each area (ledger areas {file} prints the file counts) and a machine for each state machine you find. |
| no model | Run ledger scaffold {file} {machine}, then add outside the markers what the table cannot hold. |
| pending | Trace machine {machine}: read its code, fill its states, events and cells, and set its treatment. Then run ledger page {file}: it draws the machine. |
| left as is does not hold | Machine {machine} is left as is, but {message} Set its treatment to modelled, then run ledger next {file} again. |
| not analysed | Read the code for {message} and write the cell's result: moves, refused, unspecified or cannot happen. |
| kind not considered | Look for this kind of state bug in machine {machine} ({message}) and add its kinds entry: the leads, or why none can occur. |
| lead without result | Decide lead {lead}: a finding (replay it), cleared (cite the line that stops it), or a question for the owner. |
| run not checked | Run ledger runs {file} --machine {machine}. When it gave no result before, its output named the cause (a parse error is in the model): fix that first. |
| project check fails | Run the project's own check of machine {machine} again, and fix the code until it passes; when you cannot, report the machine as blocked. |
| never seen to fail | For machine {machine}: {message} Add the run (a broken-on-purpose copy of the config, or a reaches run), then run ledger runs {file} --machine {machine}. |
| no attempt | For lead {machine}/{lead}: run ledger outline {file} {machine}/{lead} --fast-check (or without it), write the test in the project and record its attempt: a test that shows the behaviour counts as reproduced, also when the owner may decide to keep the behaviour; when the attempt exists and its test does not show the loss yet, make the test assert on the loss and set harmShown. |
| area not read in full | Read the area in full, then set its read to "in full": {message} |
| ready question | Ask the owner question {question}: {message} Then run ledger answer {file} {question} (--option ID \| --text TEXT \| --keep). |
| nothing open | Nothing is open. Run ledger all {file} for the report and the page. |

Errors come first: the first error outside a run's `checked`, or else the first error under one, because fixing the model may change the run. A modelled machine with no model is the `scaffold` step. Then, machine by machine in rank order, the kinds in the order of this table. Then the ready questions, while a finding still needs an answer.

## Commands

All take the path of the ledger. A command whose ledger is missing or is not JSON exits 1 and says so (`check` lists a file that is not JSON as a rule 1 error). With no file at FILE, `next` prints how to start with `init`, as text also with `--json`, and exits 0. Paths inside the ledger are relative to the repository root: the nearest folder above the ledger that holds `.git`, as a folder or as a file (a linked worktree). Run `scripts/ledger check FILE` after every edit.

| Command | Does | Exit |
|---|---|---|
| `init FILE --scope TEXT [--project NAME] [--date YYYY-MM-DD] [--published]` | Writes the first ledger: the schema, the project (the folder name of the repository's main checkout, also when FILE lies in a linked worktree, or `--project`), the scope given, the commit of `HEAD`, the date given or none, and empty lists. Refuses to overwrite a file, a missing or blank `--scope`, a repository with no commit, and, without `--published` (the owner's yes), a folder that a site publishes. | 0; 1 |
| `init PART --from FILE --machine ID [--machine ID]...` | Writes a part ledger with a source snapshot (see Sharing the work): FILE's `schema`, `project`, `scope`, `commit` and `updated`, FILE's coverage with only the named machines in `machines`, the named machines, and the questions they reference with their prerequisites. Only links to those machines travel, and answers stay in FILE. Refuses, naming the value and writing nothing: an existing PART, a PART outside FILE's folder or equal to FILE, a FILE that is missing, a part or has an error, missing coverage or a snapshot that cannot be taken, no `--machine`, an unknown id, a machine that is not "pending", and `--scope`, `--project`, `--date` or `--published` with `--from`. `--machine` goes only with `--from`. | 0; 1 |
| `merge FILE PART...` | Puts the parts back into FILE, all or nothing. A part's machine replaces FILE's "pending" machine of the same id, in place; a machine FILE lacks is appended and named in the output (put it in rank order). New questions are appended in part order. Existing answers stay in FILE. All parts must cover the same paths as FILE. For each area, `machines` is the union, and when one side is read "in full", its `read`, `by` and `note` win. Equal content is never a clash. Refuses, listing every clash and writing nothing: a file missing, not JSON or with an error; no part, a part given twice, a part that is FILE or outside its folder; a part with an answer, a missing or mismatched snapshot, another `commit` or `schema`; a machine FILE holds not "pending" that a part holds with other content, or one two parts hold with different content; a question two files hold with different content; an area whose `inScope` or `files` differ, or whose `read`, `by` or `note` differ while neither side is read "in full"; a merged ledger with an error. Writes only FILE, and only when something changed. | 0; 1 |
| `next FILE [--json]` | The next thing to do and the count of what remains. A part omits page instructions and says `return part` when only owner questions, general coverage work or nothing remains. Writes nothing. | 0 |
| `show FILE ID [--json]` | One part: a machine (`m`), a lead (`m/L…`), a run (`m/MC_….cfg`), a state (`m/state/<id>`) or a question (`Q…`), as compact text or its JSON. Writes nothing. | 0; 1 naming an unknown id |
| `list FILE [--open] [--json]` | One line per machine with its counts and how many errors and open items it has; `--open` only those with any. Writes nothing. | 0 |
| `areas FILE` | The non-test files under each coverage area at the ledger's commit (`git ls-tree`), for the `files` field; `check` compares them (rule 1). A test file has a folder `test`, `tests`, `__tests__` or `spec` on its path, or a name like `x.test.ts`, `x.spec.js`, `x_test.go`, `test_x.py`, `x_test.py`, `x_spec.rb` or `x_test.rb`. | 0; 1 when git cannot read the commit |
| `note FILE` | Prints the one line to offer the owner for the project's `AGENTS.md`: where the ledger is, and to run `changed` after editing code a machine cites, before the ledger's `commit` moves. Add it only on the owner's yes. Writes nothing. | 0 |
| `check FILE [--json] [--done]` | Lists every error (rules 1 to 8) and every item of open work (rules 9 to 14). `--json` prints `{ "errors": [{ "rule", "path", "message" }], "open": [...] }`. | 0 no error; 1 an error; with `--done`, 2 when there is open work and no error |
| `pictures FILE` | Draws each machine with cells twice: `<id>.mmd` and `<id>.svg` left to right (the report and GitHub show this one), `<id>.tall.svg` top to bottom, and `<id>.map.json` with both mappings (`{ wide, tall }`). Sets `picture`. | 0; 1 when Pele fails or loses a state or an arrow, naming the machine |
| `runs FILE [--machine ID]` | Runs `statechart` on each run's config with the model's view, fills `checked`, prints one line of verdicts per run, copies the chart to `state-machines/<id>/charts/<config without .cfg>.mmd` and draws its `.svg`. | 0 when every verdict equals its `expect` and every chart is drawn; else 1. It removes a run's `checked` before it runs it, and writes a new one when the checker gives a result; with no result, `checked` stays absent. A checked run may have no chart (`chartNote` says why). An error under the `checked` of a run it re-runs does not stop it; any other error does. |
| `report FILE` | Writes `state-machines.md` beside the ledger, each machine drawn as a `mermaid` code block. | 0, or 1 |
| `page FILE` | First draws each machine that has cells and no `picture`, as `pictures` does, sets its `picture` and prints `page: drew machine <id>, which had cells and no picture`. Then writes `state-machines/index.html`: one file that loads nothing from the network, its data in `<script id="ledger-data" type="application/json">` as `{ ledger, maps, charts }`. It does not redraw a machine that has a `picture`. | 0; 1 when such a drawing fails (naming the machine), or when a file that a `picture` or a chart names is missing |
| `changed FILE [--lines]` | The gate: for each machine that cites a line (`at`, `clearedBy`, `steps[].at`, `missing.at`) in a file that changed between the ledger's `commit` and the working tree, prints `<id>: cited lines changed: …` (a cited line lies in a changed hunk of `git diff <commit>`, or its file was deleted, renamed or is new; a note says which) or `<id>: file changed, cited lines not: …`. Citations are lines of the ledger's commit. An insert-only hunk touches the lines on both sides of the insertion. | 0 none; 3 some; with `--lines`, 3 only when cited lines changed |
| `scaffold FILE MACHINE` | Writes the model of a machine with cells, from its table, into the folder of `model.spec` (or `state-machines/<id>/`): the module, `MC_code.cfg`, a config of kind "reaches" for each "end" state (with none, for the state the table reaches last), and `view.mjs`. Adds what is absent to the ledger: `model` (with plain `bounds` and `leavesOut` you should rewrite), `spec`, `view`, chart labels, the rules `TypeOK`, `CannotHappen`, `NoDeadlock` when "The generated model" says so, and one `NeverReaches…` for each such state, and the runs; it never changes or removes what exists. | 0; 1 naming the file or the error |
| `try FILE [--machine ID] [--runs N] [--seed S]` | Random runs through the checker's simulation mode (the everystate that `$JAVA --which` picks for the spec's folder before each config, the one statechart runs; default 1000 runs, seed 0). Prints for each config the first broken rule with its path, or "no break in N runs". Writes nothing: a simulation is not a verdict. | 0; 1 when the checker gives no result; 2 when `JAVA` or `TLA2TOOLS` is empty or `JAVA` is not an absolute path (statechart refuses those too), or `$JAVA` cannot run or refuses (its message names the file to fix) |
| `outline FILE MACHINE/LEAD [--fast-check]` | Prints a test outline for a lead from the checked path of a run where its `rule` breaks: one numbered step per path step with the state before and after, and the candidate events and code lines of every cell that joins those two states (match them to the path and confirm the handler in the code); a step no cell takes, or an unspecified one, marked "ASSUMED: prove this in the real code first"; the lead's `assumes`; the rule that must break; the machine's `loss` to assert on. When the lead has no `rule`, or no checked run breaks it (a question lead from reading), the steps come from the lead's own `cells`: one step per cell with its event and code lines, each marked "ASSUMED" as a step the model has not checked, from the state of its first cell or else its first `states` entry. With `--fast-check`: a TypeScript test on fast-check's commands and scheduler (`scheduledModelRun`), one command per path step with the model side from the table, a `TODO(real code)` place for the project's code, the assumptions marked first, and a final assertion on the loss. Use it in a JavaScript or TypeScript project; ask the owner before adding fast-check to the project. The scheduler orders only the waits the test wraps with it, not another process. Writes nothing. | 0; 1 naming the bad value |
| `set FILE PATH (VALUE \| @FILE \| --delete)` | Changes one part without loading the file: PATH is a path as `check` prints it (`machines[4].treatment`), where a list entry may also be named by its `id`, `config` or `area` (`machines[order].leads[L1].result`), an id of digits as `[id=2]`, and `[+]` appends. VALUE is JSON (a string is quoted); `@FILE` reads it from a file. Writes the ledger as the tool does, then prints the count of errors and open items and the first errors. A path that does not resolve or a value that is not JSON writes nothing. | 0; 1 |
| `answer FILE QUESTION (--option ID \| --text TEXT \| --keep)` | Writes one answer of the owner into `questions[].answer` (an option's text, the text given, or "keep") and prints the machines and leads the question names: those models need the decision as a rule and a new run. Refuses, naming the value, an unknown question, an option the question lacks, or an empty text; the ledger is then unchanged. | 0; 1 |
| `all FILE` | check, pictures, runs, report, page; stops at the first failure. Its last line counts the open items: exit 0 does not mean the run is done. | the failing step's |
| `conform FILE --machine ID --xstate MODULE[#EXPORT]` | Walks the XState 5 machine that MODULE exports (EXPORT names it when the module exports several) and checks each of its transitions against the model and config of the machine's run of kind "code", with the everystate that `$JAVA --which` picks for the spec's folder. What it maps, follows and refuses: "Check the XState machine against its model" in `make-explicit.md`. Writes nothing. | 0 every transition is a step of the model; 1 one is not, the first printed in the view's words; 2 the check cannot run or cannot vouch for the machine, with the reason |

`pictures`, `runs`, `report` and `page` refuse a ledger with an error (`runs` not for an error under the `checked` of a run it re-runs). They write only the *(tool)* fields, files under `state-machines/` beside the ledger, and `state-machines.md`. The ledger is written as `JSON.stringify(ledger, null, 2)` plus a newline, and only when a *(tool)* value changed; keep formatters off it.

Pictures and charts are drawn with Pele, at the version held in `scripts/render.ts` (the one `statechart/references/render.md` names; a test of the repository ties the two). The tool installs it once into `~/.cache/implicit-to-explicit/pele-<version>` (or under `$XDG_CACHE_HOME`); that first install needs the network, every later run works offline. Only `runs` needs the statechart skill: it looks beside this skill's folder, and when it is missing it exits 1, names the path, and says to install the statechart skill there.

## Words

- **id**: machine, state and event ids match `^[a-z0-9]+(-[a-z0-9]+)*$`; lead ids `^[A-Za-z][A-Za-z0-9-]*$`, best a name that says what the lead is ("L-approve-twice"); question ids `^Q[0-9]+$`; rule ids `^[A-Za-z][A-Za-z0-9]*$`. Each is unique in its list. Lead, state, event and rule ids are local to their machine; a question names a lead as `machine-id/lead-id`.
- **path**: POSIX, relative to the repository root, with no `./`, no `..`, no leading or trailing `/`.
- **at**: a list of `path:N` or `path:N-M` strings with 1 ≤ N ≤ M. `steps[].at`, `missing.at`, `gap.at` and `attempt.at` each hold one such string. Rule 8 checks all of them.
- **reader text**: every string except ids, enum values, paths, `at`, `clearedBy`, `stored`, `command`, `config`, `engine`, `commit`, `fixedIn`, `project`, `schema`, `updated` and a question's `answer` (the owner's own words). Write it for a reader who reads no code, in the project's own nouns.
- **(tool)**: written only by the tool: `partSource`, `partFiles`, `partReplays`, `picture` and `run.checked`.
- **Fields of** lines list every key an object may have. A plain field is required; `?` marks an optional field; `*` marks a field that a condition stated beside it makes required, or absent. Every required string is non-empty. Every key not listed is an error (rule 1).

## Objects

Fields of top: `schema`, `project`, `scope`, `commit`, `partSource*`, `partFiles*`, `partReplays*`, `updated?`, `coverage`, `machines`, `questions`.
A part requires `partSource` and `partFiles`, plus `partReplays` when it names tests *(tool)*. None belongs in FILE. A part cannot change the commit or coverage paths through `set`, hold answers, serve as FILE in `init --from` or `merge`, or run `answer`, `pictures`, `page`, `report` or `all`.
`schema` is `"implicit-to-explicit/ledger@1"`. `commit` is the code the ledger describes: a commit hash of 7 to 40 lowercase hexadecimal digits (rule 1), which `changed` passes to git as data. `machines` are in rank order, the worst harm first.

Fields of coverage: `area`, `inScope`, `files`, `read`, `by`, `note*`, `machines`.
One entry for each area the run read, also an area outside the scope that a machine draws on (`inScope: false`). An area is a folder or one file. `files` counts the non-test files under the area at the ledger's `commit`; `ledger areas` prints it and `check` compares it (rule 1), and names an area that is not there at that commit. "cited lines": only the lines the ledger cites were read; it is allowed only outside the scope. `note` is required unless `read` is "in full". `machines` lists machine ids, `[]` when none was found.
Values of read: `in full`, `in part`, `searched`, `not read`, `cited lines`.
Values of coverageBy: `agent`, `helper`.

Fields of machine: `id`, `name`, `loss`, `treatment`, `why*`, `scores*`, `carriers*`, `writers*`, `states*`, `events*`, `cells*`, `kinds*`, `leads*`, `model*`, `verify*`, `picture?`.
`loss` says what a user loses in a bad state. `why` is required unless the treatment is "modelled". A "pending" machine (found, not yet traced) needs only `id`, `name`, `loss`, `treatment` and `why`; every other machine needs `scores`, `carriers`, `writers`, `states`, `events`, `cells`, `kinds` and `leads` (lists may be empty). `model` is required for "modelled", `verify` for "verify skill"; otherwise each is `null` or absent. A machine with cells has exactly one state of kind "start". A "left as is" machine is traced like a modelled one: its table and its `kinds` are filled (rules 9, 12 and 14), and its treatment holds only with at most two states, `interleavings` 0 and no lead that is a finding or a question (rule 10). `picture` is *(tool)*.
Values of treatment: `modelled`, `left as is`, `verify skill`, `pending`.

Fields of scores: `harm`, `interleavings`, `noMeaning`, `modules`.
The three counts are whole numbers. `harm` is "high" when wrong money, wrong ownership or lost data can reach a user or a stored record; "medium" when a user is blocked or misled and nothing stored is wrong; "low" otherwise.
Values of harm: `high`, `medium`, `low`.

Fields of carrier: `what`, `at`.

Fields of writer: `what`, `by`, `at`.
"deploy" is a change of the running code version; "configuration" is a value in code or settings that a deploy changes.
Values of by: `user action`, `request`, `worker`, `webhook`, `timer`, `startup`, `deploy`, `configuration`, `crash`, `other code`.

Fields of state: `id`, `name`, `kind`, `means`, `stored`.
`means` is one sentence a user of the product understands. `stored` is for agents: how the values look in this state. "no meaning" is a combination the values can hold and the code does not intend. "broken only" is a state the code never reaches, reached only by a run that removes a guard on purpose: it needs no cells, no result moves into or out of it, it is the `state` of at least one chart label, and the picture leaves it out. State names are display names, unique in their machine.
Values of stateKind: `start`, `normal`, `end`, `no meaning`, `broken only`.

Fields of event: `id`, `name`, `by`, `creates`.
`name` is what a person sees happen, lower case, no code name; unique in its machine. `by` takes the values of by. `creates` is true for the event that creates the entity, on at most one event; a machine whose entity is created outside the scope has none.

Fields of cell: `state`, `event`, `results`.
One cell for each state × event pair, never two. `results` holds one result, or several when the code branches on a condition.

Fields of result: `outcome`, `to*`, `when*`, `does*`, `at*`, `lead*`.
- `to`: a state id, required for "moves" and "unspecified", absent otherwise.
- `when`: the condition in plain words, required when the cell has several results. The last result may say `"otherwise"`.
- `does`: required except for "cannot happen" and "not analysed".
- `at`: required for "moves", "refused" and "unspecified".
- `lead`: required for "unspecified".
"cannot happen": you read the code and the event cannot arrive in this state. "not analysed": you have not traced this pair yet; it is open work. "unspecified": you traced the pair and found no check of this state in the handler.
Values of outcome: `moves`, `refused`, `unspecified`, `cannot happen`, `not analysed`.

Fields of kind: `kind`, `leads`, `none*`.
One entry for each kind and parity of `references/state-bugs.md`, named by its bold name in lower case ("a combination with no meaning", …, "cases"). `leads` lists lead ids; when it is `[]`, `none` says why this kind cannot occur here.

`kind` is one of the kinds of `references/state-bugs.md`, as in `kinds` (rule 1).

Fields of lead: `id`, `kind`, `text`, `states?`, `cells?`, `result*`, `mark`, `assumes*`, `steps*`, `missing*`, `harm*`, `clearedBy*`, `replay*`, `fixedIn*`, `rule?`, `question*`, `attempt*`, `gap*`.
- `states` and `cells` (each `{ state, event }`) name what the lead is about. Every "no meaning" state is in the `states` of a lead of its machine.
- `result` may wait, unless the lead has an `attempt`; its absence is open work.
- "finding": needs `steps` (each `{ does, at }`, from an entry point), `missing` (`{ does, at }`), `harm`, and the mark "replayed" or "replayed (fault)".
- "fixed": a finding whose bug was fixed. It needs everything a finding needs and keeps the story as found; `replay` names the test, which passes now. `fixedIn` is the commit of the change that fixed it, 7 to 40 lowercase hexadecimal digits like `commit`: required for a fixed lead, absent on every other lead. A fixed lead adds no open work of its own (a question it names that has no answer is still open, rule 10) and does not count as a finding in the report or the page; its `rule`, in a machine with a model, is listed with expect "holds" by a "code" run (rule 5).
- "cleared": needs `clearedBy` (an at list) unless the mark is "checked".
- "question": needs `question`; a finding or a fixed lead may name one too. The question lists the lead in its `leads`, and the reverse.
- The marks "replayed" and "replayed (fault)" need `replay`: the path of the test that reproduces it. "checked under an assumption" needs `assumes`: the step the code does not settle. A lead the checker breaks only under an assumption is a question with that mark.
- `rule` is optional: the model rule that covers the lead. When you name one and the machine has a model, it must be a rule of that model.
Values of leadResult: `finding`, `cleared`, `question`, `fixed`.
Values of mark: `read`, `read (helper)`, `checked`, `checked under an assumption`, `replayed`, `replayed (fault)`.

Fields of gap: `at`, `what`.
A lead whose `kind` is "check, then act", "suspensions", "overlaps" or "stored state" (two actors overlapping, a stale read, a failure between two writes) names its `gap`, unless it is cleared (rule 4): `at` is the line of the pause (an await, the end of a transaction, a separate request, an outside call) where the second actor or the failure gets in, `what` says it in plain words. When there is no gap, clear the lead as "Model" in SKILL.md says.

Fields of attempt: `outcome`, `test*`, `at*`, `why*`, `harmShown`.
A replay attempt: a lead of a machine with `harm` "high" needs one (rule 12 until it has) when its mark is "checked" or "checked under an assumption", or when its result is "question", whatever its mark. A cleared lead with the mark "read" or "read (helper)" needs none. "reproduced": the lead is a finding or a fixed lead with the mark "replayed" or "replayed (fault)". "refused by the code": `at` is the line that refused it, the lead is "cleared" and lists `at` in `clearedBy`. "could not build": the test cannot run here, or it ran and shows no loss; `why` says which and what was missing, and the lead stays a "question". A test that ran is kept in the project and named in `test`. A test that shows the behaviour and the loss is "reproduced", also when the owner may decide to keep the behaviour: a finding says what the code does, and its question asks whether that stays. `at` and `why` are absent otherwise. `harmShown` says whether the test asserts on the machine's `loss`, not only on the break; a finding of a high-harm machine with `harmShown: false` is open work (rule 12). These fields are rule 4.
Values of attemptOutcome: `reproduced`, `refused by the code`, `could not build`.

Fields of leadCell: `state`, `event`.

Fields of step: `does`, `at`.

Fields of missing: `does`, `at`.

Fields of model: `spec`, `view`, `bounds`, `leavesOut`, `notInMachine?`, `chartStates`, `rules`, `runs`.
`spec` and `view` are files that exist. `notInMachine` lists model variables, never `state`, that the explicit machine does not hold (an earlier run, the world around it); `conform` leaves them out of what it compares. The view returns plain-word labels for the checker's charts; `chartStates` maps each label to one machine state, so that a step of a bug path lights up a state in the picture.

Fields of chartState: `label`, `state`, `note*`, `lead?`.
Each label once, on one line: `statechart` prints each step of a path on one line. `state` is a state id, or `null` for a label that spans several states; then `note` says why, and a path step with that label lights no state. `lead` (optional) is the lead this label illustrates.

Fields of rule: `id`, `kind`, `says`.
"type" is the model's own type rule. "deadlock" is the checker's built-in check, with the id `statechart` prints for it (`NoDeadlock`): `statechart` checks it on every run, and its verdict counts only in a run that lists the deadlock rule.
Values of ruleKind: `rule`, `type`, `deadlock`.

Fields of run: `config`, `kind`, `differs*`, `rules`, `checked?`.
`config` matches `^[A-Za-z0-9_.-]+\.cfg$` and lies in the folder of `model.spec`; unique in its machine. `differs` says what the run changes, assumes or shows: absent for "code" and "finding", required for the others. `rules` lists every rule of the config, each once, and a deadlock rule only when the run counts it; at most one expects "breaks". A "reaches" run shows that the model can do the thing at all: its rule says a wanted outcome never happens and is expected to break, and its path is the proof (`differs`: "shows that an order can ship"). A rule that only "reaches" runs list needs no "code" run.
Values of runKind: `code`, `finding`, `reaches`, `lead`, `broken on purpose`, `possible fix`.

Fields of runRule: `rule`, `expect`.
Values of expect: `holds`, `breaks`.

Fields of checked: `engine`, `states`, `stopped?`, `verdicts`, `path*`, `chart`, `chartNote*`.
*(tool)*. `engine` is the first line of `tlc.out` as printed; `states` the distinct states TLC reached (when it stopped at the first break above 500 states, the states it had found by then); `verdicts` one per rule of the run; `path`, present only when a rule breaks, the shortest path of the rule expected to break (else of the first rule that breaks), each step `{ step, label, state }` with `step` null on the first and `state` the label's state in `chartStates`; `chart` a path, or null with `chartNote` (also when Pele could not draw the chart).

Fields of verdict: `rule`, `verdict`.
Values of verdict: `holds`, `breaks`, `not checked`.

Fields of pathStep: `step`, `label`, `state`.

Fields of verify: `skill`, `command`, `inSync`, `checked`, `notCovered`.
For a machine that a verify skill of the project already checks. `skill` is a file that exists; `inSync` is text: whether the project's check still matches the code; `notCovered` is what its model leaves out, or "nothing found".

Fields of verifyChecked: `result`, `engine`, `states`, `summary`.
Values of verifyResult: `pass`, `fail`.

Fields of question: `id`, `leads`, `after?`, `asks`, `options?`, `recommended`, `because`, `at?`, `answer`.
A product decision the code cannot answer. `leads` are `machine-id/lead-id` and may span machines; a question about the run itself (may the generated files go on an ignore list?) has `leads: []`. `answer` is null until the owner answers, then the answer text or "keep". `after` (optional) lists the questions the owner answers first; a question is *ready* when it has no answer and every question in its `after` has one; a cycle is a rule 2 error. `options` (optional) are the answers the page offers, each `{ id, text }` with a lower-kebab id unique in the question. `recommended` is the id of one option when the question has options, and the recommendation in words when it has none; the report, the page and `next` show the option's text.

Fields of option: `id`, `text`.


## Rules

Errors: the file is wrong. Every error names its JSON path, such as `machines[2].cells[5].results[0].to`.

1. **Rule 1, shape.** It parses; every required field is present and non-empty, and a field marked absent is absent; every enum value is known; no unknown key; ids, paths and at strings have their form; a machine with cells has one start state; at most one event creates; "otherwise" only on a last result; "cited lines" only outside the scope; at most one rule of a run expects "breaks"; `checked.path` exactly when a rule breaks. A part's source must match and its answers must be null. Every `replay` and `attempt.test` path must name an existing file, even in an older ledger. This checks presence only. The conditional fields of coverage, results, kinds, chart labels and `checked` are rule 1; those of leads are rule 4; `differs` is rule 5.
2. **Rule 2, references.** Ids are unique in their list; every reference resolves inside its own machine; a question's leads are `machine-id/lead-id` and agree with each lead's `question`; no second cell for a pair, no config twice in a machine, no two states or events of a machine with one name, no chart label twice; no result moves into or out of a "broken only" state.
3. **Rule 3, witnesses.** Every "unspecified" result names a lead; every "no meaning" state is in the `states` of a lead of its machine; every "broken only" state is the `state` of a chart label.
4. **Rule 4, leads.** Every lead has the fields its result and mark require (a fixed lead those of a finding); `fixedIn` is present exactly on a fixed lead; a finding or a fixed lead of a high-harm machine has an `attempt`; an attempt's outcome agrees with the lead's result and mark.
5. **Rule 5, runs.** A "finding" run has a lead of its machine with that run's breaking rule and the mark "replayed" or "replayed (fault)" that is not fixed (when every such lead is fixed, make the run a "code" run that expects the rule to hold); the `rule` of a fixed lead, in a machine with a model, is listed by a "code" run with expect "holds"; a "reaches" run expects a rule to break; `differs` is present exactly on "reaches", "lead", "broken on purpose" and "possible fix" runs.
6. **Rule 6, plain words.** Reader text holds no `|->`, `<<`, `@@`, whole-word `TRUE` or `FALSE`, SCREAMING_SNAKE word or snake_case word. Acronyms such as API pass.
7. **Rule 7, verdicts.** In `checked`, each rule of the run has one verdict, equal to its `expect`; "not checked" is an error; a verdict for a rule the run does not list is an error; `stopped: true` (the checker stopped) is an error; a breaking rule with an empty `path` is an error; each path label is in `chartStates`, and each path step's `state` is its label's state.
8. **Rule 8, coverage.** Every at of a machine (carriers, writers, results, steps, missing, gap, attempt, clearedBy) lies inside a coverage area: the area equals the file or is a parent folder of it.

Open work: the file is right, the run is not done. `check --done` exits 2 while any remains.

9. **Rule 9, cells.** A machine that has cells, or is modelled or left as is, lacks a cell for a state × event pair ("broken only" states excepted), or holds a "not analysed" result. A machine left as is with no cells and no states or no events is one item: it has no table.
10. **Rule 10, decisions.** A machine is "pending"; a lead has no result; a question that a finding or a fixed lead names has no answer. A machine "left as is" has `interleavings` above 0, more than two states, or a lead whose result is "finding" or "question": one item at its `treatment` for each of these three reasons, which says to give it the treatment "modelled". The number of writers is not checked: `writers` holds one entry per write site, not per actor.
11. **Rule 11, rules checked.** A rule of kind "rule" has no "code" run; a rule of kind "rule" or "deadlock" holds on the code with no "broken on purpose" run that expects it to break; a modelled machine has no "reaches" run. A "type" rule is exempt.
12. **Rule 12, kinds and attempts.** A modelled or left-as-is machine has no `kinds` entry for a kind or parity; a checked lead or a question lead of a high-harm machine has no `attempt`; a finding of a high-harm machine has `harmShown: false`.
13. **Rule 13, runs done.** A run has no `checked` (`runs` removes the earlier result before each run, and writes none when the checker gives no result); a "verify skill" machine's `verify.checked.result` is "fail".
14. **Rule 14, read in full.** A modelled or left-as-is machine cites a line in an in-scope area not read "in full": one item for each machine and area. An in-scope area whose `read` is not "in full" is one item of its own, cited or not: read the area in full, or take it out of the scope and say so in the scope text. The longest area that contains the file decides; areas outside the scope are not reported. A ledger with no machine and no coverage entry is one item of this rule too: nothing was read yet.

## The generated model

`scaffold` keeps its part of each file between two marker lines; the first holds a hash of that part. Run again, it replaces only that part, and refuses, naming the file, when the part was edited by hand or the file has no markers. Everything outside the markers is yours; the module's tail (`Init`, `Next`, `Spec`, `TypeOK`) and the view's `state` and `step` are written once and then yours to change.

A table cannot break `CannotHappen` (kind "type": it guards that the model agrees with its own table) and `TypeOK`, so neither needs a broken run. `Done`, which lets an end state stay, is guarded by `DoneOn`. `scaffold` lists `NoDeadlock` in two cases. When the table reaches a state that is not an end and has no step out, the code run expects `NoDeadlock` to break. When the table reaches an end state with no step out, the code run expects it to hold, and `MC_break_stuck.cfg` sets `DoneOn` to `FALSE` and expects it to break. In every other case `scaffold` lists no deadlock rule: add `NoDeadlock` by hand with a broken run of your own (a guard that, switched off, leaves a reachable state with no step out), or leave the deadlock check out.

Inside the part: one variable `state` holding the state id; one action `Ev_<event id>` per event (`-` becomes `_`), with one disjunct per result that "moves" or is "unspecified" (marked "nobody decided"), guarded by the cell's state; a result with `when` gets a guard constant `When_<event>__<state>__<k>`, set to `TRUE` in the generated configs, so that every branch is possible until you tie it to a stored value; "refused" and "not analysed" add nothing; `Done` lets an end state stay, so a deadlock is a state that is not an end and has no way out; `CannotHappen` says that the event of a cell whose every result "cannot happen" is never enabled in its state; `NeverReaches…` says an end state (with none, the state the table reaches last) is never reached; with no end state there is no `DoneOn` (delete it from configs you copied) and `Done` is `FALSE`. A table cannot say what a stored value is, which branch a condition picks, two actors at once, a step that crashes half done, or a timer: add those outside the part.

## Pictures and the page

`pictures` writes each machine with cells as a Mermaid `stateDiagram-v2`, left to right: one node per state except "broken only" ones, labelled with the state's name; a start arrow to the "start" state; one arrow for each pair of different states that a "moves" or "unspecified" result joins, labelled with the names of its events, one per line, an unspecified one followed by "(nobody decided)"; the class `nomeaning` on a "no meaning" state and `end` on an "end" state. A result that stays in its state draws no arrow: the table and the page list it. Every character other than a letter, a digit or a space is written as a Mermaid entity code, so no name breaks the diagram.

The page's data block holds `{ ledger, maps, charts }`. `maps["<machine id>"]` is `{ wide, tall }`, one for each drawing, each `{ svg, nodes, edges }`: `nodes` maps each SVG node's `data-id` to a state id, and each edge is `{ id, from, to, events, undecided }` with `id` the SVG edge's `data-id`, as Pele reports them for the diagram. `charts["<machine id>/<config without .cfg>"]` is the chart's SVG.
