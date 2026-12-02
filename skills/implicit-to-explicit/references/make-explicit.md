# Make a machine explicit

Follow the steps for one machine at a time, in rank order. The sections after the steps describe the target.

## Steps

1. **Pin the present behavior.** Write a characterization test that builds each state of the machine's table, applies each event through the entry points that exist today, and records the result: the next stored form, or the error, and each effect a user or another system can see (a mail sent, a charge, a message, a call out). The machine is finite, so run every pair.
2. **Move without changing behavior.** Give the machine its explicit form: in JavaScript or TypeScript an XState 5 machine, in another language one state type and one step function. Add the two edge functions that read the stored form into a state and write it back. Then send each write site through them, one site at a time, and run the characterization test after each.
   - Stored data, public interfaces, and wire formats keep their form.
   - Each state with no meaning becomes a state of its own that behaves as the present code does, named for what it is, such as `paidAndCancelled`.
   - An `unspecified` cell keeps what it did: when the present code ships a cancelled order, the machine still does. Mark each such step with a comment that names its lead.
   - When the project already manages this state with another library, ask the owner before you add XState.

   - With XState, key each state by the ledger's state id itself and name each context field that the model holds after its variable, and run `ledger conform` as "Check the XState machine against its model" says; it passes before you commit.

   Delete what the move replaced: the flags in memory, the checks that the states make impossible, the helpers that set fields by hand. The characterization test and the project's suite pass. Commit this change alone.
3. **Apply each answer as its own change.** Change the cell to the owner's answer, and the characterization test in that cell only. A "keep" answer leaves the behavior and the replay test as they are. A finding is fixed only when its own loss assertion passes as a normal test, without the expected-failure mark, on the fixing commit: step 4 records it. A question lead with no replay stays a question; its answered question records the decision. An `unspecified` cell becomes the decided step, or a refusal that names the state and the event. A state with no meaning goes when the owner says that stored data cannot hold it: the read function then fails with an error that names the record and the values. When stored data can hold it, the read function maps it to the state that the owner named. For a changed cell, the reference is the owner's answer, not what either version of the code does. Ask before you add a stored value that no answer names, such as a new status.
4. **Bring the ledger in line.** Trace the machine again at the new code: its carriers, writers and cells, with their new lines, and each answered cell as the code now does it. Before you move the ledger's `commit`, run `ledger changed` against the old commit and bring every machine it names in line. Then set the ledger's `commit` to the commit of the change; when you may not commit, leave it, cite the lines of that commit, and report that `changed` names the machine until the change is committed. Move each `at` of a fixed lead to the same code at the new commit; its texts keep the story as found. When a state goes, remove or change its chart labels, the rules and runs that name it, and their configs. Run `ledger scaffold` again, which replaces only the generated part, and bring the hand part in line: each action now points to the one place for steps; after `ledger runs`, run `ledger conform` again. Add one rule for each answer that the old rules cannot see, keep the bounds, and name each bound that had to change. Each finding whose replay test now passes gets the result `fixed` and `fixedIn`, the commit of the change that fixed it; it keeps its steps, missing check, harm, mark and replay. Its run of kind `finding`, which now holds, becomes a run of kind `code` that expects its rule to hold. A run whose `expect` you change keeps its old `checked` until you run `ledger runs`, which writes the new one. Then follow `ledger next` to the finish line of SKILL.md, and report each rule as fixed, still broken, or broken by the change. `ledger all` draws the new pictures.

Done for a machine when every write to its state goes through the one place for steps, the project's suite passes, the characterization test differs from step 1 in the answered cells only, each replay test passes or its lead is kept on the owner's decision, each test still marked as an expected failure fails on its own assertion, `ledger list FILE --open` does not list the machine, and `ledger check FILE --done` lists no item of it.

## Hand off

Tell the owner:

- how many machines the sweep found, how many were implicit, and how many are explicit now;
- each finding: fixed, kept, or open, with its mark;
- the checks that you ran with their results, and the bounds of each model;
- each dependency that you added, such as `xstate`;
- the machines that you left as they are, and why;
- the paths of the report and the page, and that `ledger changed` names the machines to trace again after later edits.

