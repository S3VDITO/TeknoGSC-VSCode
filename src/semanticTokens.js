// Semantic tokens for GSC: a regex-based registerDocumentSemanticTokensProvider —
// a first-class API that needs no language server. Default themes (Dark+, Light+,
// One Dark Pro, Monokai) support semantic tokens out of the box with scope fallbacks
// (function.defaultLibrary -> support.function, function -> entity.name.function).
//
// What semantic tokens add over the TextMate grammar:
//   - builtin functions/methods are marked `defaultLibrary` so themes that
//     differentiate (Monokai: cyan vs green) separate engine calls from your code
//   - workspace functions (visible through #include, from the index) are `function`
//     even when the grammar's alternations cannot know them
//   - script-call targets after `path::` resolve through the include graph
// The grammar stays authoritative for strings/comments/keywords (we emit nothing there).
const vscode = require("vscode");
const workspaceIndex = require("./workspaceIndex");
const builtins = require("./builtins");

const TOKEN_TYPES = ["function"];
const TOKEN_MODIFIERS = ["declaration", "defaultLibrary"];
const TYPE_FUNCTION = 0;
const MOD_DECLARATION = 1 << 0;
const MOD_DEFAULT_LIBRARY = 1 << 1;

const LEGEND = new vscode.SemanticTokensLegend(TOKEN_TYPES, TOKEN_MODIFIERS);

function registerSemanticTokens(context) {
    const provider = {
        legend: LEGEND,
        provideDocumentSemanticTokens(doc) {
            const builder = new vscode.SemanticTokensBuilder(LEGEND);
            const text = doc.getText();
            const known = new Map(); // lowercase user-function name -> canonical
            for (const f of workspaceIndex.visibleFunctions(doc)) known.set(f.name.toLowerCase(), f.name);

            // definitions first (declaration modifier)
            const defRe = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\([^;\r\n]*\)\s*(?:\/\/.*)?$/gm;
            let m;
            while ((m = defRe.exec(text)) !== null) {
                const pos = doc.positionAt(m.index + m[0].indexOf(m[1]));
                builder.push(pos.line, pos.character, m[1].length, TYPE_FUNCTION, MOD_DECLARATION);
            }

            // a crude comment mask so we do not color inside // and /* */ and "strings"
            const mask = buildCodeMask(text);

            // calls: identifier followed by '('
            const callRe = /\.?([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
            while ((m = callRe.exec(text)) !== null) {
                const idx = m.index + (m[0][0] === "." ? 1 : 0);
                if (!mask[idx]) continue;
                const name = m[1].toLowerCase();
                const pos = doc.positionAt(idx);
                const lineText = doc.lineAt(pos.line).text;
                // definition lines are already handled above
                if (m[0].startsWith(".") && builtins.isBuiltinMethod(name)) {
                    builder.push(pos.line, pos.character, m[1].length, TYPE_FUNCTION, MOD_DEFAULT_LIBRARY);
                } else if (!m[0].startsWith(".")) {
                    if (builtins.isBuiltinFunction(name) || builtins.isBuiltinMethod(name)) {
                        builder.push(pos.line, pos.character, m[1].length, TYPE_FUNCTION, MOD_DEFAULT_LIBRARY);
                    } else if (known.has(name)) {
                        builder.push(pos.line, pos.character, m[1].length, TYPE_FUNCTION, 0);
                    }
                }
                void lineText;
            }

            // script-call targets: path::func
            const scRe = /([A-Za-z_][\w\\]*(?:\\[\w]+)*)(::)([A-Za-z_][A-Za-z0-9_]*)/g;
            while ((m = scRe.exec(text)) !== null) {
                const nameIdx = m.index + m[1].length + m[2].length;
                if (!mask[nameIdx]) continue;
                const pos = doc.positionAt(nameIdx);
                const name = m[3].toLowerCase();
                if (builtins.isBuiltinFunction(name) || builtins.isBuiltinMethod(name)) {
                    builder.push(pos.line, pos.character, m[3].length, TYPE_FUNCTION, MOD_DEFAULT_LIBRARY);
                } else if (known.has(name)) {
                    builder.push(pos.line, pos.character, m[3].length, TYPE_FUNCTION, 0);
                }
            }
            return builder.build();
        },
    };
    context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: "gsc" }, provider, LEGEND));
}

// byte mask: true where the char is real code (not comment/string content)
function buildCodeMask(text) {
    const mask = new Uint8Array(text.length);
    let i = 0;
    let inBlock = false;
    let inString = false;
    while (i < text.length) {
        const ch = text[i];
        if (inBlock) {
            if (ch === "*" && text[i + 1] === "/") { inBlock = false; mask[i] = 0; mask[i + 1] = 0; i += 2; continue; }
            i++;
            continue;
        }
        if (inString) {
            if (ch === "\\") { i += 2; continue; }
            if (ch === '"') { inString = false; mask[i] = 0; i++; continue; }
            i++;
            continue;
        }
        if (ch === "/" && text[i + 1] === "/") {
            while (i < text.length && text[i] !== "\n") { mask[i] = 0; i++; }
            continue;
        }
        if (ch === "/" && text[i + 1] === "*") { inBlock = true; i += 2; continue; }
        if (ch === '"') { inString = true; mask[i] = 0; i++; continue; }
        mask[i] = 1;
        i++;
    }
    return mask;
}

module.exports = { registerSemanticTokens };
