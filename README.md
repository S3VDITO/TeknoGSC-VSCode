# TeknoGSC VS Code — GSC modding for TeknoMW3

VS Code extension for **GSC modding under TeknoGSC** (TeknoMW3 dedicated servers): syntax highlighting, IntelliSense on the real IW5 builtins, **diagnostics from the actual compiler** the loader links, and TeknoGSC-specific lint rules — the engine lessons (the `#define` trap, stock `init`/`main` token names, string indexing, bot `switchtoweapon`, ...) as live squiggles.

## Install

1. Copy this folder to `%USERPROFILE%\.vscode\extensions\s3vdito.teknogsc-vscode-0.1.0` (or: `code --install-extension` a packaged `.vsix`).
2. Reload VS Code (`Developer: Reload Window`).
3. Open your `custom_scripts/` folder (the one with `maps/` inside — the layout the game loads).

The extension ships **`bin/gsc-tool.exe` bundled** - zero setup, it is the same compiler the server links in-process, so a clean compile here is a clean compile in the game (byte-identical bytecode). Override with `teknoGsc.gscToolPath` if you want another build (sibling checkouts `../TeknoGSC-ref/tools`, `../TeknoGSC/tools` are also probed).

## Features

### Syntax highlighting (generated grammar)
* The TextMate grammar is **generated from the real gsc-tool tables** (`tools/generate-grammar.js` -> `syntaxes/gsc.tmLanguage.json`): 455 builtin functions (`support.function.builtin`) and 781 builtin methods (`support.function.method`) are inlined, so themes that differentiate (Monokai, One Dark Pro) color engine calls apart from your own code.
* Scope conventions follow the Microsoft cpp / MagicPython grammars: `entity.name.function` on definitions, `meta.function-call` at call sites, proper punctuation scopes, hex/float numbers, vector literals `( 0, 0, 0 )`, `[[ level.func ]]( )` pointer calls, `&"..."` localized strings, and the exact IW5 directive set (unknown `#words` render invalid).
* **Semantic tokens** on top: workspace functions resolve through the include graph; enabled by default for `.gsc`.

### Language features
* **Outline** (`Ctrl+Shift+O` / Outline view) — functions with parameter lists + `//#region` containers.
* **Workspace symbols** — type `#` in quick-open to search every function across the workspace.
* **Signature help** — parameter hints inside call parens: real names for your functions, arity for the 1236 builtins.
* **Rename** (F2), **Find references** (`Shift+F12`), **go-to-definition** (F12) — case-insensitive, include-graph aware.
* **Folding** — braces + `//#region` / `//#endregion`.
* **Ctrl+Click `#include` paths** — opens the target script (workspace or `custom_scripts/stock/`).
* **Formatter** — safe whitespace-only pass (indentation + trailing whitespace); refuses broken files, never reflows code so diagnostics stay anchored. `teknoGsc.format.useTabs` / `teknoGsc.format.indentSize`.
* **Snippets** — 21 idioms: `forinf` event loops, `waittill`/`notify`/`endon`, `thread`, qualified script calls, engine-token-safe `${thing}_init`, `setarchive` bot control, `//#region` and more.