## The target

- **The states are named.** Each state carries only the data that exists in that state.
- **One place holds the steps.** It takes the present state and an event and gives the next state or a refusal. It has no other effect.
- **Effects follow the step.** Code that sends, charges, or writes runs after the step, and runs the effects of the step taken, not of the state reached alone.
- **Every write goes through the one place.** Where the language allows it, make the fields private or the type opaque, so that a new write site does not compile.

## An XState machine for stored state

Most machines in a service live in a database row, not in memory. Use XState's pure functions on a snapshot that the read function builds, and write the result back. XState ignores an event that the present state does not handle, so the one place for steps must test the event first and refuse it:

```ts
import { setup, transition } from "xstate";

type OrderEvent = { type: "PAYMENT_SUCCEEDED" } | { type: "MARK_SHIPPED" } | { type: "CANCEL" };

export const orderMachine = setup({ types: { events: {} as OrderEvent } }).createMachine({
  id: "order",
  initial: "waiting",
  states: {
    waiting: { on: { PAYMENT_SUCCEEDED: { target: "paid" }, CANCEL: { target: "cancelled" } } },
    paid: { on: { MARK_SHIPPED: { target: "shipped" }, CANCEL: { target: "refunded" } } },
    shipped: { type: "final" },
    cancelled: { type: "final" },
    refunded: { type: "final" },
  },
});

// The edge: the stored row in, one step, the next state out.
export function step(row: OrderRow, event: OrderEvent) {
  const snapshot = orderMachine.resolveState({ value: stateOf(row) });
  if (!snapshot.can(event)) throw new Error(`order ${row.id}: cannot ${event.type} in state ${stateOf(row)}`);
  const [next] = transition(orderMachine, snapshot, event);
  return next.value;
}
```

A step that changes nothing needs a named action, such as `ignored`: `can` reports a transition with no target and no action as refused.

Take the version of `xstate` from the project, or add the latest stable 5 release. For a machine that lives in memory, such as a screen or a connection, use an actor (`createActor`) and refuse unhandled events the same way.

## Two writers after the move

The one place for steps decides from the state that it was given. When that state came from an earlier read, the write must fail if the stored state changed in between. The stored form allows a conditional write that compares every value the decision used (`UPDATE ... WHERE status = <the value read> AND total = <the value read>`), a lock held across the read and the write, or a serializable transaction. A version column does the same and is a change to stored data, so the owner approves it first. The model tells you where this matters: a rule that breaks only when a read and a write are two actions needs one of these.

## Check the XState machine against its model

`"$L" conform FILE --machine ID --xstate src/orders/order-machine.ts#orderMachine` walks the real machine with XState's graph utilities and checks each transition it finds with `everystate conform` against the model and config of the machine's run of kind "code", leaving out the rules that this run expects to break: the machine keeps those findings until an answer changes them. It runs the machine's own guards and actions, and writes nothing.

