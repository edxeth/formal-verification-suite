# Where state machines hide

Each form below is a sign, not a proof. The test is whether the right answer to some event depends on the value. A lone boolean can be a machine. Five flags that no event depends on are not.

## State that is stored in pieces

- Two or more boolean fields on one record, such as `isPaid`, `isShipped`, `isCancelled`.
- Nullable time fields that mark a step: `paidAt`, `deletedAt`, `lockedUntil`, `startedAt` with `finishedAt`.
- A status string or number that many files compare with literals.
- A status next to a field that must agree with it: `status = "failed"` with `error`, `status = "done"` with `result`.
- Optional fields that exist only in some phases, with `if (x.foo)` as the test for the phase.
- A handle that is empty when idle: a task, a timer, a controller, a connection, a promise.
- Values that tell "not looked up" from "looked up and absent": `undefined` beside `null`, `-1`, an empty string.
- Sets and maps of ids named for a phase: `pending`, `inFlight`, `deleting`.
- Two fields that are always written together, or a getter that folds several fields into one phase.

## State that is kept by the order of calls

- An object that must be set up, used, and closed in that order: `connect` before `send`, `begin` before `commit`.
- Methods that begin with a check such as `if (!this.ready) return`.
- Flags for the end of life: `disposed`, `stopped`, `closing`, and each path that must test them.
- Anything with `init`, `start`, `stop`, `dispose`, `reset`.
- Operations that come in pairs, with the two sides on different paths: acquire and release, subscribe and unsubscribe, increment and decrement.

## State that several actors share

- A database row that a request handler, a background job, and a webhook all update.
- Locks, leases, claims, and heartbeats: `lockedBy`, `claimedAt`, `leaseExpires`.
- Queues and outboxes: `pending`, `processing`, `done`, `dead`.
- Retries, timeouts, idempotency keys, and counters that gate behavior: `attempts`, `version`.
- A generation, epoch, or request id that is compared after an await, and the places that should compare it and do not.
- A phase that one module stores and another module rebuilds from events or timestamps. The two can disagree.
- A value the client holds between two requests and sends back, or fails to send back: a fingerprint, a digest, a version, an ETag. The server's state moves between the two requests.
- A record in an outside store paired with a database row: a file in object storage, a message in a queue, a charge at a payment provider. A write to one and a failure before the other leaves them apart.
- A stored flag read against configuration that a deploy changes. Old rows meet new code.

## State in a user interface

- `isLoading`, `isError`, `data`, and `isOpen` kept as separate values.
- A flow with steps, where a link or the back button can reach a step.
- Optimistic updates with a rollback.
- Status literals compared in labels, colors, and badges, apart from the code that owns the status.

## Machines that are explicit, or partly

- An enum or a union for the status, with a `switch` on it.
- A reducer, a state machine library, or a workflow engine.
- A transition table, or one `canTransition(from, to)` function.

Find every write to the state of these too. A machine is partly explicit when some writes go around the switch, the reducer, or the table: a raw `UPDATE ... SET status =`, a helper that sets fields by hand, a migration, an admin tool.

## How to search

- Start with the schema, the migrations, and the type definitions. They list the fields.
- For each field, find every write: assignments, update calls, raw SQL, serializers that build the record.
- Search for the literals of a status, to find the comparisons that form the real steps.
- Read each entry point that can run at the same time as another: routes, job handlers, webhook handlers, timers, listeners.
- Read each error handler that follows a write to the state. When one only logs, trace which writes survive, and what a retry does.
- Read the tests for states that they build by hand. A state that no code path produces is one that someone thought could exist.
