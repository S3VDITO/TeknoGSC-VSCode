// Stock source resolution + read-only viewer ("go to the original").
//
// Priority for a script reference like maps\mp\_utility::_giveweapon:
//   1. custom workspace implementation (definition provider checks it first)
//   2. decompiled stock source repo (default probe: an `iw5-scripts` clone —
//      S3VDITO's full IW5 script dump — next to the workspace or in the home dir,
//      or an explicit `teknoGsc.stockScriptsPath`)
//   3. the game's stock `custom_scripts/stock/*.gscbin` decompiled on demand with
//      the bundled gsc-tool (`-m decomp`) — cached in memory for the session
//
// Stock files open as VIRTUAL read-only documents (scheme `gsc-stock:`) so a
// curious Ctrl+S can never pollute the dump; language highlighting follows the
// `.gsc` extension in the URI path.
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const diag = require("./diagnostics");

const SCHEME = "gsc-stock";

const state = {
    rootCache: undefined,          // { type: "repo", root } | { type: "none" }
    decompCache: new Map(),        // rel path -> decompiled text
    pendingReveals: new Map(),     // uri string -> line to reveal
    onDecompReady: null,           // vscode.EventEmitter — refreshes open decomp docs
};

function cfg() {
    return vscode.workspace.getConfiguration("teknoGsc");
}

// --- root resolution -------------------------------------------------------------

function probeRoots() {
    const candidates = [];
    for (const folder of vscode.workspace.workspaceFolders || []) {
        candidates.push(path.join(path.dirname(folder.uri.fsPath), "iw5-scripts"));
        candidates.push(path.join(folder.uri.fsPath, "iw5-scripts"));
    }
    candidates.push(path.join(os.homedir(), "iw5-scripts"));
    return candidates;
}

// Synchronous, cached. Returns { type: "repo", root } or { type: "none" }.
function repoRoot() {
    if (state.rootCache) return state.rootCache;
    const configured = cfg().get("stockScriptsPath");
    if (configured && fs.existsSync(path.join(configured, "maps"))) {
        state.rootCache = { type: "repo", root: configured };
        return state.rootCache;
    }
    for (const c of probeRoots()) {
        try {
            if (fs.existsSync(path.join(c, "maps", "mp", "_utility.gsc"))) {
                state.rootCache = { type: "repo", root: c };
                return state.rootCache;
            }
        } catch (e) { /* ignore */ }
    }
    state.rootCache = { type: "none" };
    return state.rootCache;
}

function resetRootCache() {
    state.rootCache = undefined;
}

