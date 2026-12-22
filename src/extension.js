// TeknoGSC VS Code extension entry point.
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const builtins = require("./builtins");
const workspaceIndex = require("./workspaceIndex");
const diag = require("./diagnostics");
const providers = require("./providers");
const semanticTokens = require("./semanticTokens");
const formatter = require("./formatter");
const stockSource = require("./stockSource");

function activate(context) {
    // --- workspace symbol index ------------------------------------------------
    context.subscriptions.push(vscode.workspace.onDidOpenTextDocument((doc) => workspaceIndex.indexDocument(doc)));
    context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
        workspaceIndex.indexDocument(e.document);
    }));
    context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((doc) => workspaceIndex.removeDocument(doc)));
    workspaceIndex.rebuildWorkspaceIndex().then((n) => diag.status.text = `$(symbol-namespace) GSC: ${n} files`);

    // --- diagnostics ------------------------------------------------------------
    context.subscriptions.push(diag.diagnostics, diag.status);
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(async (doc) => {
        if (workspaceIndex.isGsc(doc) && vscode.workspace.getConfiguration("teknoGsc").get("compileOnSave", true)) {
            await diag.compileAndReport(doc);
        }
    }));
    let changeTimer = null;
    context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
        if (!workspaceIndex.isGsc(e.document)) return;
        // instant lint feedback on change; full compile only on save (unless compileOnChange)
        diag.diagnostics.set(e.document.uri, diag.lintDocument(e.document));
        if (vscode.workspace.getConfiguration("teknoGsc").get("compileOnChange", false)) {
            if (changeTimer) clearTimeout(changeTimer);
            changeTimer = setTimeout(async () => { await diag.compileAndReport(e.document); }, 1000);
        }
    }));

    // --- completions ------------------------------------------------------------
    context.subscriptions.push(vscode.languages.registerCompletionItemProvider(
        { language: "gsc" },
        {
            provideCompletionItems(doc, position) {
                const line = doc.lineAt(position).text.slice(0, position.character);
                // cross-script call: prefix::  ->  functions of that script
                const callMatch = line.match(/([\w\\]+)::(\w*)$/);
                if (callMatch) {
                    const items = workspaceIndex.completionsForScriptCall(callMatch[1]);
                    if (items.length) return items;
                }
                // entity member: self. / level. etc -> builtin methods
                if (/[\w)\]]\.\w*$/.test(line)) {
                    return [...builtins.METHOD_COMPLETIONS];
                }
                // plain: builtins + workspace functions + keywords
                const prefix = (line.match(/[\w]+$/) || [""])[0].toLowerCase();
                const items = [];
                const seen = new Set();
                for (const it of builtins.FUNCTION_COMPLETIONS) { if (!seen.has(it.label)) { seen.add(it.label); items.push(it); } }
                for (const fn of workspaceIndex.visibleFunctions(doc)) {
                    if (seen.has(fn.name.toLowerCase())) continue;
                    seen.add(fn.name.toLowerCase());
                    const item = new vscode.CompletionItem(fn.name, vscode.CompletionItemKind.Function);
                    item.detail = path.basename(doc.uri.fsPath) === path.basename(fn.file || "") ? "workspace function" : (fn.file ? path.basename(fn.file) : "workspace function");
                    if (fn.params) item.documentation = new vscode.MarkdownString("`" + fn.name + "( " + fn.params + " )`");
                    items.push(item);
                }
                for (const k of builtins.GSC_KEYWORDS) { if (!seen.has(String(k.label).toLowerCase())) items.push(k); }
                for (const e of builtins.ENTITY_MEMBERS) items.push(e);
                return items;
            },
        },
        ".", ":", "_"
    ));

    // --- hover ------------------------------------------------------------------
    context.subscriptions.push(vscode.languages.registerHoverProvider({ language: "gsc" }, {
        provideHover(doc, position) {
            const linePrefix = doc.lineAt(position.line).text.slice(0, position.character);
            const callMatch = linePrefix.match(/([\w\\]+)::(\w*)$/);
            const range = doc.getWordRangeAtPosition(position, /[\w:]+/);
            if (!range) return;
            const word = doc.getText(range).toLowerCase();
            const docs = builtins.docsFor(word);
            if (docs) return new vscode.Hover(new vscode.MarkdownString(docs));
            if (builtins.isBuiltinFunction(word)) return new vscode.Hover(new vscode.MarkdownString("**" + word + "** - IW5 builtin function (455 builtins shipped from gsc-tool tables)."));
            if (builtins.isBuiltinMethod(word)) return new vscode.Hover(new vscode.MarkdownString("**" + word + "** - IW5 builtin method."));
            for (const f of workspaceIndex.visibleFunctions(doc)) {
                if (f.name.toLowerCase() === word) {
                    const md = new vscode.MarkdownString("`" + f.name + "( " + (f.params || "") + " )` - defined at line " + (f.line + 1));
                    return new vscode.Hover(md);
                }
            }
            // script-call target with no custom implementation: point at the stock original
            if (callMatch) {
                const stock = stockSource.resolveRepoSource(callMatch[1]);
                const hasCustom = workspaceIndex.includeToFiles(callMatch[1]).some((f) => (workspaceIndex.state.functionsByFile.get(f) || []).some((x) => x.name.toLowerCase() === callMatch[2].toLowerCase()));
                if (!hasCustom) {
                    const md = new vscode.MarkdownString();
                    md.appendMarkdown(`**${callMatch[2]}** — no custom implementation in the workspace. `);
                    md.appendMarkdown(stock ? "F12 opens the **stock original** (read-only)." : "F12 decompiles the game's stock script on demand.");
                    return new vscode.Hover(md);
                }
            }
            return null;
        },
    }));

    // --- definitions (custom first, stock original as fallback/second target) -----
    context.subscriptions.push(vscode.languages.registerDefinitionProvider({ language: "gsc" }, {
        async provideDefinition(doc, position) {
            const results = [];
            const linePrefix = doc.lineAt(position.line).text.slice(0, position.character);
            const lineText = doc.lineAt(position.line).text;
            const callMatch = linePrefix.match(/([\w\\]+)::(\w*)$/);
            const wordRange = doc.getWordRangeAtPosition(position);
            const word = wordRange ? doc.getText(wordRange) : "";

            // cursor inside an #include path: F12 opens the script — your custom copy
            // if one exists, otherwise the stock original (read-only)
            const incMatch = lineText.match(/^[ \t]*#include[ \t]+([A-Za-z_][\w\\:]*)/);
            if (incMatch) {
                const pathStart = lineText.indexOf(incMatch[1]);
                const pathEnd = pathStart + incMatch[1].length;
                if (position.character >= pathStart && position.character <= pathEnd) {
                    const target = stockSource.stockIncludeTarget(incMatch[1]);
                    if (target) return [new vscode.Location(target.uri, new vscode.Range(0, 0, 0, 0))];
                }
            }

            if (callMatch && word.toLowerCase() === callMatch[2].toLowerCase()) {
                // cursor sits on the target of maps\mp\_x::func
                const includePath = callMatch[1];
                const func = callMatch[2];
                for (const fileKey of workspaceIndex.includeToFiles(includePath)) {
                    const fn = (workspaceIndex.state.functionsByFile.get(fileKey) || []).find((f) => f.name.toLowerCase() === func.toLowerCase());
                    if (fn) results.push(new vscode.Location(vscode.Uri.file(fileKey), new vscode.Position(fn.line, 0)));
                }
                const stock = await stockSource.stockDefinition(includePath, func, true);
                if (stock) results.push(new vscode.Location(stock.uri, stock.range));
                if (results.length) return results;
            }

            // plain workspace lookup (your own functions)
            if (word) {
                for (const [fileKey, funcs] of workspaceIndex.state.functionsByFile) {
                    const fn = funcs.find((f) => f.name === word);
                    if (fn) {
                        results.push(new vscode.Location(vscode.Uri.file(fileKey), new vscode.Position(fn.line, 0)));
                        break;
                    }
                }
            }
            return results.length ? results : null;
        },
    }));

    // --- rich language features (outline, #, param hints, rename, refs, fold, links, semantics)
    providers.registerDocumentSymbols(context);
    providers.registerWorkspaceSymbols(context);
    providers.registerSignatureHelp(context);
    providers.registerRename(context);      // rename + references + document highlight
    providers.registerFolding(context);
    providers.registerDocumentLinks(context);
    semanticTokens.registerSemanticTokens(context);
    formatter.registerFormatter(context);
    stockSource.registerStockViewer(context);   // go-to-original + browse stock scripts

    // --- commands -----------------------------------------------------------------
    context.subscriptions.push(vscode.commands.registerCommand("teknoGsc.compileFile", async () => {
        const doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
        if (!doc) { vscode.window.showWarningMessage("TeknoGSC: no active .gsc file."); return; }
        const errs = await diag.compileAndReport(doc);
        if (errs === 0) vscode.window.showInformationMessage("TeknoGSC: compiled clean.");
        else if (errs > 0) vscode.window.showErrorMessage(`TeknoGSC: ${errs} error(s).`);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("teknoGsc.compileWorkspace", async () => {
        const tool = diag.findGscTool();
        if (!tool) { vscode.window.showWarningMessage("TeknoGSC: gsc-tool.exe not found (set teknoGsc.gscToolPath)."); return; }
        const root = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
        if (!root) return;
        const wd = fs.existsSync(path.join(root.uri.fsPath, "maps")) ? root.uri.fsPath : path.join(root.uri.fsPath, "custom_scripts");
        diag.status.text = "$(sync~spin) GSC: compiling workspace...";
        diag.status.show();
        const { spawn } = require("child_process");
        const proc = spawn(tool, ["-m", "comp", "-g", "iw5", "-s", "pc", "-w", wd, "."], { cwd: wd, windowsHide: true });
        let out = "";
        proc.stdout.on("data", (d) => { out += d.toString(); });
        proc.stderr.on("data", (d) => { out += d.toString(); });
        proc.on("close", () => {
            diag.diagnostics.clear();
            const re = /\[ERROR\]:\s*([a-z]+):?([^:]*):(\d+):(\d+):\s*([^\r\n]+)/g;
            let m; let count = 0;
            while ((m = re.exec(out)) !== null) {
                const fileAbs = path.join(wd, (m[2] || "").replace(/\//g, path.sep));
                const line = Math.max(0, parseInt(m[3], 10) - 1);
                const col = Math.max(0, parseInt(m[4], 10) - 1);
                const d = new vscode.Diagnostic(new vscode.Range(line, col, line, col + 24), m[5].trim(), vscode.DiagnosticSeverity.Error);
                d.source = "gsc-tool";
                diag.diagnostics.set(vscode.Uri.file(fileAbs), [d]);
                count++;
            }
            diag.status.text = count ? `$(error) GSC: ${count} error(s)` : "$(check) GSC: workspace clean";
            (count ? vscode.window.showErrorMessage : vscode.window.showInformationMessage)(`TeknoGSC: workspace compile ${count ? count + " error(s)" : "clean"}.`);
        });
    }));

    context.subscriptions.push(vscode.commands.registerCommand("teknoGsc.reindex", async () => {
        const n = await workspaceIndex.rebuildWorkspaceIndex();
        vscode.window.showInformationMessage(`TeknoGSC: indexed ${n} GSC files.`);
    }));

    context.subscriptions.push(vscode.commands.registerCommand("teknoGsc.deploy", async () => {
        const cfg = vscode.workspace.getConfiguration("teknoGsc");
        let gameDir = cfg.get("gameDir");
        if (!gameDir) {
            gameDir = await vscode.window.showInputBox({ prompt: "TeknoMW3 game folder (contains iw5mp_server.exe and custom_scripts/):" });
            if (!gameDir) return;
            await cfg.update("gameDir", gameDir, vscode.ConfigurationTarget.Global);
        }
        const root = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
        if (!root) return;
        const srcMaps = path.join(root.uri.fsPath, "maps");
        if (!fs.existsSync(srcMaps)) {
            vscode.window.showErrorMessage("TeknoGSC: no maps/ folder in this workspace - open the custom_scripts folder first.");
            return;
        }
        const dstMaps = path.join(gameDir, "custom_scripts", "maps");
        try {
            fs.cpSync(srcMaps, dstMaps, { recursive: true });
            vscode.window.showInformationMessage("TeknoGSC: deployed maps/ -> custom_scripts. Change the map (or restart the server) to load it - every source recompiles on map load.");
        } catch (e) {
            vscode.window.showErrorMessage("TeknoGSC deploy failed: " + e.message);
        }
    }));
}

function deactivate() {}

module.exports = { activate, deactivate };
