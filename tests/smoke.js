#!/usr/bin/env node
// Smoke tests: run the real lint + formatter code against the real TeknoGSC example
// scripts (mocked vscode module — no editor needed). Verifies:
//   1. clean, working scripts produce no false-positive diagnostics
//   2. each lint rule fires on its seeded bad input
//   3. the formatter indents correctly and refuses broken input
//   4. the generated grammar JSON parses
"use strict";
const path = require("path");
const fs = require("fs");

// --- minimal vscode mock -------------------------------------------------------
const SEV = { 0: "Error", 1: "Warning", 2: "Information", 4: "Hint" };
const vscode = {
    StatusBarAlignment: { Left: 1, Right: 2 },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 4 },
    Range: function (a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c !== undefined ? c : a, character: d !== undefined ? d : b }; },
    Position: function (l, c) { this.line = l; this.character = c; },
    Diagnostic: function (range, message, severity) { this.range = range; this.message = message; this.severity = severity; this.source = undefined; },
    Uri: { file: (p) => ({ fsPath: p, toString: () => "file:///" + p.replace(/\\/g, "/") }), parse: (s) => ({ fsPath: s }) },
    TextEdit: { replace: (range, text) => ({ range, text }) },
    CompletionItemKind: { Function: 1, Method: 2, Keyword: 13, Variable: 5 },
    CompletionItem: function (label) { this.label = label; },
    MarkdownString: function (s) { this.value = s; },
    window: { createStatusBarItem: () => ({ text: "", show() {}, hide() {} }), showWarningMessage() {}, showErrorMessage() {}, showInformationMessage() {} },
    languages: { createDiagnosticCollection: () => ({ set() {}, delete() {}, clear() {} }) },
    workspace: {
        getConfiguration: () => ({ get: (k, dflt) => (k === "lintEnabled" ? true : dflt) }),
        workspaceFolders: [],
    },
};
const Module = require("module");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (request === "vscode") return "vscode-mock";
    return origResolve.call(this, request, parent, ...rest);
};
require.cache["vscode-mock"] = { id: "vscode-mock", filename: "vscode-mock", loaded: true, exports: vscode };

const diag = require("../src/diagnostics");
const formatter = require("../src/formatter");
const stockSource = require("../src/stockSource");

// configurable settings for the mock
const SETTINGS = {};
vscode.workspace.getConfiguration = () => ({ get: (k, dflt) => (SETTINGS[k] !== undefined ? SETTINGS[k] : (k === "lintEnabled" ? true : dflt)) });
vscode.Uri.from = (parts) => ({ scheme: parts.scheme, authority: parts.authority, path: parts.path, fsPath: parts.path, toString: () => parts.scheme + "://" + parts.authority + parts.path });

let failures = 0;
function check(name, cond, detail) {
    if (cond) console.log(`  ok  ${name}`);
    else { failures++; console.error(`FAIL  ${name}${detail ? " — " + detail : ""}`); }
}

// fake document
function makeDoc(text, name = "test.gsc") {
    const lines = text.split("\n");
    const offsets = [];
    let o = 0;
    for (const l of lines) { offsets.push(o); o += l.length + 1; }
    const positionAt = (off) => {
        let line = 0;
        for (let i = 0; i < offsets.length; i++) if (offsets[i] <= off) line = i;
        return { line, character: off - offsets[line] };
    };
    return {
        uri: { fsPath: path.join(__dirname, name) },
        fileName: name,
        languageId: "gsc",
        getText: () => text,
        lineAt: (i) => ({ text: lines[i], range: new vscode.Range(i, 0, i, lines[i].length), isEmptyOrWhitespace: lines[i].trim().length === 0 }),
        lineCount: lines.length,
        positionAt,
    };
}

function lint(text, name) {
    return diag.lintDocument(makeDoc(text, name)).map((d) => `${SEV[d.severity]}: ${d.message.slice(0, 60)}`);
}

