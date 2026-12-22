// Diagnostics: real gsc-tool compilation (same compiler the TeknoGSC loader links) plus
// instant TeknoGSC-specific lint rules.
//
// Include resolution mirrors tools/compile_all.sh: a TEMP workdir is assembled from
// (1) the game's custom_scripts/stock (pre-compiled includes, laid out by engine path)
// and (2) every .gsc/.csc/.gsh in the workspace (preserving relative paths). The file is
// then compiled inside that workdir, so #includes resolve like they do for the loader.
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const builtins = require("./builtins");
const workspaceIndex = require("./workspaceIndex");

const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
const DEFAULT_GAME = "C:/Games/Call of Duty - Modern Warfare 3";

function findGscTool() {
    const cfg = vscode.workspace.getConfiguration("teknoGsc").get("gscToolPath");
    if (cfg && fs.existsSync(cfg)) return cfg;
    // bundled with the extension (bin/gsc-tool.exe) - default
    const bundled = path.join(__dirname, "..", "bin", "gsc-tool.exe");
    if (fs.existsSync(bundled)) return bundled;
    const roots = vscode.workspace.workspaceFolders || [];
    const candidates = [];
    for (const root of roots) {
        const p = root.uri.fsPath;
        candidates.push(path.join(p, "tools", "gsc-tool.exe"));
        candidates.push(path.join(p, "..", "TeknoGSC-ref", "tools", "gsc-tool.exe"));
        candidates.push(path.join(p, "..", "TeknoGSC", "tools", "gsc-tool.exe"));
    }
    for (const c of candidates) if (fs.existsSync(c)) return c;
    return null;
}

function stockDir() {
    const gameDir = vscode.workspace.getConfiguration("teknoGsc").get("gameDir");
    const candidates = [];
    if (gameDir) candidates.push(path.join(gameDir, "custom_scripts", "stock"));
    candidates.push(path.join(DEFAULT_GAME, "custom_scripts", "stock"));
    for (const c of candidates) if (fs.existsSync(c)) return c;
    return null;
}

// workspace root for a document: the folder that looks like custom_scripts (maps/ inside)
function workspaceRootFor(doc) {
    const root = vscode.workspace.getWorkspaceFolder(doc.uri);
    if (!root) return path.dirname(doc.uri.fsPath);
    const p = root.uri.fsPath;
    if (fs.existsSync(path.join(p, "maps"))) return p;
    if (fs.existsSync(path.join(p, "custom_scripts", "maps"))) return path.join(p, "custom_scripts");
    return p;
}

let tempCounter = 0;
// Build the temp workdir; returns { tmp, rel, wsMap: { relPathInTmp -> absWorkspacePath } } or null.
function buildTempWorkdir(doc) {
    const root = workspaceRootFor(doc);
    const abs = doc.uri.fsPath;
    const rel = path.relative(root, abs).replace(/\\/g, "/");
    const tmp = path.join(os.tmpdir(), "gsc-vscode-" + process.pid + "-" + (tempCounter++));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    fs.mkdirSync(tmp, { recursive: true });
    const stock = stockDir();
    if (stock) { try { fs.cpSync(stock, tmp, { recursive: true }); } catch (e) {} }
    const wsMap = {};
    // copy every workspace script preserving relative paths (the loader's include world)
    const walk = (dir, base) => {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
        for (const ent of entries) {
            const full = path.join(dir, ent.name);
            const relEntry = base ? base + "/" + ent.name : ent.name;
            if (ent.isDirectory()) {
                if (ent.name === ".git" || ent.name === "node_modules") continue;
                walk(full, relEntry);
            } else if (/\.(gsc|csc|gsh)$/i.test(ent.name)) {
                const dst = path.join(tmp, relEntry);
                fs.mkdirSync(path.dirname(dst), { recursive: true });
                try { fs.copyFileSync(full, dst); wsMap[relEntry] = full; } catch (e) {}
            }
        }
    };
    walk(root, "");
    if (!wsMap[rel]) { wsMap[rel] = abs; fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.copyFileSync(abs, path.join(tmp, rel)); }
    return { tmp, rel, wsMap };
}

