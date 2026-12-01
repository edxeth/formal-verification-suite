// The kinds and parities of references/state-bugs.md, lower case, as its bold names.
// A test fails when this list and that file differ.
export const KINDS: readonly string[] = [
  "a combination with no meaning",
  "a step that nothing checks",
  "a case that nothing handles",
  "a stuck state",
  "events in another order",
  "check, then act",
  "a copy that drifts",
  "life in the wrong order",
  "stored state",
  "retries and timers",
  "a hidden mode",
  "an error path",
  "exits",
  "siblings",
  "pairs",
  "suspensions",
  "overlaps",
  "cases",
];
