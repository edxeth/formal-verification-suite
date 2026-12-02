---
name: create-formal-verification-skill
description: "Generate a project-local skill that formally verifies the code where a bug costs the most and tests reach the least, in any language, with whichever verification tool fits. Use for /create-formal-verification-skill, \"model-check this race\", \"prove this invariant\", or when concurrency, retries, state machines, parsers, or unsafe code need more than tests."
disable-model-invocation: true
---

# Create a formal verification skill

A test checks the cases that someone thought to write. Formal verification checks every case in a stated scope: every order of steps in a model, every input up to a bound, or every input. This skill finds the part of the repo where that matters most, verifies one property of it, and leaves a project-local skill that lets the next agent check a change against that property. Write that skill for an agent who reads it cold, mid-change, and has never seen your work. The user must be able to trust the result and act on it without learning the verification language.

## Choose the target from the code

Answer from the codebase, and ask the user only what you cannot observe. If the user named an area or a bug, start there.

A good target is a promise the code makes, where a break harms users and tests rarely reach the case that breaks it. Choose the strongest such target in the repo, not the one that is easiest to verify.

## Let the question choose the tool

Pick the tool that answers the question at the lowest cost: a model checker, a proof assistant, an SMT-backed verifier, or another tool. Whether events can happen in a bad order usually suits a model checker over a small model of the design, and TLA+ is the default for that in any language. Whether the code itself behaves for every input, as with memory safety, overflow, or a data-structure invariant, usually suits a verifier that runs on the code. If no verifier runs on this language, say so, and test the real code with generated inputs, not a hand model of the function. A property that must hold at every size, where a bound is not enough, can need a proof. Prefer a tool that the repo's developers can install and run, and tell the user why you chose it.

### A TLA+ model is checked with everystate

