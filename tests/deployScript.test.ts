// tests/deployScript.test.ts — the deploy-script path + existence probe
// (no deploy script is executed; only the path shape and a target that
// cannot exist are exercised).

import { describe, expect, test } from "bun:test";
import { scriptExists, scriptPath } from "../src/lib/deployScript";

describe("deployScript", () => {
    test("the script path is <install dir>/<target>.deploy", () => {
        expect(scriptPath("demo")).toMatch(/\.local\/bin\/install\/demo\.deploy$/);
    });

    test("a target with no deploy script does not exist", () => {
        // Bun.file().size is 0 for a missing file — a size test would
        // answer true here (the regression this pins)
        expect(scriptExists("__no-such-deploy-target__")).toBe(false);
    });
});