// `maps\mp\_utility` -> `maps/mp/_utility`
function includeToRel(includePath) {
    return includePath.replace(/\\/g, "/").replace(/^\//, "").toLowerCase();
}

function resolveRepoSource(includePath) {
    const root = repoRoot();
    if (root.type !== "repo") return null;
    const rel = includeToRel(includePath);
    for (const ext of [".gsc", ".csc"]) {
        const p = path.join(root.root, rel + ext);
        if (fs.existsSync(p)) return { file: p, rel: rel + ext };
    }
    return null;
}

// --- function lookup in source text ------------------------------------------------

// Find a function DEFINITION in GSC source text: anchored, case-insensitive,
// `name( ... )` with no `;` before the closing paren (statement calls end with `;`).
function findFunctionLine(text, funcName) {
    const re = new RegExp(`^[ \\t]*(${funcName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})[ \\t]*\\([^;\\r\\n]*\\)[ \\t]*$`, "gim");
    const m = re.exec(text);
    if (!m) return null;
    let line = 0;
    for (let i = 0; i < m.index; i++) if (text.charCodeAt(i) === 10) line++;
    return { line, name: m[1] };
}

// A stock Location for the definition of `funcName` in the script `includePath`.
// Checks the repo dump first (sync); decompiling the game gscbin is opt-in via
// `allowDecomp` (definition provider uses it, hover does not).
async function stockDefinition(includePath, funcName, allowDecomp) {
    const rel = includeToRel(includePath);
    const repo = resolveRepoSource(includePath);
    if (repo) {
        try {
            const text = fs.readFileSync(repo.file, "utf8");
            const hit = findFunctionLine(text, funcName);
            return makeStockLocation(repo, repo.rel, hit, funcName);
        } catch (e) { /* fall through */ }
    }
    if (allowDecomp) {
        const text = await decompiledText(rel, includePath);
        if (text !== null) {
            const hit = findFunctionLine(text, funcName);
            return makeStockLocation({ source: "decomp" }, rel + ".gsc", hit, funcName);
        }
    }
    return null;
}

function makeStockLocation(source, rel, hit, funcName) {
    // virtual doc path must keep the .gsc/.csc extension for language detection
    const docPath = "/" + rel;
    const uri = vscode.Uri.from({ scheme: SCHEME, authority: source.source === "decomp" ? "decomp" : "repo", path: docPath });
    const line = hit ? hit.line : 0;
    const range = new vscode.Range(line, 0, line, 120);
    return { uri, range, hit, funcName, rel };
}

// --- decompilation fallback ----------------------------------------------------------

function findGscbin(rel) {
    const stock = diag.stockDir();
    if (!stock) return null;
    for (const ext of [".gscbin", ".cscbin"]) {
        const p = path.join(stock, rel + ext);
        if (fs.existsSync(p)) return p;
    }
    return null;
}

let tmpCounter = 0;
// Decompile <stock>/<rel>.gscbin with the bundled tool; returns source text or null.
function decompiledText(rel, includePath) {
    if (state.decompCache.has(rel)) return Promise.resolve(state.decompCache.get(rel));
    const gscbin = findGscbin(rel);
    const tool = diag.findGscTool();
    if (!gscbin || !tool) return Promise.resolve(null);
    return new Promise((resolve) => {
        const tmp = path.join(os.tmpdir(), `gsc-stock-${process.pid}-${tmpCounter++}`);
        try { fs.mkdirSync(tmp, { recursive: true }); } catch (e) { resolve(null); return; }
        const binName = path.basename(gscbin);
        try { fs.copyFileSync(gscbin, path.join(tmp, binName)); } catch (e) { resolve(null); return; }
        const proc = spawn(tool, ["-m", "decomp", "-g", "iw5", "-s", "pc", binName], { cwd: tmp, windowsHide: true });
        proc.on("close", () => {
            let text = null;
            try {
                const outDir = path.join(tmp, "decompiled", "iw5");
                const name = binName.replace(/\.c?scbin$/i, ".gsc");
                const outFile = path.join(outDir, name);
                if (fs.existsSync(outFile)) text = fs.readFileSync(outFile, "utf8");
            } catch (e) { /* keep null */ }
            try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
            if (text !== null) {
                state.decompCache.set(rel, text);
                // an already-open virtual doc (clicked before the decompile finished)
                // must refresh once the content arrives
                if (state.onDecompReady) {
                    const uri = vscode.Uri.from({ scheme: SCHEME, authority: "decomp", path: "/" + rel + ".gsc" });
                    state.onDecompReady.fire(uri);
                }
            }
            resolve(text);
        });
        proc.on("error", () => {
            try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
            resolve(null);
        });
    });
}

// --- viewer --------------------------------------------------------------------------

// The single source of truth for where an include path leads. Used by the
// document-link provider AND the definition provider (cursor inside an #include).
// NEVER links to a raw .gscbin — binary files are useless to read.
function stockIncludeTarget(includePath) {
    const files = require("./workspaceIndex").includeToFiles(includePath);
    if (files.length) return { kind: "workspace", uri: vscode.Uri.file(files[0]) };
    const repo = resolveRepoSource(includePath);
    if (repo) {
        return { kind: "stock-repo", uri: vscode.Uri.from({ scheme: SCHEME, authority: "repo", path: "/" + repo.rel }) };
    }
    const rel = includeToRel(includePath);
    if (findGscbin(rel)) {
        return { kind: "stock-decomp", uri: vscode.Uri.from({ scheme: SCHEME, authority: "decomp", path: "/" + rel + ".gsc" }) };
    }
    return null;
}

function registerStockViewer(context) {
    state.onDecompReady = new vscode.EventEmitter();
    const provider = {
        onDidChange: state.onDecompReady.event,
        provideTextDocumentContent(uri) {
            if (uri.authority === "decomp") {
                const key = uri.path.replace(/^\//, "").replace(/\.(gsc|csc|gsh)$/i, "").toLowerCase();
                if (state.decompCache.has(key)) return state.decompCache.get(key);
                return `// TeknoGSC: decompiling ${key} ...
// (the view refreshes automatically when the bundled gsc-tool finishes)`;
            }
            const rel = uri.path.replace(/^\//, "");
            const root = repoRoot();
            if (root.type === "repo") {
                try { return fs.readFileSync(path.join(root.root, rel), "utf8"); } catch (e) { return `// stock source not found: ${rel}`; }
            }
            return `// stock source not available: ${rel}`;
        },
    };
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider));

    // pending reveals: once the virtual doc opens, scroll to the function line;
    // decomp-authority docs opened BEFORE the decompile finished get their content
    // lazily (provider onDidChange refreshes them) — kick the decompile off here
    context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(async (doc) => {
        if (doc.uri.scheme !== SCHEME) return;
        if (doc.uri.authority === "decomp") {
            const rel = doc.uri.path.replace(/^\//, "").replace(/\.(gsc|csc|gsh)$/i, "").toLowerCase();
            if (!state.decompCache.has(rel) && findGscbin(rel)) {
                vscode.window.withProgress(
                    { location: vscode.ProgressLocation.Notification, title: `TeknoGSC: decompiling ${rel}...` },
                    () => decompiledText(rel, rel)
                );
            }
        }
        const pending = state.pendingReveals.get(doc.uri.toString());
        state.pendingReveals.delete(doc.uri.toString());
        if (pending === undefined) return;
        try {
            const editor = await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: false });
            editor.revealRange(new vscode.Range(pending, 0, pending, 0), vscode.TextEditorRevealType.InCenter);
        } catch (e) { /* editor already closed */ }
    }));

    context.subscriptions.push(vscode.commands.registerCommand("teknoGsc.openStock", async (includePath, funcName) => {
        if (!includePath) {
            // fallback: use the script call under the cursor
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;
            const doc = editor.document;
            const prefix = doc.lineAt(editor.selection.active.line).text.slice(0, editor.selection.active.character);
            const m = prefix.match(/([\w\\]+)::(\w*)$/);
            if (!m) { vscode.window.showWarningMessage("TeknoGSC: cursor is not on a script call (path::func)."); return; }
            includePath = m[1];
            funcName = m[2];
        }
        const loc = await stockDefinition(includePath, funcName || "", true);
        if (!loc) { vscode.window.showWarningMessage(`TeknoGSC: no stock source for ${includePath} (need an iw5-scripts clone or the game's stock/).`); return; }
        state.pendingReveals.set(loc.uri.toString(), loc.range.start.line);
        await vscode.commands.executeCommand("vscode.open", loc.uri);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("teknoGsc.browseStock", async () => {
        const root = repoRoot();
        const items = [];
        if (root.type === "repo") {
            const walk = (dir, base) => {
                let entries = [];
                try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
                for (const ent of entries) {
                    if (items.length > 3000) return;
                    const full = path.join(dir, ent.name);
                    const rel = base ? base + "/" + ent.name : ent.name;
                    if (ent.isDirectory()) walk(full, rel);
                    else if (/\.(gsc|csc|gsh)$/i.test(ent.name)) items.push({ label: rel, rel });
                }
            };
            walk(root.root, "");
        } else {
            const stock = diag.stockDir();
            if (!stock) {
                vscode.window.showWarningMessage("TeknoGSC: no stock sources — clone iw5-scripts next to the workspace, set teknoGsc.stockScriptsPath, or point teknoGsc.gameDir at the game.");
                return;
            }
            const walk = (dir, base) => {
                let entries = [];
                try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
                for (const ent of entries) {
                    if (items.length > 3000) return;
                    const full = path.join(dir, ent.name);
                    const rel = base ? base + "/" + ent.name : ent.name;
                    if (ent.isDirectory()) walk(full, rel);
                    else if (/\.(gsc|csc)?bin$/i.test(ent.name)) items.push({ label: rel.replace(/bin$/i, ""), bin: rel });
                }
            };
            walk(stock, "");
        }
        if (!items.length) { vscode.window.showWarningMessage("TeknoGSC: stock script list is empty."); return; }
        const pick = await vscode.window.showQuickPick(items, { placeHolder: "Stock IW5 scripts (originals)" });
        if (!pick) return;
        if (pick.rel) {
            const uri = vscode.Uri.from({ scheme: SCHEME, authority: "repo", path: "/" + pick.rel });
            state.pendingReveals.set(uri.toString(), 0);
            await vscode.commands.executeCommand("vscode.open", uri);
        } else {
            const rel = pick.bin.replace(/\.c?scbin$/i, "");
            vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `TeknoGSC: decompiling ${rel}...` }, async () => {
                const text = await decompiledText(rel, rel);
                if (text === null) { vscode.window.showErrorMessage(`TeknoGSC: decompile failed for ${rel}.`); return; }
                const loc = makeStockLocation({ source: "decomp" }, rel + ".gsc", null, "");
                state.pendingReveals.set(loc.uri.toString(), 0);
                await vscode.commands.executeCommand("vscode.open", loc.uri);
            });
        }
    }));
}

module.exports = { SCHEME, registerStockViewer, stockDefinition, resolveRepoSource, findFunctionLine, includeToRel, repoRoot, resetRootCache, decompiledText, stockIncludeTarget };
