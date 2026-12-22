// IW5 builtin functions / methods, extracted from gsc-tool's own tables
// (third_party/gsc-tool/src/gsc/engine/iw5_pc_func.cpp / iw5_pc_meth.cpp).
// These are the real builtins the engine (and the TeknoGSC loader) resolve.
const data = require("../data/iw5_builtins.json");
const vscode = require("vscode");

const FUNCTIONS = data.function || {};
const METHODS = data.method || {};

// Curated docs for the common ones (extended over time). Keys are lowercase.
const DOCS = {
    "iprintln": "iprintln( text ) - Print to the top-left of the screen for all players.",
    "iprintlnbold": "iprintlnbold( text ) - Print bold to the center of the screen for all players.",
    "print": "print( msg ) - Print to the server console / log.",
    "wait": "wait( seconds ) - Suspend this thread for a duration.",
    "waittill": "self waittill( event, ...results ) - Suspend until the entity receives `event`.",
    "notify": "entity notify( event, ...args ) - Send `event` to the entity, waking waittill threads.",
    "endon": "self endon( event ) - Kill this thread when self receives `event`.",
    "getdvar": "getdvar( name ) - Read a dvar as a string.",
    "setdvar": "setdvar( name, value ) - Set a dvar.",
    "getdvarint": "getdvarint( name ) - Read a dvar as an integer.",
    "getentbynum": "getentbynum( entnum ) - Entity by its entity number.",
    "getweaponarray": "getweaponarray() - Array of all weapon names.",
    "magicbullet": "magicbullet( weapon, origin, target, owner ) - Instant hitscan shot.",
    "bullettrace": "bullettrace( from, to, ignoreEnts, ignoreEnt ) - Trace a bullet line, returns trace struct.",
    "sighttracepassed": "sighttracepassed( from, to, ignoreEnts, ignoreEnt ) - True when sight is clear (bots use this to acquire targets).",
    "spawn": "spawn( classname, origin ) - Spawn a new entity.",
    "spawnstruct": "spawnstruct() - Spawn an empty script struct.",
    "setplayerangles": "self setplayerangles( (pitch, yaw, roll) ) - THE way to set a bot's angles (usercmd angles are offset by delta_angles).",
    "vectortoangles": "vectortoangles( dir ) - Vector to angles; pitch is [0..360), normalise before turning.",
    "distance": "distance( from, to ) - Distance between two origins.",
    "distancesquared": "distancesquared( from, to ) - Squared distance (faster, no sqrt).",
    "getsubstr": "getsubstr( str, start, length ) - Substring. GSC cannot index strings (name[0] is an error).",
    "strtok": "strtok( str, delimiter ) - Split into an array.",
    "maps\mp\gametypes\_hud_util::setpoint": "elem setpoint( ... ) - NOT a builtin: HUD structs get setpoint/createtext etc. from maps/mp/gametypes/_hud_util.",
    "setarchive": "setarchive( key, ...values ) - Stubbed by Tekno, dispatched by the TeknoGSC dll: botmovement / botaction / botweapon / botstop.",
    "addtestclient": "addtestclient() - Stubbed by Tekno, dispatched by the TeknoGSC dll: connect a bot client slot.",
    "setrank": "setrank( ... ) - Stubbed by Tekno, dispatched by the TeknoGSC dll (the old loader used this slot).",
    "switchtoweapon": "self switchtoweapon( name ) - DANGER on bots: aborts the calling thread when the weapon is not in the inventory (ps+0x274). Use setarchive( \"botweapon\", slot, name ).",
    "vehicle_setspeed": "vehicle_setspeed( veh, speed, accel ) - A spawned helicopter does not move without it.",
    "unlink": "self unlink() - Detach from a vehicle/drone. Do it before missileeyes().",
};

function completionForBuiltin(kind, name) {
    const docs = DOCS[name];
    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Function);
    item.detail = kind === "method" ? "IW5 builtin method" : "IW5 builtin function";
    item.insertText = name;
    if (docs) { item.documentation = new vscode.MarkdownString(docs); }
    return item;
}

const FUNCTION_COMPLETIONS = Object.keys(FUNCTIONS).sort().map((n) => completionForBuiltin("function", n));
const METHOD_COMPLETIONS = Object.keys(METHODS).sort().map((n) => completionForBuiltin("method", n));

const GSC_KEYWORDS = [
    "if","else","for","foreach","while","do","switch","case","default","return","break","continue",
    "wait","waittill","waittillframeend","waitframe","notify","endon","thread","spawn","isdefined",
    "assert","assertmsg","abort","breakpoint","getsubstr","strtok","toLower","toUpper","size",
    "true","false","undefined","#animtree"
].map((k) => {
    const item = new vscode.CompletionItem(k, vscode.CompletionItemKind.Keyword);
    return item;
});

const ENTITY_MEMBERS = ["level", "self", "game", "world", "anim"].map((e) => {
    const item = new vscode.CompletionItem(e, vscode.CompletionItemKind.Variable);
    item.detail = "GSC entity (" + e + ")";
    return item;
});

module.exports = {
    FUNCTIONS, METHODS, DOCS,
    FUNCTION_COMPLETIONS, METHOD_COMPLETIONS, GSC_KEYWORDS, ENTITY_MEMBERS,
    isBuiltinFunction: (n) => Object.prototype.hasOwnProperty.call(FUNCTIONS, String(n).toLowerCase()),
    isBuiltinMethod: (n) => Object.prototype.hasOwnProperty.call(METHODS, String(n).toLowerCase()),
    docsFor: (n) => DOCS[String(n).toLowerCase()],
};
