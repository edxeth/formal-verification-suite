# The ways a machine goes wrong

Run every kind and every parity below over each machine. Each hit is a lead. Each kind and parity gets its `kinds` entry in the ledger, named by its bold name in lower case: its leads, or why it cannot occur here. A state bug needs an earlier event, a second actor, or stored data from an earlier run. A call that fails on fresh state is another sort of bug and is outside this skill.

## Kinds

Each kind names what to look for, and then the rule or the action that lets the model reach it.

1. **A combination with no meaning.** Values that must agree can disagree: paid and cancelled, `data` with `error`, a selection that points at a deleted item. *Rule:* the stored values always form one of the intended states.
2. **A step that nothing checks.** A write changes the state without reading it, or a check exists only in the interface while the handler accepts the event in every state. *Model:* enable the action in every state. *Rule:* no step leaves an end state. Write it as an invariant over a variable that remembers the end state, or as a step property under `PROPERTY`, such as `[][InEndState => UNCHANGED stored]_vars`.
3. **A case that nothing handles.** A status value is missing from a `switch`, a map, a serializer, or a permission check, or a default branch treats it as another state. *Rule:* each value that code derives from the state is defined in every state.
4. **A stuck state.** A busy, locked, or processing value stays set after an error, an early return, a timeout, or a cancel. A waiting state has no timeout. A failed state has no way out. *Rule:* each state that is not an end state has a step out, which is the deadlock check. Where a timer or a retry exists, add the temporal property that the work finishes, with weak fairness on each step that the code always takes once it can, such as `WF_vars(Retry)`.
5. **Events in another order.** The code takes each event to arrive once and in order. *Model:* deliver an event twice, deliver it after its phase has ended, deliver two in the other order, start the same operation twice. *Rule:* each effect happens at most once.
6. **Check, then act.** The code reads the state, crosses an await, a callback, or the end of a transaction, and acts on the old reading. *Model:* two actions with the reading held in a variable of its own, and two callers.
7. **A copy that drifts.** A value derived from other state is stored, and one writer does not update it. *Rule:* the copy equals its source.
8. **Life in the wrong order.** Use before start, use after close, or work that outlives its phase and writes into a later one. *Model:* keep the late completion enabled after the close.
9. **Stored state.** A crash falls between a write and its effect, or in the middle of a loop of writes. A restart brings back a phase that was in flight. Old data meets new code. *Model:* a crash action between each pair of writes, and a restart action that keeps the stored variables and resets the others.
10. **Retries and timers.** A retry has no bound, goes on after success or cancel, or repeats an effect that is not safe to repeat. A timer outlives its phase. *Model:* a counter for each effect, and the timer enabled until the line that clears it.
11. **A hidden mode.** One event means different things in a mode that is itself implicit: editing, offline, read-only. One handler ignores the mode, or no step resets it. *Model:* the mode is a variable.
12. **An error path.** A handler for an error only logs, or returns a default, after part of the state is written. One writer handles a failure that its sibling ignores. *Model:* each action has a failure branch that writes exactly what the handler writes.

## Parities

A missing line does not show up when you read the lines that are there. Compare instead:

- **Exits.** For each handler that sets a busy value, a lock, a status, or a listener, list every exit: return, early return, throw, rejected await, cancel, timeout. Mark each exit as restoring the value or not.
- **Siblings.** List every writer of one value, a job or a second entry point that reaches the same write included. For each, list the checks it makes before the write (a limit, a permission, a status) and the calls it makes beside the write (save, notify, invalidate, release). A writer that skips a check or a call that its siblings make is a lead.
- **Pairs.** Where the code has both sides of a pair, each path that runs one side must reach the other.
- **Suspensions.** For each await whose continuation writes shared state, list what can run meanwhile: the same operation again, a close, a reset, a new attempt. Each one that the continuation does not detect is a lead of its own, and an action in the model.
- **Overlaps.** For each pair of writers of one record that can run at the same time, a writer with itself included, find the gap where the second one gets in, and ask what the later write erases. Each pair with a gap is a lead of its own. When no pair has a gap, write in the entry's `none` the lines that show each pair runs in one piece.
- **Cases.** For each status value, list every place that branches on its siblings.

## The hand part of a model

`scaffold` writes the table: one variable for the state, one action for each event, a guard constant for each branch of a cell. Add what a lead needs outside its markers:

- **The state as the code stores it**: one variable for each flag, field or column that a lead needs. A single variable for the intended state reaches only the intended states.
- **One action for each write site**: a read and the later write are two actions, unless a lock is held across both, the write is conditional on the value read, or the transaction is serializable. Check what this store and its configured isolation guarantee: a read and a write that it does not protect are two actions.
- **Guards from lines of code**: each guard cites its `file:line` in a comment. A check that the code lacks stays out of the model, so the action stays enabled there; this is how an `unspecified` cell becomes a path the checker finds. Where a branch of a cell depends on a stored value, keep its generated `When_…` constant, and in the hand-written action check the stored values before it takes that branch.
- **The world acts**: a second caller, a crash between two writes, a retry, an event that comes twice, late or out of order, each as an action. Wherever code can run at the same time as itself, model two callers, and bound the world with a `CONSTRAINT`, so that a state where the bound ran out is not checked as a dead end.
- **Two machines in one model** when a lead crosses them: all of the one, and of the other only the values and steps that the lead needs.
- **One rule for each lead**, written from what the machine should do, apart from what the code does; each kind above names its rule.
- **An assumption as a run of its own**: a step the code does not settle becomes a guard constant, switched on in a run of kind `lead` whose `differs` says what it assumes. A break there marks the lead `checked under an assumption`, and its `assumes` names the step.
- **Plain words for the new parts**: extend the view's `state` and `step` for each variable and action you add.

Start with two callers and a few retries, and name the bounds in the model's `bounds`.

## What clears a lead

A line in the machine's own code that blocks the sequence on every path clears a lead. Each reason below clears one only on the condition that it names:

- The interface prevents it: only when the handler has the same check. A disabled button does not guard the handler.
- The timing is unlikely: never. Networks, retries, and users produce the timing.
- A test covers it: only when the test runs the same sequence.
- Only one caller exists: only when no retry and no second instance can reach the code.
- A retry or a restart recovers: only after you trace it from each partial write and see that missing work completes and that no effect already applied is applied twice.
- The callee handles it: only after you open the callee.

After you close a lead, read its site once more. Two bugs at one site are common, and the first hides the second.
