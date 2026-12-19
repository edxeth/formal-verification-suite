// The working spec moves after inspection. Its bytes stay the same but its real path has a different pin.
import { symlinkSync, unlinkSync } from "node:fs";
const spec = "lean-check/lean/Checks/Discount/Spec.lean";
unlinkSync(spec);
symlinkSync(process.env.OTHER_SPEC, spec);
