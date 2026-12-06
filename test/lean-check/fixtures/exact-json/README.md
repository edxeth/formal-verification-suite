# exact-json

Reproductions from the F15 review (2026-12-06) of lean-check's JSON comparison, read by `test/lean-check/unit.test.ts`
("compareOutputs (JSON lines)").

- `real.mjs` with `source.mjs`: a real runner of a JavaScript `number` result past 2^53. `stringify` prints
  `JSON.stringify` of it, which writes the shortest decimal that rounds to the double, not the integer the double holds;
  `exact` prints `BigInt(result)`, the integer the double holds. compare reads only the printed text: it cannot see what
  `stringify` lost (review F1).
- `cases.mjs`: valid output lines that once broke the comparison: decimal runs that made suffix scans quadratic (F2),
  nesting deeper than a recursive parser's stack (F3), and lone UTF-16 surrogates in strings and keys (F4).
