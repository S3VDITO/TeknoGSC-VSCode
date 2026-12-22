// Language providers for GSC: document symbols (outline), workspace symbols (#),
// signature help, rename, references, document highlight, folding ranges, and
// #include document links. All regex/parse-based over workspaceIndex + builtins —
// no language server needed (research verdict: providers beat LSP for this scale).
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const workspaceIndex = require("./workspaceIndex");
const builtins = require("./builtins");
const diag = require("./diagnostics");

// --- shared helpers -----------------------------------------------------------

// A word-boundary, case-insensitive regex for a GSC identifier (GSC is case-insensitive).
function wordRe(name, flags = "g") {
    return new RegExp(`\\b(${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\b`, `i${flags}`);
}

// True when the offset sits on a line whose trimmed text starts with a comment marker.
function isCommentLine(text, offset) {
    const lineStart = text.lastIndexOf("\n", offset) + 1;
    const head = text.slice(lineStart).replace(/\n[\s\S]*$/, "");
    return /^\s*(\/\/|\/\*|\*)/.test(head);
}

function visibleNameSet(doc) {
    const set = new Map(); // lowercase name -> canonical name
    for (const f of workspaceIndex.visibleFunctions(doc)) set.set(f.name.toLowerCase(), f.name);
    return set;
}

// --- document symbols (outline + Ctrl+Shift+O) --------------------------------

function registerDocumentSymbols(context) {
    context.subscriptions.push(vscode.languages.registerDocumentSymbolProvider({ language: "gsc" }, {
        provideDocumentSymbols(doc) {
            const { funcs } = workspaceIndex.parseDocument(doc);
            const symbols = [];
            const total = doc.lineCount;
            const sorted = funcs.slice().sort((a, b) => a.line - b.line);
            for (let i = 0; i < sorted.length; i++) {
                const f = sorted[i];
                const endLine = i + 1 < sorted.length ? sorted[i + 1].line : total - 1;
                const line = doc.lineAt(Math.min(f.line, total - 1));
                const nameMatch = line.text.match(new RegExp(`\\b(${f.name})\\b`, "i"));
                const nameStart = nameMatch ? line.text.indexOf(nameMatch[1]) : 0;
                const range = new vscode.Range(f.line, 0, endLine, doc.lineAt(Math.min(endLine, total - 1)).text.length);
                const sel = new vscode.Range(f.line, nameStart, f.line, nameStart + f.name.length);
                const s = new vscode.DocumentSymbol(f.name, f.params ? `( ${f.params} )` : "", vscode.SymbolKind.Function, range, sel);
                s.detail = f.file && path.basename(f.file) !== path.basename(doc.uri.fsPath) ? path.basename(f.file) : undefined;
                symbols.push(s);
            }
            // //#region markers as top-level containers
            const text = doc.getText();
            const re = /^[ \t]*\/\/#region[ \t]+(.+)$/gm;
            let m;
            while ((m = re.exec(text)) !== null) {
                const start = doc.positionAt(m.index);
                const endRe = /^[ \t]*\/\/#endregion[ \t]*$/gm;
                endRe.lastIndex = re.lastIndex;
                const em = endRe.exec(text);
                const end = em ? doc.positionAt(em.index + em[0].length) : new vscode.Position(total - 1, 0);
                symbols.push(new vscode.DocumentSymbol(m[1].trim(), "", vscode.SymbolKind.Namespace, new vscode.Range(start, end), new vscode.Range(start, start)));
            }
            return symbols.sort((a, b) => a.range.start.line - b.range.start.line);
        },
    }));
}

// --- workspace symbols (# search) ----------------------------------------------

function registerWorkspaceSymbols(context) {
    context.subscriptions.push(vscode.languages.registerWorkspaceSymbolProvider({
        provideWorkspaceSymbols(query, token) {
            const q = query.toLowerCase();
            const out = [];
            for (const [fileKey, funcs] of workspaceIndex.state.functionsByFile) {
                for (const f of funcs) {
                    if (q && !f.name.toLowerCase().includes(q)) continue;
                    const item = new vscode.SymbolInformation(f.name, vscode.SymbolKind.Function, path.basename(fileKey), vscode.Location(vscode.Uri.file(fileKey), new vscode.Position(f.line, 0)));
                    if (f.params) item.detail = `( ${f.params} )`;
                    out.push(item);
                    if (out.length >= 200) return out;
                }
            }
            return out;
        },
    }));
}

// --- signature help -------------------------------------------------------------

