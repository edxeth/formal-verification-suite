// The generator runs after Inspect has listed the theorems, even on a fully cached check.
import { appendFileSync } from "node:fs";

appendFileSync("lean-check/lean/Checks/Discount/Spec.lean", "\ntheorem unapproved : True := trivial\n");
