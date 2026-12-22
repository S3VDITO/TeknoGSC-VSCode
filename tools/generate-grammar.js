#!/usr/bin/env node
// Generates syntaxes/gsc.tmLanguage.json from data/iw5_builtins.json.
//
// Ground truth for the keyword lists: the vendored gsc-tool source
// (TeknoGSC-ref/third_party/gsc-tool/src/gsc/parser.cpp keyword_map and
// preprocessor.cpp directives_), verified against iw5mp behavior:
//   - init/main ARE in the IW5 token table (0x0680 / 0x0672) -> slot-encoded
//   - childthread/call ARE in the parser keyword map and emit real opcodes
//     (OP_ScriptLocalChildThreadCall is in iw5_pc_code.cpp)
//   - /$ $/ dev blocks are feature::dev2 (S1/S2/H1/H2), NOT IW5
//   - #region/#using/#insert/#namespace/#precache/#conditional do NOT exist in IW5
//
// Scope conventions follow the Microsoft grammars (cpp / MagicPython):
//   support.function.builtin.gsc  IW5 builtin functions (engine calls)
//   support.function.method.gsc   IW5 builtin methods (entity-> calls)
//   entity.name.function.gsc      function DEFINITION names
//   entity.name.function.call.gsc function CALL names
//   variable.function.gsc         [[ expr ]]() pointer-call targets
//   variable.language.gsc         level/self/game/anim/world
//   keyword.control.directive.gsc #include / #define ... (+ punctuation.definition.directive)
//   meta.function-call.gsc        call site container (unstyled)
//
// Usage: node tools/generate-grammar.js   (run after updating iw5_builtins.json)

"use strict";
const fs = require("fs");
const path = require("path");

const builtins = require("../data/iw5_builtins.json");
const functions = Object.keys(builtins.function || {}).sort();
const methods = Object.keys(builtins.method || {}).sort();

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alternation = (names) => names.map(esc).join("|");

// --- keyword lists (parser.cpp keyword_map, grouped by role) -----------------
const CONTROL_FLOW = ["if", "else", "do", "while", "for", "foreach", "in", "switch", "case", "default", "break", "continue", "return"];
const CONTROL_EVENT = ["wait", "waittill", "waittillmatch", "waittillframeend", "waitframe", "notify", "endon"];
const THREADING = ["thread", "childthread", "thisthread", "call"];
const ASSERTS = ["assert", "assertex", "assertmsg", "breakpoint", "prof_begin", "prof_end"];
const OPERATOR_WORDS = ["isdefined", "istrue", "size"];
const VAR_LANGUAGE = ["level", "self", "game", "anim", "world"];
const CONSTANTS = ["true", "false", "undefined"];
const BUILTIN_MACROS = ["__FILE__", "__LINE__", "__DATE__", "__TIME__"];

// Real IW5 preprocessor directive set (preprocessor.cpp directives_).
// NOTE: no #if/#region/#using/#insert/#namespace/#precache/#conditional on IW5.
const DIRECTIVES = ["ifdef", "ifndef", "if", "elif", "elifdef", "elifndef", "else", "endif", "define", "undef", "pragma", "warning", "error", "line", "include", "inline", "using_animtree"];

const K = (names) => `\\b(?:${alternation(names)})\\b`;