function registerSignatureHelp(context) {
    context.subscriptions.push(vscode.languages.registerSignatureHelpProvider({ language: "gsc" }, {
        provideSignatureHelp(doc, position) {
            const linePrefix = doc.lineAt(position.line).text.slice(0, position.character);
            // innermost open call before the cursor: find last unclosed name( pair
            const stack = [];
            let depth = 0;
            const re = /([A-Za-z_][A-Za-z0-9_]*)?\s*\(|\)|[[\]]/g;
            let m;
            let lastOpen = null;
            const text = linePrefix;
            const tokRe = /([A-Za-z_][A-Za-z0-9_]*)\s*\(|\(|\)|::/g;
            let tm;
            while ((tm = tokRe.exec(text)) !== null) {
                if (tm[0] === ")" ) { depth--; if (depth < 0) depth = 0; }
                else if (tm[1]) { if (depth === 0) lastOpen = { name: tm[1], start: tm.index, args: text.slice(tm.index + tm[0].length) }; depth++; }
                else if (tm[0] === "(") { if (depth === 0) lastOpen = { name: null, start: tm.index, args: text.slice(tm.index + 1) }; depth++; }
                else if (tm[0] === "::") { lastOpen = null; }
            }
            if (!lastOpen || !lastOpen.name) return null;
            const name = lastOpen.name.toLowerCase();

            // active parameter: top-level commas since the open paren
            let active = 0;
            let d = 0;
            for (const ch of lastOpen.args) {
                if (ch === "(" || ch === "[" ) d++;
                else if (ch === ")" || ch === "]") d--;
                else if (ch === "," && d === 0) active++;
            }

            const mk = (label, params, documentation, detail) => {
                const sig = new vscode.SignatureInformation(label, documentation ? new vscode.MarkdownString(documentation) : undefined);
                sig.parameters = params.map((p) => new vscode.ParameterInformation(p));
                const help = new vscode.SignatureHelp();
                help.signatures = [sig];
                help.activeSignature = 0;
                help.activeParameter = Math.min(active, Math.max(0, params.length - 1));
                return help;
            };

            // workspace function first: real parameter names
            for (const f of workspaceIndex.visibleFunctions(doc)) {
                if (f.name.toLowerCase() === name) {
                    const params = (f.params || "").split(",").map((s) => s.trim()).filter(Boolean);
                    const where = f.file ? path.basename(f.file) : "workspace";
                    return mk(`${f.name}( ${params.join(", ")} )`, params, f.params ? undefined : undefined, where);
                }
            }
            // builtins: arity from the gsc-tool tables, curated docs where present
            if (builtins.isBuiltinFunction(name)) {
                const arity = builtins.FUNCTIONS[name] || 0;
                const params = Array.from({ length: arity }, (_, i) => `arg${i + 1}`);
                return mk(`${name}( ${params.join(", ")} )`, params, builtins.docsFor(name) || `IW5 builtin function, ${arity} argument${arity === 1 ? "" : "s"}.`);
            }
            if (builtins.isBuiltinMethod(name)) {
                const arity = builtins.METHODS[name] || 0;
                const params = Array.from({ length: arity }, (_, i) => `arg${i + 1}`);
                return mk(`self ${name}( ${params.join(", ")} )`, params, builtins.docsFor(name) || `IW5 builtin method, ${arity} argument${arity === 1 ? "" : "s"}.`);
            }
            return null;
        },
    }, "(", ","));
}

// --- rename + references + document highlight ------------------------------------

// All files where a GSC identifier is referenced (word-boundary, case-insensitive,
// skipping whole-line comments). Returns [{ uri, edits }] — each edit a {range, text}.
function findReferences(word) {
    const re = wordRe(word);
    const out = [];
    for (const root of vscode.workspace.workspaceFolders || []) {
        // note: synchronous scan over cached open documents + indexed files on disk
        const files = workspaceIndex.state.files;
        for (const fileKey of files) {
            let text;
            try { text = fs.readFileSync(fileKey, "utf8"); } catch (e) { continue; }
            const edits = [];
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(text)) !== null) {
                if (isCommentLine(text, m.index)) continue;
                const pos = textToPosition(text, m.index);
                const end = textToPosition(text, m.index + m[0].length);
                edits.push(new vscode.TextEdit(new vscode.Range(pos, end), ""));
            }
            if (edits.length) out.push({ uri: vscode.Uri.file(fileKey), edits });
        }
    }
    return out;
}

function textToPosition(text, offset) {
    let line = 0;
    let last = 0;
    for (let i = 0; i < offset; i++) {
        if (text.charCodeAt(i) === 10) { line++; last = i + 1; }
    }
    return new vscode.Position(line, offset - last);
}

