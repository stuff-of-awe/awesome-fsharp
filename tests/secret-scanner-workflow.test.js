// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

test("a multiline secret expression fails the scanner input check", async () => {
  const root = mkdtempSync(join(import.meta.dir, ".fixture-"));
  try {
    const scriptDir = join(root, "tests");
    const workflowDir = join(root, ".github", "workflows");
    mkdirSync(scriptDir);
    mkdirSync(workflowDir, { recursive: true });
    const script = join(scriptDir, "secret-scanner-workflow.js");
    cpSync(join(import.meta.dir, "secret-scanner-workflow.js"), script);
    const caller = await Bun.file(join(import.meta.dir, "../.github/workflows/secret-scanner.yml")).text();
    const fixture = caller.replace("  scan:\n", "  scan:\n    with:\n      token: |-\n        ${{ secrets\n        .EXAMPLE }}\n");
    writeFileSync(join(workflowDir, "secret-scanner.yml"), fixture);
    const result = Bun.spawnSync([process.execPath, script]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain("FAIL  scanner inputs do not forward secret expressions");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