Check a TLA+ model with everystate, a model checker that reads TLC's `.cfg` files and takes TLC's command line, and needs no Java. Pin it in the repo with the repo's own tooling, so that a fresh clone gets the same version through the repo's normal install step, and finish whatever the repo's rules require after a lockfile change. Take its options, exit codes and trace format from the help of the repo's pinned everystate (`--help` and `conform -help`, run through the repo's own package runner or install path), not from memory: it can ignore an option that it does not know, without a message. Do not install Java for the check. If everystate cannot run the model, report a blocker.

When you write the model:

- First find every actor that can change what the promise depends on, across the whole repo and not only the feature's folder. Search for every write and every delete of the tables, rows and fields involved: cleanup and deletion paths, admin tools, background and scheduled jobs. List their constraints too (unique, foreign key, check, trigger): each can be a backstop. List each outside system that keeps its own state, such as a payment provider, a message queue or a blockchain. Model each actor as an action, or write in the generated skill why it cannot affect the promise. When an outside system can still act on something the promise covers (pay it, charge it, deliver it), state as a rule that the system keeps it accounted for until the outside system can no longer act on it.
- Model what goes wrong, not only the intended path: lost and repeated messages, timeouts, crashes and retries. Model what each step does when a row it expects is gone or a write changes nothing: an exception, a rollback, or a silent no-op are different outcomes. Model the backstops that limit damage, such as caps and database constraints, when they change what a failure can do. A read and a later write are two actions, unless a lock or a transaction in the code makes them one.
- Check a type invariant first. It catches mistakes in the model. State a promise of the form "never" as an `INVARIANT`. State a promise of the form "eventually" as a `PROPERTY`: it needs fairness in the specification, and you check it without `SYMMETRY`, which can hide its violation without a warning. Check the `PROPERTY` rules in a `.cfg` of their own, so that the invariants alone give a fast check of each edit.
- Keep the model finite with constants in the `.cfg`, or with a `CONSTRAINT` on the model's own variables. Do not bound it through the checker's internals, such as `TLCGet("level")`: checkers count them differently, and the verdict can change.
- Keep each broken variant as a second `.cfg`, with a constant that switches the guard off. The one command runs them all: the real configuration must pass, or fail only on a finding that you report, and each broken one must fail on its own property. A guard with a backstop does not fail alone: switch off both in one variant, name them in its header, and say in the generated skill which backstop stops which failure. Rerun it after every upgrade of everystate.

A pass says that the model keeps the promise. It does not say that the code behaves like the model. Before you report a counterexample as a bug, replay it against the real code, one step for each action. In the generated skill and in the hand-off, say what ties the model to the code. The strongest tie is trace conformance: the code logs each step of the model where the step takes effect, in order, under the model's names, and `everystate conform` checks a recorded run against the model. When a test can record each step from outside the product code, for example by reading the database after each step or by wrapping a service in the test, set that up without asking. Logging inside product code needs the user's approval: propose it and wait. When you set it up, log the variables that the promise is about, say which of them the test records from the real system and which it reconstructs or leaves out, record the runs with a test that exercises the failures, show that it rejects a run of a broken variant, and when a run does not match, correct the logging or the model and do not loosen the match. If no such check exists, write that nothing checks the code against the model.

`/statechart`, named below, checks through the environment variables `TLA2TOOLS` and `JAVA`, which point it at everystate, and stops with exit 2 when either is missing. Then say so, and read everystate's own output. Run it on the model where it lives, with its output outside the repo. Above 500 states it draws only the bug paths, so a large passing model costs minutes and gets no chart: run it on each failing configuration, and on a passing one only when everystate counts at most 500 distinct states; otherwise everystate's own output is the result. A rule it lists as not checked has not passed. Write the rules of this section that a later change of the model must keep, and this use of `/statechart`, into the generated skill. Put that skill at `.agents/skills/<name>/SKILL.md` unless the repo keeps its project skills elsewhere, and name maintain-formal-verification-skill in it without a slash. When the generated skill names `/statechart`, write the name in backticks, as `` `/statechart` ``, so that the agent who reads the skill is given its file path.


## What makes it good

- **True to the code.** Every part of the model or proof points to code that a reviewer can open. What the verification treats as one indivisible step is one indivisible step in the code. Names come from this repo.
- **Able to fail.** A check that you have never seen fail proves nothing. Show each property failing on a broken variant of the code it guards, such as a removed check or a reordered step.
- **Findings stay findings.** When the current code breaks the property, report it with the counterexample in the code's terms. Do not weaken the property or the model until it passes, and do not change product code unless the user asks.
- **Honest about scope.** Say what is verified, under which bounds and assumptions, and what is left out. A pass covers the model or the bound, not the whole system.
- **Readable without the tool.** State the property and the harm in one plain sentence each. Tell a counterexample as a short sequence of steps in the code's words.
- **Cheap to rerun.** One command, a reproducible tool version, and a run short enough that the next agent will use it on every relevant change.
- **Kept in step with the code.** Record which files and functions each check covers, and the commit at which you last confirmed that the verification describes them. When the covered code changes after that commit, the next agent can see that the verification needs another look.

## Generate the verify skill

Write a project-local skill with frontmatter that names the area and says when to use it. Without frontmatter, the skill never registers. From the skill alone, the next agent must be able to tell whether a change touches the verified code, run the check, tell a real bug from a modeling error, and update the verification when a change is intended. Put the coverage record and the sync commit in the skill, and tell the next agent to move the sync commit forward only after it confirms that the verification describes the code at the new commit. Use this repo's real commands, paths, and nouns, and leave no placeholders.

If the check is a TLA+ model, tell the next agent to read every result with the pstack [`/statechart`](../statechart/SKILL.md) skill. It shows each invariant violation the checker finds as its shortest path in plain words. When the check passes, `/statechart` draws a chart of how the system moves between states. Refer to `/statechart` by name. Its commands, options, and file paths change between releases and machines, so copy none of them into the generated skill or its scripts.

## Prove it before you hand off

Follow the generated skill once, as the next agent would, on a scratch change that breaks the property in the real code. It must catch the break. Then drop the scratch change and confirm that the check is back where it started: passing, or failing only on the findings you will report. A verify skill that was never run is a draft. If the skill misses the break or a step does not run, fix the skill or the verification, not the scratch change.

## Hand off

Tell the user what you verified, which tool you used and why, the bounds, what the check found in plain words, how to run it, and what it does not cover. Suggest a second target only if you found a close one. Point the user at the maintain-formal-verification-skill skill for bringing the verification back in line after changes that did not recheck it.