function registerRename(context) {
    context.subscriptions.push(vscode.languages.registerRenameProvider({ language: "gsc" }, {
        async prepareRename(doc, position) {
            const range = doc.getWordRangeAtPosition(position);
            if (!range) return null;
            const word = doc.getText(range);
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/i.test(word)) return null;
            // only allow renaming names that the workspace knows as functions
            const known = visibleNameSet(doc);
            if (!known.has(word.toLowerCase())) {
                throw new Error(`TeknoGSC: '${word}' is not a workspace function (builtins and engine names cannot be renamed).`);
            }
            return { range, placeholder: known.get(word.toLowerCase()) };
        },
        async provideRenameEdits(doc, position, newName) {
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/i.test(newName)) throw new Error("TeknoGSC: invalid GSC identifier.");
            const range = doc.getWordRangeAtPosition(position);
            const word = doc.getText(range);
            // include the CURRENT document too (it is indexed on change, but be safe)
            workspaceIndex.indexDocument(doc);
            const edit = new vscode.WorkspaceEdit();
            for (const { uri, edits } of findReferences(word)) {
                for (const e of edits) edit.replace(uri, e.range, newName);
            }
            return edit;
        },
    }));

    context.subscriptions.push(vscode.languages.registerReferenceProvider({ language: "gsc" }, {
        provideReferences(doc, position, ctx) {
            const range = doc.getWordRangeAtPosition(position);
            if (!range) return null;
            const word = doc.getText(range);
            const known = visibleNameSet(doc);
            if (!known.has(word.toLowerCase())) return null;
            workspaceIndex.indexDocument(doc);
            const out = [];
            for (const { uri, edits } of findReferences(word)) {
                for (const e of edits) out.push(new vscode.Location(uri, e.range));
            }
            return out;
        },
    }));

    context.subscriptions.push(vscode.languages.registerDocumentHighlightProvider({ language: "gsc" }, {
        provideDocumentHighlights(doc, position) {
            const range = doc.getWordRangeAtPosition(position);
            if (!range) return null;
            const word = doc.getText(range);
            const re = wordRe(word, "");
            const out = [];
            const text = doc.getText();
            let m;
            while ((m = re.exec(text)) !== null) {
                out.push(new vscode.DocumentHighlight(new vscode.Range(textToPosition(text, m.index), textToPosition(text, m.index + m[0].length))));
                re.lastIndex = m.index + m[0].length;
            }
            return out;
        },
    }));
}

// --- folding ranges ---------------------------------------------------------------

function registerFolding(context) {
    context.subscriptions.push(vscode.languages.registerFoldingRangeProvider({ language: "gsc" }, {
        provideFoldingRanges(doc) {
            const ranges = [];
            const braceStack = [];
            const regionStack = [];
            let inBlockComment = false;
            for (let i = 0; i < doc.lineCount; i++) {
                const line = doc.lineAt(i);
                const text = line.text;
                let j = 0;
                let inString = false;
                let inLineComment = false;
                while (j < text.length) {
                    const ch = text[j];
                    const next = text[j + 1];
                    if (inLineComment) break;
                    if (inBlockComment) {
                        if (ch === "*" && next === "/") { inBlockComment = false; j += 2; continue; }
                        j++;
                        continue;
                    }
                    if (inString) {
                        if (ch === "\\") { j += 2; continue; }
                        if (ch === '"') inString = false;
                        j++;
                        continue;
                    }
                    if (ch === "/" && next === "/") { inLineComment = true; continue; }
                    if (ch === "/" && next === "*") { inBlockComment = true; j += 2; continue; }
                    if (ch === '"') { inString = true; j++; continue; }
                    if (ch === "{") braceStack.push(i);
                    else if (ch === "}") {
                        const start = braceStack.pop();
                        if (start !== undefined && i > start) ranges.push(new vscode.FoldingRange(start, i));
                    }
                    j++;
                }
                const trimmed = text.trim();
                if (/^\/\/#region\b/.test(trimmed)) regionStack.push(i);
                else if (/^\/\/#endregion\b/.test(trimmed)) {
                    const start = regionStack.pop();
                    if (start !== undefined && i > start) ranges.push(new vscode.FoldingRange(start, i));
                }
            }
            return ranges;
        },
    }));
}

// --- document links (#include) ------------------------------------------------------

function registerDocumentLinks(context) {
    context.subscriptions.push(vscode.languages.registerDocumentLinkProvider({ language: "gsc" }, {
        provideDocumentLinks(doc) {
            const links = [];
            const incRe = /^[ \t]*#include[ \t]+([A-Za-z_][\w\\:]*)[ \t]*;?[ \t]*$/gm;
            const text = doc.getText();
            let m;
            while ((m = incRe.exec(text)) !== null) {
                const target = m[1];
                const start = doc.positionAt(m.index + m[0].indexOf(target));
                const range = new vscode.Range(start, textToPosition(text, m.index + m[0].indexOf(target) + target.length));
                const files = workspaceIndex.includeToFiles(target);
                if (files.length) {
                    links.push(new vscode.DocumentLink(range, vscode.Uri.file(files[0])));
                    continue;
                }
                const stock = diag.stockDir();
                if (stock) {
                    const norm = target.replace(/\\/g, "/");
                    for (const ext of [".gscbin", ".gsc"]) {
                        const p = path.join(stock, norm + ext);
                        if (fs.existsSync(p)) { links.push(new vscode.DocumentLink(range, vscode.Uri.file(p))); break; }
                    }
                }
            }
            return links;
        },
    }));
}

module.exports = { registerDocumentSymbols, registerWorkspaceSymbols, registerSignatureHelp, registerRename, registerFolding, registerDocumentLinks, wordRe, textToPosition };
