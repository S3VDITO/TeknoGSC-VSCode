// Safe whitespace-only formatter for GSC (document + selection).
//
// Design constraints (learned from GSCode's formatter and gsc-tool's printer):
//   - gsc-tool `parse` mode round-trips the AST through printer.cpp and LOSES
//     comments -> unusable as a formatter. A whitespace-only pass is the only
//     corruption-proof approach without a full parser.
//   - Refuse to touch files that look broken (unbalanced braces, unterminated
//     strings/comments) — a formatter must never edit what it cannot understand.
//   - Only indentation + trailing whitespace change; tokens are never reflowed,
//     so gsc-tool diagnostics stay anchored to their lines/columns.
const vscode = require("vscode");

function settings() {
    const cfg = vscode.workspace.getConfiguration("teknoGsc");
    return {
        useTabs: cfg.get("format.useTabs", true),
        indentSize: cfg.get("format.indentSize", 4),
    };
}

// Scan one physical line (given whether a /* block comment is open) and return
// its brace delta plus whether the string or block comment stays open after it.
function scanLine(text, inBlockComment) {
    let braceDelta = 0;
    let i = 0;
    let inString = false;
    let inBlock = inBlockComment;
    while (i < text.length) {
        const ch = text[i];
        const next = text[i + 1];
        if (inBlock) {
            if (ch === "*" && next === "/") { inBlock = false; i += 2; continue; }
            i++;
            continue;
        }
        if (inString) {
            if (ch === "\\") { i += 2; continue; }
            if (ch === '"') inString = false;
            i++;
            continue;
        }
        if (ch === "/" && next === "/") break;           // line comment — rest is inert
        if (ch === "/" && next === "*") { inBlock = true; i += 2; continue; }
        if (ch === '"') { inString = true; i++; continue; }
        if (ch === "{") braceDelta++;
        else if (ch === "}") braceDelta--;
        i++;
    }
    return { braceDelta, hasOpenString: inString, inBlockComment: inBlock };
}

// Refuse files a whitespace pass could corrupt.
function validate(text) {
    let braces = 0;
    let inBlock = false;
    let openString = false;
    for (const line of text.split(/\r?\n/)) {
        const r = scanLine(line, inBlock);
        inBlock = r.inBlockComment;
        openString = openString || r.hasOpenString;
        braces += r.braceDelta;
    }
    if (openString) return { ok: false, reason: "unterminated string literal" };
    if (braces !== 0) return { ok: false, reason: `unbalanced braces (${braces > 0 ? "missing }" : "extra }"})` };
    if (inBlock) return { ok: false, reason: "unterminated /* comment" };
    return { ok: true };
}

// The code (non-comment, non-string) part of a line, for brace counting and
// "does this line start a block" decisions. Comment/string content is dropped.
function codePart(text) {
    let out = "";
    let i = 0;
    let inString = false;
    while (i < text.length) {
        const ch = text[i];
        const next = text[i + 1];
        if (inString) {
            if (ch === "\\") { i += 2; continue; }
            if (ch === '"') inString = false;
            i++;
            continue;
        }
        if (ch === "/" && next === "/") break;
        if (ch === "/" && next === "*") { const e = text.indexOf("*/", i); if (e === -1) break; i = e + 2; continue; }
        if (ch === '"') { inString = true; i++; continue; }
        out += ch;
        i++;
    }
    return out;
}

// Compute edits: indentation per brace depth + trailing-whitespace trim.
// When `range` is given, only lines intersecting it are edited (range format),
// but depth is still computed from the top so mid-file ranges indent correctly.
function makeEdits(doc, range, s) {
    const unit = s.useTabs ? "\t" : " ".repeat(s.indentSize);
    const edits = [];
    let depth = 0;
    let inBlock = false;
    for (let i = 0; i < doc.lineCount; i++) {
        const line = doc.lineAt(i);
        const text = line.text;

        if (inBlock) {
            // inside a block comment: trim trailing whitespace, keep indentation as-is
            const trimmed = text.replace(/[ \t]+$/, "");
            if (trimmed !== text && (!range || intersectsLine(range, i))) {
                edits.push(vscode.TextEdit.replace(line.range, trimmed));
            }
            const after = scanLine(text, true);
            inBlock = after.inBlockComment;
            continue;
        }

        const trimmed = text.trim();
        if (trimmed.length === 0) {
            if (text.length > 0 && (!range || intersectsLine(range, i))) {
                edits.push(vscode.TextEdit.replace(line.range, ""));
            }
            const r = scanLine(text, false);
            inBlock = r.inBlockComment;
            continue;
        }

        const code = codePart(trimmed);
        const r = scanLine(trimmed, false);
        inBlock = r.inBlockComment;

        // a closing brace belongs to the block above: dedent before applying
        const closes = /^[}\)]/.test(code);
        const effectiveDepth = Math.max(0, depth - (closes ? 1 : 0));
        const replacement = unit.repeat(effectiveDepth) + trimmed.replace(/[ \t]+$/, "");

        if (replacement !== text && (!range || intersectsLine(range, i))) {
            edits.push(vscode.TextEdit.replace(line.range, replacement));
        }
        depth = Math.max(0, depth + r.braceDelta);
    }
    return edits;
}

function intersectsLine(range, line) {
    return line >= range.start.line && line <= range.end.line;
}

function skipMessage(reason) {
    vscode.window.showWarningMessage(`TeknoGSC: format skipped — ${reason}.`);
}

function registerFormatter(context) {
    context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider({ language: "gsc" }, {
        provideDocumentFormattingEdits(doc) {
            const v = validate(doc.getText());
            if (!v.ok) { skipMessage(v.reason); return []; }
            return makeEdits(doc, null, settings());
        },
    }));

    context.subscriptions.push(vscode.languages.registerDocumentRangeFormattingEditProvider({ language: "gsc" }, {
        provideDocumentRangeFormattingEdits(doc, range) {
            const v = validate(doc.getText());
            if (!v.ok) { skipMessage(v.reason); return []; }
            return makeEdits(doc, range, settings());
        },
    }));
}

module.exports = { registerFormatter, validate, makeEdits };
