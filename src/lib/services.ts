// src/lib/services.ts — the services.depends runner, shared by the
// `services` verb and the `deploy` menu. All actions run --no-block (a
// headless herbst polls 30s for X per attempt and would idle the
// caller). Stop does NOT use `systemctl --user disable`: a stow-linked
// unit file would be deleted (disable undoes `systemctl link`); the
// .wants symlinks are dropped by hand, and pending start/restart jobs
// are cancelled first so stop never waits on a stuck start job.

import { spawnSync } from "node:child_process";
import { say } from "../lib/lines";
import { join } from "node:path";
import { manifestPath } from "./dots";

export function serviceOrderFile(): string {
    return manifestPath("services");
}

export type ServicesAction = "check" | "start" | "stop" | "restart" | "status";

export const SERVICES_ACTIONS: ServicesAction[] = [
    "check", "start", "stop", "restart", "status",
];

function shOut(cmd: string): { code: number; out: string } {
    const p = spawnSync("sh", ["-c", cmd], { encoding: "utf8" });
    return { code: p.status ?? 1, out: (p.stdout ?? "").trim() };
}

function run(cmd: string): number {
    const p = spawnSync("sh", ["-c", cmd], { stdio: "inherit" });
    return p.status ?? 1;
}

/** the services.depends manifest (base names, whitespace-split per line) */
export function readServiceOrder(): string[] {
    return shOut(`grep -vi '^#' ${JSON.stringify(serviceOrderFile())} 2>/dev/null`)
        .out.split(/\s+/)
        .filter(Boolean);
}

/** append `.service` where missing */
export function unitify(names: string[]): string[] {
    return names.map((u) => (u.endsWith(".service") ? u : `${u}.service`));
}

/** the user units whose file is gone from every unit path: a package
 * was unstowed from under them. Loaded in memory, they keep running
 * (Restart=on-failure keeps retrying) long after the deploy retired
 * the package — parsed from `list-units --type=service --all --plain
 * --no-legend`. A unit services.depends still lists is never one. */
export function orphanUnits(listUnits: string[], listed: Set<string>): string[] {
    return listUnits.flatMap((line) => {
        const f = line.trim().split(/\s+/);
        return f.length >= 3 && f[1] === "not-found" && !listed.has(f[0]) ? [f[0]] : [];
    });
}

/** stop an orphaned unit and drop its .wants links. NEVER `systemctl
 * disable`: on a stow-linked unit file it deletes the file. Returns the
 * number of units that could not be stopped. */
export function retireUnits(units: string[]): number {
    let failed = 0;
    for (const unit of units) {
        const jobs = shOut(
            `systemctl --user list-jobs --no-legend 2>/dev/null | ` +
            `grep -F " ${unit}" | cut -d" " -f1`,
        ).out;
        for (const job of jobs.split("\n").filter(Boolean)) {
            shOut(`systemctl --user cancel ${job} 2>/dev/null`);
        }
        shOut(
            `for d in "$HOME"/.config/systemd/user/*.wants; do ` +
            `[ -e "$d/${unit}" ] && rm -f "$d/${unit}"; done; exit 0`,
        );
        failed += Math.min(shOut(`systemctl --user stop --no-block ${unit} 2>/dev/null`).code, 1);
        // the status of a unit with no file is stale by definition
        shOut(`systemctl --user reset-failed ${unit} 2>/dev/null`);
    }
    shOut("systemctl --user daemon-reload 2>/dev/null");
    return failed;
}

/** run a services action over EXPLICIT unit names (no confirmation —
 * the caller owns it). Returns the failure count.
 * [FLUSH-CLASS: buffered] shape kept (rule: the runner is shared with
 * the `deploy` menu); the print sites below assert their classes. */
export function runServicesAction(action: ServicesAction, units: string[]): number {
    let failed = 0;
    if (action === "check") {
        failed += run("systemctl --user daemon-reload");
        // units orphaned by an unstow are retired first: a deploy that
        // starts what it configures must also stop what it dropped
        const orphans = orphanUnits(
            shOut("systemctl --user list-units --type=service --all --plain --no-legend 2>/dev/null")
                .out.split("\n"),
            new Set(unitify(readServiceOrder())),
        );
        if (orphans.length > 0) {
            // [FLUSH-CLASS: exec] among the inherit-stdio children below
            console.log(`services: retiring unconfigured units: ${orphans.join(" ")}`);
            failed += retireUnits(orphans);
        }
        for (const unit of units) {
            const code = run(`systemctl --user enable --now --no-block ${unit}`);
            // [FLUSH-CLASS: exec] UNBUFFERABLE: run() spawns inherit
            // stdio — the failure line must land between children
            if (code !== 0) say(`services: failed to enable ${unit}`);
            failed += Math.min(code, 1);
        }
        // [FLUSH-CLASS: exec] rides among the inherit-stdio systemctl
        // children of this walk
        console.log(`services: enabled: ${units.join(" ")}`);
    } else if (action === "start") {
        failed += run("systemctl --user daemon-reload");
        for (const unit of units) {
            run(`systemctl --user reset-failed ${unit} 2>/dev/null`);
            failed += Math.min(run(`systemctl --user start --no-block ${unit}`), 1);
        }
    } else if (action === "stop") {
        for (const unit of units) {
            shOut(
                `for d in "$HOME"/.config/systemd/user/*.wants; do ` +
                `[ -e "$d/${unit}" ] && rm -f "$d/${unit}"; done; exit 0`,
            );
            const jobs = shOut(
                `systemctl --user list-jobs --no-legend 2>/dev/null | ` +
                `grep -F " ${unit}" | grep -E " (start|restart) " | cut -d" " -f1`,
            ).out;
            for (const job of jobs.split("\n").filter(Boolean)) {
                run(`systemctl --user cancel ${job} 2>/dev/null`);
            }
            failed += Math.min(run(`systemctl --user stop --no-block ${unit} 2>/dev/null`), 1);
        }
    } else if (action === "restart") {
        failed += run("systemctl --user daemon-reload");
        for (const unit of units) {
            failed += Math.min(run(`systemctl --user restart --no-block ${unit} 2>/dev/null`), 1);
        }
    } else {
        // status: WAIT for the jobs to settle, then report
        Bun.spawnSync(["sleep", "1"]);
    }

    // [FLUSH-CLASS: exec] the status report sits inside the spawn walk
    // (piped shOut probes + the sleep) and the caller shares this
    // runner — kept printing, in order, exactly as before
    console.log(`services: ${action} submitted; current state:`);
    for (const unit of units) {
        const st = shOut(`systemctl --user is-active ${unit} 2>/dev/null`).out || "unknown";
        console.log(`  ${unit.padEnd(28)} ${st}`);
    }
    return failed;
}
