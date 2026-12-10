import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { SetupError, buildHookCommand, parseEnvPairs, runCli, setupAntigravity, shellQuote } from "./setup.js";
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "setup-"));
    const dist = join(root, "lib", "dist");
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, "hook.js"), "");
    writeFileSync(join(dist, "mcp.js"), "");
    const home = join(root, "home");
    mkdirSync(join(home, ".gemini", "config"), { recursive: true });
    const cfg = join(home, ".gemini", "config");
    return { root, dist, home, cfg, node: "/opt/node v22/bin/node" };
}
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
describe("setupAntigravity", () => {
    it("creates both files with absolute paths", () => {
        const f = fixture();
        const r = setupAntigravity({ nodePath: f.node, distDir: f.dist, home: f.home, platform: "linux" });
        assert.deepEqual(r.changes.map((c) => c.action), ["created", "created"]);
        const hook = read(join(f.cfg, "hooks.json"))["opencode-memory"].SessionStart[0];
        assert.equal(hook.command, `'/opt/node v22/bin/node' ${join(f.dist, "hook.js")}`);
        assert.equal(hook.timeout, 10);
        const srv = read(join(f.cfg, "mcp_config.json")).mcpServers["opencode-memory"];
        assert.deepEqual(srv, { command: f.node, args: [join(f.dist, "mcp.js")] });
    });
    it("preserves other entries, backs up, and is idempotent", () => {
        const f = fixture();
        writeFileSync(join(f.cfg, "hooks.json"), JSON.stringify({ other: { Stop: [] } }));
        writeFileSync(join(f.cfg, "mcp_config.json"), JSON.stringify({ mcpServers: { pg: { command: "x" } }, extra: 1 }));
        const r1 = setupAntigravity({ nodePath: f.node, distDir: f.dist, home: f.home, platform: "darwin" });
        assert.deepEqual(r1.changes.map((c) => c.action), ["updated", "updated"]);
        assert.ok(r1.changes.every((c) => c.backup));
        assert.deepEqual(read(join(f.cfg, "hooks.json")).other, { Stop: [] });
        const mcp = read(join(f.cfg, "mcp_config.json"));
        assert.equal(mcp.extra, 1);
        assert.deepEqual(mcp.mcpServers.pg, { command: "x" });
        const r2 = setupAntigravity({ nodePath: f.node, distDir: f.dist, home: f.home, platform: "darwin" });
        assert.deepEqual(r2.changes.map((c) => c.action), ["unchanged", "unchanged"]);
        assert.equal(readdirSync(f.cfg).filter((n) => n.includes(".bak")).length, 2);
    });
    it("repairs a stale node path", () => {
        const f = fixture();
        setupAntigravity({ nodePath: "/old/node", distDir: f.dist, home: f.home, platform: "linux" });
        const r = setupAntigravity({ nodePath: "/new/node", distDir: f.dist, home: f.home, platform: "linux" });
        assert.deepEqual(r.changes.map((c) => c.action), ["updated", "updated"]);
        assert.equal(read(join(f.cfg, "mcp_config.json")).mcpServers["opencode-memory"].command, "/new/node");
    });
    it("dry run writes nothing", () => {
        const f = fixture();
        const r = setupAntigravity({ nodePath: f.node, distDir: f.dist, home: f.home, dryRun: true, platform: "linux" });
        assert.equal(r.changes[0].action, "created");
        assert.deepEqual(readdirSync(f.cfg), []);
    });
    it("refuses invalid JSON without touching either file", () => {
        const f = fixture();
        writeFileSync(join(f.cfg, "hooks.json"), "{ not json");
        writeFileSync(join(f.cfg, "mcp_config.json"), "{}");
        assert.throws(() => setupAntigravity({ nodePath: f.node, distDir: f.dist, home: f.home, platform: "linux" }), SetupError);
        assert.equal(readFileSync(join(f.cfg, "hooks.json"), "utf8"), "{ not json");
        assert.equal(readFileSync(join(f.cfg, "mcp_config.json"), "utf8"), "{}");
    });
    it("refuses npx cache, missing files and Windows", () => {
        const f = fixture();
        const npx = join(f.root, "_npx", "abc", "dist");
        mkdirSync(npx, { recursive: true });
        assert.throws(() => setupAntigravity({ nodePath: f.node, distDir: npx, home: f.home, platform: "linux" }), /npx/);
        assert.throws(() => setupAntigravity({ nodePath: f.node, distDir: f.root, home: f.home, platform: "linux" }), /not found/);
        assert.throws(() => setupAntigravity({ nodePath: f.node, distDir: f.dist, home: f.home, platform: "win32" }), /Windows/);
    });
    it("bakes env into both entries", () => {
        const f = fixture();
        setupAntigravity({ nodePath: "/n", distDir: f.dist, home: f.home, env: { OPENCODE_MEMORY_GLOBAL_PATH: "/a b" }, platform: "linux" });
        assert.match(read(join(f.cfg, "hooks.json"))["opencode-memory"].SessionStart[0].command, /^OPENCODE_MEMORY_GLOBAL_PATH='\/a b' \/n /);
        assert.deepEqual(read(join(f.cfg, "mcp_config.json")).mcpServers["opencode-memory"].env, { OPENCODE_MEMORY_GLOBAL_PATH: "/a b" });
    });
});
describe("helpers", () => {
    it("quotes only when needed", () => {
        assert.equal(shellQuote("/a/b-c.js"), "/a/b-c.js");
        assert.equal(shellQuote("it's"), `'it'\\''s'`);
        assert.equal(buildHookCommand("/n", "/h.js"), "/n /h.js");
    });
    it("parses env pairs", () => {
        assert.deepEqual(parseEnvPairs(["A=1", "B=x=y"]), { A: "1", B: "x=y" });
        assert.throws(() => parseEnvPairs(["bad"]), SetupError);
    });
});
describe("runCli", () => {
    it("rejects unknown target and reports success", () => {
        const f = fixture();
        const lines = [];
        assert.equal(runCli(["nope"], (l) => lines.push(l)), 2);
        assert.equal(runCli(["antigravity", "--dry-run"], (l) => lines.push(l), { distDir: f.dist, home: f.home }), 0);
        assert.equal(runCli(["antigravity", "--env"], (l) => lines.push(l)), 2);
    });
    it("resolves a symlinked dist directory path as given", () => {
        const f = fixture();
        const link = join(f.root, "link");
        symlinkSync(f.dist, link);
        const r = setupAntigravity({ nodePath: f.node, distDir: link, home: f.home, dryRun: true, platform: "linux" });
        assert.equal(r.changes.length, 2);
    });
});
//# sourceMappingURL=setup.test.js.map