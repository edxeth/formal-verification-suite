# Make a machine explicit

Follow the steps for one machine at a time, in rank order. The sections after the steps describe the target.

## Steps

1. **Pin the present behavior.** Write a characterization test that builds each state of the machine's table, applies each event through the entry points that exist today, and records the result: the next stored form, or the error, and each effect a user or another system can see (a mail sent, a charge, a message, a call out). The machine is finite, so run every pair.
2. **Move without changing behavior.** Give the machine its explicit form: in JavaScript or TypeScript an XState 5 machine, in another language one state type and one step function. Add the two edge functions that read the stored form into a state and write it back. Then send each write site through them, one site at a time, and run the characterization test after each.
   - Stored data, public interfaces, and wire formats keep their form.
   - Each state with no meaning becomes a state of its own that behaves as the present code does, named for what it is, such as `paidAndCancelled`.
   - An `unspecified` cell keeps what it did: when the present code ships a cancelled order, the machine still does. Mark each such step with a comment that names its lead.
   - When the project already manages this state with another library, ask the owner before you add XState.

   Delete what the move replaced: the flags in memory, the checks that the states make impossible, the helpers that set fields by hand. The characterization test and the project's suite pass. Commit this change alone.
3. **Apply each answer as its own change.** Change the cell to the owner's answer, and the characterization test in that cell only. A "keep" answer leaves the behavior and the replay test as they are. A finding is fixed only when its own loss assertion passes as a normal test, without the expected-failure mark, on the fixing commit: step 4 records it. A question lead with no replay stays a question; its answered question records the decision. An `unspecified` cell becomes the decided step, or a refusal that names the state and the event. A state with no meaning goes when the owner says that stored data cannot hold it: the read function then fails with an error that names the record and the values. When stored data can hold it, the read function maps it to the state that the owner named. For a changed cell, the reference is the owner's answer, not what either version of the code does. Ask before you add a stored value that no answer names, such as a new status.
4. **Bring the ledger in line.** Trace the machine again at the new code: its carriers, writers and cells, with their new lines, and each answered cell as the code now does it. Before you move the ledger's `commit`, run `ledger changed` against the old commit and bring every machine it names in line. Then set the ledger's `commit` to the commit of the change. Move each `at` of a fixed lead to the same code at the new commit; its texts keep the story as found. When a state goes, remove or change its chart labels, the rules and runs that name it, and their configs. Run `ledger scaffold` again, which replaces only the generated part, and bring the hand part in line: each action now points to the one place for steps. Add one rule for each answer that the old rules cannot see, keep the bounds, and name each bound that had to change. Each finding whose replay test now passes gets the result `fixed` and `fixedIn`, the commit of the change that fixed it; it keeps its steps, missing check, harm, mark and replay. Its run of kind `finding`, which now holds, becomes a run of kind `code` that expects its rule to hold. A run whose `expect` you change keeps its old `checked` until you run `ledger runs`, which writes the new one. Then follow `ledger next` to the finish line of SKILL.md, and report each rule as fixed, still broken, or broken by the change. `ledger all` draws the new pictures.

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

## Check the code against the model

This check is for an owner who asks for proof that the running code follows the model. One log line in the one place for steps records every step that the code takes, and `npx --yes everystate@0.4.3 conform -config MC_code.cfg -trace run.jsonl Machine.tla` checks the recorded run against the model. It checks that one run only, not every run the code can take. The trace format, the options, and the exit codes are in the everystate skill: https://github.com/mattzcarey/everystate/blob/v0.4.3/skills/formal-verification/SKILL.md

## Notes for languages without XState

- **Languages with sum types** (Rust, Swift, Kotlin, and others): one variant for each state, and a match with no default arm.
- **Python:** an `Enum` with frozen dataclasses and `match`, and a test that walks every pair of state and event, since the language does not check that the match is complete.
- **Go, C, Java before sealed types:** one status value, a constructor for each state that checks its data, and a table from each pair of state and event to a function. A test walks the table and fails on a missing pair.
- **SQL:** a `CHECK` constraint for the fields that must agree with the status is a change to stored data, so the owner approves it first.
