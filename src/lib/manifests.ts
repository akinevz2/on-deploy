// src/lib/manifests.ts — MANIFEST EDITS THAT NEVER CLOBBER (2026-12-13).
// The *.depends files are the operator's handcrafted configuration:
// comments, blank lines, indentation and the ORDER of entries all carry
// meaning (wm.depends is positional; a comment may document the line
// under it). configure used to rebuild a manifest from its parsed model
// — which dropped every comment below the first entry, dropped blank
// lines, and re-sorted the stow list. Every rewrite now goes through
// replaceContentLines: non-content lines stay byte-for-byte in place,
// content lines are replaced in place, surplus ones are deleted and new
// ones are appended after the last content line.

/**
 * Replace the CONTENT lines of a manifest text with `next`, in order.
 * `isContent` classifies a line; everything else is kept where it is.
 * The trailing-newline state of the original is preserved.
 */
export function replaceContentLines(
    text: string,
    isContent: (line: string) => boolean,
    next: string[],
): string {
    if (text === "") return next.join("\n");
    const lines = text.split("\n");
    const idx: number[] = [];
    lines.forEach((l, i) => {
        if (isContent(l)) idx.push(i);
    });
    if (idx.length === 0) {
        // no content yet: the entries land at the end (before the
        // empty element a trailing newline leaves)
        const at = lines.length && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
        lines.splice(at, 0, ...next);
        return lines.join("\n");
    }
    const keep = Math.min(idx.length, next.length);
    for (let i = 0; i < keep; i++) lines[idx[i]] = next[i];
    if (next.length > idx.length) {
        lines.splice(idx[idx.length - 1] + 1, 0, ...next.slice(idx.length));
    } else if (idx.length > next.length) {
        for (let i = idx.length - 1; i >= next.length; i--) lines.splice(idx[i], 1);
    }
    return lines.join("\n");
}

/** a non-blank, non-comment line */
export const isContentLine = (l: string): boolean => {
    const t = l.trim();
    return t !== "" && !t.startsWith("#");
};

// ── binary → package overrides (system.depends comment syntax) ─────────
//
//	#<binary>[@<target>] @<package>
//
// A COMMENT to every reader that does not know it (older on-deploy,
// the dots Makefile walkers, configure's own parsers) — backwards
// compatible by construction. `<target>` narrows the override to one
// deploy target (package names differ between distributions); a line
// without one is the default for every target.

export interface PkgOverride {
    binary: string;
    target: string; // "" = every target
    pkg: string;
}

const OVERRIDE_RE = /^#([^\s#@]+)(?:@([^\s#@]+))?\s+@([^\s@]\S*)$/;

/** the override carried by a line, or null when the line is none */
export function parseOverride(line: string): PkgOverride | null {
    const m = OVERRIDE_RE.exec(line);
    if (!m) return null;
    return { binary: m[1], target: m[2] ?? "", pkg: m[3] };
}

export interface Overrides {
    /** binary → package for `target` (a target-specific line wins) */
    map: Map<string, string>;
    /** comment lines that LOOK like an override but do not parse */
    malformed: string[];
}

/** read the overrides of a manifest text for one deploy target */
export function readOverrides(text: string, target: string): Overrides {
    const map = new Map<string, string>();
    const malformed: string[] = [];
    for (const raw of text.split("\n")) {
        const line = raw.trim();
        // only the SIGIL shape counts (#<word> [@<target>] @…): a prose
        // comment that merely contains " @" is left alone
        if (!/^#[^\s#@]+(@[^\s#@]+)?\s+@/.test(line)) continue;
        const o = parseOverride(line);
        if (!o) {
            malformed.push(raw);
            continue;
        }
        if (o.target === "" || o.target === target) map.set(o.binary, o.pkg);
    }
    return { map, malformed };
}