// --- 1. real example scripts must be clean -------------------------------------
const EXAMPLES = "C:/Users/evgen/TeknoGSC-ref/examples";
// clean = no ERROR-level diagnostics (warnings/info are advisory by design:
// true/false hints, contextual switchtoweapon notes; include resolution needs a
// real workspace, which the mock does not have)
const realFiles = ["bots/bots.gsc", "spawn_hud/_spawn_hud.gsc", "entry_point/_tekno_entry.gsc", "entry_point/_tweakables.gsc", "infect/infect_custom.gsc", "bots/bots_nav.gsc"];
for (const rel of realFiles) {
    const p = path.join(EXAMPLES, rel);
    if (!fs.existsSync(p)) { console.log(`  skip ${rel} (not found)`); continue; }
    const hits = diag.lintDocument(makeDoc(fs.readFileSync(p, "utf8"), rel))
        .filter((d) => d.severity === vscode.DiagnosticSeverity.Error)
        .map((d) => `Error: ${d.message.slice(0, 60)}`);
    check(`clean(errors-only): ${rel}`, hits.length === 0, hits.join(" | "));
}

// --- 2. each rule fires ---------------------------------------------------------
check("rule: invalid directive #region", lint("#region test\n").some((h) => h.startsWith("Error")));
check("rule: #using not flagged, #using_animtree fine", (() => {
    const bad = lint("#using maps\\mp\\x;\n");
    const good = lint("#using_animtree( #animtree );\n");
    return bad.some((h) => h.startsWith("Error")) && good.length === 0;
})());
check("rule: private modifier", lint("private foo()\n{\n}\n").some((h) => h.startsWith("Error")));
check("rule: /$ dev2 block", lint("/$ x $/\nfoo()\n{\n}\n").some((h) => h.startsWith("Error")));
check("rule: /# dev block warns", lint("/# dev comment #/\nfoo()\n{\n}\n").some((h) => h.startsWith("Warning")));
check("no false positive: //#region", lint("//#region helpers\nfoo()\n{\n}\n//#endregion\n").length === 0);
check("no false positive: // commented #define", lint("// #define FOO 5\nfoo()\n{\n}\n").length === 0);
check("no false positive: #define works", lint("#define FOO 5\nfoo()\n{\n\tlevel.x = FOO;\n}\n").length === 0);
check("rule: init entry point", lint("init()\n{\n}\n").some((h) => h.startsWith("Warning")));
check("no false positive: my_init", lint("my_init()\n{\n}\n").length === 0);
check("rule: string indexing", lint("foo()\n{\n\tc = name[0];\n}\n").some((h) => h.startsWith("Warning")));
check("rule: switchtoweapon", lint("foo()\n{\n\tself switchtoweapon( \"x\" );\n}\n").some((h) => h.startsWith("Warning")));
check("rule: setspeed not a builtin", lint("foo()\n{\n\tself setspeed( 5 );\n}\n").some((h) => h.startsWith("Error")));
check("no false positive: vehicle_setspeed", lint("foo()\n{\n\tveh vehicle_setspeed( 5 );\n}\n").length === 0);
check("rule: true/false info", lint("foo()\n{\n\tlevel.x = true;\n}\n").some((h) => h.startsWith("Information")));

// --- 3. formatter ----------------------------------------------------------------
{
    const input = [
        "#include maps\\mp\\_utility;",
        "my_init()",
        "{",
        "level.bots_foo = 1;",
        "for ( ;; )",
        "{",
        "level waittill( \"connected\", player );   ",
        "player thread greet( );",
        "}",
        "}",
    ].join("\n");
    const v = formatter.validate(input);
    check("formatter: accepts well-formed input", v.ok);
    const doc = makeDoc(input);
    const edits = formatter.makeEdits(doc, null, { useTabs: true, indentSize: 4 });
    // apply
    const applied = input.split("\n").map((l) => l);
    for (const e of edits) applied[e.range.start.line] = e.text;
    const out = applied.join("\n");
    check("formatter: level1 body indented", /\n\tlevel\.bots_foo/.test(out), out);
    check("formatter: nested loop indented", /\n\t\tlevel waittill/.test(out), out);
    check("formatter: trailing ws trimmed", !/   $/m.test(out));
    check("formatter: closing brace dedented", /\n\t\}\n\}/.test(out), out);
    const bad = "foo()\n{\n\tlevel.x = \"unclosed;\n}\n";
    check("formatter: refuses unterminated string", !formatter.validate(bad).ok);
    const unbalanced = "foo()\n{\n\tlevel.x = 1;\n";
    check("formatter: refuses unbalanced braces", !formatter.validate(unbalanced).ok);
}

