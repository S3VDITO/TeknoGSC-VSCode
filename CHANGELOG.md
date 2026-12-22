# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.2.0] - 2026-12-23

### Added
- **Semantic tokens** — builtin functions/methods are marked `defaultLibrary`, workspace functions resolve through the include graph: themes that differentiate (Monokai, One Dark Pro) now separate engine calls from your code; enabled by default for `.gsc` via `configurationDefaults`.
- **Outline / document symbols** (`Ctrl+Shift+O`, the Outline view): every function with its parameter list, plus `//#region` containers.
- **Workspace symbols** — `#` in the quick-open box searches every function across all indexed `.gsc/.csc/.gsh` files.
- **Signature help** — parameter hints inside call parens for IW5 builtins (arity from gsc-tool tables), workspace functions (real param names) and Tekno-dispatched builtins with curated docs.
- **Rename symbol** (F2) — renames a workspace function across every file that references it, case-insensitive (GSC is case-insensitive); `prepareRename` guards builtins/engine names.
- **Find references** (`Shift+F12`) and **document highlight** for workspace functions.
- **Folding ranges** — brace blocks plus `//#region` / `//#endregion` pairs (the TM grammar folding markers also moved to the `//#region` convention).
- **`#include` document links** — Ctrl+Click an include path to open the target script (workspace and `custom_scripts/stock/` both resolve).
- **Safe formatter** — whitespace-only (indentation + trailing whitespace), refuses files with unbalanced braces or unterminated strings; `editor.formatOnSave` works natively once enabled. Settings: `teknoGsc.format.useTabs`, `teknoGsc.format.indentSize`.
- **Snippets** — 21 GSC idioms: `forinf` event loops, `foreach`/`foreachk`, `waittill`/`notify`/`endon`, `thread`, qualified script calls, engine-token-safe `${thing}_init`, `setarchive` bot control, `getsubstr`, `//#region`, file header, and more.
- **`tools/generate-grammar.js`** — the TextMate grammar is now generated from `data/iw5_builtins.json` (455 builtin functions + 781 methods inlined as `support.function.builtin.gsc` / `support.function.method.gsc`), following the scope conventions of the Microsoft cpp/MagicPython grammars (punctuation scopes, `meta.function-call`, anchored definitions, hex/float numbers, vector literals, `[[ ]]` pointer calls, `&"..."` localized strings).

### Fixed
- **`#define` no longer flagged as an error.** Verified against the bundled gsc-tool 1.6.2: `#define FOO 5` + usage compiles to `OP_GetByte 5` — the preprocessor substitutes constants and function-like macros correctly. The old rule was written against an older tool.
- **Grammar no longer highlights `/$ ... $/` dev2 blocks** — they exist only on S1/S2/H1/H2 and are a compile error on IW5.
- **Grammar directive set now matches the IW5 preprocessor exactly** (`ifdef ifndef if elif elifdef elifndef else endif define undef pragma warning error line include inline using_animtree`); unknown `#words` render as invalid.
- **`->` removed from operators** — it is not an IW5 token.
- **`world` handling aligned** with the parser keyword table (`level self game anim` are parser keywords; `world` kept as a language variable by convention).
- **`//#region` no longer false-positives the dev-block lint** (lookbehind guard); the old `#region` folding markers were removed from the language configuration since `#region` is not an IW5 directive.

### Changed
- New lint rules: invalid IW5 directives (`#region`, `#using`, `#insert`, `#namespace`, `#precache`, `#conditional` → error), non-IW5 function modifiers (`private`/`autoexec`/`callback`, the Plutonium dialect → error), `/$` dev2 → error, `/#` dev blocks → warning (the TeknoGSC loader compiles `build::prod`, so dev blocks fail in game).
- `init`/`main` warning kept and verified: both are IW5 token-table entries (0x0680 / 0x0672) and the loader compiles with token slots enabled.
- Engines floor raised to VS Code 1.74 (activation events are implicit since then); `activationEvents` emptied accordingly.

## [0.1.1] - 2026-12-22
- First packaged release: grammar, IntelliSense (builtins + workspace), real-compiler diagnostics on save/change, TeknoGSC lint rules, compile/deploy/reindex commands, bundled gsc-tool.
