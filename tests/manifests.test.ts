// tests/manifests.test.ts — the clobber-proof manifest edits + the
// system.depends binary→package override comments (pure; no fs).

import { describe, expect, test } from "bun:test";
import { isContentLine, parseOverride, readOverrides, replaceContentLines } from "../src/lib/manifests";

describe("replaceContentLines", () => {
    const isContent = isContentLine;

    test("keeps comments and blank lines below the entries, in place", () => {
        const text = "a\n# why b\nb\n\n# tail\nc\n";
        const out = replaceContentLines(text, isContent, ["a", "x", "c"]);
        expect(out).toBe("a\n# why b\nx\n\n# tail\nc\n");
    });

    test("deleting an entry deletes only its line", () => {
        expect(replaceContentLines("a\nb\nc\n", isContent, ["a", "c"])).toBe("a\nc\n");
    });

    test("appends new entries after the last content line, before trailing comments", () => {
        const out = replaceContentLines("# head\na\n# foot\n", isContent, ["a", "b"]);
        expect(out).toBe("# head\na\nb\n# foot\n");
    });

    test("a comment-only manifest gains its first entry at the end", () => {
        expect(replaceContentLines("# only\n", isContent, ["a"])).toBe("# only\na\n");
        expect(replaceContentLines("", isContent, ["a"])).toBe("a");
    });

    test("preserves a missing trailing newline", () => {
        expect(replaceContentLines("a\nb", isContent, ["a", "b", "c"])).toBe("a\nb\nc");
    });

    test("an unchanged list rewrites the file byte-for-byte", () => {
        const text = "# c\na\n\nb\n# foot\n";
        expect(replaceContentLines(text, isContent, ["a", "b"])).toBe(text);
    });
});

describe("overrides", () => {
    test("parses the plain and the target-qualified form", () => {
        expect(parseOverride("#notify-send @libnotify-bin"))
            .toEqual({ binary: "notify-send", target: "", pkg: "libnotify-bin" });
        expect(parseOverride("#notify-send@manjaro @libnotify"))
            .toEqual({ binary: "notify-send", target: "manjaro", pkg: "libnotify" });
    });

    test("ordinary comments are not overrides", () => {
        expect(parseOverride("# system.required — the SUBMODULE manifest")).toBeNull();
        expect(parseOverride("#herbctl herbctl/.local/share/herbctl")).toBeNull();
    });

    test("a target-specific line wins; other targets never see it", () => {
        const text = "#notify-send @libnotify-bin\n#notify-send@manjaro @libnotify\n";
        expect(readOverrides(text, "ubuntu").map.get("notify-send")).toBe("libnotify-bin");
        expect(readOverrides(text, "manjaro").map.get("notify-send")).toBe("libnotify");
    });

    test("a comment that looks like an override but is not is reported, not applied", () => {
        const o = readOverrides("#notify-send @@\n#notify-send libnotify-bin\n", "ubuntu");
        expect(o.map.size).toBe(0);
        expect(o.malformed).toEqual(["#notify-send @@"]);
        expect(parseOverride("# notify-send @libnotify-bin")).toBeNull();
    });
});

// the services half lives in services.ts; parsed here with the other
// pure manifest helpers
import { orphanUnits } from "../src/lib/services";

describe("orphanUnits", () => {
    const listing = [
        "herbst.service       loaded active   running herbst",
        "novnc.service        not-found active running websockify",
        "xrdp.service         not-found failed  failed  xrdp",
        "dunst.service        loaded active   running dunst",
        "UNIT                 LOAD     ACTIVE SUB    DESCRIPTION",
    ];

    test("only the units whose file is gone are orphans", () => {
        expect(orphanUnits(listing, new Set())).toEqual(["novnc.service", "xrdp.service"]);
    });

    test("a session unit is never an orphan, whatever its load state", () => {
        expect(orphanUnits(listing, new Set(["xrdp.service"]))).toEqual(["novnc.service"]);
    });

    test("an empty listing retires nothing", () => {
        expect(orphanUnits([""], new Set())).toEqual([]);
    });
});