// --- 4. grammar JSON + icons + package.json --------------------------------------
{
    const g = require("../syntaxes/gsc.tmLanguage.json");
    check("grammar: parses, has repository", g.scopeName === "source.gsc" && !!g.repository);
    check("grammar: builtins inlined", /iprintln/.test(g.repository["builtin-functions"].patterns[0].match));
    check("grammar: no /$ dev block", JSON.stringify(g.repository).indexOf("dev2") === -1 || !g.repository.devblocks);
    const pkg = require("../package.json");
    check("package.json: valid, v0.3.1", pkg.version === "0.3.1");
    check("package.json: icon exists", fs.existsSync(path.join(__dirname, "..", pkg.icon)));
    check("snippets: valid JSON", Array.isArray(Object.keys(require("../snippets/gsc.json"))));
}

// --- 5. stock source resolution -------------------------------------------------
(async () => {
    const dump = "C:/Users/evgen/iw5-scripts";
    if (fs.existsSync(path.join(dump, "maps", "mp", "_utility.gsc"))) {
        SETTINGS["stockScriptsPath"] = dump;
        stockSource.resetRootCache();
        const root = stockSource.repoRoot();
        check("stock: root resolves from setting", root.type === "repo");
        const src = stockSource.resolveRepoSource("maps\\mp\\_utility");
        check("stock: include path resolves to file", !!src && fs.existsSync(src.file), JSON.stringify(src));
        const text = fs.readFileSync(src.file, "utf8");
        const hit = stockSource.findFunctionLine(text, "_giveweapon");
        check("stock: _giveweapon found in _utility.gsc", !!hit && hit.line > 1000, JSON.stringify(hit));
        const miss = stockSource.findFunctionLine(text, "not_a_real_function_xyz");
        check("stock: missing function returns null", miss === null);
        const loc = await stockSource.stockDefinition("maps\\mp\\_utility", "_giveweapon", false);
        check("stock: stockDefinition returns virtual doc location", !!loc && loc.uri.scheme === "gsc-stock" && loc.uri.path.endsWith(".gsc"), JSON.stringify(loc && loc.uri));
        const rel = stockSource.includeToRel("maps\\mp\\_utility");
        check("stock: includeToRel normalizes", rel === "maps/mp/_utility");
        // include-chain resolution: the document link / F12-on-include target
        const providersMod = require("../src/providers");
        const t1 = providersMod.resolveIncludeTarget("maps\\mp\\_utility");
        check("stock: include target -> stock-repo virtual doc", !!t1 && t1.kind === "stock-repo" && t1.uri.path.endsWith("_utility.gsc"), JSON.stringify(t1 && t1.uri));
        const t2 = providersMod.resolveIncludeTarget("maps\\mp\\does_not_exist_xyz");
        const decompPossible = t2 && t2.kind === "stock-decomp";
        check("stock: unknown include -> null or stock-decomp (never raw .gscbin)", t2 === null || decompPossible, JSON.stringify(t2));
        if (decompPossible) check("stock: decomp target uri has .gsc ext", t2.uri.authority === "decomp" && t2.uri.path.endsWith(".gsc"));
        delete SETTINGS["stockScriptsPath"];
        stockSource.resetRootCache();
        // auto-probe: homedir clone should be found without the setting
        const auto = stockSource.repoRoot();
        check("stock: auto-probe finds ~/iw5-scripts", auto.type === "repo");
        stockSource.resetRootCache();
    } else {
        console.log("  skip stock tests (no iw5-scripts clone)");
    }
    finish();
})().catch((e) => { console.error(e); process.exit(1); });

function finish() {
    console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
    process.exit(failures === 0 ? 0 : 1);
}
