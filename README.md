# TeknoGSC VS Code — GSC modding for TeknoMW3

VS Code extension for **GSC modding under TeknoGSC** (TeknoMW3 dedicated servers): syntax highlighting, IntelliSense on the real IW5 builtins, **diagnostics from the actual compiler** the loader links, and TeknoGSC-specific lint rules — the engine lessons (the `#define` trap, stock `init`/`main` token names, string indexing, bot `switchtoweapon`, ...) as live squiggles.

## Install

1. Copy this folder to `%USERPROFILE%\.vscode\extensions\s3vdito.teknogsc-vscode-0.1.0` (or: `code --install-extension` a packaged `.vsix`).
2. Reload VS Code (`Developer: Reload Window`).
3. Open your `custom_scripts/` folder (the one with `maps/` inside — the layout the game loads).

The extension ships **`bin/gsc-tool.exe` bundled** - zero setup, it is the same compiler the server links in-process, so a clean compile here is a clean compile in the game (byte-identical bytecode). Override with `teknoGsc.gscToolPath` if you want another build (sibling checkouts `../TeknoGSC-ref/tools`, `../TeknoGSC/tools` are also probed).

## Features

### IntelliSense
* **455 builtin functions + 781 builtin methods** (extracted from gsc-tool's IW5 tables) with completions and hovers.
* Workspace completions: every function defined in your `.gsc` files, including `#include`d scripts.
* Cross-script calls: type `maps\mp\yourmod\thing::` and get that script's functions.
* Go-to-definition for workspace functions (F12).

### Diagnostics (the real compiler)
* `[ERROR]:compiler:<file>:<line>:<col>: ...` from `gsc-tool -m comp -g iw5 -s pc` mapped onto squiggles.
* On save by default (`teknoGsc.compileOnSave`), on change optionally (`teknoGsc.compileOnChange`), plus commands:
  * **TeknoGSC: Compile current file**
  * **TeknoGSC: Compile all .gsc in workspace**

### TeknoGSC lint rules (instant, no compile)
Each one is an engine lesson from the TeknoGSC README:

| Squiggle | Why |
|---|---|
| `#define` → **error** | gsc-tool iw5 turns it into a lower-cased local variable; constants go on `level.bots_*` |
| `init(...)` / `main(...)` → warning | engine token slot: the call resolves to the STOCK function unless the file replaces a stock script (like `_tweakables`) |
| `name[0]` → warning | GSC cannot index strings — use `getsubstr` |
| `true`/`false` → info | prefer `1`/`0`; some engine paths reject boolean literals |
| `switchtoweapon(` → warning | aborts the calling thread on a test client; for bots use `setarchive( "botweapon", slot, name )` |
| `setspeed(...)` etc. → **error** | not stock IW5 builtins (real ones: `vehicle_setspeed`, `setsentryowner`+`setmode`, ...) |
| unresolved `#include` → warning | the target must exist in the workspace (stock `.gscbin` includes resolve at compile time) |

### Deploy
**TeknoGSC: Deploy custom_scripts to game folder** — copies your workspace `maps/` into `<gameDir>\custom_scripts\maps` (`teknoGsc.gameDir`). Change the map or restart the server afterwards: TeknoGSC recompiles **every source on every map load**, so the deploy is live immediately — no cache, nothing stale.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `teknoGsc.gscToolPath` | *(auto)* | path to `gsc-tool.exe` |
| `teknoGsc.gameDir` | *(empty)* | game folder for Deploy |
| `teknoGsc.compileOnSave` | `true` | real compile on save |
| `teknoGsc.compileOnChange` | `false` | also compile on change (debounced) |
| `teknoGsc.lintEnabled` | `true` | TeknoGSC lint rules |

## Files

* `syntaxes/gsc.tmLanguage.json` — GSC grammar (directives, `::` calls, `#animtree`, dev blocks `/# #/`, `/$ $/`)
* `data/iw5_builtins.json` — generated from `TeknoGSC/third_party/gsc-tool/src/gsc/engine/iw5_pc_{func,meth,token}.cpp`
* `src/` — plain JavaScript, no build step

## Credits

* [gsc-tool](https://github.com/xensik/gsc-tool) by xensik — the compiler and the builtin tables.
* [TeknoGSC](https://github.com/S3VDITO/TeknoGSC) — the GSC loader and bots this tooling targets.

License: **GPL-3.0**.