### IntelliSense
* **455 builtin functions + 781 builtin methods** (extracted from gsc-tool's IW5 tables) with completions and hovers.
* Workspace completions: every function defined in your `.gsc` files, including `#include`d scripts.
* Cross-script calls: type `maps\mp\yourmod\thing::` and get that script's functions.
* **Go-to-definition for workspace functions (F12), with stock fallback:** `self maps\mp\_utility::_giveweapon( var_0 );` — F12 opens YOUR custom `maps/mp/_utility.gsc` if you have one, otherwise the **decompiled stock original** (read-only). Resolution order: workspace custom → `iw5-scripts` clone (`teknoGsc.stockScriptsPath`, or auto-probed next to the workspace / in `~`) → the game's `custom_scripts/stock/*.gscbin` decompiled on demand with the bundled gsc-tool. `Alt+F12` (Peek) shows custom + original side by side. **TeknoGSC: Browse stock scripts** lists the whole dump.

### Diagnostics (the real compiler)
* `[ERROR]:compiler:<file>:<line>:<col>: ...` from `gsc-tool -m comp -g iw5 -s pc` mapped onto squiggles.
* On save by default (`teknoGsc.compileOnSave`), on change optionally (`teknoGsc.compileOnChange`), plus commands:
  * **TeknoGSC: Compile current file**
  * **TeknoGSC: Compile all .gsc in workspace**

### TeknoGSC lint rules (instant, no compile)
Each rule is an engine lesson from the TeknoGSC README or a fact verified against the bundled gsc-tool build (bytecode disassembly):

| Squiggle | Why |
|---|---|
| `#region`, `#using`, `#insert`, `#namespace`, `#precache`, `#conditional` → **error** | not IW5 directives — gsc-tool iw5 rejects them. Use `//#region` (a plain comment) for folding |
| `private`/`autoexec`/`callback` modifiers → **error** | other-dialect (Plutonium) syntax, not IW5 GSC |
| `/$ $/` → **error** | dev2 blocks exist only on S1/S2/H1/H2 |
| `/# #/` → warning | dev blocks need a dev-mode compile; the TeknoGSC loader compiles `build::prod`, so they fail in game |
| `init(...)` / `main(...)` → warning | IW5 token-table entries (0x0680 / 0x0672): gsc-tool emits a numeric slot and the engine resolves it to the STOCK function. Rename (`thing_init`) unless replacing a stock script (like `_tweakables`) |
| `name[0]` → warning | GSC cannot index strings — use `getsubstr` |
| `true`/`false` → info | prefer `1`/`0`; some engine paths reject boolean literals |
| `switchtoweapon(` → warning | aborts the calling thread on a test client; for bots use `setarchive( "botweapon", slot, name )` |
| `setspeed(...)` etc. → **error** | not stock IW5 builtins (real ones: `vehicle_setspeed`, `setsentryowner`+`setmode`, ...) |
| unresolved `#include` → warning | the target must exist in the workspace or in `custom_scripts/stock/` |

`#define` **works** on the bundled gsc-tool 1.6.2 (constants and function-like macros substitute at preprocessing — verified in bytecode: `#define FOO 5` + `FOO` compiles to `OP_GetByte 5`) — the old "#define is an error" lesson applied to an older tool and is gone.

### Deploy
**TeknoGSC: Deploy custom_scripts to game folder** — copies your workspace `maps/` into `<gameDir>\custom_scripts\maps` (`teknoGsc.gameDir`). Change the map or restart the server afterwards: the loader's compile cache is content-hash based — a deployed (changed) file is recompiled immediately, so the deploy is live immediately and nothing stale can ever be served.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `teknoGsc.gscToolPath` | *(auto)* | path to `gsc-tool.exe` |
| `teknoGsc.gameDir` | *(empty)* | game folder for Deploy |
| `teknoGsc.compileOnSave` | `true` | real compile on save |
| `teknoGsc.compileOnChange` | `false` | also compile on change (debounced) |
| `teknoGsc.lintEnabled` | `true` | TeknoGSC lint rules |

## Files

* `syntaxes/gsc.tmLanguage.json` — GSC grammar, **generated**: run `npm run generate-grammar` after touching `data/iw5_builtins.json`
* `data/iw5_builtins.json` — generated from `TeknoGSC/third_party/gsc-tool/src/gsc/engine/iw5_pc_{func,meth,token}.cpp`
* `tools/generate-grammar.js`, `tools/generate-icon.js` — generators (grammar, marketplace icon)
* `src/` — plain JavaScript, no build step
* `snippets/gsc.json` — GSC idiom snippets

## Credits

* [gsc-tool](https://github.com/xensik/gsc-tool) by xensik — the compiler and the builtin tables.
* [TeknoGSC](https://github.com/S3VDITO/TeknoGSC) — the GSC loader and bots this tooling targets.

License: **GPL-3.0**.