- **Exits.** 0: every transition the walk took is a step of the model. 1: one is not; the first is printed in the view's words, with the steps the model allows there and the model's `bounds`. 2: the check cannot run or cannot vouch for the machine, and the message says why: a usage error, a ledger error, no run of kind "code", a module or variable it cannot find, a part it cannot map, a transition the walk never took, a walk with no transition or past its limit, or an everystate error. A run of kind "code" with no `checked` is reported: run `ledger runs` first, so that the model the check trusts was checked itself.
- **The mapping.** The model's variable `state` holds the machine's state value: a state id for a flat machine, a record for nested or parallel states (`{ payment: "paid", delivery: "packing" }` is `[payment |-> "paid", delivery |-> "packing"]`). So the key of each XState state is the ledger's state id itself, quoted when it has a dash (`"paid-and-cancelled"`), as `scaffold` writes it into the model. The children of one state must all have children of their own or all have none, else the value is a name in one and a record in the other, which a TLA+ variable cannot compare. Each other variable of the model is the context field of the same name; a model variable with no such field is named, unless the model's `notInMachine` lists it (a variable the machine does not hold, such as an earlier run): then it is left free, and a field of that name in the context is refused. Each event's type is its ledger id in capitals with `_` for `-` (`x-accepts` is `X_ACCEPTS`), and each step must be a step of that event's generated action (`Ev_x_accepts`; `XAccepts` in a model without one) and of the actions of `Next` that name it, so a step that the model allows only for another event, or for none, fails, unless that step sits in an action that names the event. Open: a listed variable passes a step when some value of it allows the step, and a model step that changes only listed variables is never checked. When `Next` is not a disjunction of named actions, a step of `Next` with the event's change of `state` passes, and events that share one are refused. An event the ledger lacks is named.
- **The walk.** From the initial state it sends each event that a state handles, with no payload, and walks each state of the machine once: its state value, its whole context and its history. A step that changes a variable of the model is checked; a step that changes none passes without a check, as TLA+ allows. An event the machine raises, and an `always` transition, join the step that caused them, so the model sees only the state where the machine comes to rest. Every transition the machine defines must be taken at least once, else the check names the ones it never took: a guard that reads the event's payload, a flag or the clock is walked only with no payload and as the context stands.
- **The model's bounds.** A bound of the model is where its check stops exploring, not a rule for the machine: write it as a `CONSTRAINT` of the code run's config, and keep each invariant true past it (`refunds \in Nat`, not `0..2`). A step that the model allows only past its bounds is counted and not followed: what the machine does after it is not checked, even back inside the bounds. A limit written as a guard inside an action is a rule: the machine must keep it.
- **Context values** must be JSON: a model variable that is `undefined` (an action that stores a field of the event the walk sent without one), a non-finite number, a `bigint`, a `Set`, a `Map`, a `Date` or a function stops the check, named. A field that the model lacks may be `undefined`.
- **What it refuses**, named: an invoked or spawned actor, a delayed event (`after`, or `raise` and `sendTo` with a delay), a wildcard event, and a code run whose `SPECIFICATION` the model's module does not define as `Init /\ [][Next]_vars`. Cover those parts with the characterization test.
- **Its cost.** About 0.3 s for a machine of ten transitions, and about 10 ms more for each transition that the walk checks on its own (those found at one depth run in parallel). It stops at 5,000 transitions and names the values that kept changing: a value that never repeats (a timestamp, an id, a count the model does not bound) keeps the walk from ending. So does a variable in `notInMachine` that the trace leaves at more than one value, in a machine with a cycle: give it one value in `Init` (one code run per value), or let the machine hold it.
- **XState's graph.** `xstate` ships `xstate/graph` from 5.20.0 on. With an older XState 5, add `@xstate/graph` as a dev dependency with the project's own package manager, so that its lockfile records it, never globally: 3.0.4 for xstate 5.19.4 and later, 2.0.1 for 5.18.2, 2.0.0 for 5.13.0. A TypeScript module loads when its own imports name their files with the extension (Node strips the types); else point `--xstate` at the built JavaScript.
- It shows that the machine takes no step the model forbids, not that it takes every step the model allows.

## Check the code against the model

This check is for an owner who asks for proof that the running code follows the model. One log line in the one place for steps records every step that the code takes, and `"$("$JAVA" --which .)" conform -config MC_code.cfg -trace run.jsonl Machine.tla`, run in the model's folder, checks the recorded run against the model. It checks that one run only, not every run the code can take. The trace format, the options and the exit codes are in the everystate skill, https://github.com/mattzcarey/everystate/blob/v0.4.3/skills/formal-verification/SKILL.md; everystate is off PATH, so the command asks `"$JAVA" --which` for the binary that statechart runs, and that binary's `conform -help` is the authority for its version.

## Notes for languages without XState

- **Languages with sum types** (Rust, Swift, Kotlin, and others): one variant for each state, and a match with no default arm.
- **Python:** an `Enum` with frozen dataclasses and `match`, and a test that walks every pair of state and event, since the language does not check that the match is complete.
- **Go, C, Java before sealed types:** one status value, a constructor for each state that checks its data, and a table from each pair of state and event to a function. A test walks the table and fails on a missing pair.
- **SQL:** a `CHECK` constraint for the fields that must agree with the status is a change to stored data, so the owner approves it first.