// Run the real compiler inside the temp workdir. Returns { errors: [{file,line,col,message,stage}], output, tmp, wsMap }
function runCompiler(doc) {
    return new Promise((resolve, reject) => {
        const tool = findGscTool();
        if (!tool) {
            vscode.window.showWarningMessage(
                "TeknoGSC: gsc-tool.exe not found. Set teknoGsc.gscToolPath or clone TeknoGSC next to this workspace (../TeknoGSC).");
            resolve(null);
            return;
        }
        let env; let target; let tmp; let wsMap;
        try {
            const built = buildTempWorkdir(doc);
            tmp = built.tmp; wsMap = built.wsMap; target = built.rel;
        } catch (e) { reject(e); return; }
        const proc = spawn(tool, ["-m", "comp", "-g", "iw5", "-s", "pc", "-w", tmp, target], { cwd: tmp, windowsHide: true });
        let out = "";
        const collect = (d) => { out += d.toString(); };
        proc.stdout.on("data", collect);
        proc.stderr.on("data", collect);
        const killer = setTimeout(() => { try { proc.kill(); } catch (e) {} }, 30000);
        proc.on("close", () => {
            clearTimeout(killer);
            const errors = [];
            // [ERROR]:compiler:maps/mp/test.gsc:5:18: unexpected token ';' at maps/mp/test.gsc
            const re = /\[ERROR\]:\s*([a-z]+):?([^:]*):(\d+):(\d+):\s*([^\r\n]+)/g;
            let m;
            while ((m = re.exec(out)) !== null) {
                errors.push({ stage: m[1], file: (m[2] || "").trim().replace(/\\/g, "/"), line: parseInt(m[3], 10), col: parseInt(m[4], 10), message: m[5].trim() });
            }
            if (errors.length === 0 && /error/i.test(out)) {
                // generic [ERROR] lines without line:col (parse stage, include resolution, ...)
                const generic = /^\s*\[ERROR\]:\s*([^\r\n]+)$/gm;
                let g;
                while ((g = generic.exec(out)) !== null) {
                    const msg = g[1].trim();
                    if (/^GSC Tool/i.test(msg)) continue;
                    errors.push({ stage: "compiler", file: target, line: 1, col: 1, message: msg });
                }
            }
            resolve({ errors, output: out, tmp, wsMap });
        });
    });
}

