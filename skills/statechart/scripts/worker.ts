import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inspect } from "node:util";
import { checkView } from "./frontends/view.ts";
import { checkLeanView } from "./lean/frontends/view.ts";
import { compileLean } from "./lean/pipeline.ts";
import { extractFacts, extractFactsBatch } from "./lean/run.ts";
import { compile } from "./pipeline.ts";
import { check, messageOf } from "./run.ts";

const [mode, stage, ...rest] = process.argv.slice(2);

try {
  const draft = path.join(stage, "draft");
  let exit: number;

  if (mode === "lean") {
    const [leanFile, tacticsFlag, viewFile, ...theorems] = rest;
    const view = checkLeanView(
      viewFile ? await import(pathToFileURL(path.resolve(viewFile)).href) : {},
      inspect,
    );
    // Several theorems share one elaboration of the file: one folder each, named by its position among the theorems
    // given (0, 1, ...: Lean names that differ only in characters a folder name cannot hold stay apart), and
    // verdicts.json with each exit code.
    const several = theorems.length > 1;
    const allFacts = several
      ? await extractFactsBatch({ file: leanFile, theorems })
      : [await extractFacts({ file: leanFile, theorem: theorems[0] })];
    fs.mkdirSync(draft);
    const exits: Record<string, number> = {};
    for (const [i, facts] of allFacts.entries()) {
      const compiled = compileLean(facts, { view, tactics: tacticsFlag === "1" });
      exits[theorems[i]] = compiled.exit;
      const dir = several ? path.join(draft, String(i)) : draft;
      if (several) fs.mkdirSync(dir);
      for (const [name, content] of compiled.files) {
        const fd = fs.openSync(path.join(dir, name), "wx");
        try {
          fs.writeSync(fd, Buffer.from(content));
          fs.writeSync(fd, "\n");
        } finally {
          fs.closeSync(fd);
        }
      }
    }
    if (several) fs.writeFileSync(path.join(draft, "verdicts.json"), `${JSON.stringify(exits, null, 2)}\n`);
    exit = Object.values(exits).some((e) => e !== 0) ? 1 : 0;
  } else {
    const [specFile, configFile, viewFile] = rest;
    const view = checkView(
      viewFile ? await import(pathToFileURL(path.resolve(viewFile)).href) : {},
      inspect,
    );
    const compiled = compile(await check(specFile, configFile), view);
    exit = compiled.exit;
    fs.mkdirSync(draft);
    for (const [name, parts] of compiled.files) {
      const fd = fs.openSync(path.join(draft, name), "wx");
      try {
        for (const part of parts)
          fs.writeSync(fd, typeof part === "string" ? Buffer.from(part) : part);
        fs.writeSync(fd, "\n");
      } finally {
        fs.closeSync(fd);
      }
    }
  }

  fs.renameSync(draft, path.join(stage, "done"));
  process.exit(exit);
} catch (error) {
  console.error(messageOf(error));
  process.exit(2);
}
