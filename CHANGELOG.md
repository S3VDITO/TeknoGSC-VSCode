# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.3.2] - 2026-12-23

### Fixed
- **Stock navigation worked only until the document was already open** ("works a couple of times, then stops"). The reveal was hooked to `onDidOpenTextDocument`, which fires only on the FIRST open of a URI — every subsequent F12 into the same stock file did nothing. Definition results are now plain `vscode.Location`s (VS Code reveals them natively, fresh or already-open), and the manual open path uses `showTextDocument` with a `selection`, which works for open documents too. The whole `pendingReveals` machinery is gone.
- **Lazy decompilation could get stuck on the placeholder**: the kick lived in the same first-open-only event. It now lives inside the content provider itself (fires every time a placeholder is served), in-flight decompiles are deduplicated, and the `onDidChange` event refreshes open placeholder docs whenever the tool finishes.
- Added an `Output` channel ("TeknoGSC Stock Source") logging every stock resolution decision — makes any future "it stopped working" diagnosable in seconds.

## [0.3.1] - 2026-12-23

### Fixed
- **Ctrl+Click on `#include` no longer opens a raw `.gscbin` binary.** Include links now resolve through the same chain as go-to-definition: workspace custom copy (editable) → `iw5-scripts` stock dump (read-only virtual doc) → the game's stock `.gscbin` **lazily decompiled on open** (a placeholder shows "decompiling…" and the view refreshes automatically when the bundled tool finishes). A binary blob is never a link target.

### Added
- **F12 on an `#include` path** opens the script the include resolves to — your custom copy first, otherwise the stock original.

## [0.3.0] - 2026-12-23

### Added
- **Go to the original (stock source fallback).** F12 / Ctrl+Click on a script-call target (`maps\mp\_utility::_giveweapon`) now resolves in priority order: (1) custom implementation in the workspace, (2) decompiled stock source from an `iw5-scripts` clone (auto-probed next to the workspace or in the home dir, or set `teknoGsc.stockScriptsPath`), (3) the game's stock `.gscbin` **decompiled on demand** with the bundled gsc-tool (cached per session). When both custom and stock exist, Peek Definitions (Alt+F12) offers both.
- **Read-only stock viewer** — stock scripts open as virtual documents (scheme `gsc-stock:`), so they can never be edited by accident; syntax highlighting applies, and the view scrolls straight to the function.
- **TeknoGSC: Browse stock scripts** — QuickPick over the whole dump (repo mode) or the game's stock folder (decompile-on-open mode).
- **TeknoGSC: Open stock original for script call under cursor** — same resolution as F12, usable from a keybinding.
- Hover on a script-call target without a custom implementation now says the original will be opened instead.

### Fixed
- Stock-viewer documents no longer leak into the workspace symbol index (they would have flooded completions with stock functions).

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