// --- TeknoGSC lint rules (instant, regex-based) -----------------------------
// Every rule is an engine lesson from the TeknoGSC README or a fact verified against
// the bundled gsc-tool build (see tools/generate-grammar.js header for the evidence):
//   - #define WORKS on gsc-tool 1.6.2 (constant substitution verified in bytecode:
//     #define FOO 5 compiles to OP_GetByte 5) — the old "#define is an error" rule was
//     written against an older tool and is REMOVED.
//   - init/main ARE IW5 token-table entries (0x0680 / 0x0672) and the loader compiles
//     with token slots enabled (HotCompile passes noTokenSlots=0), so the slot trap is real.
//   - /# #/ dev blocks need a dev build; the loader compiles build::prod, so they fail in game.
//   - /$ $/ dev2 blocks and #region/#using/#insert/#namespace/#precache/#conditional are
//     NOT IW5 at all (other-engine syntax that fails to compile here).
//   - private/autoexec/callback function modifiers are Plutonium/other dialects, not IW5.
const LINT = [
    {
        re: /^\s*#\s*(region|endregion|using|insert|namespace|end_namespace|precache|conditional)\b.*$/gm,
        severity: vscode.DiagnosticSeverity.Error,
        message: "Not an IW5 directive — gsc-tool iw5 rejects it. Use //#region (a plain comment) for folding; constants belong on level.bots_* or in a #define.",
    },
    {
        re: /^\s*(?:private|autoexec|callback)\s+[A-Za-z_]\w*\s*\(/gm,
        severity: vscode.DiagnosticSeverity.Error,
        message: "Function modifier is not IW5 GSC (it belongs to other CoD dialects) — this will not compile. Write plain: name( a, b ) { ... }.",
    },
    {
        re: /^\s*(?:private\s+|autoexec\s+|callback\s+)*(init|main)\s*\(/gm,
        severity: vscode.DiagnosticSeverity.Warning,
        message: "'init'/'main' are IW5 engine token names: gsc-tool emits a numeric slot and the engine resolves it to the STOCK function. Rename (thing_init) unless this file intentionally replaces a stock script (like gametypes/_tweakables).",
    },
    {
        re: /^(?!.*\/\/)[^\n]*?\/\$[^\n]*$/gm,
        severity: vscode.DiagnosticSeverity.Error,
        message: "/$ ... $/ dev2 blocks do not exist in IW5 (other engines only) — the compiler rejects them.",
    },
    {
        // /# ... #/ start markers, but NOT //# (commented-out) and not //#region folding markers
        re: /^(?!.*\/\/)[^\n]*?\/#(?![^\n]*\*\/)[^\n]*$/gm,
        severity: vscode.DiagnosticSeverity.Warning,
        message: "/# ... #/ dev blocks need a dev-mode compile (-d). The TeknoGSC loader compiles build::prod, so this file will fail in game. Use /* ... */ instead.",
    },
    {
        re: /\b(\w*name)\s*\[\s*\d+\s*\]/g,
        severity: vscode.DiagnosticSeverity.Warning,
        message: "GSC cannot index a string (name[0] is an error). Use getsubstr( name, 0, 1 ).",
    },
    {
        re: /\b(true|false)\b/g,
        severity: vscode.DiagnosticSeverity.Information,
        message: "Prefer 1/0 over boolean literals: some engine paths (playerlinkedsetusebaseangleforviewclamp, ...) reject true/false.",
    },
    {
        re: /\bswitchtoweapon\s*\(/g,
        severity: vscode.DiagnosticSeverity.Warning,
        message: "switchtoweapon aborts the calling thread on a test client when the weapon is not in the ps+0x274 inventory. For bots use setarchive( \"botweapon\", slot, name ) (bots_ks_switch).",
    },
    {
        re: /\b(setspeed|maketurretoperable|playsoundatpos|getranknum)\s*\(/g,
        severity: vscode.DiagnosticSeverity.Error,
        message: "This is NOT a stock IW5 builtin - the compiler will fail. Known-good alternatives: vehicle_setspeed, setsentryowner+setmode, ...",
    },
];

function lintDocument(doc) {
    const diags = [];
    const text = doc.getText();
    const cfg = vscode.workspace.getConfiguration("teknoGsc");
    if (cfg.get("lintEnabled", true)) {
        for (const rule of LINT) {
            rule.re.lastIndex = 0;
            let m;
            while ((m = rule.re.exec(text)) !== null) {
                const pos = doc.positionAt(m.index);
                const end = doc.positionAt(m.index + m[0].length);
                const d = new vscode.Diagnostic(new vscode.Range(pos, end), rule.message, rule.severity);
                d.source = "TeknoGSC";
                diags.push(d);
            }
        }
        // unresolved #include (workspace + stock hints)
        const incRe = /^\s*#include\s+([\w\\:]+)\s*;?/gm;
        let m;
        while ((m = incRe.exec(text)) !== null) {
            const target = m[1].replace(/\\/g, "/");
            const files = workspaceIndex.includeToFiles(m[1]);
            const stock = stockDir();
            const inStock = stock && (fs.existsSync(path.join(stock, target + ".gscbin")) || fs.existsSync(path.join(stock, target + ".gsc")));
            if (files.length === 0 && !inStock) {
                const pos = doc.positionAt(m.index);
                const end = doc.positionAt(m.index + m[0].length);
                const d = new vscode.Diagnostic(new vscode.Range(pos, end),
                    "Include target not found in the workspace or in the game's stock/ - this compile WILL fail.",
                    vscode.DiagnosticSeverity.Warning);
                d.source = "TeknoGSC";
                diags.push(d);
            }
        }
    }
    return diags;
}

const diagnostics = vscode.languages.createDiagnosticCollection("TeknoGSC");

function groupByUri(fileDiags) {
    const map = new Map();
    for (const [uri, list] of fileDiags) map.set(uri, list);
    return map;
}

async function compileAndReport(doc) {
    if (!workspaceIndex.isGsc(doc)) return;
    if (typeof doc.getText !== "function") return;
    status.text = "$(sync~spin) GSC: compiling...";
    status.show();
    let result = null;
    try { result = await runCompiler(doc); } catch (e) {
        vscode.window.showErrorMessage("TeknoGSC: compile setup failed - " + e.message);
        return;
    }
    const byUri = new Map();
    const add = (uri, d) => { const k = uri.toString(); if (!byUri.has(k)) byUri.set(k, []); byUri.get(k).push(d); };
    for (const d of lintDocument(doc)) add(doc.uri, d);
    if (result) {
        for (const e of result.errors) {
            const line = Math.max(0, e.line - 1);
            const col = Math.max(0, e.col - 1);
            const range = new vscode.Range(line, col, line, col + 24);
            const d = new vscode.Diagnostic(range, e.message, vscode.DiagnosticSeverity.Error);
            d.source = "gsc-tool (" + e.stage + ")";
            // map the temp-workdir relative path back to the workspace file
            let rel = (e.file || result.rel).replace(/\\/g, "/");
            let uri = doc.uri;
            const norm = rel.toLowerCase();
            if (result.wsMap[rel]) uri = vscode.Uri.file(result.wsMap[rel]);
            else {
                for (const k of Object.keys(result.wsMap)) {
                    if (k.toLowerCase().endsWith(norm)) { uri = vscode.Uri.file(result.wsMap[k]); break; }
                }
            }
            add(uri, d);
        }
        try { fs.rmSync(result.tmp, { recursive: true, force: true }); } catch (e) {}
    }
    for (const [k, list] of byUri) diagnostics.set(vscode.Uri.parse(k), list);
    const errs = Array.from(byUri.values()).reduce((a, l) => a + l.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length, 0);
    if (errs > 0) { status.text = `$(error) GSC: ${errs} error${errs > 1 ? "s" : ""}`; }
    else { status.text = "$(check) GSC: ok"; }
    return errs;
}

module.exports = { diagnostics, compileAndReport, clearDiagnostics: (doc) => diagnostics.delete(doc.uri), lintDocument, findGscTool, stockDir, status };
