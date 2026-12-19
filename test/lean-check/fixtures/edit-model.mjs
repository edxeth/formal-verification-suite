// Temporarily change the model between the generator and the first real-code call.
import { readFileSync, writeFileSync, renameSync } from "node:fs";

const model = "lean-check/lean/Checks/Discount/Model.lean";
const saved = model + ".saved";
if (process.argv[2] === "edit") {
  const original = readFileSync(model, "utf8");
  const changed = original.replace("then capCents else raw", "then 0 else raw");
  if (original === changed) throw new Error("model edit did not match");
  writeFileSync(saved, original);
  writeFileSync(model, changed);
} else {
  renameSync(saved, model);
}
