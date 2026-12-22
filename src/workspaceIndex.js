// Workspace symbol index: functions per file + #include graph, so completions and
// hovers work for YOUR scripts and cross-script calls (maps\mp\x::func).
const vscode = require("vscode");
const path = require("path");

const state = {
    functionsByFile: new Map(),   // file path (lower) -> [{ name, line }]
    includesByFile: new Map(),    // file path (lower) -> [include path like maps\mp\_utility]
    files: [],                    // all indexed file paths
    timer: null,
};

function isGsc(doc) {
    return doc && (doc.languageId === "gsc" || /\.(gsc|csc|gsh)$/i.test(doc.fileName || ""));
}

// Parse one document: function definitions and #include lines.
function parseDocument(doc) {
    const funcs = [];
    const incs = [];
    const text = doc.getText();
    const funcRe = /^\s*(?:private\s+|autoexec\s+|callback\s+)*([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/gm;
    const incRe = /^\s*#include\s+([\w\\:]+)\s*;?/gm;
    let m;
    while ((m = funcRe.exec(text)) !== null) {
        funcs.push({ name: m[1], line: doc.positionAt(m.index).line, params: (m[2] || "").trim() });
    }
    while ((m = incRe.exec(text)) !== null) {
        incs.push(m[1].replace(/\//g, "\\"));
    }
    return { funcs, incs };
}

function indexDocument(doc) {
    if (!isGsc(doc)) return;
    // read-only stock-source viewers (gsc-stock: scheme) must NOT pollute the
    // workspace index — thousands of stock functions would flood completions
    if (doc.uri && doc.uri.scheme && doc.uri.scheme !== "file") return;
    const key = doc.uri.fsPath.toLowerCase();
    const parsed = parseDocument(doc);
    state.functionsByFile.set(key, parsed.funcs);
    state.includesByFile.set(key, parsed.incs);
    if (!state.files.includes(key)) state.files.push(key);
}

function removeDocument(doc) {
    const key = doc.uri.fsPath.toLowerCase();
    state.functionsByFile.delete(key);
    state.includesByFile.delete(key);
    state.files = state.files.filter((f) => f !== key);
}

async function rebuildWorkspaceIndex() {
    state.functionsByFile.clear();
    state.includesByFile.clear();
    state.files = [];
    const uris = await vscode.workspace.findFiles("**/*.{gsc,csc,gsh}", "**/node_modules/**", 5000);
    for (const uri of uris) {
        try {
            const doc = await vscode.workspace.openTextDocument(uri);
            indexDocument(doc);
        } catch (e) { /* unreadable file: skip */ }
    }
    return state.files.length;
}

function scheduleReindex() {
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(async () => {
        state.timer = null;
        await rebuildWorkspaceIndex();
    }, 2000);
}

// "maps\mp\yourmod\thing" -> absolute file path candidates inside the workspace.
function includeToFiles(includePath) {
    const norm = includePath.replace(/\//g, "\\").toLowerCase();
    const rel = norm.replace(/\\/g, "/");
    return state.files.filter((f) => {
        const normF = f.replace(/\\/g, "/").toLowerCase();
        return normF.endsWith("/" + rel + ".gsc") || normF.endsWith("/" + rel + ".csc") || normF.endsWith(rel + ".gsc");
    });
}

// All functions reachable from a document (own + includes, one level deep like the engine loads them).
function visibleFunctions(doc) {
    const key = doc.uri.fsPath.toLowerCase();
    const result = [];
    const seen = new Set();
    const pushAll = (fileKey) => {
        for (const f of state.functionsByFile.get(fileKey) || []) result.push(f);
    };
    pushAll(key);
    for (const inc of state.includesByFile.get(key) || []) {
        for (const f of includeToFiles(inc)) {
            if (!seen.has(f)) { seen.add(f); pushAll(f); }
        }
    }
    return result;
}

// Complete "maps\mp\x::func": typed text before the cursor after "::"
function completionsForScriptCall(prefix) {
    const files = includeToFiles(prefix);
    const items = [];
    const seen = new Set();
    for (const f of files) {
        for (const fn of state.functionsByFile.get(f) || []) {
            if (seen.has(fn.name)) continue;
            seen.add(fn.name);
            const item = new vscode.CompletionItem(fn.name, vscode.CompletionItemKind.Method);
            item.detail = path.basename(f) + " - workspace function";
            if (fn.params) item.documentation = new vscode.MarkdownString("`" + fn.name + "( " + fn.params + " )`");
            items.push(item);
        }
    }
    return items;
}

module.exports = { state, isGsc, indexDocument, removeDocument, rebuildWorkspaceIndex, scheduleReindex, includeToFiles, visibleFunctions, completionsForScriptCall };