const grammar = {
    name: "GSC (IW5 / TeknoGSC)",
    scopeName: "source.gsc",
    patterns: [
        { include: "#comments" },
        { include: "#devblocks" },
        { include: "#directives" },
        { include: "#animtree" },
        { include: "#invalid" },
        { include: "#strings" },
        { include: "#numbers" },
        { include: "#vector-literals" },
        { include: "#keywords" },
        { include: "#builtin-functions" },
        { include: "#builtin-methods" },
        { include: "#function-defs" },
        { include: "#script-calls" },
        { include: "#func-pointers" },
        { include: "#function-calls" },
        { include: "#operators" },
        { include: "#punctuation" },
    ],
    repository: {
        comments: {
            patterns: [
                { name: "comment.block.gsc", begin: "/\\*", end: "\\*/", beginCaptures: { "0": { name: "punctuation.definition.comment.begin.gsc" } }, endCaptures: { "0": { name: "punctuation.definition.comment.end.gsc" } } },
                { name: "comment.line.double-slash.gsc", match: "//.*$", captures: { "0": { name: "punctuation.definition.comment.gsc" } } },
                { name: "comment.line.region.gsc", match: "^\\s*(//#region\\b.*$|//#endregion\\s*$)", captures: { "1": { name: "meta.region.gsc" } } },
            ],
        },
        // /# ... #/ developer-comment blocks. IW5 supports them only in dev builds; the
        // TeknoGSC loader compiles with build::prod, where they fail (lint warns on them).
        devblocks: {
            patterns: [
                {
                    name: "comment.block.development.gsc",
                    begin: "/#",
                    end: "#/",
                    beginCaptures: { "0": { name: "punctuation.definition.comment.begin.development.gsc" } },
                    endCaptures: { "0": { name: "punctuation.definition.comment.end.development.gsc" } },
                },
            ],
        },
        directives: {
            patterns: [
                {
                    // #include / #using_animtree take a script path (unquoted) or the #animtree token
                    name: "meta.preprocessor.include.gsc",
                    match: "^\\s*(#)\\s*(include|using_animtree)\\b([^\\r\\n]*)$",
                    captures: {
                        "1": { name: "punctuation.definition.directive.gsc" },
                        "2": { name: "keyword.control.directive.include.gsc" },
                        "3": {
                            name: "meta.preprocessor.arguments.gsc",
                            patterns: [
                                { include: "#animtree" },
                                { include: "#strings" },
                                { match: "[A-Za-z_][A-Za-z0-9_\\\\:.;]*", name: "string.unquoted.include-path.gsc" },
                            ],
                        },
                    },
                },
                {
                    name: "meta.preprocessor.line.gsc",
                    match: "^\\s*(#)\\s*([A-Za-z_]+)\\b(.*)$",
                    captures: {
                        "1": { name: "punctuation.definition.directive.gsc" },
                        "2": {
                            name: "keyword.control.directive.gsc",
                            patterns: [
                                { match: `^(?:${alternation(DIRECTIVES)})$`, name: "keyword.control.directive.gsc" },
                                { match: "^.+$", name: "invalid.illegal.directive.gsc" },
                            ],
                        },
                        "3": {
                            name: "meta.preprocessor.arguments.gsc",
                            patterns: [
                                { include: "#strings" },
                                { match: K(BUILTIN_MACROS), name: "constant.language.preprocessor.gsc" },
                                { match: "\\b[A-Za-z_]\\w*\\b", name: "entity.name.other.preprocessor.macro.gsc" },
                                { match: "\\\\", name: "punctuation.separator.continuation.gsc" },
                            ],
                        },
                    },
                },
            ],
        },
        // #animtree: the anim tree token usable as a value once #using_animtree is declared.
        animtree: {
            patterns: [{ name: "constant.other.animtree.gsc", match: "#animtree\\b" }],
        },
        strings: {
            patterns: [
                {
                    // localized strings: &"MP_DEFUSING_EXPLOSIVE"
                    name: "string.quoted.double.localized.gsc",
                    begin: '(&?)(")',
                    beginCaptures: { "1": { name: "storage.modifier.localized.gsc" }, "2": { name: "punctuation.definition.string.begin.gsc" } },
                    end: '"',
                    endCaptures: { "0": { name: "punctuation.definition.string.end.gsc" } },
                    patterns: [{ include: "#string-escapes" }],
                },
            ],
        },
        "string-escapes": {
            patterns: [{ name: "constant.character.escape.gsc", match: "\\\\." }],
        },
        invalid: {
            patterns: [
                // unterminated string (GSC strings are single-line)
                { name: "invalid.illegal.unterminated-string.gsc", match: '"[^"\\r\\n]*$' },
            ],
        },
        numbers: {
            patterns: [
                { name: "constant.numeric.hexadecimal.gsc", match: "\\b0[xX][0-9a-fA-F]+\\b" },
                { name: "constant.numeric.float.gsc", match: "\\b\\d+\\.\\d*\\b" },
                { name: "constant.numeric.integer.gsc", match: "\\b\\d+\\b" },
            ],
        },
        // vector literals: ( x, y, z ) — three numeric components
        "vector-literals": {
            patterns: [
                {
                    name: "constant.numeric.vector.gsc",
                    match: "\\(\\s*(?:[-+]?\\d+\\.?\\d*|0[xX][0-9a-fA-F]+)\\s*,\\s*(?:[-+]?\\d+\\.?\\d*|0[xX][0-9a-fA-F]+)\\s*,\\s*(?:[-+]?\\d+\\.?\\d*|0[xX][0-9a-fA-F]+)\\s*\\)",
                },
            ],
        },
        keywords: {
            patterns: [
                { name: "keyword.control.flow.gsc", match: K(CONTROL_FLOW) },
                { name: "keyword.control.event.gsc", match: K(CONTROL_EVENT) },
                { name: "keyword.control.thread.gsc", match: K(THREADING) },
                { name: "keyword.control.assert.gsc", match: K(ASSERTS) },
                { name: "keyword.operator.word.gsc", match: K(OPERATOR_WORDS) },
                { name: "constant.language.gsc", match: K(CONSTANTS) },
                { name: "constant.language.preprocessor.gsc", match: K(BUILTIN_MACROS) },
                { name: "variable.language.gsc", match: K(VAR_LANGUAGE) },
            ],
        },
        "builtin-functions": {
            patterns: [
                {
                    comment: "IW5 builtin functions, generated from gsc-tool's iw5_pc_func.cpp table",
                    name: "support.function.builtin.gsc",
                    match: `\\b(?:${alternation(functions)})\\b`,
                },
            ],
        },
        "builtin-methods": {
            patterns: [
                {
                    comment: "IW5 builtin methods, generated from gsc-tool's iw5_pc_meth.cpp table",
                    name: "support.function.method.gsc",
                    match: `\\b(?:${alternation(methods)})\\b`,
                },
            ],
        },
        // function DEFINITIONS: name at line start followed by ( ... ) and no ';' before EOL.
        // GSC has no nested functions and no statement-level calls at column 0 in practice;
        // the no-semicolon guard keeps statement calls out of this rule.
        "function-defs": {
            patterns: [
                {
                    name: "meta.function.gsc",
                    match: "^\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*(\\()([^;\\r\\n]*?)(\\))\\s*(?://.*)?$",
                    captures: {
                        "1": { name: "entity.name.function.gsc" },
                        "2": { name: "punctuation.section.parameters.begin.bracket.round.gsc" },
                        "3": {
                            name: "variable.parameter.gsc",
                            patterns: [{ match: "\\b[A-Za-z_][A-Za-z0-9_]*\\b", name: "variable.parameter.gsc" }],
                        },
                        "4": { name: "punctuation.section.parameters.end.bracket.round.gsc" },
                        "5": { patterns: [{ include: "#comments" }] },
                    },
                },
            ],
        },
        // cross-script calls: maps\mp\_utility::getent etc.
        "script-calls": {
            patterns: [
                {
                    name: "meta.script-call.gsc",
                    match: "([A-Za-z_][A-Za-z0-9_]*(?:\\\\[A-Za-z_][A-Za-z0-9_]*)+)(::)([A-Za-z_][A-Za-z0-9_]*)",
                    captures: {
                        "1": { name: "entity.name.namespace.path.gsc" },
                        "2": { name: "punctuation.separator.namespace.gsc" },
                        "3": { patterns: [{ include: "#builtin-functions" }, { match: "[A-Za-z_][A-Za-z0-9_]*", name: "entity.name.function.call.gsc" }] },
                    },
                },
            ],
        },
        // function-pointer calls: [[ level.axis ]]( args ), [[ "string" ]]( args )
        "func-pointers": {
            patterns: [
                {
                    name: "meta.brackets.pointer.gsc",
                    begin: "\\[\\[",
                    end: "\\]\\]",
                    beginCaptures: { "0": { name: "punctuation.section.brackets.double.begin.gsc" } },
                    endCaptures: { "0": { name: "punctuation.section.brackets.double.end.gsc" } },
                    contentName: "variable.function.gsc",
                    patterns: [
                        { include: "#strings" },
                        { include: "#keywords" },
                        { match: "\\.", name: "punctuation.separator.access.dot.gsc" },
                    ],
                },
            ],
        },
        // generic call sites: name( ... ) — builtins and keywords have already matched,
        // so this catches user functions (same look as modern C++ in VS Code).
        "function-calls": {
            patterns: [
                {
                    name: "meta.function-call.gsc",
                    begin: "\\b([A-Za-z_][A-Za-z0-9_]*)\\s*(\\()",
                    beginCaptures: {
                        "1": { name: "entity.name.function.call.gsc" },
                        "2": { name: "punctuation.section.arguments.begin.bracket.round.gsc" },
                    },
                    end: "\\)",
                    endCaptures: { "0": { name: "punctuation.section.arguments.end.bracket.round.gsc" } },
                    patterns: [
                        { include: "#comments" },
                        { include: "#strings" },
                        { include: "#numbers" },
                        { include: "#vector-literals" },
                        { include: "#builtin-functions" },
                        { include: "#builtin-methods" },
                        { include: "#keywords" },
                        { include: "#script-calls" },
                        { include: "#func-pointers" },
                        { include: "#function-calls" },
                        { include: "#operators" },
                        { match: ",", name: "punctuation.separator.arguments.gsc" },
                    ],
                },
            ],
        },
        operators: {
            patterns: [
                { name: "keyword.operator.assignment.augmented.gsc", match: "(?:\\+=|-=|\\*=|/=|%=|\\|=|&=|\\^=|<<=|>>=)" },
                { name: "keyword.operator.assignment.gsc", match: "=" },
                { name: "keyword.operator.ternary.gsc", match: "\\?|(?<![A-Za-z0-9_]):(?![A-Za-z0-9_:])" },
                { name: "keyword.operator.comparison.gsc", match: "(?:==|!=|<=|>=|<|>)" },
                { name: "keyword.operator.logical.gsc", match: "(?:&&|\\|\\||!)" },
                { name: "keyword.operator.bitwise.gsc", match: "(?:<<|>>|&|\\||\\^|~)" },
                { name: "keyword.operator.arithmetic.gsc", match: "(?:\\+\\+|--|\\+|-|\\*|/|%)" },
            ],
        },
        punctuation: {
            patterns: [
                { name: "punctuation.terminator.statement.gsc", match: ";" },
                { name: "punctuation.separator.access.dot.gsc", match: "\\." },
                { name: "punctuation.section.block.begin.bracket.curly.gsc", match: "{" },
                { name: "punctuation.section.block.end.bracket.curly.gsc", match: "}" },
                { name: "punctuation.section.brackets.begin.bracket.square.gsc", match: "\\[" },
                { name: "punctuation.section.brackets.end.bracket.square.gsc", match: "\\]" },
                { name: "punctuation.section.parens.begin.bracket.round.gsc", match: "\\(" },
                { name: "punctuation.section.parens.end.bracket.round.gsc", match: "\\)" },
                { name: "punctuation.separator.comma.gsc", match: "," },
            ],
        },
    },
};

const outPath = path.join(__dirname, "..", "syntaxes", "gsc.tmLanguage.json");
fs.writeFileSync(outPath, JSON.stringify(grammar, null, 2) + "\n", "utf8");
const size = fs.statSync(outPath).size;
console.log(`gsc.tmLanguage.json written: ${functions.length} builtin functions, ${methods.length} builtin methods, ${size} bytes`);
