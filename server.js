#!/usr/bin/env node
// Claude Session Switcher
// Resume your Claude Code chats as any of your Claude accounts, each locked to the account and plan you choose.
// No npm packages needed. Run with: node server.js
'use strict';

const http = require('http');
const fs = require('fs');
require('./lib/electron-node');   // (first: where the installed app's Node differs from plain Node)
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const sys = require('./lib/system');
const acc = require('./lib/accounts');
const health = require('./lib/health');
const { createSessionStore } = require('./lib/sessions');
const chatLib = require('./lib/chat');
const fullAccess = require('./lib/fullaccess');
const usageLib = require('./lib/usage');
const filesLib = require('./lib/files');
const codexLib = require('./lib/codex');
const openclawLib = require('./lib/openclaw');
const codexHomes = require('./lib/codexhomes');
const desktop = require('./lib/desktop');
const projectsLib = require('./lib/projects');
const shareLib = require('./lib/sharecopy');
const prefsLib = require('./lib/chatprefs');
const remoteLib = require('./lib/remote');
const firewallLib = require('./lib/firewall');
const cursorLib = require('./lib/cursor');
const geminiLib = require('./lib/gemini');
const { reviewTarget, fixText, reviewAsk, parseFindings, mergeFindings } = require('./lib/review');
const { createReviewLoop } = require('./lib/reviewloop');
const rulesLib = require('./lib/rules');
const commandsLib = require('./lib/commands');
const store = require('./lib/store');
const { listFiles } = require('./lib/filelist');
const tasksLib = require('./lib/tasks');
const raceLib = require('./lib/race');
const headlessLib = require('./lib/headless');
const pairsLib = require('./lib/pairs');
const handover = require('./lib/handover');
const routinesLib = require('./lib/routines');
const relatedLib = require('./lib/related');
const organizeLib = require('./lib/organize');
const liteLib = require('./lib/lite');
const { createLiteRoutes } = require('./lib/lite-routes');
const restartLib = require('./lib/restart');
const keeperLib = require('./lib/keeper');
const themeStudioLib = require('./lib/theme-studio');
const aideLib = require('./lib/aide');
const pushLib = require('./lib/push');
const extrasLib = require('./lib/extras');
const awayLib = require('./lib/away');
const { branchSession } = require('./lib/branch');
const runnerLib = require('./lib/runner');
const mirrorLib = require('./lib/mirror');
const homePcLib = require('./lib/homepc');
const mcpAuthLib = require('./lib/mcpauth');
const prsLib = require('./lib/prs');
const linearLib = require('./lib/linear');
const winrepo = require('./lib/winrepo');
const onepass = require('./lib/onepass');
const subagentsLib = require('./lib/subagents');
const skillSourcesLib = require('./lib/skill-sources');
const browserLib = require('./lib/browser');
const playtestLib = require('./lib/playtest');
const voiceLib = require('./lib/voice');
const wsLib = require('./lib/ws');
const terminalLib = require('./lib/terminal');
const gitWork = require('./lib/git-work');
const { ownText } = require('./lib/shared');

const APP_VERSION = '6.24.0';
const PORT = Number(process.env.SWITCHER_PORT) || 4777;
// Installed as a desktop app (desktop/main.js): the app starts and stops this server, and does restarts.
const SHELL = process.env.SWITCHER_SHELL === 'electron' && typeof process.send === 'function' ? 'electron' : null;
// The desktop app runs this server on its own Electron, as Node. Programs it starts (an editor that is
// itself an Electron app, say) mustn't inherit that; only its own tests, run the same way, need it.
const RUN_AS_NODE = process.env.ELECTRON_RUN_AS_NODE ? { ELECTRON_RUN_AS_NODE: '1' } : {};
delete process.env.ELECTRON_RUN_AS_NODE;
const toShell = msg => { if (SHELL) { try { process.send(msg); } catch { /* the app has gone */ } } };
const APP_DIR = __dirname;
// Your accounts, history and settings live next to the app, unless SWITCHER_DATA_DIR points
// elsewhere (the tests use a throwaway folder, so they never touch your real data).
const DATA_DIR = process.env.SWITCHER_DATA_DIR ? path.resolve(process.env.SWITCHER_DATA_DIR) : APP_DIR;
// This PC's settings for Latitude's repo (the folder for new worktrees).
winrepo.configure({ file: path.join(DATA_DIR, 'winrepo.json') });
// Subagents: their models and effort, and your roster of them (lib/subagents.js).
// (engines: how a Codex or Gemini subagent runs from a Claude chat: the Codex command and home, and agy.)
const subagents = subagentsLib.createSubagents({ file: path.join(DATA_DIR, 'subagents.json'), log: (...a) => log(...a), engines: () => { const c = config(); return { codex: { command: sys.codexCommand(c), ...(c.codex && c.codex.home ? { home: c.codex.home } : {}) }, gemini: { command: geminiLib.agyPath(c.gemini && c.gemini.command) }, cursor: c.cursor.enabled ? { module: require.resolve('./lib/cursor') } : null, access: { file: CONFIG_FILE } }; } });
// Skills: finding them (skills.sh and GitHub, through your gh sign-in when there is one), Picks, and packs
// fetched into a review folder for the review sheet and Updates (lib/skill-sources.js).
const skillSources = skillSourcesLib.createSkillSources({ dataDir: DATA_DIR, ghToken: skillSourcesLib.createGhToken(), log: (...a) => log(a.join(' ')), onRefresh: () => broadcast('skills', { discover: true }) });
// Skills: what's installed for Claude, Codex, Gemini and Cursor, switching each on, off or to Manual, the Trash and
// Undo (lib/skills.js). Every Claude account's settings get a skill's setting; so does every Codex home with a
// config.toml of its own (an extra account's is a link to the main one's, so it counts once).
const skills = require('./lib/skills').createSkills({
  home: os.homedir(), dataDir: DATA_DIR, log: (...a) => log(...a),
  claudeDirs: () => { const c = config(), main = c.accounts.find(a => a.isDefault); return [main ? main.configDir : c.mainConfigDir, ...c.accounts.filter(a => !a.isDefault).map(a => a.configDir)]; },
  codexHomes: () => { const c = config(); return [(c.codex && c.codex.home) || codexHomes.MAIN_HOME(), ...(c.codexAccounts || []).filter(x => x && /^codex-[a-z0-9-]{1,30}$/.test(x.id)).map(x => codexHomes.homeFor(x.id))]; },
});
// This copy's own settings (its data folder, port, the desktop app's flag) stay with it: the chats,
// terminals and tools it starts don't inherit them. Otherwise a test, or `node server.js`, run from
// one of its chats would use this copy's data and port, and could take it over. A restart passes them
// on to the new copy itself.
const OWN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^SWITCHER_/.test(k) && k !== 'SWITCHER_RESTART_FROM' && k !== 'SWITCHER_KEEP_TOKEN'));
for (const k of Object.keys(OWN_ENV)) delete process.env[k];
fs.mkdirSync(DATA_DIR, { recursive: true });
// Temp files a save left behind (the app was ended mid-save, or the disk was full), once an hour old.
try { store.cleanTempFiles(DATA_DIR); } catch { /* best effort */ }
// Settings copied in from your home PC (lib/homepc.js) go in place before anything reads them.
const HOME_PC_APPLIED = homePcLib.applyIncoming(DATA_DIR);
const CONFIG_FILE = path.join(DATA_DIR, 'accounts.json');
// Nobody has used Session Switcher here before (a co-worker's first start): Setup opens with Getting started.
const FIRST_RUN = !fs.existsSync(CONFIG_FILE);
const LOG_FILE = path.join(DATA_DIR, 'switcher.log');
// After a restart that carried chats over, the same token as before: pages that were open keep
// working, and so do the Commander's tools in a Commander that kept running.
const TOKEN = /^[a-f0-9]{48}$/.test(process.env.SWITCHER_KEEP_TOKEN || '') ? process.env.SWITCHER_KEEP_TOKEN : crypto.randomBytes(24).toString('hex');
delete process.env.SWITCHER_KEEP_TOKEN;
// The token for helpers that outlive a launch (the Commander's tools read it each time). Written once
// this copy has the port (a copy that finds another running and hands over to it mustn't replace it).
const TOKEN_FILE = path.join(DATA_DIR, 'app-token');
function publishToken() {
  try { const tmp = `${TOKEN_FILE}.${process.pid}.tmp`; fs.writeFileSync(tmp, TOKEN, { mode: 0o600 }); fs.renameSync(tmp, TOKEN_FILE); } catch { /* the env copy still works */ }
}
// Which code this server is running, so a copy started later can tell if it's out of date.
const BUILD = handover.buildId(APP_DIR);
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const EMAIL_RE = /^[A-Za-z0-9._+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const DESKTOP_MIN = '2.1.285';

// ---------- logging ----------

// switcher.log (lib/logger.js): a message repeated thousands of times is written once a minute, with a count.
const logLine = require('./lib/logger').createLog(LOG_FILE);
function log(msg) { logLine(msg); }
if (HOME_PC_APPLIED) log(`Home PC: ${HOME_PC_APPLIED} settings files copied from your PC are in place.`);

// ---------- config (reloaded when the file changes on disk) ----------

let cfg = acc.loadConfig(CONFIG_FILE, log);
let cfgMtime = 0;
function config() {
  const st = fs.existsSync(CONFIG_FILE) ? fs.statSync(CONFIG_FILE) : null;
  if (st && st.mtimeMs !== cfgMtime) { cfg = acc.loadConfig(CONFIG_FILE, log); cfgMtime = st.mtimeMs; }
  return cfg;
}
function save() {
  acc.saveConfig(CONFIG_FILE, cfg);
  try { cfgMtime = fs.statSync(CONFIG_FILE).mtimeMs; } catch { /* ignore */ }
}

const sessions = createSessionStore({ root: path.join(config().mainConfigDir, 'projects'), dataDir: DATA_DIR, log });
const projectInfo = projectsLib.createProjects({ dataDir: DATA_DIR, log });
const overlaps = require('./lib/overlaps').createOverlaps();
const projectNow = require('./lib/projectnow').createProjectNow();
const memories = require('./lib/memories').createMemories({ dataDir: DATA_DIR, log });
const sitePreview = require('./lib/sitepreview').createSitePreview({ log, allowed: filesLib.allowed });
const namer = require('./lib/namer').createNamer({
  spawn: (job, args, cwd) => sys.spawnClaude(config(), job.account, cwd, args),
  kill: child => sys.killTree(child),
  isOn: () => config().prefs.autoName !== false,
  log,
  apply: async (job, name) => {
    const row = chatRow(job.id);
    if (row && (row.renamed || !namedByFirstWords(row))) return;   // it has a name by now
    await renameChat(job.id, name);
  },
});
// PC check-up (lib/pccheck.js): what's running and taking space, when asked; Claude's word on each; and closing or
// clearing only what was ticked. Session Switcher's own processes (this server, the desktop app, its chats) are kept.
const pcCheck = require('./lib/pccheck').createPcCheck({
  runPowerShell: sys.runPowerShell,
  spawnClaude: (account, args, cwd) => sys.spawnClaude(config(), account, cwd, args),
  kill: child => sys.killTree(child),
  selfPids: () => new Set([process.pid, process.ppid]),
  log,
});
// Slack posts about a pull request (lib/slackpost.js), drafted as your first signed-in Claude account.
const slackPost = require('./lib/slackpost').createDrafter({
  spawn: (job, args, cwd) => sys.spawnClaude(config(), job.account, cwd, args),
  kill: child => sys.killTree(child),
  log,
});
const board = require('./lib/board').createBoard({ dataDir: DATA_DIR, log, allowed: filesLib.allowed, broad: projectsLib.isBroad, newest: root => projectInfo.info(root).images });
const themeStudio = themeStudioLib.createStudio(DATA_DIR);
// Companion (lib/aide.js): quick questions over a game or anything else, from a key.
let aideTimer = null;
const aide = aideLib.createAide({ dataDir: DATA_DIR, log });
const aideProject = cwd => (aide.isHere(cwd) ? { cwd: aide.prepare(), name: 'Companion', exists: true } : null);
const chatPrefs = prefsLib.createChatPrefs({ dataDir: DATA_DIR, log });
const openclaw = openclawLib.createOpenClaw({ log, run: sys.runCapture, found: async () => (await sys.whereIs('openclaw')).length > 0, dataDir: DATA_DIR });
openclaw.onSessionsChanged(() => { forgetMerged(); broadcast('sessions'); });
const organize = organizeLib.createOrganize({ dataDir: DATA_DIR, log });
const voice = voiceLib.createVoice({ dataDir: DATA_DIR, runAsNode: RUN_AS_NODE, log, onEvent: ev => broadcast('voice', ev) });
const terminals = terminalLib.createTerminalManager({ appDir: APP_DIR, dataDir: DATA_DIR, log, dryRun: sys.DRY_RUN });

// ---------- live updates ----------

const clients = new Set();
const streams = require('./lib/streams').createStreams();   // one live connection per window
const { cleanId, boundedWrite } = require('./lib/streams');
function broadcast(type, data = {}) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) if (!boundedWrite(res, msg)) clients.delete(res);
}

// Chats running inside the app's chat window.
const finishedSeen = new Map();
// Chats open in the app window, kept on disk as they come and go, so they can be reopened after a
// restart (or a crash). Quitting keeps the list as it was; the next start offers to reopen them.
const OPEN_FILE = path.join(DATA_DIR, 'open-chats.json');
const REOPEN_FILE = path.join(DATA_DIR, 'reopen.json');
let shuttingDown = false, openTimer = null;
function writeOpenChats() {
  const list = Object.values(chats.live()).filter(c => !c.parentKey && c.sessionId && !(chats.chats.get(c.key) || {}).aside && !(chats.chats.get(c.key) || {}).aide).map(c => ({
    sessionId: c.sessionId, provider: c.provider || 'claude', accountId: c.accountId, accountName: c.accountName,
    cwd: c.cwd, title: c.title || null, folder: c.folder || null,
    // What it was running with, so it comes back the same (a reopen used to fall back to the app's default mode).
    ...(ch => (ch ? { permissionMode: (ch.fullWas !== undefined ? ch.fullWas : ch.permissionMode) || null, model: ch.model || null, fast: !!ch.fast } : {}))(chats.chats.get(c.key)),
  }));
  // One still finishing from before the last restart comes back too, if the app closes again first.
  const has = id => list.some(c => String(c.sessionId).toLowerCase() === String(id).toLowerCase());
  for (const c of OPEN_LAST_TIME) if (leftovers.has(String(c.sessionId).toLowerCase()) && !has(c.sessionId)) list.push(c);
  try { store.writeJsonAtomic(OPEN_FILE, { at: Date.now(), chats: list }); return true; } catch (err) { log(`Couldn’t note the open chats: ${err.message}`); return false; }
}
function saveOpenChats() {
  if (shuttingDown) return;
  clearTimeout(openTimer);
  openTimer = setTimeout(() => { openTimer = null; if (!shuttingDown) writeOpenChats(); }, 1500);
}
const toReopen = () => { const j = store.loadOwnJson(REOPEN_FILE, null, () => {}); return (j && Array.isArray(j.chats) ? j.chats : []).filter(c => c && c.sessionId); };
// Adds to what's on offer. Chats already offered stay, until you reopen them or say Not now.
function offerAgain(list) {
  if (!list.length) return;
  const same = (a, b) => String(a.sessionId).toLowerCase() === String(b.sessionId).toLowerCase();
  const all = [...list, ...toReopen().filter(c => !list.some(x => same(x, c)))].slice(0, 24);
  try { store.writeJsonAtomic(REOPEN_FILE, { at: Date.now(), chats: all }); } catch (err) { log(`Couldn’t note the chats to reopen: ${err.message}`); }
}
// At start: last time's open chats join the ones to offer.
let openAtClose = null;
try {
  if (fs.existsSync(OPEN_FILE)) {
    const was = store.loadOwnJson(OPEN_FILE, null, log);
    if (was && Array.isArray(was.chats)) { openAtClose = was.chats.filter(c => c && c.sessionId); offerAgain(openAtClose); }
    fs.unlinkSync(OPEN_FILE);
  }
} catch { /* nothing to offer */ }
// Started by Restart (in the last two minutes, or ten for an update, whose installer takes a while on a slow PC): the
// chats that were open are reopened straight away, not offered, and nothing is left to offer.
const RESTART_FILE = path.join(DATA_DIR, 'restart.json');
const restarted = (() => {
  try {
    const j = JSON.parse(fs.readFileSync(RESTART_FILE, 'utf8'));
    fs.unlinkSync(RESTART_FILE);
    if (!j || !(Date.now() - j.at < (j.forUpdate ? 600000 : 120000))) return null;
    // The ones that were open come back now. Any older offer stays an offer, not a pile of chats starting.
    const list = openAtClose || [];
    const rest = toReopen().filter(c => !list.some(x => String(x.sessionId).toLowerCase() === String(c.sessionId).toLowerCase()));
    try { if (rest.length) store.writeJsonAtomic(REOPEN_FILE, { at: Date.now(), chats: rest }); else fs.unlinkSync(REOPEN_FILE); } catch { /* nothing open */ }
    return { ...j, chats: list };
  } catch { return null; }
})();
// The chats that were open in the window when the app last closed (read before anything uses the list up).
const OPEN_LAST_TIME = restarted ? restarted.chats : toReopen();
// Chats of those left running by the app before it was closed (see checkLeftovers): id -> { pid, title, since }.
const leftovers = new Map();
// What stopForQuit ended that takes a moment to go (a project's run, with what it started): the
// exits below wait for it, up to 3.5 s, so it's gone before this copy is (lib/runner.js).
let stoppedRuns = Promise.resolve();
function exitAfterStop(code = 0) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // (A last look: what was stopped after stopForQuit, Codex's app-servers say, is covered too.)
  let late = null; try { late = sys.finishStopping(2500); } catch { /* not started */ }
  Promise.all([Promise.race([Promise.all([stoppedRuns, late]), wait(3500)]), wait(300)]).then(() => process.exit(code), () => process.exit(code));
}
function stopForQuit() {
  flushDrafts();
  clearTimeout(queueTimer);
  // A change to the open chats still waiting to be saved is saved now, before they stop: quitting keeps the list as it is.
  if (openTimer && !shuttingDown) writeOpenChats();
  shuttingDown = true; clearTimeout(openTimer);
  const going = [];
  // A self-check under way stops too, with everything it started (on a Mac it would carry on, alone):
  // asked, then made to after 2.5 s, within the 3.5 s the exits below wait.
  if (selfCheckChild) { try { going.push(selfCheckChild.stop({ graceMs: 2500 })); } catch { /* gone */ } selfCheckChild = null; }
  try { require('./lib/routines').stopCommands(); } catch { /* none running */ }
  chats.stopAll({ keepKept: handingOver }); try { going.push(runner.stopAll()); } catch { /* not started yet */ }
  stoppedRuns = Promise.all(going.map(p => Promise.resolve(p).catch(() => {}))); try { agentIndex.stop(); } catch { /* not started yet */ } try { mcpAuth.stopAll(); } catch { /* not started yet */ }
  try { require('./lib/lite-signin').stopAll(); } catch { /* none under way */ }
  try { prs.cancelSignIn(); } catch { /* not started yet */ }
  try { going.push(voice.stop()); } catch { /* not started yet */ }
  try { going.push(terminals.stopAll()); } catch { /* not started yet */ }
  // Quitting (not handing over): whatever the keeper holds ends too.
  if (!handingOver && keeper && keeper.usable()) keeper.killAll();
  // On a Mac or Linux, every group being stopped (a Gemini reply's commands, a routine's, a chat's) is seen
  // gone, or ended outright within 2.5 s, before this copy exits: the timers that would do it go with it.
  try { going.push(sys.finishStopping(2500)); } catch { /* not started yet */ }
  stoppedRuns = Promise.all(going.map(p => Promise.resolve(p).catch(() => {})));
}

// ---------- the keeper: chats that carry on over a restart (lib/keeper.js) ----------
// Their processes are held by the keeper, not by this copy. A restart hands them over: this copy
// stops reading, saves each chat's state and exits; the next copy picks them up where it stopped.
// Quitting still ends them. Off on Windows, in preview mode, and with SWITCHER_NO_KEEPER set.
const keeper = !sys.IS_WIN && !sys.DRY_RUN && !(process.env.SWITCHER_NO_KEEPER || OWN_ENV.SWITCHER_NO_KEEPER) ? keeperLib.createKeeperClient({ dataDir: DATA_DIR, appDir: APP_DIR, log }) : null;
const HANDOVER_FILE = path.join(DATA_DIR, 'handover.json');
let handingOver = false;
// A chat mid-start (its handshake, or a Codex turn being started) can't be handed over: the answer
// it waits for would go to the copy that's leaving. Waits up to five seconds for those to settle.
async function settleForHandover(ms = 5000) {
  const until = Date.now() + ms;
  while (Date.now() < until && [...chats.chats.values()].some(c => c.kept && c.kept() && c.handoverable && !c.handoverable())) await new Promise(r => setTimeout(r, 100));
}
function handOver() {
  if (!keeper || !keeper.usable()) return false;
  // From here this copy takes no more changes (they'd be lost: the state is saved next).
  handingOver = true;
  keeper.pause();
  const list = [];
  for (const c of chats.chats.values()) {
    if (!(c.handoverable && c.handoverable())) continue;   // the rest are reopened by the next copy, as before
    try { list.push(c.snapshot()); c.handedOver = true; } catch (err) { log(`Couldn’t save chat ${c.sessionId || c.key} for the restart: ${err.message}`); }
  }
  const servers = [];
  for (const x of codexAll()) { try { const sn = x.serverSnapshot && x.serverSnapshot(); if (sn) servers.push({ ...sn, accountId: x.ACCOUNT.id }); } catch (err) { log(`Couldn’t save Codex (${x.ACCOUNT.name}) for the restart: ${err.message}`); } }
  // The chats' recent messages are in it: readable by you only.
  try { store.writeJsonAtomic(HANDOVER_FILE, { at: Date.now(), from: process.pid, chats: list, codex: servers, receipts: receipts.snapshot() }); fs.chmodSync(HANDOVER_FILE, 0o600); }
  catch (err) { log(`Couldn’t save the chats for the restart (${err.message}); the next copy reopens them instead.`); return false; }
  log(`Handing ${list.length} chat${list.length === 1 ? '' : 's'} over to the next copy.`);
  return true;
}
// At start: connect to the keeper (starting it if need be), take over the chats a restart handed
// over, and end anything else it holds (left by a copy that stopped without handing over; those
// chats are reopened from open-chats.json as before). Returns the session ids taken over.
async function takeOverKept() {
  const taken = new Set();
  if (!keeper) return taken;
  const hello = await keeper.ready().catch(err => { log(`Keeper: ${err.message}`); return null; });
  if (!hello) return taken;
  sys.setKeeper(keeper);
  let hand = null;
  try { hand = JSON.parse(fs.readFileSync(HANDOVER_FILE, 'utf8')); } catch { /* none */ }
  try { fs.unlinkSync(HANDOVER_FILE); } catch { /* none */ }
  // Fresh, and from a copy that has gone (a restart, or a copy replaced by the one starting now).
  const goneFrom = pid => { try { process.kill(pid, 0); return false; } catch (err) { return err.code !== 'EPERM'; } };
  if (hand && !(Date.now() - hand.at < 120000 && (restarted || goneFrom(hand.from)))) hand = null;
  if (hand) receipts.restore(hand.receipts);
  // What it holds, by id. One can be taken over if it still has every line after the one the saved
  // chat handled (or it ended meanwhile: its last lines and its end are passed on, then it's let go).
  const held = new Map((hello.kids || []).map(k => [k.id, k]));
  const usable = (ref) => { const k = ref && held.get(ref.id); return k && k.first <= (Number(ref.handled) || 0) + 1 ? k : null; };
  const claimed = new Set();
  const servers = new Set();
  let carried = 0;
  for (const sn of (hand && hand.codex) || []) {
    const inst = codexById(sn.accountId), k = usable(sn.procRef);
    if (!inst || !k) continue;
    try { inst.adoptServer(sn, keeper.adopt(k.id, sn.procRef.handled)); claimed.add(k.id); servers.add(sn.accountId); }
    catch (err) { log(`Couldn’t take over Codex (${sn.accountId}): ${err.message}`); }
  }
  for (const sn of (hand && hand.chats) || []) {
    try {
      if (sn.provider === 'codex') {
        if (!servers.has(sn.accountRef.id)) continue;
        codexById(sn.accountRef.id).restoreChat(sn);
      } else {
        const k = usable(sn.procRef);
        if (!k) continue;
        const a = acc.findAccount(config(), sn.accountRef.id);
        if (!a) continue;
        chats.restore({ cfg: config(), account: a, cwd: sn.cwd }, sn, keeper.adopt(k.id, sn.procRef.handled));
        claimed.add(k.id);
      }
      carried++;
      if (sn.sessionId) taken.add(String(sn.sessionId).toLowerCase());
    } catch (err) { log(`Couldn’t take over chat ${sn.sessionId || sn.key}: ${err.message}`); }
  }
  // Everything else still running is ended (a crash's leftovers, or a chat that couldn't be handed
  // over): those chats are reopened from where they were, as before.
  let left = 0;
  for (const k of held.values()) if (!claimed.has(k.id) && k.alive) { keeper.kill(k.id, 'SIGTERM'); left++; }
  if (hand) log(`Keeper: carried ${carried} chat${carried === 1 ? '' : 's'} over the restart${left ? `; ended ${left} process${left === 1 ? '' : 'es'} it held that weren’t handed over` : ''}.`);
  else if (left) log(`Keeper: ended ${left} process${left === 1 ? '' : 'es'} left from a copy that stopped without handing over (its chats reopen as before).`);
  return taken;
}

// Each conversation's changes, undos and reviews, kept beyond the chat's run (lib/extras.js).
const chatExtras = extrasLib.createExtras({ dir: path.join(DATA_DIR, 'chat-extras'), log });
// Day totals for the hub's Your day band (lib/daytotals.js): agent time, replies, the most at once, Gemini's tokens and
// lines changed. A reply's "Changed N files" is counted as extras keeps it; the days before are filled in once, a little
// after start, from what extras already kept.
const dayTotals = require('./lib/daytotals').createDayTotals({ dataDir: DATA_DIR, extrasDir: path.join(DATA_DIR, 'chat-extras'), log });
{ const keep = chatExtras.record; chatExtras.record = (id, ev, snap) => { keep(id, ev, snap); if (id && ev && ev.kind === 'changes') { try { dayTotals.changes(snap && Array.isArray(snap.files) ? { ...ev, files: snap.files, more: 0 } : ev); } catch (err) { log(`Day totals: ${err.message}`); } } }; }
setTimeout(() => { try { dayTotals.fill(); } catch (err) { log(`Day totals: couldn’t fill in the days before (${err.message})`); } }, 20000).unref();
require('./lib/snapshots').configure({ dataDir: DATA_DIR, log });
// What you were writing in each chat, so the phone and the PC pick up each other's drafts.
// Problems: what went wrong (the PC's own slips and the page's), newest first, kept so they can be
// fixed (Setup → Problems, with Ask Claude to fix this). The same one again just counts up.
const PROBLEMS_FILE = path.join(DATA_DIR, 'problems.json');
// A new version starts with an empty list: what went wrong in the old one has often been fixed, and what hasn't comes back.
const savedProblems = store.loadOwnJson(PROBLEMS_FILE, null, log) || {};
let problems = savedProblems.version === APP_VERSION ? savedProblems.problems || [] : [];
let problemsTimer = null;
function noteProblem(where, message, stack) {
  const text = String(message || 'Unknown error').replace(/\s+/g, ' ').slice(0, 400), key = `${where}|${text}`;
  const now = new Date().toISOString(), old = problems.find(p => p.key === key);
  if (old) { old.count++; old.at = now; problems = [old, ...problems.filter(p => p !== old)]; }
  else problems = [{ id: crypto.randomBytes(5).toString('hex'), key, where, message: text, stack: String(stack || '').slice(0, 3000), at: now, count: 1 }, ...problems].slice(0, 40);
  clearTimeout(problemsTimer);
  problemsTimer = setTimeout(() => { try { store.writeJsonAtomic(PROBLEMS_FILE, { version: APP_VERSION, problems }); } catch (err) { console.log(`Couldn’t save problems.json: ${err.message}`); } }, 1000);
}
let fwCache = null;   // the firewall check, for half a minute
const DRAFTS_FILE = path.join(DATA_DIR, 'drafts.json');
const drafts = Object.assign(Object.create(null), store.loadOwnJson(DRAFTS_FILE, null, log)?.drafts);
let draftsTimer = null;
function flushDrafts() {
  if (!draftsTimer) return;
  clearTimeout(draftsTimer); draftsTimer = null;
  try { store.writeJsonAtomic(DRAFTS_FILE, { drafts }); }
  catch (err) { log(`Couldn’t save drafts.json: ${err.message}`); }
}
function setDraft(id, text, at) {
  const previous = drafts[id], now = Date.now();
  if (previous && (previous.at > at || (previous.at === at && !previous.text))) return false;
  // Keep the time of a clear for one day. A save already on the wire
  // mustn't bring a sent message back, including after a restart.
  drafts[id] = text.trim() ? { text, at } : { text: '', at, gone: now };
  const active = [], cleared = [];
  for (const [key, d] of Object.entries(drafts)) {
    if (d?.text) active.push(key);
    else if (!d || now - (d.gone || d.at) > 864e5) delete drafts[key];
    else cleared.push(key);
  }
  // Keep the full allowance for unsent messages even after many clears.
  for (const ids of [active, cleared]) if (ids.length > 300) {
    for (const key of ids.sort((a, b) => drafts[a].at - drafts[b].at).slice(0, ids.length - 300)) delete drafts[key];
  }
  if (!draftsTimer) draftsTimer = setTimeout(flushDrafts, 1000);
  return Object.hasOwn(drafts, id);
}
const receipts = require('./lib/message-receipts').createMessageReceipts();
// Run the project (lib/runner.js): one run per project, its output kept for the page.
const runner = runnerLib.createRunner({ dataDir: DATA_DIR, log, onChange: cwd => broadcast('run', { cwd }) });
// Full access for every agent: on in Setup, the sidebar or Ctrl+K (POST /api/full-access).
const fullOn = () => !!(config().prefs && config().prefs.fullAccess);
const CHAT_KIND = { CodexChat: 'codex', GeminiChat: 'gemini', GeminiAcpChat: 'gemini', CursorChat: 'cursor' };
// Each assistant's mode for a new chat when nothing else says (what a chat goes back to when full access is turned off).
function defaultModeOf(provider) {
  const p = config().prefs || {};
  if (provider === 'codex') return p.codexMode || 'agent';
  if (provider === 'gemini') return fullAccess.geminiDefault(p);
  if (provider === 'cursor') return cursorLib.defaultMode(p);
  return chatLib.MODES.includes(p.claudeMode) ? p.claudeMode : 'default';
}
// On: every open chat that asks first goes to full access (its mode kept), and the approvals waiting on a card are
// allowed. Off: the chats it changed go back. Says how many of each, and names the chats that couldn't change (turning
// it off, those still have full access; each is tried twice first). backLater: those whose reply under way started
// with full access and keeps it until it ends (a Codex turn, a headless Gemini run, Cursor): their mode is back for the
// next message, and each says so in its chat; they're not stopped.
async function applyFullAccess(on) {
  let switched = 0, back = 0, backLater = 0, allowed = 0;
  const wentBack = r => { if (r && r.later) backLater++; else back++; };
  const jobs = [], failed = [];
  const miss = (chat, mode, err) => { failed.push(chat); log(`Full access: couldn’t change ${chat.key} to ${mode} (${err.message})`); };
  const change = (chat, mode, then) => jobs.push(Promise.resolve().then(() => chat.setMode(mode)).catch(err => { if (on || chat.state === 'ended') throw err; return chat.setMode(mode); }).then(then, err => miss(chat, mode, err)));
  const open = [...chats.chats.values()].filter(chat => chat.state !== 'ended' && !chat.aide && !aide.isHere(chat.cwd));
  for (const chat of open) {
    const provider = chat.provider || 'claude';
    if (on) {
      const mode = fullAccess.fullFor(provider, chat.permissionMode);
      if (mode) { if (chat.fullWas === undefined) chat.fullWas = chat.permissionMode || defaultModeOf(provider); change(chat, mode, () => { switched++; }); }
      if (mode || chat.permissionMode === fullAccess.FULL[provider]) {
        for (const [id, p] of [...(chat.pending || new Map())]) {
          if (!p || !fullAccess.allowsItself(p.event)) continue;
          try { chat.answer(id, { decision: 'allow' }); allowed++; } catch (err) { log(`Full access: couldn’t allow a request in ${chat.key} (${err.message})`); }
        }
      }
    } else if (chat.fullWas !== undefined) {
      // (Kept until it's back, so turning it off again later still knows where to go.)
      const was = chat.fullWas;
      if (was) change(chat, was, r => { delete chat.fullWas; wentBack(r); }); else delete chat.fullWas;
    }
  }
  await Promise.all(jobs);
  // A partner whose mode came from its chat's (Codex or Gemini in a Claude chat): it follows its chat's mode again.
  if (!on) for (const lead of open.filter(c => !c.parentKey)) {
    for (const mate of pairs.crewOf(lead).filter(p => p.state !== 'ended' && p !== lead && p.fullWas === undefined)) {
      const m = followMode(lead.provider || 'claude', lead.permissionMode, mate.provider || 'claude');
      if (m && m !== mate.permissionMode && mate.permissionMode === fullAccess.FULL[mate.provider || 'claude']) { try { wentBack(await mate.setMode(m)); } catch (err) { failed.push(mate); log(`Full access: a partner couldn’t follow back (${err.message})`); } }
    }
  }
  return { switched, back, backLater, allowed, failed: failed.length, failedTitles: failed.map(chat => chat.title || 'Untitled chat') };
}
const chats = chatLib.createChatManager({
  envFor: opts => subagents.envFor({ work: !!opts.work }),
  // The built-in browser's tools (lib/browser.js), given to each Claude, Codex, Cursor and live Gemini chat as it's made. (Companion's
  // own chats keep to their few tools; they're known by their folder, before they start.)
  prepare: (chat, restored) => { if (!aide.isHere(chat.cwd)) browser.prepare(chat, restored); },
  // Full access for every agent (lib/fullaccess.js): a chat that would ask first starts in full access, and a tool's
  // request that still comes is allowed. Companion's chats keep to looking things up.
  fullMode: opts => {
    if (!fullOn()) return null;
    const provider = CHAT_KIND[opts.Chat && opts.Chat.name] || 'claude', was = opts.permissionMode || defaultModeOf(provider);
    const mode = fullAccess.fullFor(provider, was, { companion: aide.isHere(opts.cwd) });
    return mode ? { mode, was } : null;
  },
  autoAllow: (chat, ev) => fullOn() && !chat.aide && !aide.isHere(chat.cwd) && fullAccess.answersFor(chat.provider, chat.permissionMode) && fullAccess.allowsItself(ev),
  log,
  extras: chatExtras,
  onChange: chat => {
    nameAfterFirstReply(chat);
    if (chat && chat.state === 'ready' && !chat.aide) mcpAuth.watchChat(chat);
    // A partner doesn't outlive its chat: it would be left running with no window to show it.
    // (Switching accounts, it carries on with the chat once that resumes: /api/chat/stop.)
    if (chat && chat.state === 'ended' && !chat.parentKey && !chat.switchingAway && (chat.companionKey || chat.crew)) for (const p of pairs.crewOf(chat)) if (p.state !== 'ended') p.stop();
    if (chat && chat.state === 'ended') routines.onActivity(chat);
    // "Carry on when it's back" (resumeAt) has nothing to carry on in a closed chat: its timer goes, not holding the chat for days.
    if (chat && chat.state === 'ended' && resumeTimers.has(chat.key)) { clearTimeout(resumeTimers.get(chat.key)); resumeTimers.delete(chat.key); chat.holdUntil = 0; }
    // Its browser settings file goes now, its tabs a little later (lib/browser.js).
    if (chat && chat.state === 'ended') { try { browser.ended(chat); } catch { /* not set up yet */ } }
    broadcast('live', chats.live()); scheduleActivity(); schedulePush(); saveOpenChats();
    if (chat && chat.aide) { clearTimeout(aideTimer); aideTimer = setTimeout(() => broadcast('aide'), 1500); }   // its list says what was asked last
  },
  onSession: chat => {
    if (!chat.fork && chat.startedAs && chat.sessionId) {
      try { liteStore.moveFocus(chat.startedAs, chat.sessionId); } catch (err) { log(`Couldn’t move chat focus: ${err.message}`); }
    }
    if (chat.prRecord && chat.sessionId) { try { const r = chat.prRecord; prRecords.bindSession(r.repo, r.n, r.id, chat.sessionId); } catch (err) { log(`PR journal: ${err.message}`); } }
    if (chat.aide && chat.sessionId) { aide.note(chat.sessionId, chat.aideGroup); broadcast('aide'); }
    // A side question is set aside as done as soon as it has an id: it never sits in the lists.
    if (chat.aside && chat.sessionId) chatPrefs.setDone(chat.sessionId, true);
    if (chat.provider === 'gemini') { gemini.noteChat(chat.sessionId, { cwd: chat.cwd, title: chat.title }); geminiRows.at = 0; }
    // A conversation began here unless it's the very one the chat was opened on: a new chat, a copy, or a
    // new conversation in the same chat (/clear) did (lib/headless.js goes by it).
    const reopened = chat.startedAs && !chat.fork && String(chat.startedAs).toLowerCase() === String(chat.sessionId).toLowerCase();
    if (chat.provider !== 'codex') sessions.recordLaunch(chat.sessionId, chat.account, chat.fork ? 'fork' : 'app', reopened ? null : 'app');
    // A copy is named "<original> (copy)" everywhere (its own first words would read as just another chat).
    if (chat.fork && chat.provider === 'claude' && /\(copy\)$/.test(chat.title || '')) sessions.nameIfUnnamed(chat.sessionId, chat.title);
    // Choices made before the chat had an id, a partner paired before then, and when it last caught
    // up on that partner, are kept now.
    if (chat.choices && Object.keys(chat.choices).length) chatPrefs.set({ sessionId: chat.sessionId }, chat.choices);
    if (chat.heardUntil) chatPrefs.setHeard(chat.sessionId, chat.heardUntil);
    pairs.link(chat);
    if (chat.isCommander) { organize.setCommander({ sessionId: chat.sessionId }); broadcast('organize', orgView()); nameCommander(chat.sessionId); }
    // A sub-session remembers the chat it was started from (and joins its group).
    if (chat.parentSession) { try { organize.link(chat.sessionId, chat.parentSession); broadcast('organize', orgView()); } catch (err) { log(`Sub-session link: ${err.message}`); } }
    broadcast('live', chats.live());
    setTimeout(sessionsChanged, 1500);
  },
  onActivity: chat => {
    scheduleActivity(); schedulePush();
    routines.onActivity(chat);
    // A finished turn changes the account's usage; check it shortly after.
    const f = chat.activity.finishedAt;
    if (f && finishedSeen.get(chat.key) !== f) {
      finishedSeen.set(chat.key, f); scheduleUsage(chat.account.id, 8000);
      mcpAuth.recheck(chat);   // a sign-in can run out partway through a chat
      if (chat.provider === 'cursor') sessionsChanged();
      if (chat.activity.ok && !chat.parentKey && !chat.aside) liteRoutes.replyFinished(chat.sessionId);
      for (const k of finishedSeen.keys()) if (!chats.chats.has(k)) finishedSeen.delete(k);
    }
  },
  // Each reply, once, as it finishes (lib/chat.js turnSpan): the hub's day totals.
  // (A chat's own replies keep its conversation, for While you were away; a partner's and Companion's count without.)
  onTurn: (chat, t) => { try { dayTotals.turn({ start: t.start, end: t.end, provider: chat.provider || 'claude', usage: t.usage, id: chat.parentKey || chat.aside || chat.aide ? null : chat.sessionId, ok: chat.activity && chat.activity.ok }); } catch (err) { log(`Day totals: ${err.message}`); } },
  onRateLimit: (chat, info) => usage.fromRateLimit(chat.account.id, info),
});

// ---------- the built-in browser (lib/browser.js; its tabs are the desktop app's, desktop/shell/browser.js) ----------
const browser = browserLib.createBrowser({
  log, dataDir: DATA_DIR, port: PORT, runAsNode: RUN_AS_NODE, appDir: APP_DIR, shell: SHELL,
  getPrefs: () => config().prefs,
  chatByKey: k => chats.chats.get(String(k || '')) || null,
});
if (SHELL) process.on('message', m => { browser.onMessage(m); });

// ---------- Claude and Codex in one chat (lib/pairs.js; what each is told: lib/duo.js) ----------
const pairs = pairsLib.createPairs({
  chats, prefs: chatPrefs, log,
  contextFor: chat => aide.contextFor(chat),
  onPaired: () => { broadcast('live', chats.live()); scheduleActivity(); },
  transcript: async (provider, id, until) => (provider === 'codex' ? (await codex.history(id, null, until)).items : provider === 'cursor' ? cursor.history(id, until).items : provider === 'gemini' ? gemini.history(id, until).items : (await chatLib.readHistory(sessions.fileFor(id), { until, limit: 80 })).items),
  // Which assistant a conversation is.
  kindOf: id => (isCodexId(id) ? 'codex' : isCursorId(id) ? 'cursor' : isGeminiId(id) ? 'gemini' : (() => { try { return sessions.find(id) ? 'claude' : null; } catch { return null; } })()),
  lastChanged: (provider, id) => {
    try {
      if (provider === 'codex') { const x = codex.cached(sessions.lastOpened).find(t => t.id === id); return x ? x.updated || 0 : 0; }
      if (provider === 'cursor') return cursor.row(id)?.updated || 0;
      if (provider === 'gemini') { const x = gemini.list().find(r => r.id === id); return x ? x.updated || 0 : 0; }
      return sessions.find(id).session.updated || 0;
    } catch { return 0; }
  },
  // Claude in a Codex chat runs as the account you're working as (or the one it last ran as); Codex in
  // a Claude chat resumes its thread even when Codex's own list hasn't caught up yet.
  startPartner: async (lead, { remembered, accountId, kind }) => {
    const c = config();
    const leadKind = lead.provider || 'claude';
    kind = kind || (leadKind === 'claude' ? 'codex' : 'claude');
    if (kind === 'cursor') return openCursorFor(c, { cwd: lead.cwd, sessionId: remembered, accountId: isCursorAccount(accountId) ? accountId : null, mode: followMode(leadKind, lead.permissionMode, 'cursor'), title: 'Cursor · ' + (lead.title || 'New chat'), companion: true });
    // Gemini as the partner: in the chat's folder, following the chat's mode.
    if (kind === 'gemini') {
      if (!gemini.publicState().checked) await gemini.refreshAccount().catch(() => null);
      requireGeminiReady();
      const pref = chatPrefs.get({ sessionId: remembered, cwd: lead.cwd, provider: 'gemini' });
      const follow = followMode(leadKind, lead.permissionMode, 'gemini');
      return gemini.open({ cfg: c, cwd: lead.cwd, sessionId: remembered || null, mode: follow || pref.mode, model: pref.model || null, title: `Gemini · ${lead.title || 'New chat'}`, folder: lead.folder, companion: true });
    }
    if (kind === 'claude') {
      let sessionId = null;
      if (remembered) { try { sessionId = sessions.find(remembered).session.id; } catch { /* that conversation is gone */ } }
      const last = sessionId && sessions.lastOpened(sessionId);
      // The account asked for; else the one this conversation last ran as (if it's still in the list); else, with
      // neither (a Codex chat's first Claude review, say), a signed-in Claude account. One asked for that's gone still says so.
      const asked = accountId && !isCodexAccount(accountId) ? accountId : null;
      const lastId = last && !isCodexAccount(last.account) && c.accounts.some(x => x.id === last.account) ? last.account : null;
      const a = asked ? acc.findAccount(c, asked) : lastId ? acc.findAccount(c, lastId) : (c.accounts.find(x => acc.signInInfo(x).signedIn) || c.accounts[0]);
      if (!a) throw Object.assign(new Error('Add a Claude account first: Setup → Assistants.'), { status: 409 });
      await guarded(a);
      acc.prepareForLaunch(c, a);
      const pref = chatPrefs.get({ sessionId, cwd: lead.cwd, provider: 'claude' });
      const follow = followMode(leadKind, lead.permissionMode, 'claude');
      return chats.open({ extraArgs: chatArgs(lead.cwd), cfg: c, account: a, cwd: lead.cwd, sessionId, permissionMode: chatLib.MODES.includes(follow) ? follow : chatLib.MODES.includes(pref.mode) ? pref.mode : null, model: pref.model, effort: pref.effort, title: `Claude · ${lead.title || 'New chat'}`, folder: lead.folder });
    }
    let inst = await codexChecked(codexForThread(remembered, accountId && isCodexAccount(accountId) ? accountId : null));
    if (!inst.publicState().signedIn) inst = await codexChecked(codexActive());
    requireCodexSignedIn(inst);
    const pref = chatPrefs.get({ sessionId: remembered, cwd: lead.cwd, provider: 'codex' });
    return inst.open({ cfg: c, cwd: lead.cwd, threadId: remembered || null, mode: followMode(leadKind, lead.permissionMode, 'codex') || pref.mode, model: modelFits(inst, pref.model) ? pref.model : null, effort: pref.effort, companion: true, title: `Codex · ${lead.title || 'New chat'}`, folder: lead.folder });
  },
});

// Plan usage per account (5-hour and weekly windows with reset times).
const usage = usageLib.createUsage({ log, chats, onChange: () => { scheduleUsageBroadcast(); queueOnUsage(); } });

// Codex (OpenAI): its own sign-in, chats and usage, through `codex app-server`.
// The main account uses the Codex home from Setup; extra ones (more ChatGPT accounts, or Ollama)
// have homes of their own that share its chats (lib/codexhomes.js). `codex` is the main one: the
// chat list, history and renames come from it, since every account shares them. Sign-in, usage
// and new chats go to the active account (codexActive()), like "New chats open as" for Claude.
let codexTimer = null;
const codexOnChange = () => { if (codexTimer) return; codexTimer = setTimeout(() => { codexTimer = null; broadcast('accounts'); }, 300); };
const makeCodex = account => codexLib.createCodex({ getConfig: () => config(), log, usage, chats, onChange: codexOnChange, account, threadExtras: () => subagents.codexThread() });
const codex = makeCodex(codexLib.ACCOUNT);
// Gemini, through Google's Antigravity CLI (lib/gemini.js).
const cursor = cursorLib.createCursor({ chats, getConfig: config, dataDir: DATA_DIR, log, onChange: () => broadcast('accounts') });
const isCursorId = id => cursor.known(id);
// Cursor's terminal app keeps conversations of its own: resuming one of these there would start an empty one.
const noCursorTerminal = () => fail(400, 'Cursor chats run inside Session Switcher. Open this one in the chat window.');
const isCursorAccount = id => cursor.accounts().some(a => a.id === id);
async function openCursorFor(c, { cwd, sessionId, accountId, mode, model, title, companion }) {
  const row = cursor.row(sessionId);
  cwd = row?.cwd || cwd;
  if (!cwd || !fs.existsSync(cwd)) throw fail(404, 'The Cursor project folder is missing.');
  const prefs = chatPrefs.get({ sessionId, cwd, provider: 'cursor' });
  return cursor.open({ cfg: c, cwd, sessionId, accountId, mode: aide.isHere(cwd) ? 'ask' : mode || prefs.mode || cursorLib.defaultMode(c.prefs), model: model || prefs.model, title, folder: path.basename(cwd), companion });
}
const gemini = geminiLib.createGemini({ chats, getConfig: () => config(), dataDir: DATA_DIR, log, onChange: () => broadcast('accounts'), onTurn: () => scheduleGeminiUsage(4000) });
// Gemini's plan usage (lib/gemini.js usage()), kept with Claude's and Codex's under the id "gemini", so
// it shows the same way. Asking is free: Antigravity answers it without a turn.
let geminiUsageAt = 0, geminiUsageBusy = null, geminiUsageTimer = null;
function refreshGeminiUsage(maxAgeMs = 0) {
  if (!config().gemini.enabled || !gemini.publicState().usage) return Promise.resolve(null);
  if (geminiUsageBusy) return geminiUsageBusy;
  if (maxAgeMs && Date.now() - geminiUsageAt < maxAgeMs) return Promise.resolve(usage.get('gemini'));
  usage.mark('gemini', true);
  geminiUsageBusy = gemini.usage()
    .then(data => { geminiUsageAt = Date.now(); if (data) usage.set('gemini', data); else usage.mark('gemini', false); })
    .catch(err => { geminiUsageAt = Date.now(); usage.fail('gemini', err.message); log(`Gemini usage: ${err.message}`); })
    .finally(() => { geminiUsageBusy = null; });
  return geminiUsageBusy;
}
// After a Gemini reply: a moment later, once (replies close together share one look).
function scheduleGeminiUsage(delayMs) {
  clearTimeout(geminiUsageTimer);
  geminiUsageTimer = setTimeout(() => { geminiUsageTimer = null; refreshGeminiUsage(20000); }, delayMs);
}
let geminiRows = { at: 0, list: [] };
const geminiSessions = () => {
  if (!config().gemini.enabled) return [];
  if (Date.now() - geminiRows.at > 5000) geminiRows = { at: Date.now(), list: gemini.list().filter(r => r.cwd).map(r => ({ ...r, autoTitle: r.title, lastPrompt: null, branch: null, active: false, lastOpened: sessions.lastOpened(r.id) })) };
  return geminiRows.list;
};
const isGeminiId = id => !!id && config().gemini.enabled && gemini.known(String(id));
// A Gemini chat in the list, with its project. (Its id goes into a terminal's command: it's only ever one of these.)
function geminiChat(id) {
  if (!/^[\w-]{6,80}$/.test(String(id || ''))) throw fail(404, 'That Gemini chat isn’t in the list any more.');
  for (const project of sessionsWithCodex().projects) {
    const session = project.sessions.find(s => s.provider === 'gemini' && s.id === id);
    if (session) return { project, session };
  }
  throw fail(404, 'That Gemini chat isn’t in the list any more.');
}
// A Gemini chat in the list, by id (its folder and title), or null.
const geminiRow = id => (id ? gemini.list().find(r => r.id.toLowerCase() === String(id).toLowerCase()) || null : null);
// A Gemini chat started or picked up by something other than the window (the Commander, a routine, a
// side chat): with the folder's (or chat's) remembered mode and model unless it's told otherwise.
async function openGeminiFor(c, { sessionId = null, cwd, mode = null, model = null, title = null }) {
  if (!gemini.publicState().checked) await gemini.refreshAccount().catch(() => null);
  requireGeminiReady();
  if (sessionId) { const live = chats.bySession(sessionId); if (live) return live; }
  if (!cwd || !fs.existsSync(cwd)) throw fail(400, `The folder ${cwd || '(none)'} no longer exists, so this Gemini chat can’t run there.`);
  const pref = chatPrefs.get({ sessionId, cwd, provider: 'gemini' });
  const chat = gemini.open({ cfg: c, cwd, sessionId, mode: geminiLib.MODES.some(m => m.value === mode) ? mode : pref.mode, model: model || pref.model || null, title: title || 'New Gemini chat', folder: cwd.split(/[\\/]/).filter(Boolean).pop() || cwd });
  if (sessionId) sessions.recordLaunch(sessionId, geminiLib.ACCOUNT, 'app');
  return chat;
}
const assistantName = provider => (provider === 'codex' ? 'Codex' : provider === 'cursor' ? 'Cursor' : provider === 'gemini' ? 'Gemini' : 'Claude');
// What a chat is asked for when you continue in a fresh chat: everything the next one needs, nothing it doesn't.
const HANDOFF_ASK = 'Please write a handoff so a fresh chat can carry on this work without this conversation. Reply with only the handoff, in Markdown, under 600 words, with these parts: **Goal** (what this work is for), **Done so far**, **Where it stands** (what works, what doesn’t yet), **Decisions** (and why, briefly), **Files** (the ones that matter, by path), **Next steps** (in order), and **Watch out for** (anything easy to get wrong). Don’t change any files for this.';
function requireGeminiReady() {
  const st = gemini.publicState();
  if (!st.enabled) throw fail(409, 'Gemini is turned off in Setup.');
  if (st.installed === false) throw fail(409, 'The Antigravity CLI isn’t installed yet. Open Setup → Gemini to install it.', 'gemini-missing');
  if (st.checked && !st.signedIn) throw fail(409, st.authMode === 'apiKey' ? st.error || 'Check the configured Gemini API key and model.' : 'Sign in to Gemini first: Setup → Gemini → Sign in.', 'gemini-signin');
}
const codexExtra = new Map(); // id -> instance, for config().codexAccounts
function codexAll() {
  const want = (config().codexAccounts || []).filter(x => x && /^codex-[a-z0-9-]{1,30}$/.test(x.id));
  for (const [id, inst] of codexExtra) if (!want.some(x => x.id === id)) { (inst.dispose || inst.stop)(); codexExtra.delete(id); }
  for (const x of want) {
    const home = codexHomes.homeFor(x.id);
    const cur = codexExtra.get(x.id);
    if (cur && cur.ACCOUNT.kind === (x.kind || 'chatgpt') && cur.ACCOUNT.authFile === (x.authFile || null)) {
      // Only renamed: the new name is used in place, so its app-server and the chats on it carry on.
      if (cur.ACCOUNT.name !== x.name) { cur.ACCOUNT.name = x.name; for (const ch of chats.chats.values()) if (ch.account && ch.account.id === x.id) ch.account.name = x.name; }
      continue;
    }
    if (cur) (cur.dispose || cur.stop)();
    codexExtra.set(x.id, makeCodex({ id: x.id, name: x.name, home, kind: x.kind || 'chatgpt', provider: 'codex', authFile: x.authFile || null }));
  }
  return [codex, ...codexExtra.values()];
}
const codexById = id => (!id ? null : id === 'codex' ? codex : (codexAll(), codexExtra.get(id)) || null);
const isCodexAccount = id => id === 'codex' || (config().codexAccounts || []).some(x => x.id === id);
const codexActive = () => codexById(config().codexActive) || codex;
// The account a Codex chat should resume as: the one that last opened it, else the active one.
function codexForThread(threadId, explicit) {
  if (explicit) { const x = codexById(explicit); if (x) return x; }
  const last = threadId && sessions.lastOpened(threadId);
  return (last && isCodexAccount(last.account) && codexById(last.account)) || codexActive();
}
// What the page shows: the active account in the shape it always had, plus every Codex account.
const codexPublic = () => ({ ...codexActive().publicState(), accounts: codexAll().map(x => x.publicState()) });
const refreshAllCodexUsage = () => Promise.all(codexAll().filter(x => x.publicState().signedIn).map(x => x.refreshUsage().catch(() => null)));
// A Codex model remembered from a ChatGPT account won't exist on Ollama, and the other way round.
const modelFits = (inst, model) => !model || ((inst.ACCOUNT.kind === 'ollama') === /:/.test(model));
let codexSig = '';
// Codex chats as session rows; refreshes in the background and tells the page when the list changed.
function codexSessions(maxAgeMs = 20000) {
  if (!config().codex.enabled) return [];
  codex.list({ maxAgeMs, lastOpened: sessions.lastOpened }).then(list => {
    const sig = list.map(x => `${x.id}:${x.updated}:${x.title}`).join('|');
    if (sig !== codexSig) { const first = !codexSig; codexSig = sig; forgetMerged(); if (!first || list.length) broadcast('sessions'); }
  }).catch(() => {});
  return codex.cached(sessions.lastOpened);
}
// OpenClaw agents' sessions (read-only); refreshes in the background and tells the page when they change.
const openclawSessions = (maxAgeMs = 25000) => openclaw.sessions(maxAgeMs);
const normCwd = p => { const x = String(p || '').replace(/[\\/]+$/, ''); return process.platform === 'win32' ? x.replace(/\//g, '\\').toLowerCase() : x; };
// The way Windows writes a folder: Codex and Gemini give C:/x for what Claude Code gives as C:\\x.
const nativeDir = p => (process.platform === 'win32' && p ? String(p).replace(/\//g, '\\') : p);
// Claude Code's folders plus Codex chats and OpenClaw sessions, merged by folder, plus folders created or added here
// that don't have any chats yet.
// Reused for a second: banner, picture and media requests each look a project up in it.
let mergedMemo = null;
const forgetMerged = () => { mergedMemo = null; };
function sessionsWithCodex() {
  if (mergedMemo && Date.now() - mergedMemo.at < 1000) return mergedMemo.value;
  const value = listedSessions(mergeSessions());
  mergedMemo = { at: Date.now(), value };
  return value;
}
function listedSessions(merged) {
  // A race's copies aren't projects of yours: their chats live on the race's card.
  let value = merged.projects.some(p => raceLib.isRaceDir(p.cwd)) ? { ...merged, projects: merged.projects.filter(p => !raceLib.isRaceDir(p.cwd)) } : merged;
  // A partner's conversation lives inside the chat it belongs to: that chat's row says who's in it.
  const partners = chatPrefs.partners();
  if (partners.size) {
    const leads = new Map();
    for (const [pid, lid] of partners) leads.set(String(lid).toLowerCase(), pid);
    value = { ...value, projects: value.projects.map(p => {
      if (!p.sessions.some(x => partners.has(x.id.toLowerCase()) || leads.has(x.id.toLowerCase()))) return p;
      const byId = new Map(p.sessions.map(x => [x.id.toLowerCase(), x]));
      const list = [];
      for (const x of p.sessions) {
        const id = x.id.toLowerCase();
        if (partners.has(id) && byId.has(String(partners.get(id)).toLowerCase())) continue;
        const pid = leads.get(id), mate = pid && byId.get(pid.toLowerCase());
        list.push(pid ? { ...x, partner: { id: pid, provider: mate ? (mate.provider || 'claude') : ((x.provider || 'claude') === 'codex' ? 'claude' : 'codex') }, updated: Math.max(x.updated, mate ? mate.updated : 0) } : x);
      }
      return { ...p, sessions: list.sort((a, b) => b.updated - a.updated) };
    }) };
  }
  // Headless runs (lib/headless.js: started by a script or another agent), as you've sorted them where you have.
  const said = chatPrefs.headlessMarks(), since = sessions.historySince();
  const runOf = s => headlessLib.isHeadless(s, said.get(s.id.toLowerCase()), since);
  const flag = list => (list.some(runOf) ? list.map(s => (runOf(s) ? { ...s, headless: true } : s)) : list);
  value = { ...value, projects: value.projects.map(p => { const art = themeStudio.project(p.cwd), sessions = flag(p.sessions); return art || sessions !== p.sessions ? { ...p, sessions, ...(art ? { name: `Theme Studio · ${art.name}` } : {}) } : p; }) };
  return value;
}
function mergeSessions() {
  const base = sessions.scan();
  const cx = codexSessions();
  const oc = openclawSessions();
  const gm = geminiSessions();
  const extra = projectInfo.added();
  let projects = base.projects.map(p => ({ ...p, sessions: p.sessions.slice() }));
  const byCwd = new Map(projects.map(p => [normCwd(p.cwd), p]));
  for (const t of [...cx, ...oc, ...gm, ...cursor.list()]) {
    if (!t.cwd) continue;
    let p = byCwd.get(normCwd(t.cwd));
    if (!p) {
      p = { cwd: nativeDir(t.cwd), name: path.basename(String(t.cwd).replace(/[\\/]+$/, '')) || t.cwd, exists: fs.existsSync(t.cwd), notes: 0, sessions: [], updated: 0 };
      byCwd.set(normCwd(t.cwd), p); projects.push(p);
    }
    p.sessions.push({ ...t, cwd: nativeDir(t.cwd), folderExists: p.exists });
  }
  for (const x of extra) {
    const p = byCwd.get(normCwd(x.cwd));
    if (p) { p.added = true; continue; }
    const np = { cwd: nativeDir(x.cwd), name: path.basename(x.cwd.replace(/[\\/]+$/, '')) || x.cwd, exists: x.exists, notes: 0, sessions: [], updated: x.created || 0, added: true };
    byCwd.set(normCwd(x.cwd), np); projects.push(np);
  }
  projects = applyDesktop(projects, byCwd).filter(p => !aide.isHere(p.cwd));   // Companion's chats have a page of their own
  for (const p of projects) { p.sessions.sort((a, b) => b.updated - a.updated); p.updated = p.sessions.length ? p.sessions[0].updated : (p.updated || 0); }
  projects.sort((a, b) => b.updated - a.updated);
  return { ...base, projects };
}
// Chats from the Claude desktop app keep the title you see there (unless you renamed them here),
// and chats that ran in a worktree (<project>/.claude/worktrees/<name>) are listed under their
// project, the way the desktop app lists them. Resuming still runs them in their own folder:
// /api/open and /api/chat/open find a chat through sessions.find, which keeps its real folder.
function applyDesktop(projects, byCwd) {
  const projectFor = cwd => {
    let p = byCwd.get(normCwd(cwd));
    if (!p) {
      p = { cwd, name: path.basename(String(cwd).replace(/[\\/]+$/, '')) || cwd, exists: fs.existsSync(cwd), notes: 0, sessions: [], updated: 0 };
      byCwd.set(normCwd(cwd), p); projects.push(p);
    }
    return p;
  };
  // A deleted Codex worktree only has its folder's name left: it goes to the one project of that name.
  const named = new Map();
  for (const p of projects) if (!desktop.isWorktree(p.cwd)) { const k = path.basename(String(p.cwd).replace(/[\\/]+$/, '')); named.set(k, named.has(k) ? false : p.cwd); }
  const projectNamed = n => named.get(n) || null;
  const emptied = new Set();
  for (const p of projects.slice()) {
    const owner = desktop.worktreeOwner(p.cwd, projectNamed);
    const keep = [];
    for (const s of p.sessions) {
      const d = s.provider === 'codex' ? null : desktop.get(s.id);
      if (d) {
        if (d.title && !s.renamed) s.title = d.title;
        s.desktop = { archived: d.archived, parent: d.parentCli || null };
      }
      const home = (d && d.originCwd && normCwd(d.originCwd) !== normCwd(p.cwd) && !/scratch-workspaces/.test(d.originCwd) ? d.originCwd : null) || owner;
      if (home && normCwd(home) !== normCwd(p.cwd)) projectFor(home).sessions.push({ ...s, ranIn: p.cwd, folderExists: p.exists });
      else keep.push(s);
    }
    if (p.sessions.length && !keep.length) emptied.add(p);
    p.sessions = keep;
  }
  // Drop folders left empty by the moves above (their chats now show under their real project), and
  // the desktop app's own scratch workspaces once they hold no chats. Folders you added stay.
  const kept = projects.filter(p => p.sessions.length || p.added || (!emptied.has(p) && !/scratch-workspaces/.test(p.cwd) && !desktop.worktreeOwner(p.cwd, projectNamed)));
  // The desktop app's chats without a project run in scratch workspaces named like
  // scratch-2026-10-06-00591c: show them as "No folder · Oct 6" (numbered when a day has several).
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const seenDay = new Map();
  for (const p of kept.filter(x => /scratch-workspaces/.test(x.cwd)).sort((a, b) => (a.updated || 0) - (b.updated || 0))) {
    const m = /scratch-(\d{4})-(\d{2})-(\d{2})/.exec(path.basename(String(p.cwd)));
    const day = m ? `${MON[Number(m[2]) - 1]} ${Number(m[3])}` : '';
    const n = (seenDay.get(day) || 0) + 1; seenDay.set(day, n);
    p.name = `No folder${day ? ` · ${day}` : ''}${n > 1 ? ` (${n})` : ''}`;
  }
  return kept;
}
// A folder in the list (Claude Code, Codex, or created here), by its path.
// The repo a deleted worktree came from: a listed folder with the same name that still exists and isn't a worktree.
function repoForGone(dir) {
  const root = String(dir || '').split(/[\\/]\.claude[\\/]worktrees[\\/]/)[0];
  if (root !== dir) { const p = projectAt(root); if (p && p.exists) return p; }
  const name = String(dir || '').split(/[\\/]/).filter(Boolean).pop();
  return sessionsWithCodex().projects.find(p => p.exists && p.cwd.split(/[\\/]/).filter(Boolean).pop() === name && !/[\\/]worktrees[\\/]/.test(p.cwd)) || null;
}
function projectAt(cwd) {
  if (!cwd) return null;
  const list = sessionsWithCodex().projects;
  return list.find(x => x.cwd === cwd) || list.find(x => normCwd(x.cwd) === normCwd(cwd)) || null;
}
// A Codex chat by id, with its folder, or null for anything else.
// Another chat's latest messages, for one that brings it in with "@chat[…]" (shown there as a fold-out).
async function otherChatBlock(ref) {
  const { title, folder, keep } = await chatLatest(String((ref && ref.id) || ''));
  const attr = v => String(v).replace(/["<>\n]/g, ' ').slice(0, 120);
  return `<other-chat title="${attr(title)}" folder="${attr(folder)}" items="${keep.length}">\nFrom the user’s other chat “${title}”${folder ? ` (in ${folder})` : ''}, its latest messages, for context (that chat carries on separately):\n\n${(keep.join('\n\n') || '(Nothing in it yet.)').replace(/<\/other-chat>/gi, '</other‑chat>')}\n</other-chat>\n\n`;
}
// A chat's latest messages (up to a dozen, about 9,000 characters), as "User: …" and "Claude: …" lines.
async function chatLatest(id) {
  let items = [], title = 'another chat', folder = '', who = 'Claude';
  try {
    const cx = codexFind(id);
    const cu = !cx && cursor.row(id);
    const gm = !cx && isGeminiId(id) && geminiRow(id);
    if (cx) { items = (await codex.history(id, null, null)).items || []; title = (cx.session && cx.session.title) || title; folder = cx.folder || ''; who = 'Codex'; }
    else if (cu) { items = cursor.history(id).items; title = cu.title; folder = path.basename(cu.cwd); who = 'Cursor'; }
    else if (gm) { items = gemini.history(id).items || []; title = gm.title || title; folder = gm.cwd ? path.basename(gm.cwd) : ''; who = 'Gemini'; }
    else { const f = sessions.find(id); title = f.session.title || title; folder = f.project.name || ''; items = (await chatLib.readHistory(sessions.fileFor(id), { limit: 40 })).items || []; }
  } catch { throw fail(404, 'That chat can’t be read. It may have been deleted.'); }
  const clipT = (t, n) => (t.length > n ? `${t.slice(0, n)}…` : t);
  const lines = [];
  for (const it of items) {
    if (it.kind === 'user') { const t = ownText(it.text || '').trim(); if (t) lines.push(`User: ${clipT(t, 1500)}`); }
    else if (it.kind === 'assistant') { const t = (it.blocks || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim(); if (t) lines.push(`${who}: ${clipT(t, 2500)}`); }
  }
  const keep = [];
  let total = 0;
  for (let i = lines.length - 1; i >= 0 && keep.length < 12; i--) { if (keep.length && total + lines[i].length > 9000) break; total += lines[i].length; keep.unshift(lines[i]); }
  return { title, folder, keep };
}
// The model and effort a Codex chat started on, read from its own log, so picking it up again
// doesn't drop it to Codex's default. A chat a routine started never had its choice saved, and
// once one turn has run on the wrong model, its latest turn would only repeat the mistake.
// Read without holding up the app (a long Codex history is many folders), and remembered: a chat's
// first model never changes.
const startedOnSeen = new Map();
async function codexStartedOn(threadId) {
  if (startedOnSeen.has(threadId)) return startedOnSeen.get(threadId);
  const fsp = fs.promises;
  let out = null;
  try {
    const root = path.join(codexHomes.MAIN_HOME(), 'sessions');
    const kids = async d => (await fsp.readdir(d).catch(() => [])).filter(n => /^\d+$/.test(n)).sort().reverse();
    search: for (const y of await kids(root)) for (const m of await kids(path.join(root, y))) for (const d of await kids(path.join(root, y, m))) {
      const dir = path.join(root, y, m, d);
      const f = (await fsp.readdir(dir).catch(() => [])).find(n => n.endsWith(`${threadId}.jsonl`));
      if (!f) continue;
      const fh = await fsp.open(path.join(dir, f), 'r');
      let text = '';
      try { const len = Math.min((await fh.stat()).size, 2 * 1024 * 1024), buf = Buffer.alloc(len); await fh.read(buf, 0, len, 0); text = buf.toString('utf8'); } finally { await fh.close(); }
      for (const l of text.split('\n')) {
        if (!l.includes('"turn_context"')) continue;
        try { const p = JSON.parse(l).payload || {}; if (p.model) { out = { model: p.model, effort: p.effort || null }; break; } } catch { /* a cut line */ }
      }
      break search;
    }
  } catch { /* no log */ }
  if (out || startedOnSeen.size < 2000) startedOnSeen.set(threadId, out);
  return out;
}
function codexFind(id) {
  const t = id && codex.known(String(id));
  if (!t) return null;
  const s = codex.cached(sessions.lastOpened).find(x => x.id === t.id);
  return { thread: t, session: s, cwd: t.cwd, exists: !!t.cwd && fs.existsSync(t.cwd), folder: path.basename(String(t.cwd || '').replace(/[\\/]+$/, '')) };
}
const isCodexId = id => !!codexFind(id);
// ---------- queued tasks: started as new chats when their time comes and an account has room ----------
const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');
// A replacement may start well before the previous copy exits. Only the
// listening process owns tasks.json or may start a scheduled chat.
let taskList = [], ownsQueue = false;
const queueActive = () => ownsQueue && !shuttingDown && !handingOver;
function loadTasks() {
  const j = store.loadOwnJson(TASKS_FILE, null, log), list = j && Array.isArray(j.tasks) ? j.tasks : [];
  // A Codex task from before a task could name its Codex account (and carry a model) said 'codex' for whichever
  // account was in use: it still runs as that one, not as the first Codex account.
  const inUse = isCodexAccount(config().codexActive) ? config().codexActive : 'codex';
  for (const t of list) if (t.provider === 'codex' && t.accountId === 'codex' && !('model' in t)) t.accountId = inUse;
  // A shutdown between handing a prompt to the chat and saving the result
  // leaves delivery uncertain. Never run it again unattended.
  let recovered = false;
  for (const t of list) if (t.state === 'dispatching') {
    Object.assign(t, {
      state: 'failed', recovered: true, doneAt: new Date().toISOString(), revision: (t.revision || 0) + 1,
      error: 'The app closed during delivery. Check the chat before retrying.',
    });
    recovered = true;
  }
  // Preserve the recovery time across restarts. Even if the disk is still
  // unavailable, the delivery stays blocked in this process.
  if (recovered) { try { writeTasks(list); } catch { /* already logged */ } }
  return list;
}
let queueRunning = null;   // the pass that is running, as a promise
let startingTask = null;
function writeTasks(tasks) {
  try { store.writeJsonAtomic(TASKS_FILE, { tasks }); }
  catch (err) {
    log(`Couldn’t save tasks.json: ${err.message}`);
    throw Object.assign(new Error('Couldn’t save the queue on this PC. Check disk space and try again.'), { status: 503 });
  }
}
function saveTasks(candidate = taskList) {
  const next = tasksLib.tidy(candidate);
  // User changes become visible only after they are durable. A chat that
  // already started stays started in memory even if the final write fails.
  try { writeTasks(next); }
  catch (err) { if (candidate !== taskList) throw err; }
  taskList = next;
  scheduleQueue();
  publishQueue();
}
function queueContext() {
  const c = config();
  const accounts = c.accounts.map(a => { const p = acc.publicAccount(c, a); return { id: a.id, name: a.name, usable: !!(p.signedIn && p.lock && p.lock.ok) }; });
  // Each Codex account (a task can name one, or take whichever has the most room), the one in use first, so it's
  // picked when they're level.
  const inUse = codexActive();
  const codexList = c.codex.enabled ? [inUse, ...codexAll().filter(x => x !== inUse)].map(x => { const st = x.publicState(); return { id: x.ACCOUNT.id, name: x.ACCOUNT.name, kind: x.ACCOUNT.kind || 'chatgpt', usable: !!(st.signedIn && st.installed !== false) }; }) : [];
  const cursorAccounts = c.cursor.enabled ? cursor.publicState().accounts.map(a => ({ id: a.id, name: a.name, usable: a.signedIn })) : [];
  const gm = c.gemini.enabled && gemini.publicState();
  return { accounts, codex: codexList, cursor: cursorAccounts, gemini: !!(gm && (!gm.checked || gm.signedIn)), usage: usage.snapshot() };
}
// A task revision protects a single edit. A queue sequence orders whole
// snapshots across live updates, background reads and action responses.
const queueRun = crypto.randomUUID();
let queueSeq = 0;
function queueSnapshot(context) {
  return { tasks: tasksView(context), queueRun, queueSeq: ++queueSeq };
}
let publishedQueue = '';
function publishQueue(context) {
  const data = queueSnapshot(context);
  // Time and account availability can change without an edit. Only wake
  // the windows if they have something different to show.
  const state = JSON.stringify(data.tasks.map(t => [t.id, t.revision, t.state, t.starting, t.why, t.resetsAt]));
  if (state === publishedQueue) return;
  publishedQueue = state;
  broadcast('tasks', data);
}
// Each task with why it's waiting (a queued one), for the page.
function tasksView(ctx) {
  const now = Date.now();
  return tasksLib.tidy(taskList, now).map(t => {
    if (t.state !== 'queued') return t;
    if (t === startingTask) return { ...t, starting: true, why: null };
    const waiting = tasksLib.waitingFor(t, now);
    if (waiting) return { ...t, why: waiting };
    const { why, resetsAt } = tasksLib.readyAccount(t, ctx ||= queueContext());
    return { ...t, why, resetsAt };
  });
}
const waitReady = (chat, ms) => new Promise(res => { const t0 = Date.now(); const tick = () => (chat.state !== 'starting' || Date.now() - t0 > ms ? res() : setTimeout(tick, 250)); tick(); });
async function startTask(t, account) {
  // On the model and effort it was queued with, if any (else what that assistant used last in the project). They stay
  // with its chat, not as the project's default, so it picks up on them again.
  const info = await openChat(config(), { account: account.id, cwd: t.cwd, mode: 'new', provider: t.provider, ...(t.model ? { model: t.model } : {}), ...(t.effort ? { effort: t.effort } : {}) });
  const chat = chats.get(info.key);
  let delivered = false;
  try {
    keepForChat(chat, { model: t.model && chat.model === t.model ? t.model : null, effort: t.effort && chat.effort === t.effort ? t.effort : null });
    await waitReady(chat, 45000);
    if (!queueActive() || !taskList.includes(t)) return;
    await chat.beforeTurn();
    const background = t.from && t.from.id ? await otherChatBlock({ id: t.from.id }).catch(() => '') : '';
    // Cancel can arrive during any await above. Keep the last check, the
    // restart record and send synchronous so nothing can intervene.
    if (!queueActive() || !taskList.includes(t)) return;
    writeTasks(taskList.map(x => x === t ? { ...t, state: 'dispatching', key: info.key, sessionId: chat.sessionId || info.sessionId || null } : x));
    chat.send(background + t.prompt, []);
    delivered = true;
  } finally {
    if (!delivered) { try { await chat.stop(); } catch { /* already closed */ } }
  }
  Object.assign(t, { state: 'started', key: info.key, accountName: info.accountName || account.name || null, doneAt: new Date().toISOString(), error: null });
  log(`Task started in ${t.folder}: ${t.prompt.split('\n')[0].slice(0, 80)}`);
}
async function runQueue(onlyTask = null, force = false) {
  // Automatic checks can coalesce. Each requested start waits its turn.
  // Compare objects so an older request cannot start a later revision.
  if (queueRunning && !onlyTask) return;
  while (queueRunning) await queueRunning;
  if (!queueActive()) return;
  let done;
  queueRunning = new Promise(r => { done = r; });
  try {
    const checkedCursor = new Set();
    let ctx;
    for (const t of onlyTask ? [onlyTask] : taskList.slice()) {
      if (!queueActive()) return;
      // Removed (or started) while an earlier one was starting: left alone.
      if (!taskList.includes(t) || t.state !== 'queued' || t.paused) continue;
      if (!force && tasksLib.waitingFor(t)) continue;
      if (t.provider === 'cursor' && !checkedCursor.has(t.accountId)) {
        checkedCursor.add(t.accountId);
        await cursor.ready(t.accountId || 'cursor', true).catch(() => null);
        if (!queueActive()) return;
        ctx = null;
        if (!taskList.includes(t) || t.state !== 'queued') continue;
      }
      ctx ||= queueContext();
      const r = tasksLib.readyAccount(force ? { ...t, when: 'now' } : t, ctx);
      if (!r.account) continue;
      startingTask = t;
      try {
        publishQueue(ctx);
        await startTask(t, r.account);
      } catch (err) {
        if (!queueActive()) return;
        if (!taskList.includes(t)) continue;
        Object.assign(t, { state: 'failed', error: err.message, doneAt: new Date().toISOString() });
        log(`Task failed to start: ${err.message}`);
      } finally { startingTask = null; ctx = null; }
      if (!queueActive()) return;
      if (!taskList.includes(t)) continue;
      t.revision = (t.revision || 0) + 1;
      const next = tasksLib.nextOf(t);
      if (next) taskList.push(next);
      saveTasks();
    }
    if (!onlyTask) publishQueue(ctx);
  } finally { queueRunning = null; done(); }
}
let queueTimer = null, queueDue = Infinity;
function scheduleQueue(sooner = Infinity) {
  if (!queueActive()) return;
  const now = Date.now(), delay = tasksLib.nextCheck(taskList, now);
  clearTimeout(queueTimer);
  queueDue = delay === null ? Infinity : now + Math.min(sooner, delay);
  if (delay !== null) queueTimer = setTimeout(checkQueue, queueDue - now).unref();
}
async function checkQueue() {
  if (!queueActive()) return;
  queueDue = Infinity;
  try {
    if (tasksLib.tidy(taskList).length !== taskList.length) saveTasks();
    if (taskList.some(t => t.state === 'queued' && !tasksLib.waitingFor(t))) {
      if (queueRunning) await queueRunning;
      await runQueue();
    }
  } catch (err) { log(`Couldn’t check the queue: ${err.message}`); }
  finally { scheduleQueue(); }
}
function queueOnUsage() {
  if (queueDue > Date.now() + 1000 && taskList.some(t => t.state === 'queued' && !tasksLib.waitingFor(t))) scheduleQueue(1000);
}

// ---------- races: Claude and Codex on the same task, each in its own copy of the project ----------
const RACES_FILE = path.join(DATA_DIR, 'races.json');
let raceList = (() => { const j = store.loadOwnJson(RACES_FILE, null, log); return j && Array.isArray(j.races) ? j.races : []; })();
const raceCopyAt = cwd => (cwd && raceLib.isRaceDir(cwd) && raceList.some(r => r.state === 'running' && Object.values(r.copies).some(c => normCwd(c.cwd) === normCwd(cwd))) && fs.existsSync(cwd) ? { cwd: path.resolve(cwd), exists: true } : null);
const worktreeProject = cwd => {
  if (!cwd || typeof cwd !== 'string' || !fs.existsSync(cwd)) return null;
  try { if (!fs.statSync(cwd).isDirectory()) return null; } catch { return null; }
  const owner = desktop.worktreeOwner(cwd);
  if (!owner || !projectAt(owner)) return null;
  return { cwd: path.resolve(cwd), exists: true };
};
function saveRaces() {
  const now = Date.now();
  raceList = raceList.filter(r => r.state === 'running' || now - Date.parse(r.doneAt || r.createdAt) < 6 * 3600e3);
  try { store.writeJsonAtomic(RACES_FILE, { races: raceList }); } catch (err) { log(`Couldn’t save races.json: ${err.message}`); }
  broadcast('races', {});
}
function raceOf(id) { const r = raceList.find(x => x.id === id); if (!r) throw fail(404, 'That race isn’t here any more.'); return r; }
// Each racer: its chat's state, and what it has changed so far.
async function racesView() {
  const out = [];
  let dirty = false;
  for (const r of raceList) {
    const racers = {};
    if (!r.sessions) r.sessions = {};
    for (const who of Object.keys(r.copies)) {
      let chat = null; try { chat = chats.get(r.keys[who]); } catch { /* stopped */ }
      // After a restart (or an idle stop and reopening) the chat runs under a new key: found by its conversation.
      if ((!chat || chat.state === 'ended') && r.sessions[who]) { const again = chats.bySession(r.sessions[who]); if (again) { chat = again; r.keys[who] = again.key; dirty = true; } }
      if (chat && chat.sessionId && r.sessions[who] !== chat.sessionId) { r.sessions[who] = chat.sessionId; dirty = true; }
      let files = null;
      if (r.state === 'running' && fs.existsSync(r.copies[who].path)) { try { files = (await raceLib.copyChanges(r, who)).files; } catch { files = null; } }
      racers[who] = { key: chat && chat.state !== 'ended' ? r.keys[who] : null, state: chat ? chat.state : 'ended', sessionId: (chat && chat.sessionId) || r.sessions[who] || null, files };
    }
    let judge = null;
    if (r.judge) { let jc = null; try { jc = chats.get(r.judge.key); } catch { /* stopped */ } judge = { key: jc && jc.state !== 'ended' ? r.judge.key : null, state: jc ? jc.state : 'ended', sessionId: (jc && jc.sessionId) || r.judge.sessionId || null }; if (jc && jc.sessionId) r.judge.sessionId = jc.sessionId; }
    out.push({ id: r.id, who: r.who || Object.keys(r.copies), cwd: r.cwd, folder: r.folder, prompt: r.prompt, split: r.split || null, state: r.state, kept: r.kept || null, createdAt: r.createdAt, racers, judge });
  }
  if (dirty) { try { store.writeJsonAtomic(RACES_FILE, { races: raceList }); } catch { /* kept in memory */ } }
  return out;
}
// Split the work: one task, each taking its own part, told what the other is doing.
const splitText = (task, mine, theirs, other) => `${task ? `The task: ${task}\n\n` : ''}You and ${other} are splitting this, each in your own copy of the project; both sets of changes are put together afterwards.\n\nYour part: ${mine}\n\n${other}'s part (leave it to them, and don't edit the files it needs): ${theirs}`;
// Who races: any two of Claude, Codex and Gemini (Claude and Codex, unless said otherwise).
const RACE_NAMES = { cursor: 'Cursor', claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
// What a partner may do follows the chat it works in: one chat's mode in another's terms. (Asking
// first, in Claude, leaves the partner's own choice alone.)
const MODE_FOLLOW = {
  cursor: { claude: { ask: 'plan', plan: 'plan', agent: 'default', full: 'bypassPermissions' }, codex: { ask: 'read-only', plan: 'read-only', agent: 'ask', full: 'full' }, gemini: { ask: 'plan', plan: 'plan', agent: 'accept-edits', full: 'full' } },
  claude: { cursor: { plan: 'plan', default: 'agent', acceptEdits: 'agent', dontAsk: 'full', bypassPermissions: 'full' }, codex: codexLib.FROM_CLAUDE, gemini: geminiLib.FROM_CLAUDE },
  codex: { cursor: { 'read-only': 'ask', ask: 'agent', full: 'full', agent: 'agent' }, claude: codexLib.TO_CLAUDE, gemini: { 'read-only': 'plan', agent: 'accept-edits', ask: 'accept-edits', full: 'full' } },
  gemini: { cursor: { plan: 'plan', 'accept-edits': 'agent', full: 'full' }, claude: { plan: 'plan', 'accept-edits': 'acceptEdits', full: 'auto' }, codex: { plan: 'read-only', 'accept-edits': 'agent', full: 'full' } },
};
const followMode = (fromKind, mode, toKind) => ((MODE_FOLLOW[fromKind] || {})[toKind] || {})[mode] || null;
const racePair = who => (Array.isArray(who) && who.length === 2 && who[0] !== who[1] && who.every(w => RACE_NAMES[w]) ? who.slice() : ['claude', 'codex']);
// run: the model and effort for each side, as picked in the race dialog (lib/race.js racerOpen).
async function startRace({ cwd, prompt, accountId, split, who, run }) {
  const p = projectAt(cwd);
  if (!p || !p.exists) throw fail(404, 'Pick one of your projects.');
  const pair = racePair(who);
  const text = String(prompt || '').trim();
  const parts = split && pair.every(w => String(split[w] || '').trim()) ? Object.fromEntries(pair.map(w => [w, String(split[w]).trim()])) : null;
  if (split && !parts) throw fail(400, 'Write each one’s part.');
  if (!text && !parts) throw fail(400, 'Write the task for both of them.');
  if (pair.includes('codex')) requireCodexSignedIn();
  if (pair.includes('cursor')) await cursor.ready(run?.cursor?.account || cursor.defaultAccount());
  if (pair.includes('gemini')) { if (!gemini.publicState().checked) await gemini.refreshAccount().catch(() => null); requireGeminiReady(); }
  const c = config();
  const account = !pair.includes('claude') ? null : accountId && accountId !== 'auto' ? acc.findAccount(c, accountId) : tasksLib.readyAccount({ state: 'queued', provider: 'claude', accountId: 'auto', when: 'now' }, queueContext()).account;
  if (pair.includes('claude') && !account) throw fail(409, 'None of your Claude accounts has room right now.');
  const made = await raceLib.makeRace(p.cwd, pair);
  const r = { ...made, who: pair, cwd: p.cwd, folder: p.name, prompt: text || pair.map(w => parts[w]).join(' · '), split: parts, keys: {}, state: 'running', createdAt: new Date().toISOString() };
  raceList.push(r); saveRaces();
  try {
    for (const who of pair) {
      const other = pair.find(w => w !== who);
      const open = raceLib.racerOpen(r, who, { account: account ? account.id : null, run });
      const info = await openChat(c, open);
      r.keys[who] = info.key;
      const chat = chats.get(info.key);
      // Its model and effort stay with this chat (not as a default for its copy's folder), so opened again from
      // the card it carries on with them.
      keepForChat(chat, { model: open.model || null, effort: open.effort || null });
      chat.title = parts ? `Split: ${parts[who].split('\n')[0].slice(0, 60)}` : `Race: ${text.split('\n')[0].slice(0, 60)}`;
      await waitReady(chat, 45000);
      chat.send(parts ? splitText(text, parts[who], parts[other], RACE_NAMES[other]) : text, []);
    }
  } catch (err) {
    for (const k of Object.values(r.keys)) { try { await chats.get(k).stop(); } catch { /* gone */ } }
    await raceLib.dropRace(r); raceList = raceList.filter(x => x !== r); saveRaces();
    throw err;
  }
  saveRaces();
  log(`${parts ? 'Split' : 'Race'} started in ${p.cwd}: ${r.prompt.split('\n')[0].slice(0, 80)}`);
  return r;
}
// What /api/race does to a running race: keep, keep both, keep files, ask a judge, or discard.
const raceBusy = new Set();
async function raceAction(r, body, res) {
  if (body.action === 'discard') {
    await stopRacers(r); await raceLib.dropRace(r);
    Object.assign(r, { state: 'discarded', doneAt: new Date().toISOString() }); saveRaces();
    return send(res, 200, { races: await racesView() });
  }
  if (body.action === 'keep') {
    if (!r.copies[body.who]) throw fail(400, 'Whose copy should be kept?');
    const k = await raceLib.keepCopy(r, body.who, { force: !!body.force });
    if (!k.applied) return send(res, 200, { kept: false, why: k.why, detail: k.detail || null, races: await racesView() });
    await stopRacers(r); await raceLib.dropRace(r);
    Object.assign(r, { state: 'kept', kept: body.who, doneAt: new Date().toISOString() }); saveRaces();
    log(`Race in ${r.cwd}: kept ${body.who}'s changes (${k.files.length} file${k.files.length === 1 ? '' : 's'}).`);
    return send(res, 200, { kept: true, files: k.files, races: await racesView() });
  }
  if (body.action === 'keepfiles') {
    // File by file: the files picked from each copy.
    const picks = {};
    for (const who of Object.keys(r.copies)) picks[who] = Array.isArray(body.picks && body.picks[who]) ? body.picks[who].map(String).slice(0, 500) : [];
    const k = await raceLib.keepFiles(r, picks, { force: !!body.force });
    if (!k.applied) return send(res, 200, { kept: false, why: k.why, clash: k.clash || null, detail: k.detail || null, races: await racesView() });
    await stopRacers(r); await raceLib.dropRace(r);
    Object.assign(r, { state: 'kept', kept: 'files', doneAt: new Date().toISOString() }); saveRaces();
    log(`Race in ${r.cwd}: kept ${k.files.length} file${k.files.length === 1 ? '' : 's'}, picked from both.`);
    return send(res, 200, { kept: true, files: k.files, races: await racesView() });
  }
  if (body.action === 'judge') {
    if (r.judge) { let jc = null; try { jc = chats.get(r.judge.key); } catch { /* stopped */ } if (jc && jc.state !== 'ended') return send(res, 200, { key: r.judge.key, races: await racesView() }); }
    // A judge: a chat that can only look, given both copies' changes, says which is better and why.
    const d = await raceLib.bothDiffs(r);
    const pair = r.who || Object.keys(r.copies);
    const task = r.split ? pair.map(w => `${RACE_NAMES[w]}'s part: ${r.split[w]}`).join('\n') : r.prompt;
    const ask = `${pair.map(w => RACE_NAMES[w]).join(' and ')} each did this task in their own copy of the project:\n\n${task}\n\nHere is what each changed (as diffs from the same starting point). Compare them for correctness, completeness, risk and code quality. Say which you'd keep, or which files to take from each, and why, briefly. Don't change any files.${pair.map(w => `\n\n--- ${RACE_NAMES[w]}'s changes ---\n${d[w] || '(none)'}`).join('')}`;
    const ready = tasksLib.readyAccount({ state: 'queued', provider: 'claude', accountId: 'auto', when: 'now' }, queueContext()).account;
    const prov = ready ? 'claude' : 'codex';
    const info = await openChat(config(), { account: ready ? ready.id : null, cwd: r.cwd, mode: 'new', provider: prov, permissionMode: prov === 'codex' ? 'read-only' : 'plan' });
    const chat = chats.get(info.key);
    chat.title = `Judge: ${(r.prompt || '').split('\n')[0].slice(0, 50)}`;
    await waitReady(chat, 45000);
    chat.send(ask, []);
    r.judge = { key: info.key, provider: prov }; saveRaces();
    return send(res, 200, { key: info.key, races: await racesView() });
  }
  if (body.action === 'keepboth') {
    const k = await raceLib.keepBoth(r, { force: !!body.force });
    if (!k.applied) return send(res, 200, { kept: false, why: k.why, clash: k.clash || null, detail: k.detail || null, races: await racesView() });
    await stopRacers(r); await raceLib.dropRace(r);
    Object.assign(r, { state: 'kept', kept: 'both', doneAt: new Date().toISOString() }); saveRaces();
    log(`Race in ${r.cwd}: kept both sets of changes (${k.files.length} file${k.files.length === 1 ? '' : 's'}).`);
    return send(res, 200, { kept: true, files: k.files, races: await racesView() });
  }
  throw fail(400, 'Start, keep or discard a race.');
}
async function stopRacers(r) { for (const k of [...Object.values(r.keys || {}), r.judge && r.judge.key].filter(Boolean)) { try { await chats.get(k).stop(); } catch { /* already stopped */ } } }

// Opens a chat in the app window (or attaches to it if it's already running here), returning its info.
// Two opens of the same conversation at once (a double click, the phone and the PC) start it once.
const opening = new Map();
function openChat(c, body) {
  const id = (!body.mode || body.mode === 'resume') && body.sessionId ? String(body.sessionId).toLowerCase() : null;
  if (!id) return openChatNow(c, body);
  if (opening.has(id)) return opening.get(id).catch(() => null).then(() => openChat(c, body));   // (from the top: it may belong inside another chat)
  const p = openChatNow(c, body);
  opening.set(id, p);
  p.then(() => opening.delete(id), () => opening.delete(id));
  return p;
}
// Chats here are read in a window that shows pictures (Switcher Lite, the chat window); they're told so,
// or they assume they can't and send links instead.
const SHOWS_PICTURES = 'This conversation is shown in Session Switcher, which displays Markdown images inline. To show the user a picture or screenshot, write ![short description](/absolute/path/to/file.png) with the absolute path of a local image file (png, jpg, gif, webp, svg). Use this whenever a picture would help instead of only linking to it. Videos work the same way: ![short description](/absolute/path/to/clip.mp4) (mp4, mov, webm or m4v, or an https address ending in one) plays in the chat with a Download button. Sound works too (mp3, wav, m4a, ogg, flac, aac, opus), and a link to Spotify, YouTube, Apple Music or SoundCloud shows that service’s player, so you can share music to listen to.\n\nWhen you point the user to a file or folder on this computer, link it with its full absolute path, written as [name](<full path>), with the angle brackets, so spaces are fine: Session Switcher opens it. Do this every time you tell them where something is, and don\'t give only a file name or a shortened folder like Documents\\My Site: find the full path first.';
// Passed as a file: spawnClaude only takes plain flags, ids and paths as arguments (no spaces), so a
// sentence as --append-system-prompt would stop every chat from starting.
// It lives in the temp folder, which Windows' cleanup (Storage Sense, Disk Cleanup) may empty while the
// app runs; Claude Code refuses to start when the file is gone, so it's put back before every chat.
const SHOWS_PICTURES_PATH = path.join(os.tmpdir(), 'claude-switcher', 'shows-pictures.md');
// extra: more to say in this chat (Latitude's repo on Windows: what differs there, lib/winrepo.js), in a file of its own.
function showsPicturesArgs(extra = '') {
  const f = extra ? SHOWS_PICTURES_PATH.replace(/\.md$/, `-${crypto.createHash('sha1').update(extra).digest('hex').slice(0, 8)}.md`) : SHOWS_PICTURES_PATH;
  const text = extra ? `${SHOWS_PICTURES}\n\n${extra}` : SHOWS_PICTURES;
  try {
    if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== text) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  } catch (err) { log(`Couldn’t write the pictures note: ${err.message}`); return []; }
  const arg = f.replace(/\\/g, '/');   // Claude Code takes forward slashes on Windows too
  return /^[\w.:=\/-]+$/.test(arg) ? ['--append-system-prompt-file', arg] : []; // a path with spaces couldn't be passed; chats start without the note
}
showsPicturesArgs();
// Claude in Chrome: chats here can use your Chrome (through the Claude extension) like a terminal
// session started with /chrome can, when Setup's browser choice (prefs.browser) is Chrome or both. In the
// desktop app the default is its own browser; elsewhere it's Chrome, unless prefs.chromeInChats is false.
// cwd: the chat's folder, for what it should know about it (Latitude's repo on Windows).
// What the Subagents page shows: the saved choices, and what can be chosen.
const subagentsView = v => ({ ...v, models: subagentsLib.MODELS.map(m => ({ value: m, label: subagentsLib.MODEL_LABEL[m] })), efforts: subagentsLib.EFFORTS, codexEfforts: subagentsLib.CODEX_EFFORTS, engines: subagentsLib.ENGINES.filter(e => e !== 'cursor' || config().cursor.enabled || v.roster.some(a => a.engine === 'cursor')).map(e => ({ value: e, label: subagentsLib.ENGINE_LABEL[e] })), starters: subagentsLib.STARTERS });
// Your subagents and the skill for assigning their models reach every chat as the app's own plugin (lib/subagents.js).
function subagentArgs() {
  const dir = subagents.pluginDir();
  const arg = dir && dir.replace(/\\/g, '/');
  return arg && /^[\w.:=\/-]+$/.test(arg) ? ['--plugin-dir', arg] : [];
}
// Which browser chats get (lib/browser.js browserPref): the app's own (its tools come in prepare, below), your
// Chrome through the extension (--chrome), both, or neither.
const chatArgs = (cwd = null) => [...showsPicturesArgs(winrepo.noteFor(cwd)), ...subagentArgs(), ...(['chrome', 'both'].includes(browserLib.browserPref(config().prefs, !!SHELL)) ? ['--chrome'] : [])];
async function openChatNow(c, body) {
  // A partner's conversation opens inside the chat it belongs to.
  const lead = (!body.mode || body.mode === 'resume') && body.sessionId ? chatPrefs.parentOf(body.sessionId) : null;
  if (lead && !body.alone && !body.viaPartner) {
    const live = chats.bySession(lead);
    if (live) return attachedInfo(live);
    if (isCodexId(lead) || isCursorId(lead) || isGeminiId(lead) || (() => { try { return !!sessions.find(lead); } catch { return false; } })()) return openChat(c, { ...body, sessionId: lead, viaPartner: true, provider: isCodexId(lead) ? 'codex' : isCursorId(lead) ? 'cursor' : isGeminiId(lead) ? 'gemini' : undefined });
  }
  // One that's running opens as itself, even before the lists have heard of it (a new chat, reopened at once).
  const already = (!body.mode || body.mode === 'resume') && body.sessionId ? chats.bySession(body.sessionId) : null;
  if (already?.provider === 'cursor' && body.account && already.account.id !== body.account) throw fail(409, 'Resume this chat with its original Cursor account.');
  const info = already ? attachedInfo(already) : await openChatInner(c, body);
  // Its partner from an earlier run, if that's still running, is its partner again.
  try { const chat = chats.get(info.key); if (pairs.adopt(chat)) return { ...chat.info(), attached: info.attached, companionThread: info.companionThread }; } catch { /* not running */ }
  return info;
}
async function openChatInner(c, body) {
  const START_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];   // the efforts a new chat can be asked to start on
  // The effort to use if none was chosen for this chat or its project (Companion's quick questions).
  const orEffort = /^(minimal|low|medium|high|xhigh|max|ultra)$/.test(String(body.defaultEffort || '')) ? body.defaultEffort : null;
  if (body.provider === 'cursor' || (body.mode !== 'new' && isCursorId(body.sessionId))) {
    const sessionId = body.mode === 'new' ? null : body.sessionId;
    const row = cursor.row(sessionId);
    const project = row || (body.mode === 'new' && (projectAt(body.cwd) || raceCopyAt(body.cwd) || worktreeProject(body.cwd) || aideProject(body.cwd)));
    if (!project?.cwd) throw fail(404, 'Choose an existing project or Cursor chat.');
    const chat = await openCursorFor(c, { cwd: project.cwd, sessionId, accountId: body.account, mode: body.permissionMode, model: body.model });
    chat.aide = aide.isHere(chat.cwd);
    return { ...chat.info(), attached: false };
  }
  if (body.provider === 'gemini' || (body.mode !== 'new' && isGeminiId(body.sessionId))) {
    if (!gemini.publicState().checked) await gemini.refreshAccount().catch(() => null);
    requireGeminiReady();
    const mode = ['resume', 'new'].includes(body.mode) ? body.mode : 'resume';
    let cwd, sessionId = null, title = null;
    if (mode === 'resume') {
      const row = gemini.list().find(r => r.id === body.sessionId);
      if (!row || !row.cwd) throw fail(404, 'That Gemini chat isn’t in the list any more.');
      if (!fs.existsSync(row.cwd)) throw fail(400, `The folder ${row.cwd} no longer exists, so this chat can’t run there.`);
      cwd = row.cwd; sessionId = row.id; title = row.title;
      const live = chats.bySession(sessionId); if (live) return attachedInfo(live);
    } else {
      const p = projectAt(body.cwd) || raceCopyAt(body.cwd) || worktreeProject(body.cwd) || aideProject(body.cwd);
      if (!p) throw fail(404, 'That folder isn’t in the list.');
      if (!p.exists) throw fail(400, `The folder ${p.cwd} no longer exists.`);
      cwd = p.cwd;
    }
    const folder = cwd.split(/[\\/]/).filter(Boolean).pop() || cwd;
    const pref = chatPrefs.get({ sessionId, cwd, provider: 'gemini' });
    const asked = geminiLib.MODES.some(m => m.value === body.permissionMode) ? body.permissionMode : null;
    const chat = gemini.open({ cfg: c, cwd, sessionId, mode: aide.isHere(cwd) ? 'plan' : asked || pref.mode || liteStore.get().permissions.gemini || fullAccess.geminiDefault(c.prefs), model: body.model || pref.model || null, title: title || (aide.isHere(cwd) ? 'A question' : 'New Gemini chat'), folder });
    chat.aide = aide.isHere(cwd);
    if (sessionId) sessions.recordLaunch(sessionId, geminiLib.ACCOUNT, 'app');
    log(`Gemini chat window: ${mode} ${sessionId || '(new)'}`);
    return { ...chat.info(), attached: false, remembered: !!pref.mode };
  }
  if (body.provider === 'codex' || (body.mode !== 'new' && isCodexId(body.sessionId))) {
    let inst = body.mode === 'new' ? (codexById(body.account) || codexActive()) : codexForThread(body.sessionId, body.account);
    // Unsubscribing leaves Codex's writer alive for a grace period. Reattach on
    // its owning account instead of trying to open a second writer elsewhere.
    if ((!body.mode || body.mode === 'resume') && body.sessionId && !body.account) {
      const owners = await Promise.all(codexAll().filter(x => modelFits(x, body.model)).map(async x => await x.hasLoadedThread(body.sessionId) ? x : null));
      inst = owners.find(Boolean) || inst;
    }
    // Carried on as another Codex account (the chat's account menu): the one it ran as lets go of the
    // conversation first, so two never write to it at once. If it still has it after ten seconds (or can't say),
    // the chat stays on that one, and the page says it couldn't move yet.
    if ((!body.mode || body.mode === 'resume') && body.sessionId && codexById(body.account) === inst && !chats.bySession(body.sessionId)) {
      const others = codexAll().filter(x => x !== inst);
      let holder = null;
      for (let i = 0; i < 20; i++) {
        const held = await Promise.all(others.map(x => x.hasLoadedThread(body.sessionId)));
        const k = held.findIndex(h => h !== false);   // (null: it couldn't say, so it may still have it)
        holder = k >= 0 ? others[k] : null;
        if (!holder) break;
        await new Promise(r => setTimeout(r, 500));
      }
      if (holder) { log(`Codex: ${body.sessionId} is still held by another Codex account; it stays there.`); inst = holder; }
    }
    inst = await codexChecked(inst);
    requireCodexSignedIn(inst);
    const mode = ['resume', 'fork', 'new'].includes(body.mode) ? body.mode : 'resume';
    let cwd, threadId = null, title = null;
    if (mode !== 'new') {
      let cx = codexFind(body.sessionId);
      // A chat started moments ago may not be in Codex's list yet (it's kept a few seconds): asked afresh before
      // saying it's gone, so stopping a new chat and reopening it straight away works.
      if (!cx && body.sessionId) { await codex.list({ maxAgeMs: 0, lastOpened: sessions.lastOpened }).catch(() => {}); cx = codexFind(body.sessionId); }
      if (!cx) throw fail(404, 'That Codex chat isn’t in the list any more.');
      // A worktree that's gone: asked to, it carries on in the repo it came from (Codex takes a new folder on resume).
      const home = !cx.exists && body.inRepo ? repoForGone(cx.cwd) : null;
      if (!cx.exists && !home) throw fail(400, `The folder ${cx.cwd} no longer exists, so this chat can’t run there.`);
      cwd = home ? home.cwd : cx.cwd; threadId = cx.thread.id; title = cx.session ? cx.session.title : null;
      if (mode === 'resume') { const live = chats.bySession(threadId); if (live) return attachedInfo(live); }
      if (mode === 'fork' && title) title = `${title} (copy)`;
    } else {
      const p = projectAt(body.cwd) || raceCopyAt(body.cwd) || worktreeProject(body.cwd) || themeStudio.project(body.cwd) || aideProject(body.cwd);
      if (!p) throw fail(404, 'That folder isn’t in the list.');
      if (!p.exists) throw fail(400, `The folder ${p.cwd} no longer exists.`);
      cwd = p.cwd;
    }
    const art = themeStudio.project(cwd);
    const folder = art ? `Theme Studio · ${art.name}` : cwd.split(/[\\/]/).filter(Boolean).pop() || cwd;
    const pref = chatPrefs.get({ sessionId: threadId, cwd, provider: inst.ACCOUNT.kind === 'ollama' ? 'ollama' : 'codex' });
    const last = threadId && mode !== 'new' && !body.model && !pref.model ? await codexStartedOn(threadId) : null;
    const model = [body.model, pref.model, last && last.model].find(m => m && modelFits(inst, m)) || null;
    const chat = inst.open({ cfg: c, cwd, threadId, fork: mode === 'fork', mode: aide.isHere(cwd) ? 'read-only' : body.permissionMode || pref.mode, model, fast: body.fast === true || pref.fast === 'on', effort: (START_EFFORTS.includes(body.effort) && body.effort) || pref.effort || (last && model === last.model ? last.effort : null) || orEffort, title: title || (aide.isHere(cwd) ? 'A question' : art ? `Paint ${art.name}` : 'New Codex chat'), folder });
    chat.aide = aide.isHere(cwd);
    if (threadId && mode === 'resume') sessions.recordLaunch(threadId, inst.ACCOUNT, 'app');
    log(`Codex chat window: ${mode} ${threadId || '(new)'}`);
    return { ...chat.info(), attached: false, remembered: !!pref.mode, companionThread: threadId && mode !== 'new' ? chatPrefs.companionOf(threadId) : null };
  }
  const a = acc.findAccount(c, body.account);
  const mode = ['resume', 'fork', 'new'].includes(body.mode) ? body.mode : 'resume';
  let cwd, sessionId = null;
  if (mode !== 'new') {
    const { project, session } = sessions.find(body.sessionId);
    const home = !project.exists && body.inRepo ? repoForGone(project.cwd) : null;
    if (!project.exists && !home) throw fail(400, `The folder ${project.cwd} no longer exists, so this chat can’t run there.`);
    cwd = home ? home.cwd : project.cwd; sessionId = session.id;
    if (home) body.permissionMode = 'plan';
    if (mode === 'resume') {
      const live = chats.bySession(session.id);
      if (live) return attachedInfo(live);
      if (!body.force) {
        const now = await sys.runningSessions().catch(() => ({}));
        running = now;
        const pids = now[session.id.toLowerCase()];
        if (pids) throw fail(409, `This chat is already open in the Claude app or a terminal (process ${pids.join(', ')}). Close it there first: two copies of one chat mix up its history.`, 'running');
      }
    }
  } else {
    const p = projectAt(body.cwd) || raceCopyAt(body.cwd) || worktreeProject(body.cwd) || aideProject(body.cwd);
    if (!p) throw fail(404, 'That folder isn’t in the list.');
    if (!p.exists) throw fail(400, `The folder ${p.cwd} no longer exists.`);
    cwd = p.cwd;
  }
  await guarded(a);
  acc.prepareForLaunch(c, a);
  // The mode, model and effort you last chose for this chat (or, for a new one, in this project).
  const pref = chatPrefs.get({ sessionId, cwd, provider: 'claude' });
  const permissionMode = chatLib.MODES.includes(body.permissionMode) ? body.permissionMode : chatLib.MODES.includes(pref.mode) ? pref.mode : null;
  let title = null;
  if (sessionId) { try { title = sessions.find(sessionId).session.title; } catch { /* untitled */ } }
  if (mode === 'fork' && title) title = `${title} (copy)`;
  const folder = cwd.split(/[\\/]/).filter(Boolean).pop() || cwd;
  const chat = chats.open({ cfg: c, account: a, cwd, sessionId, fork: mode === 'fork', permissionMode, model: body.model || pref.model, effort: (START_EFFORTS.includes(body.effort) && body.effort) || pref.effort || orEffort, title: title || (aide.isHere(cwd) ? 'A question' : 'New chat'), folder, extraArgs: aide.isHere(cwd) ? aide.claudeArgs() : chatArgs(cwd) });
  chat.aide = aide.isHere(cwd);
  if (sessionId && mode === 'resume') sessions.recordLaunch(sessionId, a, 'app');
  log(`Chat window: ${mode} ${sessionId || '(new)'} as ${a.name}${permissionMode ? ` (${permissionMode})` : ''}`);
  return { ...chat.info(), attached: false, remembered: !!pref.mode && !body.permissionMode, companionThread: sessionId && mode !== 'new' ? chatPrefs.companionOf(sessionId) : null };

}

// Rules and tools: CLAUDE.md, AGENTS.md and GEMINI.md (for a project, or for every project), and each one's MCP servers.
const GEMINI_HOME = () => path.join(os.homedir(), '.gemini');
const cursorTools = cwd => config().cursor.enabled ? rulesLib.cursorServers(os.homedir(), cwd) : [];
const geminiTools = () => (config().gemini.enabled ? rulesLib.geminiServers(path.join(GEMINI_HOME(), 'config', 'mcp_config.json')) : []);
function rulesPathsFor(cwd) {
  if (!cwd) return rulesLib.rulesPaths({ claudeDir: config().mainConfigDir, codexHome: codexHomes.MAIN_HOME(), geminiHome: GEMINI_HOME() });
  const p = projectAt(cwd);
  if (!p) throw fail(404, 'That folder isn’t in the list.');
  if (!p.exists) throw fail(404, `The folder ${p.cwd} no longer exists.`);
  return rulesLib.rulesPaths({ cwd: p.cwd });
}
// Codex's MCP servers, as `codex mcp list --json` reports them.
function codexMcpList(cwd, inst = codexActive()) {
  return new Promise(resolve => {
    let child;
    try { child = sys.spawnCodex(inst.config(), cwd || os.homedir(), ['mcp', 'list', '--json']); } catch (err) { return resolve({ error: err.message }); }
    let out = '', errText = '';
    const timer = setTimeout(() => { try { sys.killTree(child); } catch { /* gone */ } resolve({ error: 'Codex didn’t list its tools in time.' }); }, 20000);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { errText += d; });
    child.on('error', err => { clearTimeout(timer); resolve({ error: err.message }); });
    child.on('close', code => {
      clearTimeout(timer);
      try { resolve({ list: JSON.parse(out) }); } catch { resolve({ error: code ? (errText.trim().split(/\r?\n/).pop() || `Codex stopped (code ${code}).`) : 'Codex’s list of tools couldn’t be read.' }); }
    });
  });
}
async function toolsFor(cwd) {
  const p = cwd ? projectAt(cwd) : null;
  const claudeJson = acc.mainStateFile(config());
  const claude = claudeJson ? rulesLib.claudeServers(claudeJson, p ? p.cwd : null) : [];
  const cx = config().codex.enabled ? await codexMcpList(p && p.exists ? p.cwd : null) : { list: [] };
  return { servers: rulesLib.merged(claude, rulesLib.codexServers(cx.list), geminiTools(), cursorTools(p?.cwd)), cursorOn: config().cursor.enabled, codexError: cx.error || null, codexOn: config().codex.enabled, geminiOn: config().gemini.enabled };
}
// MCP sign-ins (lib/mcpauth.js): servers like Latitude's sign in with OAuth, once per Claude account and per
// Codex account. Done through Claude Code's and Codex's own requests, so nothing needs a terminal.
const MCP_HELPER_DIR = path.join(DATA_DIR, 'mcp-helper');
const mcpAuth = mcpAuthLib.createMcpAuth({
  log,
  accounts: () => config().accounts,
  // Claude Code in the chats' streaming mode, as the account, with no message sent: it only answers questions.
  spawnHelper: (a, cwd) => {
    const c = config();
    try { acc.prepareForLaunch(c, a); } catch { /* the servers it has already will do */ }
    fs.mkdirSync(MCP_HELPER_DIR, { recursive: true });
    return sys.spawnClaude(c, a, cwd || MCP_HELPER_DIR, ['--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose']);
  },
  kill: p => sys.killTree(p),
  chatsOf: (provider, accountId) => [...chats.chats.values()].filter(ch => ch.state !== 'ended' && (ch.provider || 'claude') === provider && ch.account && ch.account.id === accountId),
  codex: {
    accounts: () => (config().codex.enabled ? codexAll().filter(x => x.ACCOUNT.kind !== 'ollama').map(x => x.ACCOUNT) : []),
    server: id => { const x = codexById(id); return x ? x.server() : null; },
    list: async (id, cwd) => {
      const inst = codexById(id);
      if (!inst) throw fail(404, 'That Codex account isn’t in the list any more.');
      const r = await codexMcpList(cwd, inst);
      if (r.error) throw new Error(r.error);
      return Array.isArray(r.list) ? r.list : [];
    },
  },
  openUrl: url => sys.openUrl(url),
  onChange: () => broadcast('mcp', { flows: mcpAuth.flows() }),
});
// Pull requests (lib/prs.js), through gh as whoever is signed in to it here.
const prSessions = () => sessionsWithCodex().projects.flatMap(p => p.sessions.map(x => ({ ...x, cwd: x.cwd || p.cwd })));
const prs = prsLib.createPrs({
  log,
  projects: () => sessionsWithCodex().projects.map(p => ({ cwd: p.cwd, exists: p.exists, updated: Math.max(0, ...(p.sessions || []).map(x => x.updated || 0)) })),
  sessions: prSessions,
});
const prRecords = require('./lib/pr-records').createPrRecords({ dataDir: DATA_DIR, log });
function prChatLinks(entries, indexed = prSessions()) {
  return relatedLib.prChatLinks(entries, ({ key, sessionId, provider }) => {
    let live = sessionId ? chats.bySession(sessionId) : null;
    if (!live && key) { try { const c = chats.get(key); if (c.state !== 'ended') live = c; } catch { /* closed */ } }
    if (live) return { key: live.key, sessionId: live.sessionId || null, provider: live.provider || provider, title: live.title || null, cwd: live.cwd };
    const row = sessionId && indexed.find(s => s.id.toLowerCase() === sessionId.toLowerCase());
    if (row && row.folderExists !== false && fs.existsSync(row.cwd)) return { key: null, sessionId: row.id, provider: row.provider || provider, title: row.title || null, cwd: row.cwd };
    return null;
  });
}
async function prDetail(repo, n, options) {
  const p = await prs.detail(repo, n, options), record = prRecords.list(p.repo, p.number);
  const linked = prChatLinks(record);
  if (linked.resumeChat && !p.clones.some(c => normCwd(c) === normCwd(linked.resumeChat.cwd))) linked.resumeChat = null;
  return { ...p, ...linked, record };
}
function notePrRun(pr, kind, chat) {
  try {
    const entry = prRecords.started(pr, kind, chat);
    chat.prRecord = { repo: pr.repo, n: pr.number, id: entry.id };
    broadcast('pr-record', { repo: pr.repo, n: pr.number });
    return null;
  } catch (err) { log(`PR journal: ${err.message}`); return 'The chat started, but its journal entry could not be saved.'; }
}
function prUpdated(repo, n) {
  invalidateRelatedBoard();
  broadcast('pr-updated', { repo, n: Number(n) });
}
// Linear (lib/linear.js): the issues assigned to you, for the work board. Its key: your own, saved here, or the one
// Latitude's agents keep in a Latitude clone's .env.local.
const linear = linearLib.createLinear({ dataDir: DATA_DIR, log, clones: async () => (await prs.clonesOf('latitudegames/latitude')).map(c => c.cwd) });
// The chats started from the board for each Linear issue: issue -> { key, sessionId, at, runs: [...] }, every
// chat (planning, the work itself, a review), newest first (lib/related.js).
const WORK_FILE = path.join(DATA_DIR, 'work.json');
const workChats = () => store.readJson(WORK_FILE) || {};
function noteWorkChat(issue, chat, role = 'start') {
  const all = workChats();
  all[issue] = relatedLib.addRun(all[issue], { key: chat.key, sessionId: chat.sessionId || null, at: Date.now(), role, provider: chat.provider || 'claude' });
  try { store.writeJsonAtomic(WORK_FILE, all); } catch (err) { log(`Work board: couldn’t note the chat for ${issue}: ${err.message}`); }
}
// The board and chat panels share the last completed read. A late response can't replace a newer snapshot.
let relatedBoard = { at: 0, value: null }, workBoardRequest = 0, relatedBoardLoading = null;
function invalidateRelatedBoard() { workBoardRequest++; relatedBoard = { at: 0, value: null }; relatedBoardLoading = null; }
async function workBoard(fresh) {
  const request = ++workBoardRequest;
  const [gh, lin] = await Promise.all([prs.status({ fresh }).catch(err => ({ installed: null, signedIn: false, error: err.message })), linear.status({ fresh }).catch(err => ({ connected: false, error: err.message }))]);
  let issues = [], issuesError = lin.error || null;
  if (lin.connected && lin.me) { try { issues = (await linear.myIssues({ fresh })).map(i => ({ ...i })); } catch (err) { issuesError = err.message; } }
  let list = [], prsAt = null, prsError = gh.error || null, prsPartial = false;
  if (gh.signedIn) {
    try {
      const b = await prs.board({ extra: issues.flatMap(i => i.prs || []), fresh });
      if (b.login?.toLowerCase() !== gh.login?.toLowerCase()) throw fail(409, 'The active GitHub account changed while refreshing. Check again.');
      list = b.prs.map(p => ({ ...p })); prsAt = b.at || null; prsPartial = !!b.partial;
      if (b.partial) prsError = b.partialReason || 'GitHub returned an incomplete PR list.';
    } catch (err) { prsError = err.message; }
  }
  const key = (repo, n) => `${String(repo).toLowerCase()}#${n}`;
  const byKey = new Map(list.map(p => [key(p.repo, p.number), p]));
  for (const i of issues) for (const l of i.prs || []) { const p = byKey.get(key(l.repo, l.number)); if (p && !p.issue) p.issue = i.identifier; }
  for (const p of list) if (!p.issue) { const m = /\[([A-Z][A-Z0-9]{1,9}-\d{1,7})\]/.exec(p.title) || /(?:^|\/)([a-z][a-z0-9]{1,9}-\d{1,7})(?:-|$)/.exec(p.head || ''); if (m) p.issue = m[1].toUpperCase(); }
  const folders = new Map(await Promise.all([...new Set(list.map(p => p.repo))].map(async repo => [repo, (await prs.clonesOf(repo).catch(() => [])).map(c => c.cwd)])));
  const indexed = list.length ? prSessions() : [];
  for (const p of list) { p.cwds = folders.get(p.repo) || []; Object.assign(p, prChatLinks(prRecords.list(p.repo, p.number), indexed)); }
  const started = workChats();
  let notes = false;
  for (const i of issues) {
    const w = started[i.identifier];
    if (!w) continue;
    let live = null; try { live = chats.get(w.key); } catch { /* ended */ }
    if (live && live.sessionId && !w.sessionId) { w.sessionId = live.sessionId; notes = true; }
    i.chat = { key: live && live.state !== 'ended' ? live.key : null, sessionId: w.sessionId || null, at: w.at };
    // Every chat on it, each with its session id once it has one, and whether it's still running.
    if (Array.isArray(w.runs)) for (const r of w.runs) { if (r.sessionId || !r.key) continue; let c = null; try { c = chats.get(r.key); } catch { /* ended */ } if (c && c.sessionId) { r.sessionId = c.sessionId; notes = true; } }
    i.runs = relatedLib.runsOf(w).map(r => { let c = null; try { c = r.key && chats.get(r.key); } catch { /* ended */ } return { ...r, key: c && c.state !== 'ended' ? c.key : null }; });
  }
  if (notes) { try { store.writeJsonAtomic(WORK_FILE, started); } catch { /* next time */ } }
  const result = { gh: { installed: gh.installed, signedIn: !!gh.signedIn, login: gh.login || null, error: gh.error || null }, linear: lin, issues, issuesError, prs: list, prsError, prsPartial, prsAt, at: Date.now() };
  if (request === workBoardRequest) relatedBoard = { at: result.at, value: result };
  return result;
}
// What a chat belongs to (lib/related.js), for its side panel: its issue, its PR, the other chats on that work,
// and what started it. A journal entry can name a PR that isn't on the board anymore.
async function relatedOf({ key = null, sessionId = null }) {
  let live = null; if (key) { try { live = chats.get(key); } catch { /* ended */ } }
  const sid = sessionId || (live && live.sessionId) || null;
  if (!key && !sid) throw fail(400, 'Which chat?');
  const scanned = sid ? prSessions().find(x => x.id === sid) : null;
  const chat = { key: key || null, sessionId: sid, cwd: (live && live.cwd) || (scanned && scanned.cwd) || null, branch: (scanned && scanned.branch) || null };
  let board = relatedBoard.value;
  if (!relatedBoard.value || Date.now() - relatedBoard.at > 60000) {
    if (!relatedBoardLoading) {
      const pending = workBoard(false).catch(() => null).finally(() => { if (relatedBoardLoading === pending) relatedBoardLoading = null; });
      relatedBoardLoading = pending;
    }
    await relatedBoardLoading;
    board = relatedBoard.value;
  }
  board ||= { issues: [], prs: [] };
  const records = prRecords.findByChat({ key: chat.key, sessionId: chat.sessionId });
  const rec = records[0];
  if (rec && !board.prs.some(p => p.repo.toLowerCase() === rec.repo.toLowerCase() && p.number === rec.n)) {
    const p = await prs.detail(rec.repo, rec.n).catch(() => null);
    if (p) board = { ...board, prs: [...board.prs, { ...p, cwds: p.clones }] };
  }
  const origins = [
    ...routines.list().flatMap(r => (r.history || []).filter(h => h.key || h.sessionId).map(h => ({ kind: 'routine', id: r.id, name: r.name, key: h.key || null, sessionId: h.sessionId || null }))),
    ...taskList.filter(t => t.key).map(t => ({ kind: 'task', id: t.id, name: t.title || String(t.prompt || '').slice(0, 60), key: t.key, sessionId: null })),
  ];
  return relatedLib.relatedFor({
    chat, board, work: workChats(), origins, records,
    journal: (repo, n) => { try { return prRecords.list(repo, n); } catch { return []; } },
    prChats: p => (p.head && p.headRepo?.toLowerCase() === p.repo.toLowerCase() ? prs.chatsOn(p.head, p.cwds || []) : []).slice(0, 12),
  });
}
// The setup check on Your work: is this PC's Latitude clone set up the way its Windows guide asks (lib/winrepo.js)?
let workSetup = { at: 0, value: null };
// The clone: the one asked for if it's one of them (the one the page showed), else the one used most lately.
async function latitudeClone(want = null) {
  const cs = await prs.clonesOf('latitudegames/latitude');
  const hit = want && cs.find(x => normCwd(x.cwd) === normCwd(want));
  return (hit || cs[0] || {}).cwd || null;
}
// (Windows only: the guide it follows is Latitude's Windows guide, and a Mac or Linux needs none of it.)
async function setupCheck(fresh) {
  if (!winrepo.IS_WIN) return { root: null, checks: [] };
  if (!fresh && workSetup.value && Date.now() - workSetup.at < 3 * 60000) return workSetup.value;
  const root = await latitudeClone();
  const value = root ? { root, windows: true, checks: await winrepo.check(root, { env: sys.agentEnv(), fresh: !!fresh }) } : { root: null, checks: [] };
  workSetup = { at: Date.now(), value };
  return value;
}
async function setupFix(body, remote) {
  if (!winrepo.IS_WIN) throw fail(409, 'This is for Windows.');
  const root = await latitudeClone(typeof body.root === 'string' ? body.root : null);
  if (!root) throw fail(409, 'No folder on this computer has Latitude’s repo.');
  const id = String(body.id || '');
  const seen = workSetup.value && normCwd(workSetup.value.root || '') === normCwd(root) ? workSetup.value.checks : null;
  workSetup.at = 0;
  if (id === 'longpaths' || id === 'gemini' || id === 'worktrees') { if (remote) throw fail(403, 'Do this one at the PC.'); return { done: await winrepo.fixHere(id, root, { folder: typeof body.folder === 'string' ? body.folder : null }) }; }
  if (id === 'onepass') {
    // Latitude's 1Password tokens, read from your own 1Password through its CLI and written to .env.local. At the
    // PC only (1Password asks you there), and the values never come back to the page.
    if (remote) throw fail(403, 'Do this one at the PC: 1Password asks you there.');
    const op = onepass.findOp({ env: sys.agentEnv() });
    if (!op) {
      // Not here yet: the 1Password app and its CLI, installed in a window you can watch (winget skips one that's
      // already there). Then you sign in to the app, turn on its CLI integration, and press the button again.
      if (!sys.IS_WIN) throw fail(409, 'Install the 1Password app and its CLI (brew install --cask 1password 1password-cli), turn on Settings → Developer → Integrate with 1Password CLI, then try again.');
      const r = await sys.runInTerminal(config(), os.homedir(), 'Install 1Password', [
        '@echo off', 'title Install 1Password and its CLI',
        'echo Installing the 1Password app and its command-line tool (op) with winget...', 'echo.',
        'winget install --exact --id AgileBits.1Password --accept-package-agreements --accept-source-agreements',
        'winget install --exact --id AgileBits.1Password.CLI --accept-package-agreements --accept-source-agreements',
        'echo.', 'echo Next: open 1Password and sign in to your Latitude account.',
        'echo Then Settings, Developer: turn on "Integrate with 1Password CLI".',
        'echo Then press Fill from 1Password again in Session Switcher.', 'echo.', 'pause', '',
      ].join('\r\n'));
      if (r && r.ok === false) throw fail(500, `Couldn’t open the installer window: ${r.error}`);
      return { done: 'Installing 1Password and its CLI in a new window. When it’s done: sign in to 1Password, turn on Settings → Developer → Integrate with 1Password CLI, then press Fill from 1Password again.', installing: true };
    }
    let got;
    try { got = await onepass.fromOp(op, { env: sys.agentEnv() }); } catch (err) {
      throw fail(409, `1Password didn’t answer: ${err.message}. Is the 1Password app open and unlocked, with Integrate with 1Password CLI on?`);
    }
    if (!got.found.length) throw fail(404, `No items named ${onepass.TOKENS.map(t => t.key).join(', ')} in the vaults you can see (${got.vaults.join(', ') || 'none'}). Ask for access to Dev_Secrets and Agents.`);
    const saved = await onepass.save(root, got.values);
    log(`This PC: wrote ${saved.keys.join(', ')} from 1Password to .env.local${saved.worktrees ? ` (and ${saved.worktrees} worktree copies)` : ''}`);
    const row = await onepass.check(root, { env: sys.agentEnv(), fresh: true });
    const missing = got.notFound.length ? ` Not found: ${got.notFound.map(n => `${n.key} (in ${n.vaultName})`).join(', ')}.` : '';
    return { done: `${row.state === 'ok' ? '1Password accepts them.' : row.detail}${missing}`, ok: row.state === 'ok' };
  }
  if (id === 'env') {
    // .env.local, in Notepad (a copy of the example first, as the repo's guide says, if there's none yet).
    if (remote) throw fail(403, 'Open it at the PC.');
    const file = path.join(root, '.env.local'), example = path.join(root, '.env.local.example');
    if (!fs.existsSync(file) && fs.existsSync(example)) fs.copyFileSync(example, file);
    if (!fs.existsSync(file)) throw fail(404, 'There’s no .env.local or .env.local.example here.');
    const r = sys.IS_WIN ? await sys.spawnDetached('notepad.exe', [file]) : await sys.spawnDetached('open', ['-e', file]);
    if (r && r.ok === false) throw fail(500, `Couldn’t open it: ${r.error}`);
    return { done: 'Opened .env.local. Paste the values from Latitude’s 1Password, then save.' };
  }
  const item = (seen || await winrepo.check(root, { env: sys.agentEnv() })).find(x => x.id === id) || {};
  const chat = await startPrChat({ provider: agentOf(body.provider), account: body.account, model: body.model, effort: body.effort, cwd: root, text: winrepo.fixPrompt(id, item), title: `Setup on this PC: ${item.label || id}`.slice(0, 120) });
  return { key: chat.key };
}

// "Start": a chat in the Latitude clone, told the issue and how to work on it.
async function startWork(body) {
  const issue = await linear.issue(String(body.identifier || ''));
  const clones = await prs.clonesOf('latitudegames/latitude');
  const cwd = (body.cwd && clones.find(c => normCwd(c.cwd) === normCwd(body.cwd)) || clones[0] || {}).cwd;
  if (!cwd) throw fail(409, 'No folder on this computer has Latitude’s repo (latitudegames/latitude). Clone it, open it once in a chat here, then try again.');
  const gh = await prs.status().catch(() => ({}));
  const provider = agentOf(body.provider);
  const text = linearLib.startPrompt(issue, { branch: linearLib.branchFor(issue, gh.login), mode: body.mode === 'plan' ? 'plan' : 'start' });
  const chat = await startPrChat({ provider, account: body.account, model: body.model, effort: body.effort, cwd, text, permissionMode: body.mode === 'plan' ? 'plan' : null, title: `${issue.identifier}: ${issue.title}`.slice(0, 120) });
  noteWorkChat(issue.identifier, chat, body.mode === 'plan' ? 'plan' : 'start');
  log(`Work board: ${provider} started on ${issue.identifier} in ${cwd}.`);
  return { key: chat.key, cwd };
}

// A chat for a pull request, opened the way routines open theirs (so it's a chat like any other), with its
// first message sent: Claude as the account asked for (else the main one), or Codex.
// Which assistant a request asks for: Claude unless it says Codex or Gemini.
const agentOf = v => (['codex', 'gemini', 'cursor'].includes(v) ? v : 'claude');
async function startPrChat(opts) {
  const chat = await openPrChat(opts);
  await pairs.send(chat, opts.text);
  return chat;
}
async function openPrChat({ provider, account, cwd, sessionId = null, title, permissionMode = null, model = null, effort = null }) {
  const c = config();
  // The model and effort chosen on Your work (empty: the assistant's own default). Only names that look like a
  // model or an effort get through; the chat itself checks them against what the assistant offers.
  const pick = (v, re) => (typeof v === 'string' && re.test(v.trim()) ? v.trim() : null);
  model = pick(model, provider === 'cursor' ? cursorLib.modelId : /^[\w.:/[\]-]{1,80}$/);
  effort = pick(effort, /^(minimal|low|medium|high|xhigh|max|ultra)$/);
  const id = provider === 'cursor' ? (isCursorAccount(account) ? account : 'cursor') : provider === 'gemini' ? 'gemini' : provider === 'codex'
    ? (isCodexAccount(account) ? account : (c.codexActive && isCodexAccount(c.codexActive) ? c.codexActive : 'codex'))
    : (account && c.accounts.some(a => a.id === account) ? account : (c.accounts.find(a => a.isDefault) || c.accounts[0]).id);
  // (Codex calls looking without changing anything read-only; Claude and Gemini call it plan.)
  return routineChat({ account: id, cwd, sessionId, permissionMode: provider === 'codex' && permissionMode === 'plan' ? 'read-only' : permissionMode, model, effort, title, work: true });
}
// A chat about a pull request with no task given: opened in its repo with your defaults, its details ready in the
// message box for you to say what you want.
async function prOpenChat(body) {
  const pr = await prDetail(body.repo, body.n, { fresh: true });
  const cwd = (body.cwd && pr.clones.find(x => normCwd(x) === normCwd(body.cwd))) || pr.clones[0];
  if (!cwd) throw fail(409, `No folder on this computer has ${pr.repo}. Clone it, open it once in a chat here, then try again.`);
  const provider = agentOf(body.provider);
  const chat = await openPrChat({ provider, account: body.account, model: body.model, effort: body.effort, cwd, title: `#${pr.number}: ${pr.title}`.slice(0, 120) });
  const c = pr.checks || {};
  const state = [pr.isDraft ? 'a draft' : null, pr.open ? `${pr.open} open review thread${pr.open === 1 ? '' : 's'}` : null, c.failed && c.failed.length ? `${c.failed.length} failing check${c.failed.length === 1 ? '' : 's'}` : null].filter(Boolean).join(', ');
  const text = `About pull request #${pr.number} in ${pr.repo}: “${pr.title}”${pr.author ? ` by ${pr.author}` : ''} (${pr.url}; branch ${pr.head} → ${pr.base}${state ? `; ${state}` : ''}).\n\n`;
  log(`PRs: a new ${provider} chat about ${pr.repo}#${pr.number}.`);
  return { key: chat.key, text, recordWarning: notePrRun(pr, 'discussion', chat) };
}

// ---------- playtests (lib/playtest.js) ----------
// An agent plays a Voyage world in the browser with a goal and specs, and writes its report into the project's
// playtests/ folder. Its links, presets and recent runs are kept per project in playtests.json.
const playtests = playtestLib.createPlaytests({ dataDir: DATA_DIR, log });
// Which browser chats get (Setup): the one built into the app, Claude in Chrome, both, or none.
// (lib/browser.js decides: outside the desktop app there's no built-in browser, and an old "no Chrome" still holds.)
const browserPref = () => browserLib.browserPref(config().prefs || {}, !!SHELL);
function playtestProject(cwd) {
  const p = projectAt(cwd);
  if (!p) throw fail(404, 'That folder isn’t in the list.');
  if (!p.exists) throw fail(409, 'That project’s folder no longer exists.');
  return p;
}
async function playtestView(cwd, fresh = false) {
  const p = playtestProject(cwd);
  return { ...(await playtests.view(p.cwd, { fresh })), browser: browserPref() };
}
// The first message for a spec, and where its report goes.
function playtestBrief(p, spec, provider, at = new Date()) {
  const browser = browserPref();
  if (browser === 'off') throw fail(409, 'Chats don’t get a browser now (Setup → Browser is set to Off). Turn it on, then start the playtest.');
  // Who can use which browser: Gemini has the built-in one as a live session (lib/gemini-acp.js), not in headless runs;
  // the Chrome extension is Claude's own.
  if (provider === 'gemini' && gemini.transport() !== 'acp') throw fail(409, 'Gemini has the browser only as a live session: set Setup → Gemini → How Gemini runs to the live session, then start the playtest.');
  if (provider === 'gemini' && browser === 'chrome') throw fail(409, 'Choose the built-in browser in Setup to playtest with Gemini (your Chrome’s extension is Claude’s).');
  if (provider === 'cursor' && browser === 'chrome') throw fail(409, 'Choose the built-in browser in Setup to playtest with Cursor.');
  if (provider === 'codex' && browser === 'chrome') throw fail(409, 'Codex can’t use your Chrome (the extension is Claude’s). Choose Claude, or set Setup → The browser chats use to the built-in one.');
  const reportPath = playtestLib.reportPathFor(p.cwd, spec, at, playtests.reportPaths(p.cwd));
  // Patch notes only from inside the project, links followed.
  const patchNotes = (spec.patchNotes || []).map(f => path.join(p.cwd, f)).filter(f => fs.existsSync(f) && playtestLib.inside(p.cwd, f));
  return { reportPath, brief: playtestLib.composeBrief(spec, { cwd: p.cwd, reportPath, provider, browser, at, patchNotes }) };
}
// Starts one: in a new chat (who and on what as asked, the way Your work starts its chats), or as the next message
// in a chat that's open (where: 'this', key).
async function startPlaytest(body) {
  const spec = playtestLib.cleanSpec(body.spec);
  const title = playtestLib.titleFor(spec);
  const where = body.where === 'this' ? 'this' : 'new';
  let chat, p, made;
  if (where === 'this') {
    chat = chats.get(body.key);
    if (chat.aide) throw fail(400, 'Companion’s chats can’t playtest. Start it in a new chat.');
    if (chat.state === 'ended') throw fail(409, 'That chat has stopped. Start it again, or playtest in a new chat.');
    p = playtestProject(chat.cwd);
    made = playtestBrief(p, spec, chat.provider || 'claude');
    await pairs.send(chat, made.brief);
  } else {
    p = playtestProject(body.cwd);
    const provider = agentOf(body.provider);
    made = playtestBrief(p, spec, provider);
    chat = await startPrChat({ provider, account: body.account, model: body.model, effort: body.effort, cwd: p.cwd, text: made.brief, title });
  }
  playtests.saveLink(p.cwd, { url: spec.url, used: true });
  // (Who played, so "Run again" starts the same way.)
  const who = where === 'new' ? { provider: chat.provider || 'claude', account: (chat.account && chat.account.id) || body.account || null, model: body.model || null, effort: body.effort || null } : null;
  const run = playtests.noteRun(p.cwd, { spec, title, where, provider: chat.provider || 'claude', who, key: chat.key, sessionId: chat.sessionId || null, reportPath: made.reportPath });
  if (where === 'new') namePlaytest(chat, title, p.cwd, run.at);
  log(`Playtest: ${chat.provider || 'claude'} playtests ${spec.url} in ${where === 'new' ? 'a new chat' : 'an open chat'} (${p.cwd}); report at ${made.reportPath}.`);
  return { key: chat.key, sessionId: chat.sessionId || null, provider: chat.provider || 'claude', title, reportPath: made.reportPath, cwd: p.cwd, where };
}
// A new playtest chat is named for it once it has an id (as routines name theirs), and its run remembers that id.
async function namePlaytest(chat, title, cwd, at) {
  for (const t0 = Date.now(); !chat.sessionId && chat.state !== 'ended' && Date.now() - t0 < 120000;) await new Promise(r => setTimeout(r, 500));
  if (!chat.sessionId) return;
  try { playtests.updateRun(cwd, at, { sessionId: chat.sessionId }); } catch (err) { log(`Playtest: ${err.message}`); }
  chat.title = title;
  try {
    if (chat.provider === 'codex') { await (codexById(chat.account.id) || codex).rename(chat.sessionId, title); codexSessions(0); } else await renameChat(chat.sessionId, title);
  } catch (err) { log(`Playtest: couldn’t name the chat: ${err.message}`); }
}
// A Slack post about a pull request, to ask for a review or let people know (lib/slackpost.js): from the PR, the chat
// that did the work (sessionId, when there is one) and a note of what you want said. Yours to edit and copy.
async function prSlackPost(body) {
  const kind = body.kind === 'fyi' ? 'fyi' : 'review';
  const pr = await prDetail(body.repo, body.n, { fresh: true });
  const account = namingAccount(null);
  if (!account) throw fail(409, 'Sign in to a Claude account first: it writes the post.');
  // The chat that did the work: the one asked about, or else the one on the PR's branch here.
  let chat = '';
  const sid = String(body.sessionId || (pr.chat && pr.chat.sessionId) || '');
  if (sid) { try { chat = (await chatLatest(sid)).keep.join('\n\n'); } catch { /* the PR alone, then */ } }
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 600) : '';
  // Whose it is, when the caller doesn't know (a chat's side panel): yours unless GitHub says someone else opened it.
  let mine = typeof body.mine === 'boolean' ? body.mine : pr.mine ? true : null;
  if (mine === null) { const me = (await prs.status({ fresh: false }).catch(() => null) || {}).login; mine = !me || !pr.author || me.toLowerCase() === pr.author.toLowerCase(); }
  const text = await slackPost.draft({ account, kind, pr, chat, note, mine });
  if (!text) throw fail(502, 'Claude didn’t write a post this time. Try again in a moment.');
  log(`PRs: drafted a Slack post (${kind}) for ${pr.repo}#${pr.number}${chat ? ', with its chat' : ''}.`);
  return { text, url: pr.url, withChat: !!chat };
}
async function prAction(body) {
  const action = String(body.action || '');
  if (action === 'cross-review') {
    const skill = require('./lib/pr-review-skill');
    const target = skill.parseUrl(body.url);
    const text = skill.prompt(target.url, { instructions: body.instructions, model: body.model, effort: body.effort });
    requireCodexSignedIn();
    const pr = await prDetail(target.repo, target.n, { fresh: true });
    const cwd = (body.cwd && pr.clones.find(x => normCwd(x) === normCwd(body.cwd))) || pr.clones[0];
    if (!cwd) throw fail(409, `No folder on this computer has ${pr.repo}. Open its local folder in a chat first.`);
    const chat = await startPrChat({ provider: 'codex', account: body.account, model: body.codexModel, effort: body.codexEffort, cwd, text, title: `Cross-model review #${pr.number}: ${pr.title}`.slice(0, 120) });
    return { key: chat.key, cwd, resumed: false, recordWarning: notePrRun(pr, action, chat) };
  }
  if (!['review', 'fix-comments', 'fix-checks', 'update', 'validate', 'handoff'].includes(action)) throw fail(400, 'Choose a review, fix, validation, handoff, or branch update.');
  const pr = await prDetail(body.repo, body.n, { fresh: true });
  const same = (a, b) => normCwd(a) === normCwd(b);
  const cwd = (body.cwd && pr.clones.find(x => same(x, body.cwd))) || pr.clones[0];
  if (!cwd) throw fail(409, `No folder on this computer has ${pr.repo}. Clone it, open it once in a chat here, then try again.`);
  const provider = agentOf(body.provider);
  if (['review', 'validate', 'handoff'].includes(action)) {
    const refs = await prs.fetchPr(cwd, pr);
    const text = action === 'review' ? prsLib.reviewPrompt(pr, refs) : prsLib.workflowPrompt({ ...pr, record: pr.record.filter(e => e.kind !== 'discussion') }, action, refs);
    const label = { review: 'Review', validate: 'Validate', handoff: 'Handoff' }[action];
    const chat = await startPrChat({ provider, account: body.account, model: body.model, effort: body.effort, cwd, text, permissionMode: action === 'validate' ? null : 'plan', title: `${label} #${pr.number}: ${pr.title}`.slice(0, 120) });
    log(`PRs: ${provider} started ${action} for ${pr.repo}#${pr.number} in ${cwd}.`);
    return { key: chat.key, cwd, resumed: false, recordWarning: notePrRun(pr, action, chat) };
  }
  if (pr.state !== 'OPEN') throw fail(409, 'GitHub shows this pull request is no longer open. Refresh it before continuing.');
  if (!pr.headRepo || pr.headRepo.toLowerCase() !== pr.repo.toLowerCase()) throw fail(409, 'This PR’s source branch isn’t in the base repository. Open a chat to work in its source repository.');
  const text = action === 'fix-comments' ? prsLib.fixCommentsPrompt(pr) : action === 'update' ? prsLib.updatePrompt(pr) : prsLib.fixChecksPrompt(pr);
  const linked = pr.resumeChat;
  const reuse = provider === 'claude' && linked && body.fresh !== true && same(linked.cwd, cwd) && !running[linked.sessionId.toLowerCase()];
  const chat = await startPrChat({ provider, account: body.account, model: body.model, effort: body.effort, cwd, sessionId: reuse ? linked.sessionId : null, text, title: reuse ? linked.title : `${{ 'fix-comments': 'Comments', update: 'Up to date', 'fix-checks': 'Checks' }[action]} on #${pr.number}: ${pr.title}`.slice(0, 120) });
  log(`PRs: ${provider} ${{ 'fix-comments': 'fixing the review comments', update: 'bringing up to date', 'fix-checks': 'fixing the checks' }[action]} on ${pr.repo}#${pr.number}${reuse ? ' in its earlier PR chat' : ''}.`);
  return { key: chat.key, cwd: chat.cwd, resumed: !!reuse, recordWarning: notePrRun(pr, action, chat) };
}

// One of your accounts, Claude's or Codex's, for a sign-in.
function mcpAccount(provider, id) {
  if (provider === 'codex') {
    if (!config().codex.enabled) throw fail(409, 'Codex is off. Turn it on in Setup first.');
    const x = codexById(id || 'codex');
    if (!x) throw fail(404, 'That Codex account isn’t in the list any more.');
    return x.ACCOUNT;
  }
  return acc.findAccount(config(), id || (config().accounts.find(a => a.isDefault) || {}).id);
}
// A running chat that has MCP servers (Claude's or Codex's).
function mcpChat(key) {
  const chat = chats.get(key);
  if (!['claude', 'codex'].includes(chat.provider || 'claude')) throw fail(400, 'Only Claude and Codex chats have MCP servers here.');
  return chat;
}
// Everything Connections shows about MCP: each account's servers, and the sign-ins going on.
async function connectionsMcp(cwd, fresh) {
  const p = cwd ? projectAt(cwd) : null;
  if (cwd && !p) throw fail(404, 'That folder isn’t in the list.');
  return { accounts: await mcpAuth.allAccounts(p && p.exists ? p.cwd : null, { fresh }), flows: mcpAuth.flows(), codexOn: config().codex.enabled };
}

// `agy mcp add`, for the tools it should have too.
function agyMcp(args) {
  return new Promise(resolve => {
    let child, stdout = '', stderr = '';
    try { child = gemini.spawnAgy(args, os.homedir()); } catch (err) { return resolve({ code: -1, stdout, stderr: err.message }); }
    const timer = setTimeout(() => { try { sys.killTree(child); } catch { /* gone */ } }, 30000);
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', err => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: err.message }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
// Copies one server to another of them: to Codex through its own settings (config/value/write), to Claude Code with
// `claude mcp add-json`, run directly (no shell), to Gemini with `agy mcp add`; for all your projects.
async function copyTool(name, to, cwd) {
  if (!rulesLib.NAME.test(String(name || ''))) throw fail(400, 'That tool’s name has characters these settings can’t take.');
  const t = await toolsFor(cwd);
  const p = cwd ? projectAt(cwd) : null;
  const claudeJson = acc.mainStateFile(config());
  const fromClaude = () => rulesLib.claudeServers(claudeJson || '', p ? p.cwd : null).find(x => x.name === name);
  const fromGemini = () => geminiTools().find(x => x.name === name);
  const fromCursor = () => cursorTools(p?.cwd).find(x => x.name === name);
  if (to === 'cursor') {
    if (!config().cursor.enabled) throw fail(409, 'Turn on Cursor in Setup.');
    if (fromCursor()) throw fail(409, 'Cursor already has this tool.');
    const src = fromClaude() || fromGemini() || rulesLib.codexServers((await codexMcpList(p?.cwd)).list).find(x => x.name === name);
    if (!src) throw fail(404, 'Tool not found.');
    rulesLib.addCursorServer(os.homedir(), name, src.spec);
  } else if (to === 'gemini') {
    if (!config().gemini.enabled) throw fail(409, 'Gemini is off. Turn it on in Setup first.');
    let src = fromClaude() || fromCursor();
    if (!src) { const cx = await codexMcpList(p && p.exists ? p.cwd : null); src = rulesLib.codexServers(cx.list).find(x => x.name === name); }
    if (!src) throw fail(404, `Nothing has a tool called ${name}.`);
    const v = rulesLib.forGemini(src.spec, name);
    if (v.why) throw fail(400, v.why);
    const r = await agyMcp(v.args);
    if (r.code !== 0) throw fail(500, `Gemini could not add ${name} (exit ${r.code}). Check the MCP configuration in Gemini.`);
  } else if (to === 'codex') {
    const src = fromClaude() || fromGemini() || fromCursor();
    if (!src) throw fail(404, `Claude Code has no tool called ${name}.`);
    const v = rulesLib.forCodex(src.spec);
    if (v.why) throw fail(400, v.why);
    requireCodexSignedIn();
    const s = codexActive().server();
    await s.request('config/value/write', { keyPath: `mcp_servers.${name}`, value: v.value, mergeStrategy: 'upsert' }, 30000);
    await s.request('config/mcpServer/reload', {}, 30000).catch(() => {});
  } else if (to === 'claude') {
    const cx = await codexMcpList(p && p.exists ? p.cwd : null);
    const src = rulesLib.codexServers(cx.list).find(x => x.name === name) || fromGemini() || fromCursor();
    if (!src) throw fail(404, cx.error || `Codex has no tool called ${name}.`);
    const v = rulesLib.forClaude(src.spec);
    if (v.why) throw fail(400, v.why);
    const c = config();
    const found = path.isAbsolute(c.claudeCommand) ? [c.claudeCommand] : await sys.whereIs(c.claudeCommand || 'claude');
    const exe = found.find(rulesLib.runnable);
    const json = JSON.stringify(v.value);
    if (!exe) throw fail(409, `Set up ${name} in Claude Code, or select the Claude executable in Switcher Setup to copy it here.`);
    const env = { ...process.env };
    delete env.CLAUDE_CONFIG_DIR;
    if (c.prefs.cleanEnv) for (const k of sys.OVERRIDE_VARS) delete env[k];
    const r = await rulesLib.runDirect(exe, ['mcp', 'add-json', name, json, '-s', 'user'], { env, cwd: os.homedir() });
    if (r.code !== 0) throw fail(500, `Claude Code could not add ${name} (exit ${r.code}). Check the MCP configuration in Claude Code.`);
  } else throw fail(400, 'Choose Claude, Codex, Gemini or Cursor as the destination.');
  log(`Tools: copied ${name} to ${{ codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor' }[to] || 'Claude Code'}.`);
  return { ...(await toolsFor(cwd)), copied: name, was: t.servers.find(x => x.name === name) || null };
}

// Codex reviews a chat's work; progress and the result arrive in that chat as 'review' events.
// `done` settles with the outcome ({ state: 'done', findings } or { state: 'failed' }).
async function runReview(chat, files, base, { quiet = false } = {}) {
  requireCodexSignedIn();
  const t = await reviewTarget(chat.cwd, files, base);
  const id = crypto.randomBytes(6).toString('hex');
  const ev = extra => { if (!quiet) chat.emit({ kind: 'review', id, by: 'codex', what: t.what, base: t.base, ...extra }); };
  ev({ state: 'running', progress: 'Starting…' });
  let last = 0;
  const done = codexActive().review({
    cwd: chat.cwd, target: t.target,
    onProgress: p => { const now = Date.now(); if (now - last > 700) { last = now; ev({ state: 'running', progress: p }); } },
  }).then(r => { ev({ state: 'done', overall: r.overall, findings: r.findings }); log(`Review of ${t.what} in ${chat.cwd}: ${r.findings.length} finding${r.findings.length === 1 ? '' : 's'}.`); return { state: 'done', findings: r.findings }; })
    .catch(err => { ev({ state: 'failed', error: err.message }); log(`Review failed: ${err.message}`); return { state: 'failed', findings: [] }; });
  return { id, what: t.what, base: t.base, done };
}
// Claude reviews (usually Codex's work): asked in its own chat, it answers with its findings as JSON
// (lib/review.js), which arrive as the same kind of review card. quiet: no card of its own (a dual review).
async function runClaudeReview(chat, files, base, { quiet = false, ask = '', account = null } = {}) {
  const lead = pairs.leadOf(chat);
  // From a Codex (or other) chat: its Claude partner, on the account asked for (the one new chats open as).
  const claude = (lead.provider || 'claude') === 'claude' ? lead : await pairs.ensure(lead, { accountId: account, kind: 'claude' });
  const t = await reviewTarget(lead.cwd, files, base);
  const id = crypto.randomBytes(6).toString('hex');
  const ev = extra => { if (!quiet) lead.emit({ kind: 'review', id, by: 'claude', what: t.what, base: t.base, ...extra }); };
  ev({ state: 'running', progress: 'Claude is reading the changes…' });
  const sentAt = new Date().toISOString();
  const done = (async () => {
    await pairs.send(claude, reviewAsk(t, ask));
    const end = await claude.turnDone();
    if (end.kind === 'ended' || end.ok === false) throw new Error('Claude stopped before finishing the review.');
    const text = claude.buffer.filter(e => e.kind === 'assistant' && e.at >= sentAt).flatMap(e => (e.blocks || []).filter(b => b.type === 'text').map(b => b.text)).join('\n\n');
    const r = parseFindings(text);
    ev({ state: 'done', overall: r.overall, findings: r.findings });
    log(`Claude's review of ${t.what} in ${lead.cwd}: ${r.findings.length} finding${r.findings.length === 1 ? '' : 's'}.`);
    return { state: 'done', overall: r.overall, findings: r.findings };
  })().catch(err => { ev({ state: 'failed', error: err.message }); return { state: 'failed', findings: [] }; });
  return { id, what: t.what, base: t.base, done };
}
// Both review the same changes at once; one card shows every finding, marking those they both made.
async function runBothReview(chat, files, base, account = null) {
  const lead = pairs.leadOf(chat);
  const t = await reviewTarget(lead.cwd, files, base);
  const id = crypto.randomBytes(6).toString('hex');
  const ev = extra => lead.emit({ kind: 'review', id, by: 'both', what: t.what, base: t.base, ...extra });
  ev({ state: 'running', progress: 'Codex and Claude are both reviewing…' });
  const [cx, cl] = await Promise.all([runReview(lead, files, base, { quiet: true }), runClaudeReview(lead, files, base, { quiet: true, account })]);
  Promise.all([cx.done, cl.done]).then(([a, b]) => {
    if (a.state === 'failed' && b.state === 'failed') return ev({ state: 'failed', error: 'Neither review finished.' });
    const findings = mergeFindings(a.findings || [], b.findings || []);
    const agree = findings.filter(f => f.by === 'both').length;
    ev({ state: 'done', findings, overall: `${a.state === 'failed' ? 'Codex’s review didn’t finish. ' : ''}${b.state === 'failed' ? 'Claude’s review didn’t finish. ' : ''}${findings.length ? `${agree ? `Both found ${agree === 1 ? 'one problem' : `${agree} problems`}; those come first.` : 'They found different things.'}` : 'Neither found a problem.'}` });
  });
  return { id, what: t.what, base: t.base, done: null };
}
async function startReview(chat, files, base, by = 'codex', account = null) {
  const r = by === 'both' ? await runBothReview(chat, files, base, account) : by === 'claude' ? await runClaudeReview(chat, files, base, { account }) : await runReview(chat, files, base);
  return { id: r.id, what: r.what, base: r.base };
}

// "Carry on when it's back": a minute after the account's limit resets, the chat is told to pick up
// where it left off (if it's still open and idle; otherwise it just says the usage is back). Kept here,
// not in a window, while the app runs.
const spentBook = new Map();   // session -> its token tally, kept after the chat closes (see /api/usage/chats)
const resumeTimers = new Map();   // chat key -> timeout
function resumeAt(chat, at, cancel = false) {
  clearTimeout(resumeTimers.get(chat.key)); resumeTimers.delete(chat.key);
  chat.holdUntil = 0;
  if (cancel) { chat.emit({ kind: 'resumeat', at: null }); return { ok: true }; }
  const ms = Date.parse(at) - Date.now() + 60000;
  if (!Number.isFinite(ms) || ms > 20 * 24 * 3600e3) throw fail(400, 'That reset time isn’t known.');
  chat.holdUntil = Date.now() + Math.max(5000, ms) + 60000;   // it isn't stopped for being idle meanwhile (lib/chat.js idleStop)
  resumeTimers.set(chat.key, setTimeout(() => {
    resumeTimers.delete(chat.key);
    chat.holdUntil = 0;
    chat.emit({ kind: 'resumeat', at: null });
    if (chat.state === 'ended') return;
    if (chat.state !== 'ready') return chat.emit(chatLib.notice('info', 'Your usage is back.'));
    pairs.send(chat, 'Your usage is back. Please carry on where you left off.').catch(err => chat.emit(chatLib.notice('warning', `Couldn’t carry on: ${err.message}`)));
  }, Math.max(5000, ms)));
  chat.emit({ kind: 'resumeat', at });
  return { ok: true, at };
}

// "Fix and recheck until clean" (lib/reviewloop.js), run here so it carries on whatever the window does.
const reviewLoop = createReviewLoop({ send: (chat, text) => pairs.send(chat, text), review: runReview, fixText });

// "Keep it working until…" (lib/keepworking.js): here too, so it carries on whatever the window does.
const chatsearch = require('./lib/chatsearch');
// Every chat means every chat: Codex's, Gemini's and OpenClaw's too, partners included. A partner's words are found under
// the chat it belongs to. (Their words are read in the background from the first search on.)
const searchCache = chatsearch.createSearchCache();
async function searchEveryChat(q, signal, options) {
  const cached = searchCache.get(q, options?.searchId);
  if (cached) {
    const hits = chatsearch.underLeads(cached.hits, chatPrefs.partners());
    return { ...chatsearch.searchPage(hits, sessionsWithCodex().projects, options, cached.activity), progress: cached.progress, searchId: options.searchId };
  }
  // Group partners and remove unlisted conversations before limiting either assistant's hits.
  const ready = sessions.progress.ready;
  const found = await sessions.searchAsync(q, Infinity, { signal });
  const raw = mergeSessions();
  agentIndex.request(raw.projects.flatMap(p => p.sessions));
  const agentsReady = agentIndex.progress.ready;
  const others = await chatsearch.searchOthersAsync(raw.projects, q, id => agentIndex.textOf(id), { signal });
  const hits = found.hits.concat(others);
  const activity = new Map();
  const page = chatsearch.searchPage(chatsearch.underLeads(hits, chatPrefs.partners()), listedSessions(raw).projects, options, activity);
  const progress = chatsearch.bothProgress(found.progress, agentIndex.progress);
  // If indexing finished during the scan, some early matches may have been
  // missed. Ask the page for the same final pass as any other partial result.
  if (!ready || !agentsReady) progress.ready = false;
  const searchId = options && searchCache.remember(q, { hits, progress, activity });
  return { ...page, progress, searchId };
}
const agentIndex = require('./lib/agent-index').createAgentIndex({
  dataDir: DATA_DIR, log,
  getRoots: () => ({
    codex: [...new Set([(config().codex && config().codex.home) || codexHomes.MAIN_HOME(), ...codexAll().map(x => x.ACCOUNT.home).filter(Boolean)])],
    gemini: [path.join(os.homedir(), '.gemini', 'antigravity-cli')],
  }),
});
const { ownId: keepOwnId } = require('./lib/keepworking');
const keepWorking = require('./lib/keepworking').createKeepWorking({
  dataDir: DATA_DIR, log,
  // The chat on that conversation: not a copy that still has its original's id; and one whose id changed as it started.
  live: id => { const want = String(id).toLowerCase(); let was = null; for (const c of chats.chats.values()) { if (c.state === 'ended') continue; const own = keepOwnId(c); if (own && own.toLowerCase() === want) return c; if (!c.fork && c.startedAs && String(c.startedAs).toLowerCase() === want) was = c; } return was; },
  crewOf: lead => pairs.crewOf(lead),
  open: async id => (await chatForCommander(config(), id)).chat,
  sendOne: async (lead, kind, text, { signal } = {}) => { const chat = kind === (lead.provider || 'claude') ? lead : await pairs.ensure(lead, { kind }); await pairs.send(chat, text, [], { signal }); return chat; },
  sendAll: async (lead, kinds, text, { signal, how, onReached } = {}) => {
    if (how !== 'turns') return pairs.sendTogether(lead, text, [], { kinds, signal });
    const round = await pairs.sendGroup(lead, text, [], { kinds, signal });
    if (onReached && round.delivered.length) onReached();
    await round.handedOver;   // the whole round: who actually got it is known once that's settled
    return round.delivered;
  },
  // Nobody's there to press "Continue as": out of usage, the same conversation goes to the next plan in
  // Lite's use-next order (the one that resets soonest), else the account with the most room.
  moveAccount: async lead => {
    const c = config();
    if (c.prefs.autoSwitch === false || (lead.provider || 'claude') !== 'claude') return null;
    const nextId = liteRoutes.useNextIds('claude').find(id => id !== lead.account.id && c.accounts.some(a => a.id === id));
    let account = nextId ? c.accounts.find(a => a.id === nextId) : null;
    if (!account) {
      const ctx = queueContext();
      ({ account } = tasksLib.readyAccount({ state: 'queued', provider: 'claude', accountId: 'auto', when: 'now' }, { ...ctx, accounts: ctx.accounts.filter(a => a.id !== lead.account.id) }));
    }
    if (!account) return null;
    const { sessionId } = lead;
    for (const p of pairs.crewOf(lead)) { try { await p.stop(); } catch { /* already gone */ } }
    await lead.stop();
    await openChat(c, { account: account.id, sessionId, mode: 'resume', provider: 'claude' });
    return account.name;
  },
  onChange: () => scheduleActivity(),
  onEnded: (chat, words) => { keepEndedNews.push({ key: chat.key, words }); schedulePush(); },
});
const keepEndedNews = [];   // for the phone: replies didn't reach it while this was on, so the end of it does
setInterval(() => { if (!shuttingDown) keepWorking.tick().catch(() => {}); }, 15000).unref();

// Right after the app starts, Codex's sign-in hasn't been checked yet; check it before saying it isn't.
async function codexChecked(inst = codexActive()) {
  if (!inst.publicState().checked) await inst.refreshAccount().catch(() => null);
  return inst;
}
function requireCodexSignedIn(inst = codexActive()) {
  const st = inst.publicState();
  if (!st.enabled) throw fail(409, 'Codex is turned off in Setup.');
  if (st.installed === false) throw fail(409, 'Codex isn’t installed on this PC yet. Open Setup to install it.', 'codex-missing');
  if (!st.signedIn) throw fail(409, st.kind === 'ollama' ? (st.error || 'Start the Ollama app first.') : `Sign in to ${st.name} first: on the hub, under Accounts and usage, click “Sign in with ChatGPT” on its card.`, 'codex-signin');
}
let usageBroadcastTimer = null;
function scheduleUsageBroadcast() {
  if (usageBroadcastTimer) return;
  usageBroadcastTimer = setTimeout(() => { usageBroadcastTimer = null; broadcast('usage', usage.snapshot()); }, 250);
}
const usageTimers = new Map();
function scheduleUsage(accountId, delayMs = 0) {
  clearTimeout(usageTimers.get(accountId));
  usageTimers.set(accountId, setTimeout(() => {
    usageTimers.delete(accountId);
    const a = config().accounts.find(x => x.id === accountId);
    if (a && acc.signInInfo(a).signedIn) usage.refresh(cfg, a, { maxAgeMs: 20000 });
  }, delayMs));
}
function refreshAllUsage(maxAgeMs) {
  for (const a of config().accounts) if (acc.signInInfo(a).signedIn) usage.refresh(cfg, a, { maxAgeMs });
}

let running = {};
async function pollRunning() {
  if (!clients.size) return;
  try {
    const now = await sys.runningSessions();
    if (JSON.stringify(now) !== JSON.stringify(running)) { running = now; broadcast('running', running); scheduleActivity(); }
  } catch { /* try again next tick */ }
}

// Everything that's running right now: chats in the app's window, chats in terminals, and chats
// another program (like the desktop app) wrote to in the last two minutes.
// What a transcript's last part says, cached until the file changes (it's asked for often).
const tailCache = new Map();
function tailOf(file) {
  const st = fs.statSync(file);
  const k = `${st.size}:${st.mtimeMs}`, hit = tailCache.get(file);
  if (hit && hit.k === k) return hit.t;
  const t = chatLib.tailActivity(file, st);
  tailCache.set(file, { k, t });
  if (tailCache.size > 300) tailCache.delete(tailCache.keys().next().value);
  return t;
}
function activityList() {
  const now = Date.now();
  // A transcript can be touched after its chat ends. Companion history stays on its own page,
  // even on a fresh start when no live chat is around to identify it.
  const projects = sessions.scan().projects.filter(p => !aide.isHere(p.cwd));
  const byId = new Map();
  for (const p of projects) for (const s of p.sessions) byId.set(s.id.toLowerCase(), { s, p });
  const out = chats.summaries().filter(s => !s.aside).map(s => {
    const f = s.sessionId && s.provider !== 'codex' ? byId.get(s.sessionId.toLowerCase()) : null;
    if (f) { s.title = f.s.title; s.folder = f.p.name; }
    return s;
  });
  const clash = overlaps.check(chats.chats.values(), now);
  for (const s of out) if (clash.has(s.key)) s.overlaps = clash.get(s.key);
  for (const s of out) {
    const lead = s.parentKey ? chats.chats.get(s.parentKey) : chats.chats.get(s.key), id = lead ? keepOwnId(lead) : null, keep = id ? keepWorking.view(id) : null;
    if (keep) s.keep = keep;
  }
  // A partner is named after the chat it works in ("Gemini · Balance pass").
  for (const s of out) if (s.parentKey) { const p = out.find(x => x.key === s.parentKey); s.title = `${RACE_NAMES[s.provider] || 'Codex'} · ${p ? p.title || 'New chat' : s.title || 'helper'}`; }
  const seen = new Set(out.filter(x => x.sessionId).map(x => x.sessionId.toLowerCase()));
  // Chats this app ran and has since stopped aren't "elsewhere"; they were here.
  const ranHere = new Set([...chats.chats.values()].filter(c => c.sessionId).map(c => c.sessionId.toLowerCase()));
  // The app's own Claude Code processes look like terminal chats to the process scan (they're started
  // to resume a conversation too): a conversation the app runs, or ran in the last minute, is never
  // "in a terminal" as well.
  const ownIds = new Set();
  const said = chatPrefs.headlessMarks(), since = sessions.historySince();
  for (const c of chats.chats.values()) if (c.state !== 'ended' || now - (c.lastAt || 0) < 60000) for (const id of [c.sessionId, c.fork ? null : c.startedAs]) if (id) ownIds.add(String(id).toLowerCase());
  for (const p of projects) {
    for (const s of p.sessions) {
      const id = s.id.toLowerCase();
      if (seen.has(id) || ownIds.has(id)) continue;
      // A partner's conversation belongs to its chat; it isn't a chat of its own here either.
      if (chatPrefs.parentOf(id)) continue;
      const pids = running[id] || null;
      const age = now - s.updated;
      // Chats elsewhere (like the desktop app) stay listed for a while after Claude replies, so a reply
      // waiting for you doesn't vanish; anything older is just history.
      if (!pids && (age > 10 * 60 * 1000 || ranHere.has(id))) continue;
      let t = { phase: 'idle', tool: null, detail: null, lastText: '', lastPrompt: s.lastPrompt || '', steps: 0 };
      try { t = tailOf(sessions.fileFor(s.id)); } catch { /* unreadable */ }
      if (!pids && age > 2 * 60 * 1000 && !(t.phase === 'idle' && t.lastText)) continue;
      let phase = t.phase;
      // A tool step with no result for a while, in a terminal, is usually a permission prompt waiting there.
      if (age > 25000 && (phase === 'thinking' || phase === 'tool')) phase = pids && phase === 'tool' ? 'waiting-terminal' : 'idle';
      out.push({
        source: pids ? 'terminal' : 'elsewhere', key: null, sessionId: s.id, title: s.title, folder: p.name, cwd: p.cwd, leftover: leftovers.has(String(s.id).toLowerCase()),
        ...(headlessLib.isHeadless(s, said.get(id), since) ? { headless: true } : {}),
        accountId: s.lastOpened ? s.lastOpened.account : null, accountName: s.lastOpened ? s.lastOpened.accountName : null,
        state: phase === 'idle' ? 'ready' : 'busy', phase, tool: t.tool, detail: t.detail, lastText: t.lastText, lastPrompt: t.lastPrompt, steps: t.steps,
        // Finished when its last reply was written, not when the file last changed: Claude Code adds lines
        // after a reply (what was used, who has it open) that aren't one, and each counted as a new reply,
        // chiming and coming back unread, every few seconds. (Old transcripts without times: the file's.)
        turnStartedAt: null, lastEventAt: s.updated, finishedAt: phase === 'idle' ? (t.textAt || s.updated) : null, ok: true, pending: [], pids, spark: [],
      });
    }
  }
  const working = ['thinking', 'writing', 'tool', 'starting'];
  const rank = x => (x.phase === 'waiting' || x.phase === 'waiting-terminal' ? 0 : working.includes(x.phase) ? 1 : x.source === 'app' && x.phase !== 'ended' ? 2 : 3);
  out.sort((a, b) => rank(a) - rank(b) || (b.lastEventAt || 0) - (a.lastEventAt || 0));
  return out;
}
// The folder a chat's relative file links are resolved against.
function fileBase(q) {
  if (q.key) { try { return chats.get(q.key).cwd; } catch { /* not running any more */ } }
  if (q.session) { try { return sessions.find(q.session).project.cwd; } catch { const cx = codexFind(q.session) || cursor.row(q.session) || geminiRow(q.session); if (cx) return cx.cwd; } }
  if (q.cwd) { const p = projectAt(q.cwd) || worktreeProject(q.cwd); if (p) return p.cwd; }
  return null;
}
let activityTimer = null, activitySaid = '';
function scheduleActivity() {
  if (activityTimer) return;
  activityTimer = setTimeout(() => {
    activityTimer = null;
    if (!clients.size) return;
    try {
      // Only when it changed: every window redraws its lists for each one (a window that connects reads it itself, /api/activity).
      const list = activityList(), said = JSON.stringify(list);
      if (said === activitySaid) return;
      activitySaid = said;
      broadcast('activity', { list, at: Date.now() });
    } catch (err) { log(`Activity: ${err.message}`); }
  }, 350);
}

const statusSnapshot = () => JSON.stringify(config().accounts.map(a => acc.publicAccount(cfg, a)).map(x => [x.id, x.signedIn, x.email, x.orgId, x.plan, x.lock.ok, x.authMethod]));
// Each account's sign-in is asked of Claude Code again only when its sign-in files change, or half an hour on (lib/accounts.js).
async function pollAccounts(maxAgeMs = acc.RECHECK_MS) {
  const before = statusSnapshot();
  await Promise.all(config().accounts.map(a => acc.verify(cfg, a, { maxAgeMs }).catch(() => null)));
  if (statusSnapshot() !== before) broadcast('accounts');
}

// After a sign-in window opens, keep checking until the new sign-in shows up.
function watchSignIn(a) {
  for (const s of [10, 20, 30, 45, 60, 90, 120, 180, 240]) {
    setTimeout(async () => {
      const before = statusSnapshot();
      await acc.verify(cfg, a, { maxAgeMs: 0 }).catch(() => null);
      if (statusSnapshot() !== before) broadcast('accounts');
    }, s * 1000);
  }
}

let sessionsSig = '', sessionsIds = '', sessionsSaid = 0, sessionsLater = null;
function sessionsSignature() {
  const { projects } = sessions.scan({ fresh: true });
  sessionsIds = projects.flatMap(p => p.sessions.map(s => s.id)).sort().join(',');
  return projects.map(p => p.sessions.map(s => `${s.id}:${s.updated}`).join(',')).join('|');
}
// Every window fetches and redraws the whole list when it's told. A chat added or gone is told at once;
// a chat writing to its file (many times a minute, and what it's doing is shown live anyway) every 10 s.
function sayChanged(now) {
  clearTimeout(sessionsLater); sessionsLater = null;
  sessionsSaid = now; broadcast('sessions');
}
function sessionsChanged() {
  const ids = sessionsIds, sig = sessionsSignature();
  if (sig === sessionsSig) return;
  sessionsSig = sig; forgetMerged(); sessions.refreshIndex(); scheduleActivity();
  const now = Date.now(), wait = 10000 - (now - sessionsSaid);
  if (ids !== sessionsIds || wait <= 0) sayChanged(now);
  else if (!sessionsLater) { sessionsLater = setTimeout(() => sayChanged(Date.now()), wait); sessionsLater.unref(); }
}

function startWatching() {
  let timer = null;
  try {
    fs.mkdirSync(sessions.root, { recursive: true });
    // (By its full name: a folder written with a Windows short one, like C:\Users\LONGNA~1, ends the whole
    // process at the first change inside it, an assertion in Node's own file watching.)
    const w = fs.watch(fs.realpathSync.native(sessions.root), { recursive: true }, (_ev, f) => {
      if (f && !String(f).endsWith('.jsonl')) return;
      clearTimeout(timer);
      timer = setTimeout(sessionsChanged, 600);
    });
    w.on('error', err => log(`File watching stopped (${err.message}); falling back to checking every few seconds.`));
  } catch (err) {
    log(`File watching unavailable (${err.message}); checking every few seconds instead.`);
  }
  setInterval(() => { if (clients.size) sessionsChanged(); }, 8000);       // safety net if watching misses something
  setInterval(pollRunning, 10000);
  setInterval(() => { if (clients.size) pollAccounts(); }, 90000);
  setInterval(() => { if (clients.size) { refreshAllUsage(4 * 60 * 1000); if (config().codex.enabled) refreshAllCodexUsage(); refreshGeminiUsage(4 * 60 * 1000); } }, 5 * 60 * 1000);
  setInterval(() => { if (clients.size && config().codex.enabled) codexSessions(15000); }, 20000);
  setInterval(() => { if (clients.size) openclawSessions(15000); }, 30000);
  setInterval(() => { if (clients.size && chats.summaries().some(s => s.state !== 'ended')) scheduleActivity(); }, 5000); // keeps elapsed times honest
}

// ---------- helpers ----------

const fail = (status, message, reason) => Object.assign(new Error(message), { status, reason });
const skillsAtPc = remote => { if (remote) throw fail(403, 'Change skills at the computer itself.'); };
// Where skills being added come from: a download waiting for review (lib/skill-sources.js, when this build has it),
// or a folder on this computer.
function skillsFrom(body) {
  const source = body.source && typeof body.source === 'object' ? body.source : null;
  if (body.reviewId) {
    let sources;
    try { sources = require('./lib/skill-sources'); } catch (err) {
      if (err.code === 'MODULE_NOT_FOUND' && /skill-sources/.test(err.message)) throw fail(400, 'Adding skills from a download isn’t in this version yet. Add them from a folder instead.');
      throw err;
    }
    // The review's own record of where each skill is in the pack (dot-folders such as skills/.curated included).
    const r = typeof sources.readReviewMeta === 'function' ? sources.readReviewMeta(DATA_DIR, String(body.reviewId)) : null;
    if (!r || !fs.existsSync(r.pack)) throw fail(400, 'That download isn’t there any more. Look it up again.');
    const m = r.meta || {};
    const paths = Object.fromEntries((Array.isArray(m.skills) ? m.skills : []).filter(s => s && typeof s.name === 'string' && typeof s.path === 'string').map(s => [s.name, s.path]));
    return { dir: r.pack, paths, source: source || (m.owner && m.repo ? { kind: 'github', owner: m.owner, repo: m.repo, tag: m.tag || null, commit: m.commit || null, url: `https://github.com/${m.owner}/${m.repo}` } : null) };
  }
  if (typeof body.fromDir !== 'string' || !path.isAbsolute(body.fromDir)) throw fail(400, 'Choose the folder the skills are in.');
  return { dir: body.fromDir, source: source || { kind: 'folder', path: body.fromDir } };
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req, max = 65536) {
  return new Promise((resolve, reject) => {
    let data = '', over = 0;
    req.setEncoding('utf8');
    // Too much: says so, and reads the rest away, so the answer gets back (cutting it off reads as "the app isn't running").
    req.on('data', c => { if (over) { over += c.length; if (over > 16 * 1024 * 1024) req.destroy(); return; } data += c; if (data.length > max) { over = data.length; data = ''; reject(fail(413, max > 65536 ? 'That’s too much to send at once. Try fewer or smaller images.' : 'Request too large.')); } });
    // A plain object, always (null, a list or a number would trip the routes up).
    req.on('end', () => { try { const j = data ? JSON.parse(data) : {}; if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object'); resolve(j); } catch { reject(fail(400, 'Bad request.')); } });
    req.on('error', reject);
  });
}

function readBinary(req, max = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0, over = false;
    req.on('data', c => {
      total += c.length;
      if (over) { if (total > max + 4 * 1024 * 1024) req.destroy(); return; }
      if (total > max) { over = true; chunks.length = 0; reject(fail(413, 'Audio recording is too large.')); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

async function terminalApi(req, res, url, remote) {
  // Interactive terminal is strictly PC-only (never exposed over plain HTTP phone/remote access).
  if (remote) throw fail(403, 'The terminal only runs on this computer, not from a phone or another device.', 'terminal-pc-only');
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /api/terminal/list') {
    const cwd = url.searchParams.get('cwd') || null;
    return send(res, 200, { sessions: terminals.list(cwd) });
  }
  if (req.method !== 'POST') throw fail(404, 'Not found.');
  const b = await readBody(req, 256 * 1024);
  if (route === 'POST /api/terminal/create') {
    const session = terminals.create({
      cwd: typeof b.cwd === 'string' ? b.cwd : '',
      cols: Number(b.cols) || 100,
      rows: Number(b.rows) || 28,
      title: typeof b.title === 'string' ? b.title : '',
      cmd: typeof b.cmd === 'string' ? b.cmd : '',
    });
    return send(res, 200, { session });
  }
  if (route === 'POST /api/terminal/write') {
    const ok = terminals.write(String(b.id || ''), typeof b.data === 'string' ? b.data : '');
    return send(res, 200, { ok });
  }
  if (route === 'POST /api/terminal/resize') {
    const session = terminals.resize(String(b.id || ''), Number(b.cols), Number(b.rows));
    return send(res, 200, { session });
  }
  if (route === 'POST /api/terminal/kill') {
    return send(res, 200, await terminals.kill(String(b.id || '')));
  }
  throw fail(404, 'Not found.');
}

async function gitApi(req, res, url, remote) {
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /api/git/status') {
    const cwd = fileBase(Object.fromEntries(url.searchParams));
    if (!cwd) return send(res, 200, { isRepo: false });
    const fresh = url.searchParams.get('fresh') === '1';
    return send(res, 200, await gitWork.gitStatus(cwd, { fresh }));
  }
  if (route === 'GET /api/git/diff') {
    const cwd = fileBase(Object.fromEntries(url.searchParams));
    if (!cwd) throw fail(404, 'That folder isn’t available.');
    return send(res, 200, await gitWork.gitDiff(cwd));
  }
  if (route === 'GET /api/git/worktrees') {
    const cwd = fileBase(Object.fromEntries(url.searchParams));
    if (!cwd) return send(res, 200, { worktrees: [] });
    return send(res, 200, { worktrees: await gitWork.listWorktrees(cwd) });
  }
  if (req.method !== 'POST') throw fail(404, 'Not found.');
  if (remote) throw fail(403, 'Git worktrees can only be created or removed on this computer.', 'worktree-pc-only');
  const b = await readBody(req, 64 * 1024);
  if (route === 'POST /api/git/worktree/create') {
    const cwd = fileBase({ key: b.key, session: b.session, cwd: b.cwd });
    if (!cwd) throw fail(404, 'Choose a known project folder first.');
    try {
      return send(res, 200, await gitWork.createWorktree(cwd, { name: b.name || '', base: b.base || '' }));
    } catch (err) {
      throw fail(400, err.message);
    }
  }
  if (route === 'POST /api/git/worktree/remove') {
    const cwd = fileBase({ key: b.key, session: b.session, cwd: b.cwd || b.path });
    if (!cwd) throw fail(404, 'That worktree folder isn’t available.');
    try {
      return send(res, 200, await gitWork.removeWorktree(cwd, b.path || cwd, { force: !!b.force }));
    } catch (err) {
      if (err && err.dirty) return send(res, 409, { error: err.message, dirty: true });
      throw fail(400, err.message);
    }
  }
  throw fail(404, 'Not found.');
}

async function voiceApi(req, res, url, remote) {
  const route = `${req.method} ${url.pathname}`;
  // A microphone's sample rate, kept to what one gives.
  const voiceRate = () => Math.max(8000, Math.min(48000, Math.round(Number(url.searchParams.get('rate')) || 16000)));
  if (route === 'GET /api/voice/status') return send(res, 200, voice.status());
  if (route === 'POST /api/voice/transcribe') {
    const buf = await readBinary(req, 12 * 1024 * 1024);
    return send(res, 200, await voice.transcribe(buf, { sampleRate: voiceRate() }));
  }
  // The wake word and speech detector are one live stream, the PC's own microphone: another device's audio
  // would mix into it, and its reset would wipe a command being spoken at the PC. (Transcribe and speak are
  // one-off and stay open to paired devices.)
  if (remote && (route === 'POST /api/voice/chunk' || route === 'POST /api/voice/reset')) throw fail(403, 'Live listening works only at the PC itself.', 'voice-pc-only');
  if (route === 'POST /api/voice/chunk') {
    const buf = await readBinary(req, 2 * 1024 * 1024);
    const rate = voiceRate();
    const mode = url.searchParams.get('mode') === 'wake' ? 'wake' : 'vad';
    return send(res, 200, await voice.streamChunk(buf, { sampleRate: rate, mode }));
  }
  if (route === 'POST /api/voice/reset') return send(res, 200, await voice.resetStream());
  if (route === 'POST /api/voice/speak') {
    const b = await readBody(req);
    const out = await voice.speak(b.text, { voice: b.voice, speed: b.speed });
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': String(out.wav.length), 'Cache-Control': 'no-store', 'X-Voice-Ms': String(out.ms || 0) });
    return res.end(out.wav);
  }
  if (remote) throw fail(403, 'Voice settings and downloads can only be changed at the PC.');
  if (route === 'POST /api/voice/config') {
    const b = await readBody(req);
    voice.setConfig(b);
    return send(res, 200, voice.status());
  }
  if (route === 'POST /api/voice/download') {
    const b = await readBody(req);
    const ids = Array.isArray(b.ids) ? b.ids : ['runtime', 'stt', 'vad'];
    if (voice.isBusy()) throw fail(409, 'Voice models are busy right now. Try again in a moment.');
    voice.downloadModels(ids).catch(err => { if (!err.cancelled) log(`Voice download failed: ${err.message}`); });
    return send(res, 202, { started: true, ...voice.status() });
  }
  if (route === 'POST /api/voice/download/cancel') return send(res, 200, { cancelled: voice.cancelDownload(), ...voice.status() });
  if (route === 'POST /api/voice/delete') {
    const b = await readBody(req);
    const ids = Array.isArray(b.ids) ? b.ids : [];
    return send(res, 200, await voice.deleteModels(ids));
  }
  if (route === 'POST /api/voice/unload') return send(res, 200, await voice.unload());
  throw fail(404, 'Not found.');
}

const mainAccount = () => config().accounts.find(a => a.isDefault);

// Confirms with Claude Code who the account is signed in as, then applies its lock.
async function guarded(a) {
  await acc.verify(cfg, a, { maxAgeMs: 15000 }).catch(() => null);
  const info = acc.publicAccount(cfg, a);
  if (!info.lock.ok) throw fail(409, info.lockMessage, info.lock.reason);
  return info;
}

function prepareSummary(p) {
  const bits = [];
  if (p.links && p.links.done && p.links.done.length) bits.push(`linked ${p.links.done.join(', ')}`);
  if (p.settings && p.settings.length) bits.push(`updated ${p.settings.join(', ')}`);
  if (p.state && p.state.mcpServers && p.state.mcpServers.length) bits.push(`added MCP servers ${p.state.mcpServers.join(', ')}`);
  if (p.state && p.state.folders) bits.push(`carried over trust for ${p.state.folders} folder${p.state.folders === 1 ? '' : 's'}`);
  return bits.length ? `Before opening: ${bits.join('; ')}.` : '';
}

function stateFor() {
  const c = config();
  for (const a of c.accounts) if (acc.statusAge(a) > acc.RECHECK_MS) acc.verify(c, a, { maxAgeMs: acc.RECHECK_MS }).then(() => broadcast('accounts')).catch(() => {});
  return {
    accounts: c.accounts.map(a => acc.publicAccount(c, a)),
    prefs: c.prefs, claudeCommand: c.claudeCommand,
    chatFocus: liteStore.focusView(),
    dryRun: sys.DRY_RUN, appVersion: APP_VERSION, shell: SHELL, firstRun: FIRST_RUN, platform: process.platform,
    index: sessions.progress,
    codex: codexPublic(),
    gemini: gemini.publicState(), cursor: cursor.publicState(),
    reopen: toReopen(),
    restart: restartState(), update: newBuildReady(), pid: process.pid,
  };
}

// ---------- routines ----------

// Chats that start on their own (lib/routines.js). They open the same way the chat window opens one.
async function routineChat({ account, cwd, sessionId, permissionMode, model, effort, title, work = false }) {
  const c = config();
  if (isCursorAccount(account)) return openCursorFor(c, { sessionId, cwd, accountId: account, mode: permissionMode, model, title });
  if (account === 'gemini') return openGeminiFor(c, { sessionId, cwd, mode: permissionMode, model, title });
  const folder = path.basename(cwd.replace(/[\\/]+$/, '')) || cwd;
  const live = sessionId && chats.bySession(sessionId);
  if (live) return live;
  if (isCodexAccount(account)) {
    const inst = await codexChecked(codexById(account));
    requireCodexSignedIn(inst);
    const chat = inst.open({ cfg: c, cwd, threadId: sessionId || null, mode: permissionMode, model: modelFits(inst, model) ? model : null, effort: effort || undefined, title, folder });
    if (sessionId) sessions.recordLaunch(sessionId, inst.ACCOUNT, 'app');
    return chat;
  }
  const a = acc.findAccount(c, account);
  if (sessionId && running[sessionId.toLowerCase()]) throw fail(409, 'That chat is open in a terminal, so the routine left it alone.');
  await guarded(a);
  acc.prepareForLaunch(c, a);
  const chat = chats.open({ extraArgs: chatArgs(cwd), cfg: c, account: a, cwd, sessionId: sessionId || null, permissionMode, model, effort: effort || undefined, title, folder, work });
  if (sessionId) sessions.recordLaunch(sessionId, a, 'app');
  return chat;
}
const routines = routinesLib.createRoutines({
  dataDir: DATA_DIR, log, broadcast,
  sendChat: (chat, text, r) => {
    const to = r && r.chat && r.chat.to;
    if (to && ['parallel', 'turns', 'both', 'all'].includes(to)) {
      const explicit = r && r.chat && Array.isArray(r.chat.kinds) && r.chat.kinds.length >= 2 ? r.chat.kinds : null;
      const known = explicit || (pairs.kindsIn(chat).length >= 2 ? pairs.kindsIn(chat) : [chat.provider || 'claude', pairs.kindFor(chat)]);
      if (known.length >= 2) return (to === 'parallel' ? pairs.sendTogether : pairs.sendGroup)(chat, text, [], { kinds: known });
    }
    return pairs.send(chat, text);
  },
  prompts: () => projectInfo.prompts(),
  // With Switcher Lite's "follow the use-next order" on, a routine runs on that plan instead.
  startChat: opts => routineChat({ ...opts, account: liteRoutes.routineAccount(opts.account) }),
  accountInfo: id => {
    if (isCursorAccount(id)) return config().cursor.enabled ? { ...cursor.account(id), modes: [...new Set([cursorLib.defaultMode(config().prefs), ...cursorLib.MODES.map(m => m.value)])] } : null;
    if (id === 'gemini') return config().gemini.enabled ? { id, provider: 'gemini', name: 'Gemini', modes: geminiLib.MODES.map(m => m.value) } : null;
    if (isCodexAccount(id)) { const x = codexById(id); return x && { id, provider: 'codex', name: x.ACCOUNT.name, modes: codexLib.MODES.map(m => m.value) }; }
    const a = config().accounts.find(x => x.id === id);
    return a && { id, provider: 'claude', name: a.name, modes: chatLib.MODES };
  },
  // Usage right before a run, so a routine doesn't use up a nearly full window.
  usageFor: async raw => {
    const id = liteRoutes.routineAccount(raw);
    if (id === 'gemini' || isCursorAccount(id)) return null;   // its plan's room isn't reported to other apps; it just runs
    if (isCodexAccount(id)) { const x = await codexChecked(codexById(id)); if (!x) return null; await x.refreshUsage().catch(() => null); return { name: x.ACCOUNT.name, ...(usage.get(x.ACCOUNT.id) || {}) }; }
    const a = config().accounts.find(x => x.id === id);
    if (!a) return null;
    const v = await usage.refresh(config(), a, { maxAgeMs: 10 * 60 * 1000 });
    return { name: a.name, ...v };
  },
  // A chat a routine started is named after it, so it's easy to spot in the lists.
  nameChat: async (chat, title) => {
    if (chat.provider === 'cursor') { cursor.rename(chat.sessionId, title); broadcast('sessions'); return; }
    if (chat.provider === 'gemini') { gemini.rename(chat.sessionId, title); geminiRows.at = 0; broadcast('sessions'); return; }
    if (chat.provider === 'codex') { await (codexById(chat.account.id) || codex).rename(chat.sessionId, title); codexSessions(0); return; }
    for (let i = 0; i < 5; i++) {
      try { sessions.rename(chat.sessionId, title); broadcast('sessions'); return; } catch { await new Promise(r => setTimeout(r, 2000)); }
    }
  },
});
// One kind of routine: a task set to repeat becomes a routine (lib/routines.js), on the same project,
// account, model, effort and time, starting a new chat each time. Repeating tasks from before are moved over once.
function routineFromTask(t) {
  const c = config();
  const at = new Date(t.at), pad2 = n => String(n).padStart(2, '0');
  // (A routine runs as one account: "whichever has the most room" becomes your main Claude account, or the Codex one in use.)
  const account = t.provider === 'cursor' ? t.accountId || 'cursor' : t.provider === 'gemini' ? 'gemini' : t.provider === 'codex' ? (isCodexAccount(t.accountId) ? t.accountId : c.codexActive || 'codex') : t.accountId && t.accountId !== 'auto' ? t.accountId : (mainAccount() || c.accounts[0] || {}).id;
  const permissionMode = t.provider === 'cursor' ? cursorLib.defaultMode(c.prefs) : t.provider === 'gemini' ? fullAccess.geminiDefault(c.prefs) : t.provider === 'codex' ? c.prefs.codexMode : c.prefs.claudeMode;
  const first = (String(t.prompt).split('\n').find(l => l.trim()) || 'Routine').trim();
  return routines.create({
    name: first.length > 60 ? `${first.slice(0, 59)}…` : first, cwd: t.cwd, account, permissionMode, model: t.model || null, effort: t.effort || null, prompt: t.prompt, chat: { mode: 'new' }, nextAt: Date.parse(t.at),
    trigger: { type: 'schedule', schedule: { kind: t.repeat, time: `${pad2(at.getHours())}:${pad2(at.getMinutes())}`, ...(t.repeat === 'weekly' ? { day: at.getDay() } : {}) } },
  });
}
(() => {
  const old = taskList.filter(t => t.state === 'queued' && t.repeat && t.at);
  if (!old.length) return;
  for (const t of old) { try { routineFromTask(t); } catch (err) { log(`Couldn’t move a repeating task to Routines: ${err.message}`); continue; } taskList = taskList.filter(x => x !== t); }
  saveTasks();
  log(`Moved ${old.length} repeating task${old.length === 1 ? '' : 's'} to Routines.`);
})();

// ---------- Switcher Lite (ui-lite/, at /lite): buckets, stages, plans; see lib/lite.js ----------
const liteStore = liteLib.createLite({ dataDir: DATA_DIR, log, onFocusChange: view => broadcast('chat-focus', view) });
const liteRoutes = createLiteRoutes({
  store: liteStore, config, acc, usage, log, broadcast, dataDir: DATA_DIR,
  // The hub's Your day band: the day totals, and the replies going right now (their time so far counts toward today).
  dayTotals,
  liveTurns: () => [...chats.chats.values()].filter(c => c.activity && c.activity.workAt && c.activity.phase !== 'ended' && !(c.pending && c.pending.size)).map(c => ({ start: chatLib.turnSpan(c.activity, Date.now()).start, provider: c.provider || 'claude' })),
  // Signing in from Lite: afterwards, the same refresh the full app's sign-in does.
  overrideVars: sys.OVERRIDE_VARS,
  afterSignIn: a => { acc.forgetStatus(a.id); usage.forget(a.id); watchSignIn(a); for (const s of [5, 30, 90]) scheduleUsage(a.id, s * 1000); broadcast('accounts'); },
  codexMainHome: () => (config().codex && config().codex.home) || codexHomes.MAIN_HOME(),
  codexHomeFor: id => { const x = codexById(id); return x && x.ACCOUNT.home ? x.ACCOUNT.home : null; },
  codexAll: () => codexAll(),
  sessionsWithCodex: () => sessionsWithCodex(),
  activityList: () => activityList(),
  companionOf: id => chatPrefs.companionOf(id),
  threadKind: id => (isCodexId(id) ? 'codex' : isCursorId(id) ? 'cursor' : isGeminiId(id) ? 'gemini' : 'claude'),
  crewOf: id => chatPrefs.crewOf(id),
  modelDefault: provider => chatPrefs.defaultModel(provider),
  modelPreference: args => chatPrefs.get(args).model,
  cursorAccounts: () => config().cursor.enabled ? cursor.publicState().accounts.map(({ id, name, signedIn }) => ({ id, name, signedIn })) : [],
  cursorReady: () => cursor.publicState().enabled && cursor.publicState().accounts.some(a => a.signedIn), cursorModels: () => cursor.refreshModels(cursor.defaultAccount()),
  geminiReady: () => { const st = gemini.publicState(); return !!st.enabled && st.signedIn !== false && st.installed !== false; },
  geminiModels: () => gemini.refreshModels(),
  routinesList: () => routines.list(),
  parentOf: id => organize.parentOf(id),
  // Routines in Lite: a run's last reply (Ollama's Codex threads aren't in Codex's list, so the
  // provider is said), starting a bug chat from a routine's findings, and the routines API.
  // A chat's recent replies, newest last, joined (for finding things a chat reported earlier, like its PR).
  recentReplies: async (id, provider, turns = 40) => {
    const items = isCursorId(id) ? cursor.history(id).items : provider === 'gemini' || isGeminiId(id) ? gemini.history(id).items : provider === 'codex' || isCodexId(id) ? ((await codex.history(id, null, null)).items || []) : (await chatLib.readHistory(sessions.fileFor(id), { limit: 400 })).items;
    // Its words and the commands it ran (git push, gh pr …), which name its branch and PR.
    const texts = items.filter(it => it.kind === 'assistant').map(it => (it.blocks || []).map(b => (b.type === 'text' ? b.text : b.type === 'tool' && b.detailKind === 'command' && typeof b.detail === 'string' ? b.detail : '')).filter(Boolean).join('\n')).filter(Boolean);
    return texts.slice(-turns).join('\n\n').slice(-120000);
  },
  titleContext: id => otherChatBlock({ id }),
  lastReply: async (id, provider) => {
    // The whole reply: a sweep can list many findings, and anything past a cut would be lost.
    if (provider !== 'codex' && provider !== 'gemini' && !isCursorId(id) && !isGeminiId(id)) return lastReply(id, 60000);
    const items = isCursorId(id) ? cursor.history(id).items : provider === 'gemini' || isGeminiId(id) ? (gemini.history(id).items || []) : ((await codex.history(id, null, null)).items || []);
    for (let i = items.length - 1; i >= 0; i--) { const t = items[i].kind === 'assistant' ? (items[i].blocks || []).filter(b => b.type === 'text').map(b => b.text).join('\n\n').trim() : ''; if (t) return t.slice(0, 60000); }
    return '';
  },
  startEscalation: async ({ account, cwd, permissionMode, title, prompt, model, effort }) => {
    const chat = await routineChat({ account, cwd, permissionMode, model, effort, title });
    for (const t0 = Date.now(); chat.state === 'starting' && Date.now() - t0 < 30000;) await new Promise(r => setTimeout(r, 250));
    if (chat.state === 'ended') throw new Error('The chat stopped as it started.');
    if (!chat.title || chat.title === 'New chat') chat.title = title;
    // Kept for this chat (not as the project's default), so it resumes on the same model and effort.
    keepForChat(chat, { model, effort });
    chat.send(prompt);
    return chat;
  },
  routinesApi: (route, body) => routines.api('POST', route, body),
  // Starts a plan's week with one tiny message (Lite does this for plans whose week isn't running).
  startWeek: async ({ account, family, cwd }) => {
    const chat = await routineChat({ account, cwd, permissionMode: family === 'claude' ? 'default' : 'read-only', model: family === 'claude' ? 'sonnet' : null, title: 'Start the week' });
    for (const t0 = Date.now(); chat.state === 'starting' && Date.now() - t0 < 30000;) await new Promise(r => setTimeout(r, 250));
    if (chat.state === 'ended') throw new Error('The chat stopped as it started.');
    chat.send('Reply with just: ok');
    return { key: chat.key };
  },
  // A message while a chat works: Codex adds it to the running turn (turn/steer); Claude Code
  // already folds a message sent mid-turn into the turn, so it's an ordinary send there.
  steerChat: async (key, text, images = []) => {
    const chat = chats.get(key);
    if (!chat) throw fail(404, 'That chat isn’t running any more.');
    const imgs = validImages(images);
    if (chat.provider === 'codex' && typeof chat.steer === 'function') await chat.steer(text, imgs); else chat.send(text, imgs);
    return { ok: true };
  },
  // A bug chat Lite started gets its name once it has an id (as routines name theirs).
  nameChat: async (chat, title) => {
    if (chat.provider === 'cursor') { cursor.rename(chat.sessionId, title); broadcast('sessions'); return; }
    if (chat.provider === 'gemini') { gemini.rename(chat.sessionId, title); geminiRows.at = 0; broadcast('sessions'); return; }
    if (chat.provider === 'codex') { await (codexById(chat.account.id) || codex).rename(chat.sessionId, title); codexSessions(0); return; }
    for (let i = 0; i < 5; i++) { try { sessions.rename(chat.sessionId, title); broadcast('sessions'); return; } catch { await new Promise(r => setTimeout(r, 2000)); } }
  },
  linkParent: (child, parent) => { organize.link(child, parent); broadcast('organize', orgView()); },
  unlinkParent: child => { organize.unlink(child); broadcast('organize', orgView()); },
  isCommanderId: id => isCommanderId(id),
});

// ---------- routes ----------

// Things only the PC itself may do: quit the app, manage phone access, open windows on the PC that
// a phone couldn't see.
const LOCAL_ONLY = new Set(['/api/cursor/settings', '/api/cursor/login', '/api/cursor/check', '/api/cursor/logout', '/api/cursor/install', '/api/cursor/editor', '/api/cursor/mcp', '/api/file/browser', '/api/file/editor', '/api/file/preview', '/api/codex/update', '/api/gemini/update', '/api/gemini/install', '/api/gemini/login', '/api/gemini/settings', '/api/claude/install', '/api/phone/firewall', '/api/tools/copy', '/api/quit', '/api/restart', '/api/shortcut', '/api/share-copy', '/api/project/pick', '/api/codex/install', '/api/update-claude', '/api/openclaw/archive', '/api/openclaw/send', '/api/routines/secret']);

// Which window alerts for each thing (ui/setup.js claimAlert): the first to ask, for a minute. The desktop
// window, a browser tab and a phone's page each used to ring for the same thing.
const alertClaims = new Map();
function claimAlert(id) {
  const now = Date.now();
  for (const [k, t] of alertClaims) if (now - t > 60000) alertClaims.delete(k);
  if (alertClaims.size > 2000) alertClaims.clear();
  if (alertClaims.has(id)) return false;
  alertClaims.set(id, now);
  return true;
}
async function handleApi(req, res, url, remote = false) {
  const c = config();
  const route = `${req.method} ${url.pathname}`;
  if (remote && (LOCAL_ONLY.has(url.pathname) || url.pathname.startsWith('/api/phone') || url.pathname.startsWith('/api/commander/tool/'))) throw fail(403, 'That can only be done on the PC itself.');
  // Windows Firewall: whether the phone can get in (the program serving it, on the phone port).
  if (route === 'GET /api/phone/firewall') {
    if (remote) throw fail(403, 'From the PC only.');
    const now = Date.now();
    if (!fwCache || now - fwCache.at > 30000 || url.searchParams.get('fresh')) fwCache = { at: now, st: await firewallLib.status(sys, { program: process.execPath, port: phone.status().port }) };
    return send(res, 200, fwCache.st);
  }
  if (route === 'GET /api/phone') return send(res, 200, { ...phone.status(), pushPhones: pushes.count(), appsListening: [...new Set([...appWatchers].map(w => w.device.id))] });
  if (url.pathname.startsWith('/api/homepc')) return homePcApi(req, res, route, remote);
  if (route === 'GET /api/run') { const p = projectAt(url.searchParams.get('cwd')); if (!p) throw fail(404, 'Pick one of your projects.'); return send(res, 200, runner.status(p.cwd)); }
  if (route === 'GET /api/phone/tailscale') return send(res, 200, await tailscaleStatus());
  if (route === 'POST /api/phone/tailscale-serve') return send(res, 200, await tailscaleServe());
  if (url.pathname.startsWith('/api/push') || url.pathname.startsWith('/api/notify')) return pushApi(req, res, route, remote);

  if (route === 'GET /api/state') return send(res, 200, stateFor());
  if (route === 'GET /api/themes') return send(res, 200, themeStudio.list());
  if (route === 'GET /api/themes/job') return send(res, 200, themeStudio.job(url.searchParams.get('id')));
  if (route === 'GET /api/themes/result') return send(res, 200, themeStudio.result(url.searchParams.get('id')));
  if (route === 'GET /api/themes/art') {
    const q = url.searchParams, art = themeStudio.asset(q.get('kind'), q.get('id'), q.get('mode'));
    res.writeHead(200, { 'Content-Type': art.type, 'Cache-Control': q.get('kind') === 'themes' ? 'private, max-age=300' : 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(art.bytes);
  }
  if (route === 'GET /api/sessions') return send(res, 200, { ...sessionsWithCodex(), running, live: chats.live(), doneMarks: chatPrefs.doneMarks() });
  if (route === 'GET /api/chat/history') {
    const id = url.searchParams.get('id'), q = url.searchParams;
    const running = chats.bySession(id);
    // An OpenClaw agent's session: read from its own store.
    if (q.get('provider') === 'openclaw') return send(res, 200, openclaw.history(id));
    // Switcher Lite asks with lite=1: what each step printed is left out (Lite never shows it, and it's
    // most of the size: one chat's page was 4 MB, 3.9 of it tool output).
    const slim = h => { if (q.get('lite')) for (const it of (h && h.items) || []) for (const b of it.blocks || []) if (b.type === 'tool') delete b.result; return h; };
    if (q.get('provider') === 'cursor' || isCursorId(id)) return send(res, 200, slim(await cursor.page(id, q.get('until'), q.get('cursor'))));
    if (q.get('provider') === 'gemini' || (running && running.provider === 'gemini') || isGeminiId(id)) return send(res, 200, slim(gemini.history(id, q.get('until') || null)));
    // Codex: by its id, or because the page says so (a brand-new thread isn't in Codex's list yet).
    if (isCodexId(id) || q.get('provider') === 'codex' || (running && running.provider === 'codex')) return send(res, 200, slim(await codex.history(id, q.get('cursor'), q.get('until') || null)));
    let file;
    try { file = sessions.fileFor(id); } catch (err) {
      // A chat running here that hasn't written any history yet (it's new): nothing earlier to show.
      if (err.status === 404 && running) return send(res, 200, { items: [], start: 0, cursor: null });
      throw err;
    }
    return send(res, 200, slim(await chatLib.readHistory(file, { until: q.get('until') || null, cursor: q.get('cursor'), limit: 60 })));
  }
  // What a chat showed besides its conversation (changes, undos, reviews), up to where its live replay begins.
  if (route === 'GET /api/selfcheck') return send(res, 200, { last: selfCheck, running: !!selfCheckRun });
  if (route === 'GET /api/problems') {
    let tail = '';
    try { tail = fs.readFileSync(LOG_FILE, 'utf8').split(/\r?\n/).slice(-40).join('\n'); } catch { /* no log yet */ }
    return send(res, 200, { problems: problems.map(({ key, ...p }) => p), appDir: APP_DIR, log: tail });
  }
  // Which chats have an unsent message, and since when (never its words): the Draft labels and Ctrl+K's Chats with drafts.
  if (route === 'GET /api/drafts') return send(res, 200, { drafts: Object.entries(drafts).filter(([, d]) => d && typeof d.text === 'string' && d.text.trim()).map(([id, d]) => ({ id, at: Number(d.at) || 0 })) });
  if (route === 'GET /api/draft') { const d = drafts[String(url.searchParams.get('id') || '').toLowerCase()]; return send(res, 200, d || { text: '', at: 0 }); }
  if (route === 'GET /api/chat/extras') return send(res, 200, { extras: chatExtras.list(url.searchParams.get('id') || '', url.searchParams.get('until') || null) });
  if (route === 'GET /api/chat/diff') {
    const q = url.searchParams;
    return send(res, 200, { diff: await chats.get(q.get('key')).turnDiff(q.get('turn'), q.get('path')) });
  }
  if (route === 'GET /api/chat/live') return send(res, 200, { live: chats.live() });
  if (route === 'GET /api/activity') return send(res, 200, { list: activityList(), at: Date.now() });
  if (route === 'GET /api/usage') { refreshGeminiUsage(4 * 60 * 1000); return send(res, 200, { usage: usage.snapshot() }); }
  if (route === 'GET /api/organize') return send(res, 200, orgView());
  if (route === 'GET /api/aide') return send(res, 200, aideView());
  if (route === 'GET /api/aide/notes') return send(res, 200, aide.notes(url.searchParams.get('group') || 'general'));
  if (route === 'GET /api/commander') { const l = commanderLive(); return send(res, 200, { ...orgView().commander, live: l ? l.info() : null }); }
  if (route === 'GET /api/commander/tool/sessions') return send(res, 200, commanderSessions(url.searchParams.get('filter') || 'active', url.searchParams.get('group') || ''));
  if (route === 'GET /api/commander/tool/read') return send(res, 200, await commanderRead(url.searchParams.get('id'), url.searchParams.get('count')));
  if (route === 'GET /api/chat/last-reply') return send(res, 200, { text: await lastReply(url.searchParams.get('id'), Math.min(200000, Number(url.searchParams.get('max')) || 6000)) });
  // What's new: the newest notes (docs/whats-new.md), shown once on the hub after an update.
  if (route === 'GET /api/whats-new') {
    let mdText = '';
    try { mdText = fs.readFileSync(path.join(APP_DIR, 'docs', 'whats-new.md'), 'utf8'); } catch { return send(res, 200, {}); }
    const title = (mdText.match(/^#\s+(.+)$/m) || [])[1] || '';
    const body = mdText.replace(/^#\s+.+\r?\n/m, '').trim();
    return send(res, 200, { id: crypto.createHash('sha1').update(mdText).digest('hex').slice(0, 12), title, md: body, version: APP_VERSION });
  }
  // Since you left (for the welcome-back card): files the chats changed and reviews that came back.
  if (route === 'GET /api/away') {
    const since = new Date(Number(url.searchParams.get('since')) || 0).toISOString(), only = url.searchParams.get('cwd');
    const files = new Set(), reviews = [];
    for (const c of chats.chats.values()) {
      if (only && normCwd(c.cwd || '') !== normCwd(only)) continue;
      for (const e of c.buffer) {
        if (!e.at || e.at < since) continue;
        if (e.kind === 'changes') for (const f of e.files || []) if (!f.meanwhile) files.add(`${c.cwd}|${f.path}`);
        if (e.kind === 'review' && e.state === 'done') reviews.push({ by: e.by || 'codex', findings: (e.findings || []).length });
      }
    }
    const prsMeanwhile = only ? [] : ((prWatch && prWatch.events) || []).filter(e => e.at >= Date.parse(since)).map(e => ({ ...e, action: prWatchLib.ACTION[e.kind] }));
    return send(res, 200, { files: files.size, reviews, kept: only ? [] : keepWorking.endedSince(Date.parse(since)), prs: prsMeanwhile });
  }
  // While you were away (the hub's card, ui/away.js): what the chats did between two times, worked out by lib/away.js
  // from what the app keeps already (the day totals' last two days, the running chats and the chat lists).
  if (route === 'GET /api/away/recap') {
    const now = Date.now(), until = Math.min(now, Number(url.searchParams.get('until')) || now), since = Math.max(0, Number(url.searchParams.get('since')) || 0);
    if (!(since < until)) throw fail(400, 'The time to start from has to be before the end.');
    const kept = dayTotals.recent();
    const rows = [];
    for (const p of sessionsWithCodex().projects) {
      if (aide.isHere(p.cwd)) continue;
      for (const s of p.sessions) if (s.updated > since) rows.push({ id: s.id, title: s.title, folder: p.name, cwd: p.cwd, provider: s.provider || 'claude', updated: Math.round(s.updated), headless: !!s.headless });
    }
    // A Claude Code record is written to after a reply too (who has it open, what was used): when its last reply was
    // written is what counts (the activity list's cached read of its end).
    for (const r of rows) {
      if (r.provider !== 'claude' || !(r.updated <= until)) continue;
      try { const t = tailOf(sessions.fileFor(r.id)); if (t.textAt) r.updated = Math.round(t.textAt); } catch { /* unreadable: as the list has it */ }
    }
    const going = [...chats.chats.values()].filter(c => c.activity && c.activity.workAt && c.activity.phase !== 'ended' && !(c.pending && c.pending.size)).map(c => ({ start: chatLib.turnSpan(c.activity, now).start }));
    const out = awayLib.buildAway({ since, until, spans: kept.spans, lines: kept.lines, keptFrom: kept.keptFrom, going, live: activityList(), rows });
    // The last words of a listed chat that isn't running: read from its record (Codex's needs its app server, so not).
    for (const c of out.chats) {
      if (c.said || !c.id) continue;
      try {
        const last = list => { for (let i = list.length - 1; i >= 0; i--) if (list[i].role !== 'you') return list[i].text; return ''; };
        const text = isCodexId(c.id) ? '' : isCursorId(c.id) ? last(cursor.preview(c.id)) : isGeminiId(c.id) ? last(gemini.preview(c.id)) : tailOf(sessions.fileFor(c.id)).lastText;
        c.said = awayLib.lastWords(text);
      } catch { /* unreadable: the row goes without */ }
    }
    const prs = ((prWatch && prWatch.events) || []).filter(e => e.at > since && e.at <= until).length;
    return send(res, 200, { ...out, prs });
  }
  // What used each account's window: tokens per chat over the last five hours and the week, counted
  // while this app runs (kept after a chat closes).
  if (route === 'GET /api/usage/chats') {
    const now = Date.now(), out = {};
    for (const c of chats.chats.values()) if (c.spent && c.spent.length) spentBook.set(c.sessionId || c.key, { title: (c.info().title || c.title || ''), spent: c.spent, account: c.account.id, provider: c.provider || 'claude', sessionId: c.sessionId });
    for (const [k, e] of spentBook) {
      const five = e.spent.reduce((n, x) => n + (now - x.at < 5 * 3600e3 ? x.tokens : 0), 0), week = e.spent.reduce((n, x) => n + (now - x.at < 7 * 24 * 3600e3 ? x.tokens : 0), 0);
      if (!week) { spentBook.delete(k); continue; }
      (out[e.account] = out[e.account] || []).push({ sessionId: e.sessionId, title: e.title, provider: e.provider, five, week });
    }
    for (const list of Object.values(out)) list.sort((a, b) => b.five - a.five || b.week - a.week);
    return send(res, 200, { byAccount: out });
  }
  if (route === 'GET /api/file') {
    const q = Object.fromEntries(url.searchParams), base = fileBase(q);
    try { return send(res, 200, filesLib.readEntry(base, q.path)); }
    catch (err) {
      // Named, but not where it's looked for: one found elsewhere opens; several, you choose.
      if (err.status !== 404) throw err;
      const found = await filesLib.findNear(base, q.path, { near: url.searchParams.getAll('near') });
      if (!found.length) throw err;
      if (found.length === 1) return send(res, 200, filesLib.readEntry(base, found[0]));
      return send(res, 200, { kind: 'choices', path: q.path, matches: found });
    }
  }
  // Lite's side viewer: the same, plus the chat's own scratchpad (where Claude Code keeps its
  // screenshots and notes: <temp>/claude-<uid>/<project>/<this session's id>/…).
  if (route === 'GET /api/lite/file') {
    const q = Object.fromEntries(url.searchParams);
    const abs = path.resolve(String(q.path || ''));
    const id = String(q.session || '').toLowerCase();
    const scratch = /^[0-9a-f-]{36}$/.test(id) ? abs.match(new RegExp(`^(/private/tmp|/tmp)/claude-\\d+/[^/]+/${id}/`, 'i')) : null;
    const base = scratch ? scratch[0] : fileBase(q);
    try { return send(res, 200, filesLib.readEntry(base, q.path)); }
    catch (err) {
      if (err.status !== 404) throw err;
      const found = await filesLib.findNear(base, q.path);
      if (found.length !== 1) throw err;   // (its side viewer shows one file; it doesn't ask which)
      return send(res, 200, filesLib.readEntry(base, found[0]));
    }
  }
  // A chat's (or project's) files, for @ mentions in the message box.
  if (route === 'GET /api/files/list') {
    const cwd = fileBase(Object.fromEntries(url.searchParams));
    if (!cwd || !fs.existsSync(cwd)) throw fail(404, 'That folder isn’t available.');
    return send(res, 200, { cwd, files: await listFiles(cwd) });
  }
  // The / menu in a Claude chat: your skills and commands, and the chat folder's own.
  if (route === 'GET /api/commands') {
    const cwd = fileBase(Object.fromEntries(url.searchParams));
    return send(res, 200, { cwd, commands: commandsLib.list({ claudeDir: config().mainConfigDir, cwd: cwd && fs.existsSync(cwd) ? cwd : null }) });
  }
  if (route === 'GET /api/tasks') return send(res, 200, queueSnapshot());
  if (route === 'GET /api/races') return send(res, 200, { races: await racesView() });
  if (route === 'GET /api/race/diff') {
    const q = url.searchParams, r = raceOf(q.get('id')), who = q.get('who');
    if (!r.copies[who]) throw fail(400, 'Claude or Codex?');
    return send(res, 200, { diff: await raceLib.copyDiff(r, who, q.get('path')) });
  }
  if (route === 'GET /api/rules') {
    const cwd = url.searchParams.get('cwd') || null;
    return send(res, 200, { scope: cwd ? 'project' : 'user', cwd, ...rulesLib.readRules(rulesPathsFor(cwd)) });
  }
  if (route === 'GET /api/tools') return send(res, 200, await toolsFor(url.searchParams.get('cwd') || null));
  if (route === 'GET /api/connections/mcp') return send(res, 200, await connectionsMcp(url.searchParams.get('cwd') || null, url.searchParams.get('fresh') === '1'));
  if (route === 'GET /api/connections/flows') return send(res, 200, { flows: mcpAuth.flows() });
  if (route === 'GET /api/prs/status') return send(res, 200, { ...(await prs.status({ fresh: url.searchParams.get('fresh') === '1' })), signIn: prs.signInState() });
  if (route === 'GET /api/prs/mine') return send(res, 200, await prs.mine({ fresh: url.searchParams.get('fresh') === '1' }));
  if (route === 'GET /api/work') return send(res, 200, await workBoard(url.searchParams.get('fresh') === '1'));
  if (route === 'GET /api/work/setup') return send(res, 200, await setupCheck(url.searchParams.get('fresh') === '1'));
  if (route === 'GET /api/subagents') return send(res, 200, subagentsView(subagents.get()));
  // Skills: Discover straight from what's kept (refreshed in the background), searching skills.sh and
  // GitHub, and "Review changes" for a pack the last update check found newer.
  if (route === 'GET /api/skills/discover') return send(res, 200, skillSources.discover());
  if (route === 'GET /api/skills/search') return send(res, 200, await skillSources.search(url.searchParams.get('q'), { owner: url.searchParams.get('owner') || null }));
  if (route === 'GET /api/skills/diff') return send(res, 200, skillSources.diff(String(url.searchParams.get('id') || '')));
  // The Skills page: everything installed (with the project's own when a folder is given), and one skill's details.
  // A phone only reads: clearing old Trash (a delete) happens on the PC's own requests.
  if (route === 'GET /api/skills') return send(res, 200, skills.list({ cwd: url.searchParams.get('cwd') || null, purge: !remote }));
  if (route === 'GET /api/skills/detail') return send(res, 200, await skills.detail(url.searchParams.get('name') || '', { cwd: url.searchParams.get('cwd') || null }));
  if (route === 'GET /api/work/models') {
    const m = await liteRoutes.models(url.searchParams.get('fresh') === '1' ? { fresh: true } : undefined).catch(() => ({}));
    const view = (x, limit = 30) => (x ? {
      defaultModel: x.defaultModel || null, defaultEffort: x.defaultEffort || null, efforts: Array.isArray(x.efforts) ? x.efforts : [],
      models: [...(x.models || []), ...(x.more || [])].filter(y => y && typeof y.value === 'string' && y.value && y.value !== 'default').slice(0, limit)
        .map(y => ({ value: y.value, label: String(y.label || y.value).slice(0, 60), note: String(y.note || '').slice(0, 120), efforts: Array.isArray(y.efforts) ? y.efforts.filter(e => typeof e === 'string') : [] })),
    } : null);
    let gem = null;
    if (config().gemini.enabled) {
      let list = gemini.models();
      if (!list.length) list = await gemini.refreshModels().catch(() => []);
      const def = list.find(x => x.isDefault) || null;
      gem = list.length ? { defaultModel: def ? def.label : null, defaultEffort: null, efforts: [], models: list.slice(0, 30).map(x => ({ value: x.value, label: String(x.label || x.value).slice(0, 60), note: String(x.description || '').slice(0, 120), efforts: [] })) } : null;
    }
    const named = {};
    if (config().cursor.enabled) await Promise.all(cursor.publicState().accounts.filter(a => a.id !== 'cursor' && a.signedIn).map(async a => {
      const models = await cursor.refreshModels(a.id).catch(() => []);
      named[a.id] = models.length ? view({ models, defaultModel: (models.find(x => x.isDefault) || models[0]).label }, models.length) : null;
    }));
    return send(res, 200, { ...named, claude: view(m.claude), codex: config().codex.enabled ? view(m.codex) : null, ollama: config().codex.enabled && m.ollama ? view(m.ollama) : null, gemini: gem, cursor: config().cursor.enabled ? view(m.cursor, Infinity) : null });
  }
  if (route === 'GET /api/linear/issue') return send(res, 200, await linear.issue(String(url.searchParams.get('id') || '')));
  if (route === 'GET /api/linear/status') return send(res, 200, await linear.status({ fresh: url.searchParams.get('fresh') === '1' }));
  if (route === 'GET /api/linear/users') return send(res, 200, { users: await linear.users(url.searchParams.get('q') || '') });
  if (route === 'GET /api/prs/team') return send(res, 200, { team: await prs.team(String(url.searchParams.get('repo') || '')) });
  if (route === 'GET /api/prs/detail') return send(res, 200, await prDetail(url.searchParams.get('repo'), url.searchParams.get('n'), { fresh: url.searchParams.get('fresh') === '1' }));
  if (route === 'GET /api/prs/record') return send(res, 200, { entries: prRecords.list(url.searchParams.get('repo'), url.searchParams.get('n')) });
  if (route === 'GET /api/related') return send(res, 200, await relatedOf({ key: url.searchParams.get('key'), sessionId: url.searchParams.get('sessionId') }));
  if (route === 'GET /api/prs/files') return send(res, 200, await prs.files(url.searchParams.get('repo'), url.searchParams.get('n'), { page: url.searchParams.get('page') || 1, head: url.searchParams.get('head'), base: url.searchParams.get('base') }));
  if (route === 'GET /api/prs/folder') { const p = projectAt(url.searchParams.get('cwd')); if (!p || !p.exists) throw fail(404, 'Pick one of your projects.'); return send(res, 200, await prs.inFolder(p.cwd, { fresh: url.searchParams.get('fresh') === '1' })); }
  // Setup: the Codex this app runs and the newest one out (a newer Codex lists newer models), and
  // the Antigravity CLI's version.
  if (route === 'GET /api/tools/versions') {
    const c = config(), cxOn = !!(c.codex && c.codex.enabled);
    const [cx, latest] = await Promise.all([cxOn ? sys.codexVersion(c).catch(() => null) : null, cxOn ? sys.newestOnNpm('@openai/codex').catch(() => null) : null]);
    const codexV = cx && cx.found ? { version: cx.version, latest: latest || null, newer: !!(latest && !sys.versionAtLeast(cx.version, latest)) } : null;
    return send(res, 200, { codex: codexV, gemini: c.gemini.enabled ? { version: gemini.publicState().version || null } : null });
  }
  // The day at a glance: when each chat was active since a moment (Claude's message by message, Codex's
  // last activity), for the hub's Today strip.
  if (route === 'GET /api/today') {
    const since = Math.max(Number(url.searchParams.get('since')) || 0, Date.now() - 2 * 864e5);
    const codexMarks = codexSessions().filter(x => x.updated >= since).map(x => ({ id: x.id, provider: 'codex', times: [x.updated] }));
    const geminiMarks = geminiSessions().filter(x => x.updated >= since).map(x => ({ id: x.id, provider: 'gemini', times: [x.updated] }));
    return send(res, 200, { at: Date.now(), since, chats: [...sessions.activity(since).map(x => ({ ...x, provider: 'claude' })), ...codexMarks, ...geminiMarks, ...cursor.list().filter(x => x.updated >= since).map(x => ({ id: x.id, provider: 'cursor', times: [x.updated] }))] });
  }
  if (route === 'GET /api/project/crest-result') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p || !p.exists) throw fail(404, 'That folder isn’t available.');
    return send(res, 200, { image: projectsLib.crestResult(p.cwd, url.searchParams.get('name')) });
  }
  if (route === 'GET /api/project/info') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p) throw fail(404, 'That folder isn’t in the list.');
    if (!p.exists) return send(res, 200, { cwd: p.cwd, banner: null, docs: [], images: [], today: { docs: 0, images: 0 }, missing: true });
    return send(res, 200, projectInfo.info(p.cwd, { maxAgeMs: url.searchParams.get('fresh') ? 0 : 30000 }));
  }
  if (route === 'GET /api/project/find') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p || !p.exists) throw fail(404, 'That folder isn’t available.');
    return send(res, 200, await require('./lib/projectfind').find(p.cwd, url.searchParams.get('q'), projectsLib.isBroad(p.cwd) ? { maxDepth: 1 } : {}));
  }
  if (route === 'GET /api/project/memory') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p) throw fail(404, 'That folder isn’t in the list.');
    return send(res, 200, await memories.list(sessions.memoryDir(p.cwd)));
  }
  if (route === 'GET /api/project/changes') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p) throw fail(404, 'That folder isn’t in the list.');
    return send(res, 200, { changes: projectChanges(p, Number(url.searchParams.get('since')) || 0) });
  }
  if (route === 'GET /api/commander/tool/search') {
    const r = await searchEveryChat(url.searchParams.get('q'), null);
    const titles = new Map(sessionsWithCodex().projects.flatMap(p => p.sessions.map(s => [s.id.toLowerCase(), s])));
    const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
    return send(res, 200, { stillReading: !r.progress.ready, chats: r.hits.filter(h => titles.has(String(h.id).toLowerCase())).slice(0, limit).map(h => { const s = titles.get(String(h.id).toLowerCase()); return { id: s.id, title: s.title, provider: s.provider || 'claude', folder: h.folder, cwd: h.cwd, mentions: h.count, snippet: h.snippet }; }) });
  }
  if (route === 'GET /api/commander/tool/changes') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p) throw fail(404, 'That folder isn’t a project: use a chat’s cwd from list_sessions.');
    const since = Date.now() - (Number(url.searchParams.get('hours')) || 24) * 3600e3;
    const titles = new Map(p.sessions.map(s => [s.id, s.title]));
    const atOnce = new Map();
    for (const rows of overlaps.check(chats.chats.values()).values()) for (const r of rows) if (normCwd(r.file).startsWith(normCwd(p.cwd))) atOnce.set(r.rel, new Date(r.at).toISOString());
    return send(res, 200, {
      project: p.name,
      changes: projectChanges(p, since).slice(0, 60).map(c => ({ at: new Date(c.at).toISOString(), chat: titles.get(c.chat) || c.chat, session: c.chat, by: c.by, files: c.files.map(f => f.path), more: c.more, added: c.add, removed: c.del, undone: c.undone || undefined })),
      changedAtOnce: [...atOnce].map(([file, at]) => ({ file, at })),
      note: 'Only what chats running in this app changed, and in a folder that isn’t in git only text files.',
    });
  }
  if (route === 'GET /api/project/change-diff') {
    const q = url.searchParams;
    return send(res, 200, { diff: await projectNow.replyDiff(chatExtras, q.get('id'), q.get('turn'), q.get('path')) });
  }
  if (route === 'GET /api/project/diff') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p || !p.exists) throw fail(404, 'That folder isn’t available.');
    return send(res, 200, { diff: await projectNow.fileDiff(p.cwd, url.searchParams.get('path')) });
  }
  if (route === 'GET /api/chat/so-far') {
    const c = chats.get(url.searchParams.get('key'));
    return send(res, 200, await projectNow.soFar(c.key, [c, ...[...chats.chats.values()].filter(x => x.parentKey === c.key)]));
  }
  if (route === 'GET /api/chat/so-far-diff') return send(res, 200, { diff: await projectNow.soFarDiff(url.searchParams.get('key'), url.searchParams.get('path')) });
  // Playtest (lib/playtest.js): a project's saved links, presets and recent runs, and what its files say.
  if (route === 'GET /api/playtest') return send(res, 200, await playtestView(url.searchParams.get('cwd'), !!url.searchParams.get('fresh')));
  if (route === 'GET /api/project/now') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p) throw fail(404, 'That folder isn’t in the list.');
    return send(res, 200, p.exists ? await projectNow.read(p.cwd) : { git: null });
  }
  if (route === 'GET /api/board/waiting') return send(res, 200, { waiting: await board.waiting() });
  if (route === 'GET /api/board') {
    const p = projectAt(url.searchParams.get('cwd'));
    if (!p) throw fail(404, 'That folder isn’t in the list.');
    if (!p.exists) return send(res, 200, { root: p.cwd, dir: '.', dirs: [], items: [], totals: { keep: 0, redo: 0, again: 0 }, missing: true });
    return send(res, 200, await board.list(p.cwd, url.searchParams.get('dir'), { fresh: !!url.searchParams.get('fresh'), q: url.searchParams.get('q') || '', have: url.searchParams.get('have') }));
  }
  if (route === 'GET /api/prompts') return send(res, 200, { prompts: projectInfo.prompts(), sets: projectInfo.sets() });
  if (route === 'GET /api/project/places') return send(res, 200, projectInfo.places(sessionsWithCodex().projects.filter(p => p.exists).map(p => p.cwd)));
  if (route === 'GET /api/image') {
    // Images a chat shows by path (pictures Codex made or looked at). Same rules as the file viewer.
    const q = Object.fromEntries(url.searchParams);
    const f = filesLib.locate(fileBase(q), q.path);
    const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' }[path.extname(f.path).toLowerCase()];
    if (!f.isFile || !type) throw fail(400, 'That isn’t an image.');
    const st = fs.statSync(f.path);
    if (st.size > 25 * 1024 * 1024) throw fail(413, 'That image is too large to show.');
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' });
    // A folder of big pictures comes through here one after another: nothing else waits on the disk.
    return require('stream').pipeline(fs.createReadStream(f.path), res, () => {});
  }
  if (route === 'GET /api/session' && isCodexId(url.searchParams.get('id'))) {
    const cx = codexFind(url.searchParams.get('id'));
    const messages = await codex.preview(cx.thread.id).catch(() => []);
    const s = { ...cx.session, folder: cx.folder, folderExists: cx.exists };
    return send(res, 200, { session: s, stats: { prompts: messages.filter(m => m.role === 'you').length, replies: messages.filter(m => m.role !== 'you').length, tools: 0, first: s.created ? new Date(s.created).toISOString() : null, models: s.model ? [s.model] : [], version: cx.thread.cliVersion ? `Codex ${cx.thread.cliVersion}` : null }, messages, running: false });
  }
  if (route === 'GET /api/session' && isCursorId(url.searchParams.get('id'))) {
    const session = cursor.list().find(s => s.id === url.searchParams.get('id'));
    if (!session) throw fail(404, 'Cursor chat not found.');
    const { items } = cursor.history(session.id);
    return send(res, 200, { session: { ...session, folder: path.basename(session.cwd), folderExists: fs.existsSync(session.cwd) }, stats: { prompts: items.filter(x => x.kind === 'user').length, replies: items.filter(x => x.kind === 'assistant').length, tools: items.flatMap(x => x.blocks || []).filter(x => x.type === 'tool').length, models: [] }, messages: cursor.preview(session.id), running: !!chats.bySession(session.id) });
  }
  if (route === 'GET /api/session' && isGeminiId(url.searchParams.get('id'))) {
    const g = geminiChat(url.searchParams.get('id'));
    const items = gemini.history(g.session.id).items, replies = items.filter(x => x.kind === 'assistant');
    const first = items.find(x => x.at);
    return send(res, 200, { session: { ...g.session, folder: g.project.name, folderExists: g.project.exists }, stats: { prompts: items.filter(x => x.kind === 'user').length, replies: replies.length, tools: replies.reduce((n, x) => n + x.blocks.filter(b => b.type === 'tool').length, 0), first: first ? first.at : null, models: [], version: gemini.publicState().version ? `Antigravity CLI ${gemini.publicState().version}` : null }, messages: gemini.preview(g.session.id), running: false });
  }
  if (route === 'GET /api/session') {
    const p = await sessions.preview(url.searchParams.get('id'));
    return send(res, 200, { ...p, running: !!running[p.session.id.toLowerCase()] });
  }
  if (route === 'GET /api/search') {
    const controller = new AbortController(), abort = () => controller.abort();
    res.once('close', abort);
    try {
      const { q, provider, cwd, sort, offset, searchId } = Object.fromEntries(url.searchParams);
      return send(res, 200, await searchEveryChat(q, controller.signal, { provider, cwd, sort, offset, searchId }));
    }
    catch (err) { if (!controller.signal.aborted) throw err; }
    finally { res.off('close', abort); }
    return;
  }
  if (route === 'GET /api/health') {
    const checks = await health.runChecks(c, sessions);
    if (c.codex.enabled) {
      await Promise.all(codexAll().filter(x => x !== codexActive()).map(x => x.refreshAccount().catch(() => null)));
      const st = await codexActive().refreshAccount().then(() => codexActive().publicState()).catch(() => codexActive().publicState());
      if (st.installed === false) checks.push({ id: 'codex', label: 'Codex', state: 'warn', detail: 'Codex isn’t installed. Install it to use your ChatGPT plan’s Codex here too, or turn Codex off below.', fix: { action: 'install-codex', label: 'Install Codex' } });
      else if (st.error && !st.signedIn) checks.push({ id: 'codex', label: 'Codex', state: 'warn', detail: st.error, fix: { action: 'codex-signin', label: 'Sign in with ChatGPT' } });
      else if (!st.signedIn) checks.push({ id: 'codex', label: 'Codex', state: 'warn', detail: 'Installed, but not signed in.', fix: { action: 'codex-signin', label: 'Sign in with ChatGPT' } });
      else checks.push({ id: 'codex', label: 'Codex', state: 'ok', detail: `Signed in${st.email ? ` as ${st.email}` : ''}${st.plan ? ` (${st.plan})` : ''}.` });
    }
    return send(res, 200, { checks, prefs: c.prefs, claudeCommand: c.claudeCommand, codex: c.codex, appVersion: APP_VERSION });
  }

  if (route === 'POST /api/chat/upload') return uploadFile(req, res, url);
  if (url.pathname.startsWith('/api/lite/')) {
    const out = await liteRoutes.handle(req.method, url.pathname, url, () => readBody(req, url.pathname === '/api/lite/steer' ? 40 * 1024 * 1024 : 65536), req, remote);
    if (out === undefined) throw fail(404, 'Not found.');
    return send(res, 200, out);
  }
  if (url.pathname.startsWith('/api/routines')) {
    const out = await routines.api(req.method, url.pathname, req.method === 'POST' ? await readBody(req) : null);
    if (out === undefined) throw fail(404, 'Not found.');
    return send(res, 200, out);
  }
  if (url.pathname.startsWith('/api/voice/')) return voiceApi(req, res, url, remote);
  if (url.pathname.startsWith('/api/terminal/')) return terminalApi(req, res, url, remote);
  if (url.pathname.startsWith('/api/git/')) return gitApi(req, res, url, remote);
  if (req.method !== 'POST') throw fail(404, 'Not found.');
  const body = await readBody(req, url.pathname === '/api/chat/send' ? 40 * 1024 * 1024 : url.pathname === '/api/themes/save' ? 6 * 1024 * 1024 : ['/api/rules', '/api/prompts', '/api/draft', '/api/board/mark', '/api/board/export', '/api/chats/done', '/api/chats/headless'].includes(url.pathname) ? 2 * 1024 * 1024 : 65536);

  if ((url.pathname.startsWith('/api/chat/') && !NOT_IN_HANDLE_CHAT.includes(url.pathname)) || IN_HANDLE_CHAT.includes(url.pathname)) return handleChat(req, res, url, body, c, remote);

  switch (url.pathname) {
    case '/api/themes/create': return send(res, 200, themeStudio.create(body));
    case '/api/themes/save': { const theme = themeStudio.save(body); broadcast('themes'); return send(res, 200, { theme }); }
    case '/api/themes/dismiss': themeStudio.dismiss(body.id); return send(res, 200, { ok: true });
    case '/api/themes/delete': themeStudio.remove(body.id); broadcast('themes'); return send(res, 200, { ok: true });
    // Last time's open chats: reopened (each started again, as the account it ran as) or set aside.
    case '/api/reopen': {
      const list = toReopen();
      try { fs.unlinkSync(REOPEN_FILE); } catch { /* already gone */ }
      if (body.action !== 'reopen') return send(res, 200, { reopened: [], failed: [] });
      return send(res, 200, await reopenChats(list.filter(x => !body.only || body.only.includes(x.sessionId)), 'from last time'));
    }
    // Restart now, or once no chat in the window is working or waiting for an OK; or don't after all.
    case '/api/restart': {
      if (!['now', 'idle', 'cancel'].includes(body.when)) throw fail(400, 'Choose now, idle or cancel.');
      if (restartStarting || shuttingDown) throw fail(409, 'Restart is already in progress.');
      if (body.when === 'cancel') { cancelRestart(); return send(res, 200, restartState()); }
      if (body.when === 'idle' && busyChats()) { restartWhenIdle(); return send(res, 200, restartState()); }
      if (!(await restartNow(body.when === 'idle' ? 'nothing was working' : 'from the app'))) throw fail(503, restartError || 'Could not restart. This copy is still running.');
      return send(res, 200, { pending: false, restarting: true });
    }
    case '/api/rules': {
      const paths = rulesPathsFor(body.cwd || null);
      // (Gemini's own file only for every project: in a project it reads AGENTS.md, and it'd read the rules twice.)
      const to = (Array.isArray(body.to) ? body.to : ['claude', 'codex']).filter(k => k === 'claude' || k === 'codex' || (k === 'gemini' && !body.cwd && config().gemini.enabled));
      if (!to.length) throw fail(400, 'Save to CLAUDE.md, AGENTS.md or both.');
      rulesLib.writeRules(paths, body.text, to);
      log(`Rules: saved ${to.map(k => path.basename(paths[k])).join(' and ')} ${body.cwd ? `in ${body.cwd}` : 'for every project'}.`);
      return send(res, 200, { scope: body.cwd ? 'project' : 'user', cwd: body.cwd || null, ...rulesLib.readRules(paths) });
    }
    case '/api/tools/copy': return send(res, 200, await copyTool(body.name, body.to, body.cwd || null));
    // A sign-in to one of an account's MCP servers. From the PC, its page opens in the browser here; from a
    // phone, the page comes back to open there (and the address it lands on is pasted into /finish).
    case '/api/connections/signin': {
      const provider = body.provider === 'codex' ? 'codex' : 'claude';
      const a = mcpAccount(provider, body.account);
      const p = body.cwd ? projectAt(body.cwd) : null;
      return send(res, 200, { flow: await mcpAuth.start({ provider, account: a, name: String(body.name || ''), cwd: p && p.exists ? p.cwd : null, local: !remote }) });
    }
    case '/api/connections/finish': return send(res, 200, { flow: await mcpAuth.finish(body.id, body.url) });
    // GitHub: gh's own sign-in (its one-time code is shown on the page), switching between gh's accounts,
    // and what a chat is asked to do with a pull request.
    case '/api/prs/signin': return send(res, 200, { signIn: await prs.signIn({ onChange: () => {
      const signIn = prs.signInState();
      if (signIn?.state === 'done') invalidateRelatedBoard();
      broadcast('prs', { signIn });
    } }) });
    case '/api/prs/signin-cancel': return send(res, 200, { signIn: prs.cancelSignIn() });
    case '/api/prs/switch': {
      const st = await prs.switchTo(String(body.user || ''));
      invalidateRelatedBoard();
      resetPrWatch();
      broadcast('prs', { accountChanged: true });
      return send(res, 200, st);
    }
    case '/api/prs/act': return send(res, 200, await prAction(body));
    case '/api/prs/open-chat': return send(res, 200, await prOpenChat(body));
    case '/api/prs/slack-post': return send(res, 200, await prSlackPost(body));
    // PC check-up: look (from a phone too), Claude's word on what was found, and close or clear what was ticked (at the PC
    // only; the test copy never does).
    case '/api/pc/scan': return send(res, 200, await pcCheck.scan());
    case '/api/pc/explain': { const account = namingAccount(null); return send(res, 200, { notes: account ? await pcCheck.explain(account) : {}, signedIn: !!account }); }
    case '/api/pc/act': {
      if (remote) throw fail(403, 'Close programs and free space at the PC itself.');
      if (sys.DRY_RUN) throw fail(409, 'The test copy of the app doesn’t close or delete anything.');
      const ids = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 50) : []);
      return send(res, 200, await pcCheck.act({ close: ids(body.close), free: ids(body.free), force: body.force === true, at: typeof body.at === 'number' ? body.at : null }));
    }
    // (The test copy only: compare these PRs with the last ones given, as the watcher does every few minutes.)
    case '/api/prs/watch': { if (!sys.DRY_RUN) throw fail(404, 'Not found.'); return send(res, 200, { events: await watchPrs({ board: Array.isArray(body.prs) ? body.prs : [], login: typeof body.login === 'string' ? body.login : null }) }); }
    case '/api/prs/record': {
      const entry = await prRecords.save(body, async t => (await prs.detail(t.repo, t.n, { fresh: true })).headSha);
      broadcast('pr-record', { repo: body.repo, n: body.n }); return send(res, 200, { entry });
    }
    case '/api/prs/record-remove': {
      const result = prRecords.remove(body.repo, body.n, body.id);
      broadcast('pr-record', { repo: body.repo, n: body.n }); return send(res, 200, result);
    }
    // The work board's buttons that change a pull request on GitHub (you press each one yourself).
    case '/api/prs/ready': { const r = await prs.ready(body.repo, body.n); prUpdated(body.repo, body.n); return send(res, 200, r); }
    case '/api/prs/merge': { const r = await prs.merge(body.repo, body.n, { auto: !!body.auto, head: body.head }); prUpdated(body.repo, body.n); return send(res, 200, r); }
    case '/api/prs/merge-cancel': { const r = await prs.cancelAutoMerge(body.repo, body.n); prUpdated(body.repo, body.n); return send(res, 200, r); }
    case '/api/prs/reviewers': { const r = await prs.requestReviewers(body.repo, body.n, body.users); prUpdated(body.repo, body.n); return send(res, 200, r); }
    case '/api/prs/preview': { const r = await prs.askPreview(body.repo, body.n); prUpdated(body.repo, body.n); return send(res, 200, r); }
    case '/api/work/start': return send(res, 200, await startWork(body));
    // Playtest: start one, see its brief first, and a project's saved links and presets.
    case '/api/playtest/start': return send(res, 200, await startPlaytest(body));
    case '/api/playtest/brief': {
      const p = playtestProject(body.cwd), spec = playtestLib.cleanSpec(body.spec);
      return send(res, 200, { ...playtestBrief(p, spec, agentOf(body.provider)), title: playtestLib.titleFor(spec) });
    }
    case '/api/playtest/link': {
      const p = playtestProject(body.cwd);
      if (body.forget) playtests.forgetLink(p.cwd, String(body.url || '')); else playtests.saveLink(p.cwd, { url: body.url, label: typeof body.label === 'string' ? body.label : undefined });
      return send(res, 200, await playtestView(p.cwd));
    }
    case '/api/playtest/preset': {
      const p = playtestProject(body.cwd);
      if (body.forget) playtests.forgetPreset(p.cwd, String(body.id || '')); else playtests.savePreset(p.cwd, { name: body.name, spec: body.spec, id: body.id || null });
      return send(res, 200, await playtestView(p.cwd));
    }
    case '/api/work/setup-fix': return send(res, 200, await setupFix(body, remote));
    case '/api/subagents': return send(res, 200, subagentsView(subagents.save(body)));
    // Skills: fetch a pack for its review sheet (at the PC only: it downloads), and check installed packs
    // for newer releases (a phone sees what's new; what changed is fetched at the PC).
    case '/api/skills/review': {
      if (remote) throw fail(403, 'Add skills at the PC.');
      const text = k => (typeof body[k] === 'string' && body[k] ? body[k] : undefined);
      return send(res, 200, await skillSources.review({ url: text('url'), owner: text('owner'), repo: text('repo'), ref: text('ref'), path: text('path'), skill: text('skill') }));
    }
    case '/api/skills/updates': return send(res, 200, await skillSources.checkUpdates(Array.isArray(body.packs) ? body.packs : null, { download: !remote }));
    // Skills: each change happens at once and comes with an Undo. Only at the PC, not from the phone.
    case '/api/skills/toggle': skillsAtPc(remote); return send(res, 200, skills.setEnabled({ name: body.name, assistant: body.assistant, on: body.on === true, cwd: body.cwd || null }));
    case '/api/skills/mode': skillsAtPc(remote); return send(res, 200, skills.setMode({ name: body.name, mode: body.mode, cwd: body.cwd || null }));
    case '/api/skills/fix': skillsAtPc(remote); return send(res, 200, skills.fix({ action: body.action, path: body.path, name: body.name, mode: body.mode, cwd: body.cwd || null }));
    case '/api/skills/undo': skillsAtPc(remote); return send(res, 200, skills.undo(String(body.id || '')));
    case '/api/skills/remove': skillsAtPc(remote); return send(res, 200, skills.remove({ name: body.name, cwd: body.cwd || null }));
    case '/api/skills/restore': skillsAtPc(remote); return send(res, 200, skills.restore(String(body.id || '')));
    case '/api/skills/trash/empty': skillsAtPc(remote); return send(res, 200, skills.emptyTrash());
    case '/api/skills/pin': skillsAtPc(remote); return send(res, 200, skills.setPinned(String(body.id || ''), body.pinned === true));
    // "Open its folder" from a skill's menu: shows the skill's own folder (not a link to it) in Explorer or Finder.
    case '/api/skills/reveal': {
      skillsAtPc(remote);
      const row = skills.list({ cwd: body.cwd || null }).skills.find(s => s.name === body.name);
      if (!row || !row.path) throw fail(404, 'That skill isn’t installed.');
      return send(res, 200, await sys.revealInExplorer(row.path, false));
    }
    case '/api/skills/install': {
      skillsAtPc(remote);
      const from = skillsFrom(body);
      return send(res, 200, skills.install({ fromDir: from.dir, source: from.source, paths: from.paths || null, skills: body.skills, assistants: body.assistants, scope: body.scope === 'project' ? 'project' : 'all', cwd: body.cwd || null, replace: body.replace === true }));
    }
    case '/api/linear/me': return send(res, 200, await linear.setMe(String(body.id || '')));
    case '/api/linear/key': return send(res, 200, await linear.setKey(typeof body.key === 'string' ? body.key : ''));
    case '/api/connections/cancel': return send(res, 200, { flow: mcpAuth.cancel(body.id) });
    case '/api/connections/reopen': { if (remote) throw fail(403, 'Open the link on this device instead.'); return send(res, 200, { flow: await mcpAuth.reopen(body.id) }); }
    case '/api/race': {
      if (body.action === 'start') { const r = await startRace(body); return send(res, 200, { id: r.id, races: await racesView() }); }
      const r = raceOf(body.id);
      if (r.state !== 'running') throw fail(409, 'That race is over.');
      // One action at a time per race (a double click, or the PC and the phone at once).
      if (raceBusy.has(r.id)) throw fail(409, 'Still working on that race. Try again in a moment.');
      raceBusy.add(r.id);
      try { return await raceAction(r, body, res); } finally { raceBusy.delete(r.id); }
    }
    case '/api/tasks': {
      if (body.action === 'add') {
        const t = tasksLib.validTask(body.task || {}, { projectAt, accounts: config().accounts, codex: codexAll().map(x => ({ id: x.ACCOUNT.id })), codexActive: codexActive().ACCOUNT.id, cursor: config().cursor.enabled ? cursor.accounts() : [] });
        if (t.repeat) { const routine = routineFromTask(t); return send(res, 200, { routine, ...queueSnapshot() }); }
        saveTasks([...taskList, t]);
        runQueue(t).catch(() => {});
        return send(res, 200, { task: t, ...queueSnapshot() });
      }
      const t = taskList.find(x => x.id === body.id);
      if (!t) throw fail(404, 'That task isn’t in the queue any more.');
      const revision = t.revision || 0;
      if (body.revision !== undefined && body.revision !== revision) throw fail(409, 'This task changed in another window. Check the queue and try again.');
      if (body.action === 'remove') {
        saveTasks(taskList.filter(x => x !== t));
        return send(res, 200, queueSnapshot());
      }
      if (['edit', 'retry', 'pause', 'resume'].includes(body.action)) {
        if (body.revision !== revision || t.state !== (body.action === 'retry' ? 'failed' : 'queued')) throw fail(409, 'This task changed. Check the queue and try again.');
        if (startingTask === t && body.action !== 'pause') throw fail(409, 'The chat is already starting.');
        let next;
        if (body.action === 'pause' || body.action === 'resume') {
          const paused = body.action === 'pause';
          if (!!t.paused === paused) throw fail(409, 'This task changed. Check the queue and try again.');
          next = { ...t, paused, revision: revision + 1 };
        } else next = tasksLib.reviseTask(t, body.task);
        saveTasks(taskList.map(x => x === t ? next : x));
        if (!next.paused) runQueue(next).catch(() => {});
        return send(res, 200, { task: next, ...queueSnapshot() });
      }
      if (body.action === 'start') {
        if (t.state !== 'queued') throw fail(409, 'That task has already started.');
        if (t.paused) throw fail(409, 'Resume this task before starting it.');
        if (startingTask === t) throw fail(409, 'The chat is already starting.');
        await runQueue(t, true);
        if (!taskList.includes(t)) throw fail(409, 'The task was changed or removed before it started.');
        if (t.state === 'queued') {
          const why = tasksLib.readyAccount({ ...t, when: 'now' }, queueContext()).why;
          throw fail(409, why === 'room' ? 'No account has room right now. The schedule is unchanged.' : 'No account can start it right now. Please sign in first.');
        }
        return send(res, 200, { task: t, ...queueSnapshot() });
      }
      throw fail(400, 'Unknown queue action.');
    }
    case '/api/web': {
      if (isCodexAccount(body.account)) {
        const ollama = codexById(body.account).ACCOUNT.kind === 'ollama';
        const r = await sys.openWebProfile(ollama ? 'https://ollama.com/settings' : 'https://chatgpt.com/', body.account);
        if (!r.ok && !r.dryRun) throw fail(500, r.error || 'Couldn’t open a browser window.');
        return send(res, 200, r);
      }
      const a = acc.findAccount(c, body.account);
      const r = await sys.openWebProfile('https://claude.ai/new', a.id);
      if (!r.ok && !r.dryRun) throw fail(500, r.error || 'Couldn’t open a browser window.');
      return send(res, 200, r);
    }
    case '/api/openclaw/archive': {
      const r = await openclaw.archive((Array.isArray(body.ids) && body.ids) || (body.id ? [body.id] : []));
      if (!r.ok) throw fail(500, `OpenClaw couldn’t archive that: ${r.error}`);
      sessionsChanged();
      return send(res, 200, r);
    }
    case '/api/openclaw/send': {
      const r = await openclaw.sendMessage(String(body.id || ''), String(body.text || ''));
      if (!r.ok) throw fail(400, `OpenClaw couldn’t send that: ${r.error}`);
      sessionsChanged();
      return send(res, 200, r);
    }
    case '/api/usage/refresh': {
      if (body.account === 'gemini') { if (!gemini.publicState().checked) await gemini.refreshAccount().catch(() => null); await refreshGeminiUsage(0); return send(res, 200, { usage: usage.snapshot() }); }
      if (!body.account) refreshGeminiUsage(0);
      if (isCodexAccount(body.account)) { const x = codexById(body.account); if (x) await x.refreshUsage(); return send(res, 200, { usage: usage.snapshot() }); }
      if (!body.account) refreshAllCodexUsage();
      const list = body.account ? [acc.findAccount(c, body.account)] : c.accounts.filter(a => acc.signInInfo(a).signedIn);
      await Promise.all(list.map(a => usage.refresh(c, a, { maxAgeMs: 0 })));
      return send(res, 200, { usage: usage.snapshot() });
    }
    case '/api/accounts': {
      const name = String(body.name || '').trim();
      if (!/^[\w .'-]{1,40}$/.test(name)) throw fail(400, 'Use 1–40 letters, numbers, spaces, dots or dashes.');
      if (c.accounts.some(a => a.name.toLowerCase() === name.toLowerCase())) throw fail(400, 'An account with that name already exists.');
      const { account, links } = acc.createAccount(c, name);
      save();
      if (links.errors.length) log(`Linking for ${name}: ${links.errors.join('; ')}`);
      broadcast('accounts');
      return send(res, 200, { account: acc.publicAccount(c, account) });
    }
    case '/api/accounts/rename': {
      const a = acc.findAccount(c, body.account);
      const name = String(body.name || '').trim();
      if (!/^[\w .'-]{1,40}$/.test(name)) throw fail(400, 'Use 1–40 letters, numbers, spaces, dots or dashes.');
      if (c.accounts.some(x => x !== a && x.name.toLowerCase() === name.toLowerCase())) throw fail(400, 'Another account already has that name.');
      a.name = name; save(); broadcast('accounts');
      return send(res, 200, { account: acc.publicAccount(c, a) });
    }
    case '/api/accounts/remove': {
      const a = acc.findAccount(c, body.account);
      if (a.isDefault) throw fail(400, 'The main account can’t be removed.');
      c.accounts = c.accounts.filter(x => x.id !== a.id);
      save(); acc.forgetStatus(a.id); usage.forget(a.id); broadcast('accounts');
      return send(res, 200, { ok: true, keptFolder: a.configDir });
    }
    case '/api/accounts/verify': {
      const a = acc.findAccount(c, body.account);
      await acc.verify(c, a, { maxAgeMs: 0 });
      broadcast('accounts');
      return send(res, 200, { account: acc.publicAccount(c, a) });
    }
    case '/api/accounts/lock': {
      const a = acc.findAccount(c, body.account);
      if (!body.lock) { delete a.pinnedOrg; delete a.expectEmail; save(); broadcast('accounts'); return send(res, 200, { account: acc.publicAccount(c, a) }); }
      await acc.verify(c, a, { maxAgeMs: 0 }).catch(() => null);
      const info = acc.signInInfo(a);
      if (!info.signedIn) throw fail(400, 'Sign in first, choosing the account and organization you want to lock to.');
      if (info.authMethod && info.authMethod !== 'claude.ai') throw fail(400, `This account is using ${info.authMethod.replace(/_/g, ' ')}, not a subscription sign-in. Sign in first.`);
      if (a.expectEmail && info.email && !acc.sameEmail(a.expectEmail, info.email)) throw fail(400, `This account is signed in as ${info.email}, not ${a.expectEmail}. Sign in as ${a.expectEmail} first.`);
      if (!info.orgId && !info.kind) throw fail(400, 'Can’t tell which organization this account is signed into yet. Try again in a moment.');
      a.pinnedOrg = { id: info.orgId, name: info.orgName || (info.kind === 'personal' ? 'Personal' : 'Team'), plan: info.plan, kind: info.kind, email: info.email };
      if (info.email) a.expectEmail = info.email;
      save(); broadcast('accounts');
      return send(res, 200, { account: acc.publicAccount(c, a) });
    }
    case '/api/signin': {
      const a = acc.findAccount(c, body.account);
      const email = String(body.email || '').trim();
      if (email && !EMAIL_RE.test(email)) throw fail(400, 'That doesn’t look like an email address.');
      if (email && !acc.sameEmail(email, a.expectEmail)) {
        if (a.pinnedOrg && a.pinnedOrg.email && !acc.sameEmail(a.pinnedOrg.email, email)) delete a.pinnedOrg;
        a.expectEmail = email;
        save(); broadcast('accounts');
      }
      if (!a.isDefault) acc.ensureLinks(c, a);
      const target = email || a.expectEmail;
      const r = await sys.openTerminal(c, a, os.homedir(), target ? `auth login --email ${target}` : 'auth login', 'Sign in');
      if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
      acc.forgetStatus(a.id); usage.forget(a.id);
      watchSignIn(a);
      for (const s of [30, 90, 180]) scheduleUsage(a.id, s * 1000);
      return send(res, 200, r);
    }
    case '/api/signout': {
      const a = acc.findAccount(c, body.account);
      const r = await sys.runClaude(c, a, 'auth logout', { timeoutMs: 30000 });
      acc.forgetStatus(a.id); usage.forget(a.id); scheduleUsageBroadcast();
      await acc.verify(c, a, { maxAgeMs: 0 }).catch(() => null);
      broadcast('accounts');
      if (r.code !== 0 && !sys.DRY_RUN) throw fail(500, `Claude Code couldn’t sign out: ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
      return send(res, 200, { account: acc.publicAccount(c, a) });
    }
    case '/api/codex/login': {
      const inst = codexById(body.account) || codexActive();
      const st = inst.publicState();
      if (st.installed === false) throw fail(409, 'Codex isn’t installed on this PC yet. Open Setup to install it.', 'codex-missing');
      if (st.kind === 'ollama') {
        // Ollama signs in with its own command; open it in a terminal.
        const r = await sys.runInTerminal(c, os.homedir(), 'Ollama sign-in', sys.IS_WIN ? '@echo off\r\nollama signin\r\n' : '#!/bin/sh\nollama signin\n');
        if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
        return send(res, 200, { ollama: true, ...r });
      }
      const r = await inst.login(body.method === 'code' ? 'code' : 'browser');
      return send(res, 200, r);
    }
    case '/api/codex/login-cancel': { await (codexById(body.account) || codexActive()).cancelLogin(); return send(res, 200, { ok: true }); }
    case '/api/codex/accounts': {
      // Adds a Codex account: another ChatGPT sign-in, or Ollama. Its home shares the main one's chats.
      const name = String(body.name || '').trim();
      const kind = body.kind === 'ollama' ? 'ollama' : 'chatgpt';
      if (!/^[\w .'-]{1,40}$/.test(name)) throw fail(400, 'Use 1–40 letters, numbers, spaces, dots or dashes.');
      const list = c.codexAccounts = (c.codexAccounts || []);
      if ([codex.ACCOUNT.name, ...list.map(x => x.name)].some(n => n.toLowerCase() === name.toLowerCase())) throw fail(400, 'A Codex account with that name already exists.');
      let id = `codex-${codexHomes.slug(name)}`;
      // A home left from an account removed earlier is reused, sign-in and all.
      for (let i = 2; list.some(x => x.id === id); i++) id = `codex-${codexHomes.slug(name)}-${i}`;
      list.push({ id, name, kind });
      c.codexActive = id;
      save();
      const inst = codexById(id);
      const links = codexHomes.ensureHome(inst.ACCOUNT, (c.codex && c.codex.home) || codexHomes.MAIN_HOME());
      log(`Added Codex account ${name} (${kind}) at ${inst.ACCOUNT.home}${links.errors.length ? `; couldn’t link ${links.errors.join('; ')}` : ''}`);
      await inst.refreshAccount().catch(() => null);
      broadcast('accounts');
      return send(res, 200, { codex: codexPublic() });
    }
    case '/api/codex/accounts/remove': {
      // Removes it from the list. Its home (and sign-in) stays on disk, like a removed Claude account.
      const list = c.codexAccounts || [];
      const x = list.find(a => a.id === body.id);
      if (!x) throw fail(404, 'That Codex account isn’t in the list.');
      if (Object.values(chats.live()).some(l => l.accountId === x.id && l.state !== 'ended')) throw fail(409, 'A chat is running as this account. Stop it first.');
      c.codexAccounts = list.filter(a => a.id !== x.id);
      if (c.codexActive === x.id) delete c.codexActive;
      save(); codexAll(); usage.forget(x.id);
      broadcast('accounts');
      return send(res, 200, { codex: codexPublic() });
    }
    case '/api/codex/accounts/rename': {
      const name = String(body.name || '').trim();
      if (!/^[\w .'-]{1,40}$/.test(name)) throw fail(400, 'Use 1–40 letters, numbers, spaces, dots or dashes.');
      const x = (c.codexAccounts || []).find(a => a.id === body.id);
      if (!x) throw fail(404, 'Only added Codex accounts can be renamed.');
      x.name = name; save(); codexAll(); broadcast('accounts');
      return send(res, 200, { codex: codexPublic() });
    }
    case '/api/codex/active': {
      const inst = codexById(body.id);
      if (!inst) throw fail(404, 'That Codex account isn’t in the list.');
      if (inst === codex) delete c.codexActive; else c.codexActive = inst.ACCOUNT.id;
      save();
      inst.refreshAccount().then(st => { if (st.signedIn) inst.refreshUsage(); }).catch(() => {});
      broadcast('accounts');
      return send(res, 200, { codex: codexPublic() });
    }
    case '/api/project/crest': {
      const p = projectAt(body.cwd);
      if (!p || !p.exists) throw fail(404, 'That folder isn’t available.');
      const w = projectInfo.setCrest(p.cwd, body.path || null);
      broadcast('project-art', { cwd: p.cwd });
      return send(res, 200, w);
    }
    case '/api/project/banner': {
      const p = projectAt(body.cwd);
      if (!p || !p.exists) throw fail(404, 'That folder isn’t available.');
      const w = projectInfo.info(p.cwd, { maxAgeMs: 0 });
      if (body.path && !w.images.some(i => i.path === body.path) && !board.holds(p.cwd, body.path)) throw fail(400, 'That picture isn’t in this project’s folder.');
      return send(res, 200, projectInfo.setBanner(p.cwd, body.path || null));
    }
    case '/api/project/memory/forget': {
      const p = projectAt(body.cwd), dir = p && sessions.memoryDir(p.cwd);
      if (!dir) throw fail(404, 'That folder isn’t in the list.');
      const r = body.kept ? await memories.bringBack(dir, body.file, body.kept, body.line) : await memories.forget(dir, body.file);
      sessions.invalidate();
      return send(res, 200, r);
    }
    case '/api/board/export': {
      const p = projectAt(body.cwd);
      if (!p || !p.exists) throw fail(404, 'That folder isn’t available.');
      return send(res, 200, await board.exportTo(p.cwd, body.rels));
    }
    case '/api/board/mark': {
      const p = projectAt(body.cwd);
      if (!p || !p.exists) throw fail(404, 'That folder isn’t available.');
      return send(res, 200, board.mark(p.cwd, body.rels, body.mark === undefined ? null : body.mark, body.note));
    }
    case '/api/prompts': {
      if (body.reset) return send(res, 200, { prompts: projectInfo.resetPrompts() });
      if (body.addSet) return send(res, 200, { prompts: projectInfo.addSet(body.addSet) });
      return send(res, 200, { prompts: projectInfo.savePrompts(body.prompts) });
    }
    case '/api/project/create': {
      const made = projectInfo.create({ parent: body.parent, name: body.name, existing: body.existing || null, useExisting: !!body.useExisting });
      log(`${made.created ? 'Created' : 'Added'} project ${made.cwd}`);
      forgetMerged();
      broadcast('sessions');
      return send(res, 200, { ...made, project: projectAt(made.cwd) });
    }
    case '/api/project/forget': {
      const p = projectAt(body.cwd);
      if (!p) throw fail(404, 'That folder isn’t in the list.');
      if (p.sessions.length) throw fail(400, 'This project has chats, so it stays in the list. Its folder isn’t touched either way.');
      projectInfo.forget(p.cwd);
      forgetMerged();
      broadcast('sessions');
      return send(res, 200, { ok: true });
    }
    case '/api/project/pick': {
      const r = await sys.pickFolder(body.start || os.homedir(), body.title || 'Choose a folder');
      if (r.dryRun) return send(res, 200, { unsupported: true });
      if (r.ok === false) throw fail(500, `The folder window couldn’t open: ${r.error}`);
      return send(res, 200, r);
    }
    case '/api/share-copy': {
      const r = shareLib.makeShareCopy({ appDir: APP_DIR, version: APP_VERSION, prompts: body.includePrompts ? projectInfo.prompts() : null });
      log(`Made a copy to share: ${r.path}`);
      if (body.reveal !== false) await sys.revealInExplorer(r.path, true).catch(() => {});
      return send(res, 200, r);
    }
    case '/api/codex/logout': { await (codexById(body.account) || codexActive()).logout(); return send(res, 200, { codex: codexPublic() }); }
    case '/api/codex/check': {
      await Promise.all(codexAll().map(x => x.refreshAccount().catch(() => null)));
      await refreshAllCodexUsage();
      codexSessions(0);
      return send(res, 200, { codex: codexPublic(), usage: usage.snapshot() });
    }
    case '/api/cursor/settings': {
      if (typeof body.enabled === 'boolean') c.cursor.enabled = body.enabled;
      if (body.addAccount) {
        const slug = String(body.addAccount).trim().toLowerCase(), name = String(body.name || slug).trim().slice(0, 60);
        if (!/^[a-z0-9]{1,32}$/.test(slug) || !name) throw fail(400, 'Use letters or digits for the account ID.');
        if (c.cursor.accounts.some(a => a.id === 'cursor-' + slug)) throw fail(409, 'This Cursor account already exists.');
        c.cursor.accounts.push({ id: 'cursor-' + slug, name });
      }
      if (body.removeAccount) {
        const id = String(body.removeAccount);
        if (!c.cursor.accounts.some(a => a.id === id)) throw fail(400, 'Choose a named Cursor account.');
        if (chats.forAccount(id)) throw fail(409, 'Close this account’s Cursor chats before removing it.');
        c.cursor.accounts = c.cursor.accounts.filter(a => a.id !== id);
      }
      save(); forgetMerged(); broadcast('accounts'); broadcast('sessions');
      if (c.cursor.enabled && !body.removeAccount) await cursor.refreshAccount(body.addAccount ? 'cursor-' + String(body.addAccount).toLowerCase().trim() : 'cursor');
      return send(res, 200, { cursor: cursor.publicState() });
    }
    case '/api/cursor/logout': {
      if (body.account && body.account !== 'cursor') throw fail(400, 'Remove the named account in Setup.');
      if (chats.forAccount('cursor')) throw fail(409, 'Close the primary account’s Cursor chats before signing out.');
      if (sys.DRY_RUN) return send(res, 200, { dryRun: true, how: 'Cursor Agent', script: 'agent logout' });
      const result = await cursorLib.run(cursorLib.spawnAgent, ['logout'], os.homedir(), 'cursor');
      if (result.code !== 0) throw fail(409, 'Cursor Agent could not sign out.');
      await cursor.refreshAccount('cursor');
      return send(res, 200, { cursor: cursor.publicState() });
    }
    case '/api/cursor/check': {
      await cursor.refreshAccount(body.account || 'cursor');
      return send(res, 200, { cursor: cursor.publicState() });
    }
    case '/api/cursor/editor': {
      const p = projectAt(body.cwd);
      if (!p?.exists) throw fail(404, 'Choose an existing project.');
      if (sys.DRY_RUN) return send(res, 200, { dryRun: true, how: 'Cursor editor' });
      const exe = sys.IS_WIN ? [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'cursor', 'Cursor.exe'), process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Cursor', 'Cursor.exe')].find(x => x && fs.existsSync(x)) : 'open';
      if (!exe) throw fail(404, 'Install the Cursor editor to open this project in it.');
      const result = await sys.spawnDetached(exe, sys.IS_WIN ? [p.cwd] : ['-a', 'Cursor', p.cwd]);
      if (!result.ok) throw fail(500, 'Could not open the Cursor editor.');
      return send(res, 200, { ok: true });
    }
    case '/api/cursor/install': {
      if (cursorLib.binary()) return send(res, 200, { installed: true });
      const script = sys.IS_WIN ? '@echo off\r\npowershell.exe -NoProfile -Command "irm \'https://cursor.com/install?win32=true\' | iex"\r\n' : '#!/bin/sh\ncurl -fsSL https://cursor.com/install | bash\n';
      return send(res, 200, await sys.runInTerminal(c, os.homedir(), 'Install Cursor Agent', script));
    }
    case '/api/cursor/login':
    case '/api/cursor/mcp': {
      if (!c.cursor.enabled) throw fail(409, 'Turn on Cursor in Setup.');
      let args = ['login'], cwd = os.homedir(), id = body.account || 'cursor';
      cursor.account(id);
      if (route.endsWith('/mcp')) {
        if (!['login', 'enable', 'disable'].includes(body.action) || !rulesLib.NAME.test(body.name) || body.name.startsWith('-')) throw fail(400, 'Choose a configured Cursor MCP server.');
        if (body.cwd) { const p = projectAt(body.cwd); if (!p?.exists) throw fail(404, 'Choose an existing project.'); cwd = p.cwd; }
        if (!cursorTools(cwd).some(s => s.name === body.name)) throw fail(404, 'Cursor does not have that MCP server.');
        args = ['mcp', body.action, body.name];
      } else if (id !== 'cursor') throw fail(400, 'Named accounts use their own user API key.');
      if (sys.DRY_RUN) return send(res, 200, { dryRun: true, how: 'Cursor Agent', script: 'agent ' + args.join(' ') });
      if (args.includes('login')) {
        cursor.beginLogin(args, cwd, id);
        return send(res, 200, { started: true });
      }
      const result = await cursorLib.run(cursorLib.spawnAgent, args, cwd, id);
      if (result.code !== 0) throw fail(409, 'Cursor could not change this MCP server. Check its configuration in Cursor.');
      return send(res, 200, { done: true });
    }
    case '/api/gemini/settings': {
      if (typeof body.enabled === 'boolean') c.gemini.enabled = body.enabled;
      if (body.command !== undefined) {
        const cmd = String(body.command).trim();
        if (!cmd || /["\r\n%&|<>^]/.test(cmd)) throw fail(400, 'Enter the full path to agy.exe (or just “agy”).');
        c.gemini.command = cmd;
      }
      if (body.apiKeyFile !== undefined) {
        const file = String(body.apiKeyFile || '').trim();
        if (file && (!path.isAbsolute(file) || /[\r\n]/.test(file))) throw fail(400, 'Use an absolute path to the Gemini API key file.');
        c.gemini.apiKeyFile = file || null;
      }
      if (body.apiModel !== undefined) {
        const model = String(body.apiModel || '').trim();
        if (model && !/^[\w.-]{2,80}$/.test(model)) throw fail(400, 'Enter a valid Gemini model ID.');
        c.gemini.apiModel = model || null;
      }
      if (body.apiModelLabel !== undefined) c.gemini.apiModelLabel = String(body.apiModelLabel || '').trim().slice(0, 100) || null;
      // How its chats run (lib/gemini.js open): a live session (asks mid-reply, has the app's browser) or headless runs.
      if (body.transport !== undefined) {
        if (!['acp', 'stream'].includes(body.transport)) throw fail(400, 'Choose a live session or headless runs.');
        c.gemini.transport = body.transport;
      }
      save();
      geminiRows.at = 0;
      const st = c.gemini.enabled ? await gemini.refreshAccount() : gemini.publicState();
      broadcast('accounts'); broadcast('sessions');
      return send(res, 200, { gemini: st });
    }
    case '/api/gemini/check': return send(res, 200, { gemini: await gemini.refreshAccount() });
    case '/api/gemini/login': return send(res, 200, await gemini.login(c));
    case '/api/gemini/install': {
      const r = await sys.runInTerminal(c, os.homedir(), 'Install the Antigravity CLI', sys.IS_WIN
        ? '@echo off\r\ntitle Install the Antigravity CLI\r\necho Installing Google\'s Antigravity CLI (agy)...\r\npowershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://antigravity.google/cli/install.ps1 | iex"\r\necho.\r\necho Done. Close this window and click Check again in Session Switcher.\r\npause\r\n'
        : '#!/bin/sh\necho "Installing Google\'s Antigravity CLI (agy)..."\ncurl -fsSL https://antigravity.google/cli/install.sh | bash\necho\necho "Done. Close this window and click Check again in Session Switcher."\n');
      return send(res, 200, r);
    }
    case '/api/codex/settings': {
      if (typeof body.enabled === 'boolean') c.codex.enabled = body.enabled;
      if (body.command !== undefined) {
        const cmd = String(body.command).trim();
        if (!cmd || /["\r\n%&|<>^]/.test(cmd)) throw fail(400, 'Enter the full path to codex.cmd (or just “codex”).');
        c.codex.command = cmd;
      }
      save();
      for (const x of codexAll()) x.stop();
      setTimeout(() => { if (config().codex.enabled) for (const x of codexAll()) x.refreshAccount().then(st => { if (st.signedIn) x.refreshUsage(); }).catch(() => {}); broadcast('accounts'); broadcast('sessions'); }, 200);
      return send(res, 200, { codex: c.codex });
    }
    // Claude Code, with Anthropic's own installer, in a terminal window you can watch.
    case '/api/claude/install': {
      const r = await sys.runInTerminal(c, os.homedir(), 'Install Claude Code', sys.IS_WIN
        ? '@echo off\r\ntitle Install Claude Code\r\necho Installing Claude Code (Anthropic)...\r\npowershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"\r\necho.\r\necho Done. Close this window and click Check again in Session Switcher.\r\npause\r\n'
        : '#!/bin/sh\necho "Installing Claude Code (Anthropic)..."\ncurl -fsSL https://claude.ai/install.sh | bash\necho\necho "Done. Close this window and click Check again in Session Switcher."\n');
      return send(res, 200, r);
    }
    case '/api/codex/install': {
      const r = await sys.runInTerminal(c, os.homedir(), 'Install Codex', sys.IS_WIN
        ? '@echo off\r\ntitle Install Codex\r\necho Installing Codex (OpenAI)...\r\ncall npm install -g @openai/codex\r\necho.\r\necho Done. Close this window and click Check again in Session Switcher.\r\n'
        : '#!/bin/sh\necho "Installing Codex (OpenAI)..."\nnpm install -g @openai/codex\necho\necho "Done. Close this window and click Check again in Session Switcher."\n');
      return send(res, 200, r);
    }
    // Updates: Codex to the newest on npm (new models need a newer Codex), Gemini by its own updater.
    // A running chat holds the program open, which can stop the update on Windows: the window says
    // so, and the answer says how many are running here.
    case '/api/codex/update': {
      const running = [...chats.chats.values()].filter(x => x.provider === 'codex' && x.state !== 'ended').length;
      const r = await sys.runInTerminal(c, os.homedir(), 'Update Codex', sys.IS_WIN
        ? '@echo off\r\ntitle Update Codex\r\necho Updating Codex (OpenAI) to the newest version...\r\ncall npm install -g @openai/codex@latest\r\necho.\r\necho If it says EBUSY or EPERM, a Codex chat is still running: stop it in Session Switcher, then click Update Codex again.\r\necho Done. Close this window. New Codex chats use the new version; open ones do once they start again.\r\n'
        : '#!/bin/sh\necho "Updating Codex (OpenAI) to the newest version..."\nnpm install -g @openai/codex@latest\necho\necho "Done. Close this window. New Codex chats use the new version; open ones do once they start again."\n');
      sys.forget(`version:codex:${sys.codexCommand(c)}`);
      return send(res, 200, { ...r, running });
    }
    case '/api/gemini/update': {
      const running = [...chats.chats.values()].filter(x => x.provider === 'gemini' && x.state !== 'ended').length;
      const agy = geminiLib.agyPath(gemini.command());
      const r = await sys.runInTerminal(c, os.homedir(), 'Update Gemini', sys.IS_WIN
        ? `@echo off\r\ntitle Update Gemini\r\necho Updating Google's Antigravity CLI (agy)...\r\n"${agy}" update\r\necho.\r\necho If it couldn't replace agy, a Gemini chat is still running: stop it in Session Switcher, then click Update Gemini again.\r\necho Done. Close this window and click Check again under Gemini in Setup.\r\n`
        : `#!/bin/sh\necho "Updating Google's Antigravity CLI (agy)..."\n"${agy}" update\necho\necho "Done. Close this window and click Check again under Gemini in Setup."\n`);
      return send(res, 200, { ...r, running });
    }
    case '/api/open': {
      if (body.provider === 'cursor' || isCursorId(body.sessionId)) throw noCursorTerminal();
      if (body.provider === 'gemini' || isGeminiId(body.sessionId)) {
        const g = geminiChat(body.sessionId);
        if (!g.project.exists) throw fail(400, `The folder ${g.project.cwd} no longer exists, so this chat can’t be opened there.`);
        if (chats.bySession(g.session.id)) throw fail(409, 'This chat is open in Session Switcher’s chat window. Stop it there first.', 'live');
        if (!gemini.publicState().checked) await gemini.refreshAccount().catch(() => null);
        requireGeminiReady();
        const r = await sys.openAgyTerminal(c, geminiLib.agyPath(c.gemini.command), g.project.cwd, g.session.id, (g.session.title || '').slice(0, 32));
        if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
        sessions.recordLaunch(g.session.id, geminiLib.ACCOUNT, 'resume');
        broadcast('sessions');
        return send(res, 200, r);
      }
      if (body.provider === 'codex' || isCodexId(body.sessionId)) {
        const inst = codexForThread(body.sessionId, body.account);
        requireCodexSignedIn(inst);
        const mode = body.mode === 'fork' ? 'fork' : 'resume';
        const cx = codexFind(body.sessionId);
        if (!cx) throw fail(404, 'That Codex chat isn’t in the list any more.');
        if (!cx.exists) throw fail(400, `The folder ${cx.cwd} no longer exists, so this chat can’t be opened there.`);
        if (chats.bySession(cx.thread.id) && mode === 'resume') throw fail(409, 'This chat is open in Session Switcher’s chat window. Stop it there first.', 'live');
        const r = await sys.openCodexTerminal(inst.config(), cx.cwd, `${mode} ${cx.thread.id}`, (cx.session && cx.session.title || '').slice(0, 32));
        if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
        sessions.recordLaunch(cx.thread.id, inst.ACCOUNT, mode);
        broadcast('sessions');
        return send(res, 200, r);
      }
      const a = acc.findAccount(c, body.account);
      const mode = ['resume', 'fork', 'desktop'].includes(body.mode) ? body.mode : 'resume';
      const { project, session } = sessions.find(body.sessionId);
      if (!project.exists) throw fail(400, `The folder ${project.cwd} no longer exists, so this chat can’t be opened there.`);
      if (mode === 'desktop') {
        const v = await sys.claudeVersion(c).catch(() => ({}));
        if (!v.found) throw fail(400, 'Claude Code isn’t available. Check Setup.');
        if (!sys.versionAtLeast(v.version, DESKTOP_MIN)) throw fail(400, `Opening a chat in the desktop app needs Claude Code ${DESKTOP_MIN} or later; you have ${v.version}. Use “Update Claude Code” in Setup.`);
        const r = await sys.runHidden(c, mainAccount(), project.cwd, `--desktop --resume ${session.id}`);
        if (!r.ok && !r.dryRun) throw fail(500, `The desktop app didn’t open the chat: ${r.error}`);
        sessions.recordLaunch(session.id, mainAccount(), 'desktop');
        broadcast('sessions');
        return send(res, 200, r);
      }
      await guarded(a);
      const liveHere = chats.bySession(session.id);
      if (liveHere && mode === 'resume') throw fail(409, `This chat is open in Session Switcher’s chat window (as ${liveHere.account.name}). Stop it there first, or use “Move to a terminal” in the chat’s menu.`, 'live');
      if (!body.force && mode === 'resume') {
        const now = await sys.runningSessions().catch(() => ({}));
        running = now;
        const pids = now[session.id.toLowerCase()];
        if (pids) throw fail(409, `This chat is already open in the Claude app or a terminal (process ${pids.join(', ')}). Close it there first: two copies of one chat mix up its history.`, 'running');
      }
      const prepared = acc.prepareForLaunch(c, a);
      const args = mode === 'fork' ? `--resume ${session.id} --fork-session` : `--resume ${session.id}`;
      const r = await sys.openTerminal(c, a, project.cwd, args, session.title.slice(0, 32));
      if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
      sessions.recordLaunch(session.id, a, mode);
      broadcast('sessions');
      log(`Opened ${session.id} (${mode}) as ${a.name} via ${r.how}`);
      return send(res, 200, { ...r, note: prepareSummary(prepared) });
    }
    case '/api/new': {
      if (body.provider === 'cursor') throw noCursorTerminal();
      if (body.provider === 'codex') {
        const inst = codexById(body.account) || codexActive();
        requireCodexSignedIn(inst);
        const p = projectAt(body.cwd);
        if (!p) throw fail(404, 'That folder isn’t in the list.');
        if (!p.exists) throw fail(400, `The folder ${p.cwd} no longer exists.`);
        const r = await sys.openCodexTerminal(inst.config(), p.cwd, '', 'New chat');
        if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
        return send(res, 200, r);
      }
      const a = acc.findAccount(c, body.account);
      const p = projectAt(body.cwd);
      if (!p) throw fail(404, 'That folder isn’t in the list.');
      if (!p.exists) throw fail(400, `The folder ${p.cwd} no longer exists.`);
      await guarded(a);
      const prepared = acc.prepareForLaunch(c, a);
      const r = await sys.openTerminal(c, a, p.cwd, '', 'New chat');
      if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
      return send(res, 200, { ...r, note: prepareSummary(prepared) });
    }
    case '/api/command': {
      if (body.provider === 'cursor' || isCursorId(body.sessionId)) throw noCursorTerminal();
      if (body.provider === 'gemini' || isGeminiId(body.sessionId)) {
        const g = geminiChat(body.sessionId);
        return send(res, 200, { command: sys.agyManualCommand(geminiLib.agyPath(c.gemini.command), g.project.cwd, g.session.id) });
      }
      if (body.provider === 'codex' || isCodexId(body.sessionId)) {
        const cx = codexFind(body.sessionId);
        if (!cx) throw fail(404, 'That Codex chat isn’t in the list any more.');
        // As the account it'd open as (its own Codex home), as /api/open does, not the main one.
        return send(res, 200, { command: sys.codexManualCommand(codexForThread(cx.thread.id, body.account).config(), cx.cwd, `${body.mode === 'fork' ? 'fork' : 'resume'} ${cx.thread.id}`) });
      }
      const a = acc.findAccount(c, body.account);
      let cwd, args = '';
      if (body.sessionId) {
        const { project, session } = sessions.find(body.sessionId);
        cwd = project.cwd;
        args = body.mode === 'fork' ? `--resume ${session.id} --fork-session` : `--resume ${session.id}`;
      } else {
        const p = projectAt(body.cwd);
        if (!p) throw fail(404, 'That folder isn’t in the list.');
        cwd = p.cwd;
      }
      return send(res, 200, { command: sys.manualCommand(c, a, cwd, args) });
    }
    case '/api/reveal': {
      if (body.path) { const f = filesLib.locate(fileBase(body), body.path); return send(res, 200, await sys.revealInExplorer(f.path, f.isFile)); }
      if (body.sessionId) return send(res, 200, await sys.revealInExplorer(sessions.fileFor(body.sessionId), true));
      const p = projectAt(body.cwd);
      if (!p || !p.exists) throw fail(404, 'That folder isn’t available.');
      return send(res, 200, await sys.revealInExplorer(p.cwd, false));
    }
    // A web page on this computer (a site you built), in your own browser. Only pages: nothing runs.
    // A file of words, in the program this computer uses for them. Nothing that could run opens this way.
    case '/api/file/editor': {
      const f = filesLib.locate(fileBase(body), body.path);
      if (!f.isFile || !/\.(md|markdown|mdx|txt|json|csv|tsv|log|ya?ml|toml|xml|ini|cfg|css|scss)$/i.test(f.path)) throw fail(400, 'Only a text file opens this way.');
      return send(res, 200, await sys.revealInExplorer(f.path, false));
    }
    // A web page, for the frame beside a chat: its folder served on this computer, only to this page.
    case '/api/file/preview': {
      const f = filesLib.locate(fileBase(body), body.path);
      if (!f.isFile || !/\.html?$/i.test(f.path)) throw fail(400, 'Only a web page (.html) can be shown beside a chat.');
      return send(res, 200, { url: await sitePreview.urlFor(f.path) });
    }
    case '/api/file/browser': {
      const f = filesLib.locate(fileBase(body), body.path);
      if (!f.isFile || !/\.html?$/i.test(f.path)) throw fail(400, 'Only a web page (.html) opens in the browser.');
      return send(res, 200, await sys.revealInExplorer(f.path, false));
    }
    case '/api/chat/rename': {
      if (isCursorId(body.sessionId)) { const title = cursor.rename(body.sessionId, body.name); const live = chats.bySession(body.sessionId); if (live) live.title = title; broadcast('sessions'); return send(res, 200, { title }); }
      if (isGeminiId(body.sessionId)) {
        const title = gemini.rename(body.sessionId, body.name);
        const live = chats.bySession(body.sessionId); if (live) live.title = title;
        geminiRows.at = 0; broadcast('sessions');
        liteStore.setChats([body.sessionId], { titleLocked: true });
        return send(res, 200, { title });
      }
      if (isCodexId(body.sessionId)) {
        await codex.rename(body.sessionId, body.name);
        liteStore.setChats([body.sessionId], { titleLocked: true });
        codexSessions(0);
        return send(res, 200, { title: body.name });
      }
      const title = sessions.rename(body.sessionId, body.name);
      liteStore.setChats([body.sessionId], { titleLocked: true });
      broadcast('sessions');
      return send(res, 200, { title });
    }
    case '/api/commander/open': return send(res, 200, await openCommander(c, body));
    case '/api/aide/settings': { aide.settings(body); broadcast('aide'); return send(res, 200, aideView()); }
    case '/api/aide/notes': { const result = aide.setNotes(String(body.group || 'general'), body.text, body.version); broadcast('aide'); return send(res, 200, result); }
    case '/api/aide/open': return send(res, 200, await aideOpen(c, body));
    case '/api/aide/rename': { if (!aide.rename(String(body.group || ''), body.name)) throw fail(400, 'That group can’t be renamed.'); broadcast('aide'); return send(res, 200, aideView()); }
    case '/api/aide/move': { aide.move(String(body.id || ''), String(body.group || '')); broadcast('aide'); return send(res, 200, aideView()); }
    case '/api/aide/forget': { aide.forget(String(body.id || '')); broadcast('aide'); return send(res, 200, aideView()); }
    case '/api/commander/settings': {
      const ch = {};
      if (body.accountId !== undefined) ch.accountId = acc.findAccount(c, body.accountId).id;
      if (typeof body.allowApprove === 'boolean') ch.allowApprove = body.allowApprove;
      organize.setCommander(ch);
      log(`Commander settings: ${JSON.stringify(ch)}`);
      broadcast('organize', orgView());
      return send(res, 200, orgView().commander);
    }
    case '/api/commander/tool/send': return send(res, 200, await commanderSend(c, String(body.id || ''), body.text));
    case '/api/commander/tool/keep': {
      const minutes = Number(body.minutes);
      if (!Number.isFinite(minutes) || minutes < 0) throw fail(400, 'Say how many minutes from now, or 0 to turn it off.');
      // Off needs nothing opened.
      if (!minutes) return send(res, 200, { ok: true, off: keepWorking.stop(String(body.id || '')) });
      const { chat } = await chatForCommander(c, String(body.id || ''));
      const lead = pairs.leadOf(chat), id = keepOwnId(lead);
      if (!id) throw fail(409, 'That chat isn’t its own conversation until its first reply. Try again after that.');
      cmdNote(lead, `The Commander asked this chat to keep working for ${minutes} minutes.`);
      const keep = keepWorking.start({ id, until: Date.now() + minutes * 60e3, quietMinutes: Number(body.quiet), note: body.note });
      scheduleActivity();
      return send(res, 200, { ok: true, title: lead.title, until: new Date(keep.until).toISOString(), checkInAfterQuietMinutes: keep.quietMinutes });
    }
    case '/api/commander/tool/answer': return send(res, 200, commanderAnswer(String(body.id || ''), { decision: body.decision, requestId: body.requestId ? String(body.requestId) : null, reason: typeof body.reason === 'string' ? body.reason.slice(0, 2000) : '' }));
    case '/api/name-ideas': return send(res, 200, await nameIdeas(String(body.id || '')));
    // Your older chats that only have their first words: the latest of them, a few at a time.
    case '/api/chats/name-older': {
      const account = namingAccount(null);
      if (!account) throw fail(409, 'Sign in to a Claude account first: it’s what names them.');
      const unnamed = sessionsWithCodex().projects.flatMap(p => p.sessions.filter(s => s.provider !== 'openclaw' && !s.renamed && namedByFirstWords(s) && (s.firstPrompt || s.preview)).map(s => ({ s, p })))
        .sort((x, y) => y.s.updated - x.s.updated);
      const limit = Math.max(1, Math.min(100, Number(body.limit) || 40));
      let queued = 0;
      for (const { s, p } of unnamed) {
        if (queued >= limit) break;
        if (namer.note({ id: s.id, first: s.firstPrompt || s.preview, reply: '', folder: p.name, account }, { later: true })) queued++;
      }
      return send(res, 200, { queued, more: Math.max(0, unnamed.length - queued) });
    }
    case '/api/side-chat': return send(res, 200, await startSideChat(c, String(body.id || ''), body.text));
    case '/api/commander/tool/sub': return send(res, 200, await commanderSub(c, String(body.parent || ''), body.task, body.includeContext !== false));
    case '/api/organize': {
      // Groups you made: create, rename, reorder, collapse, remove, and moving chats between them.
      const a = String(body.action || '');
      let made = null;
      if (a === 'create') { made = organize.create(body.name); if (body.chat) organize.move(body.chat, made.id); }
      else if (a === 'rename') organize.rename(body.id, body.name);
      else if (a === 'remove') organize.remove(body.id);
      else if (a === 'collapse') organize.collapse(body.id, body.collapsed);
      else if (a === 'reorder') organize.reorder(body.id, { step: body.step || 0, to: body.to });
      else if (a === 'move') organize.move(body.chat, body.id || null);
      else if (a === 'unlink') organize.unlink(body.chat);
      else throw fail(400, 'Unknown change.');
      broadcast('organize', orgView());
      return send(res, 200, { ...orgView(), made });
    }
    // The page's own slips (from this PC or a paired phone), and putting problems away.
    case '/api/selfcheck': {
      if (remote) throw fail(403, 'Run it from the PC.');
      runSelfCheck('asked').catch(err => log(`Self-check failed to run: ${err.message}`));
      return send(res, 200, { running: true, last: selfCheck });
    }
    case '/api/problems': {
      if (body.clear) { problems = body.clear === 'all' ? [] : problems.filter(p => p.id !== body.clear); clearTimeout(problemsTimer); try { store.writeJsonAtomic(PROBLEMS_FILE, { version: APP_VERSION, problems }); } catch { /* read-only */ } return send(res, 200, { ok: true }); }
      noteProblem(remote ? 'Phone' : 'Page', String(body.message || ''), String(body.stack || ''));
      return send(res, 200, { ok: true });
    }
    case '/api/draft': {
      const id = String(body.id || '').toLowerCase();
      if (!/^[\w-]{8,80}$/.test(id)) throw fail(400, 'Which chat?');
      const text = typeof body.text === 'string' ? body.text.slice(0, 100000) : '';
      const at = Number(body.at);
      const saved = setDraft(id, text, Number.isSafeInteger(at) && at > 0 ? at : Date.now());
      return send(res, 200, { ok: true, saved });
    }
    case '/api/alerts/claim': {
      const id = typeof body.id === 'string' ? body.id.slice(0, 300) : '';
      if (!id) throw fail(400, 'Which alert?');
      return send(res, 200, { ring: claimAlert(id) });
    }
    case '/api/chat/done': {
      // Done (off the lists until it's used again) or not done.
      if (!/^[\w-]{8,80}$/.test(String(body.id || ''))) throw fail(400, 'Which chat?');
      chatPrefs.setDone(String(body.id), !!body.done);
      if (body.done) keepWorking.stop(String(body.id));   // done means done
      return send(res, 200, { doneMarks: chatPrefs.doneMarks() });
    }
    case '/api/chats/done': {
      // Several at once (the Headless runs page): each done, or each back.
      const ids = chatIdsOf(body);
      if (typeof body.done !== 'boolean') throw fail(400, 'Done or not?');
      for (const id of ids) { chatPrefs.setDone(id, body.done); if (body.done) keepWorking.stop(id); }
      return send(res, 200, { doneMarks: chatPrefs.doneMarks() });
    }
    case '/api/chats/headless': {
      // Into Headless runs (on: true), back with your chats (false), or back to how each began (null). `was` is what
      // you'd said about each before, for Undo.
      const ids = chatIdsOf(body);
      if (![true, false, null].includes(body.on)) throw fail(400, 'In or out?');
      const was = chatPrefs.headlessSaid(ids);
      for (const id of ids) chatPrefs.setHeadless(id, body.on);
      forgetMerged(); broadcast('sessions'); scheduleActivity();
      return send(res, 200, { ok: true, changed: ids.length, was });
    }
    case '/api/full-access': {
      // Full access for every agent, on or off, for the open chats now and every one after.
      if (typeof body.on !== 'boolean') throw fail(400, 'Say on or off.');
      c.prefs.fullAccess = body.on;
      save();
      const r = await applyFullAccess(body.on);
      log(`Full access ${body.on ? 'on' : 'off'}: ${r.switched} chats switched, ${r.back} back, ${r.backLater} back after their reply, ${r.allowed} requests allowed, ${r.failed} couldn’t change.`);
      broadcast('accounts', {});   // every window shows it (they reload their settings)
      return send(res, 200, { on: body.on, ...r, prefs: c.prefs });
    }
    case '/api/prefs': {
      const p = c.prefs;
      // Tidy up: chats with nothing new for this many days count as done (0: never).
      if (body.autoDone !== undefined) { const d = Number(body.autoDone); if (![0, 3, 7, 14, 30].includes(d)) throw fail(400, 'Unknown choice.'); p.autoDone = d; }
      if (body.terminal !== undefined) { if (!acc.TERMINALS.includes(body.terminal)) throw fail(400, 'Unknown terminal choice.'); p.terminal = body.terminal; }
      for (const k of ['syncSettings', 'syncState', 'cleanEnv', 'appWindow', 'autoSwitch', 'autoReview', 'nightlyCheck', 'autoName', 'latitudeReadsClaude', 'latitudeReadsCodex', 'latitudeReadsGemini', 'prNotices', 'headlessApart']) if (typeof body[k] === 'boolean') p[k] = body[k];
      if (body.autoName === true) setImmediate(() => namer.resume());
      if (body.openIn !== undefined) { if (!['app', 'terminal'].includes(body.openIn)) throw fail(400, 'Unknown choice.'); p.openIn = body.openIn; }
      // Which browser chats get (lib/browser.js browserPref).
      if (body.browser !== undefined) { if (!['app', 'chrome', 'both', 'off'].includes(body.browser)) throw fail(400, 'Unknown choice.'); p.browser = body.browser; }
      if (body.claudeMode !== undefined) { if (!chatLib.MODES.includes(body.claudeMode)) throw fail(400, 'Unknown mode.'); p.claudeMode = body.claudeMode; }
      if (body.cursorMode !== undefined) { if (!cursorLib.MODES.some(m => m.value === body.cursorMode)) throw fail(400, 'Unknown mode.'); p.cursorMode = body.cursorMode; }
      if (body.codexMode !== undefined) { if (!codexLib.MODES.some(m => m.value === body.codexMode)) throw fail(400, 'Unknown mode.'); p.codexMode = body.codexMode; }
      if (body.geminiMode !== undefined) { if (!fullAccess.GEMINI_MODES.includes(body.geminiMode)) throw fail(400, 'Unknown mode.'); p.geminiMode = body.geminiMode; }
      if (body.claudeCommand !== undefined) {
        const cmd = String(body.claudeCommand).trim();
        if (!cmd || /["\r\n%&|<>^]/.test(cmd)) throw fail(400, `Enter the full path to ${sys.IS_WIN ? 'claude.exe' : 'claude'} (or just “claude”).`);
        c.claudeCommand = cmd;
        sys.forget(`version:${cmd}`);
      }
      save();
      return send(res, 200, { prefs: c.prefs, claudeCommand: c.claudeCommand });
    }
    case '/api/fix-sharing': {
      const a = acc.findAccount(c, body.account);
      const result = acc.fixSharing(c, a);
      log(`Fix sharing for ${a.name}: ${JSON.stringify(result)}`);
      broadcast('accounts'); sessionsChanged();
      return send(res, 200, result);
    }
    case '/api/update-claude': {
      const r = await sys.openTerminal(c, mainAccount(), os.homedir(), 'update', 'Update');
      sys.forget(`version:${c.claudeCommand}`);
      if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
      return send(res, 200, r);
    }
    case '/api/shortcut': {
      const r = await sys.createDesktopShortcut(APP_DIR);
      if (!r.ok && !r.dryRun) throw fail(500, r.error);
      return send(res, 200, r);
    }
    case '/api/phone': {
      // Turns phone access on or off, or changes its port.
      const p = c.prefs.phone = { enabled: false, port: remoteLib.DEFAULT_PORT || 4788, ...(c.prefs.phone || {}) };
      if (typeof body.enabled === 'boolean') p.enabled = body.enabled;
      if (body.port !== undefined) {
        const port = Number(body.port);
        if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === PORT) throw fail(400, `Pick a port from 1024 to 65535, other than ${PORT}.`);
        p.port = port;
      }
      save();
      const st = await phone.sync();
      if (!p.enabled) phone.cancelPairing();
      return send(res, 200, st);
    }
    case '/api/phone/pair': {
      const st = phone.status();
      if (!st.listening) throw fail(409, 'Turn phone access on first.');
      return send(res, 200, { ...phone.startPairing(), status: phone.status() });
    }
    case '/api/phone/firewall': {
      const r = await firewallLib.fix(sys, { program: process.execPath, port: phone.status().port, alsoPrivate: !!body.alsoPrivate, log });
      fwCache = null;
      if (r.declined) throw fail(400, 'Nothing was changed (the administrator prompt was answered No).');
      return send(res, 200, { ...r, status: await firewallLib.status(sys, { program: process.execPath, port: phone.status().port }) });
    }
    case '/api/phone/pair-cancel': phone.cancelPairing(); return send(res, 200, phone.status());
    case '/api/phone/forget': phone.forget(String(body.id || '')); pushes.forgetDevice(String(body.id || '')); for (const w of appWatchers) if (w.device.id === String(body.id || '')) { appWatchers.delete(w); try { w.res.end(); } catch { /* gone */ } } return send(res, 200, { ...phone.status(), pushPhones: pushes.count() });
    case '/api/quit': {
      send(res, 200, { ok: true });
      log('Quit from the app.');
      // For an update, the open chats come back when the new version starts, as after a restart.
      if (body.forUpdate) { try { writeOpenChats(); store.writeJsonAtomic(RESTART_FILE, { at: Date.now(), from: process.pid, forUpdate: true }); handOver(); } catch (err) { log(`Couldn’t keep the open chats for the update: ${err.message}`); } }
      else toShell({ type: 'quit' });
      // Replaced by a newer copy (lib/handover.js): chats the keeper holds carry on into it.
      if (body.handOver && !body.forUpdate) { await settleForHandover(2000); handOver(); }
      chatPrefs.flush(); organize.flush();
      phone.stop();
      routines.stop();
      stopForQuit();
      for (const x of codexAll()) if (!(handingOver && x.serverSnapshot())) x.stop(true);
      exitAfterStop();
      return;
    }
  }
  throw fail(404, 'Not found.');
}

// ---------- the Commander ----------
// Companion's chats, wherever each assistant keeps them, and one that's just begun.
function aideRows() {
  const out = [];
  for (const p of sessions.scan().projects) if (aide.isHere(p.cwd)) for (const s of p.sessions) out.push({ id: s.id, title: s.title, provider: 'claude', updated: s.updated });
  for (const t of [...codexSessions(), ...geminiSessions(), ...cursor.list()]) if (aide.isHere(t.cwd)) out.push({ id: t.id, title: t.title, provider: t.provider, updated: t.updated });
  for (const ch of chats.chats.values()) {
    if (!ch.aide || !ch.sessionId || ch.state === 'ended') continue;
    const had = out.find(r => r.id.toLowerCase() === ch.sessionId.toLowerCase());
    const at = ch.activity && ch.activity.lastEventAt ? Date.parse(ch.activity.lastEventAt) || 0 : 0;
    if (had) { had.updated = Math.max(had.updated || 0, at); had.live = ch.key; } else out.push({ id: ch.sessionId, title: ch.title, provider: ch.provider || 'claude', updated: at || Date.now(), live: ch.key });
  }
  return out;
}
const aideReady = provider => (provider === 'cursor' ? !!(cursor.publicState().enabled && cursor.publicState().signedIn) : provider === 'codex' ? (s => !!(s.enabled && s.signedIn))(codexActive().publicState()) : provider === 'gemini' ? (s => !!(s.enabled && s.signedIn))(gemini.publicState()) : config().accounts.some(a => acc.publicAccount(cfg, a).signedIn));
// What each assistant offers, for Companion's picker: Claude's and Codex's from the list Lite keeps (one
// question to Claude Code, no message, at most every six hours), Gemini's from agy. Asked again at most
// every ten minutes, and the page told only when the list has changed.
let aideModelList = {}, aideModelsSig = '', aideModelsAt = 0, aideModelsTries = 0;
function aideModels() {
  // One that's signed in but hasn't said what it has: asked again sooner.
  const missing = (!aideModelList.claude && aideReady('claude')) || (!aideModelList.codex && aideReady('codex'));
  if (aide.on && Date.now() - aideModelsAt > (missing ? 10e3 : 10 * 60e3)) loadAideModels(missing);
  return { claude: aideModelList.claude || null, codex: aideModelList.codex || null, gemini: gemini.models(), cursor: cursor.models() };
}
function loadAideModels(fresh) {
  aideModelsAt = Date.now();
  liteRoutes.models(fresh ? { fresh: true } : undefined).then(m => {
    const v = { claude: m.claude ? [...m.claude.models, ...m.claude.more] : null, codex: m.codex ? [...m.codex.models, ...m.codex.more] : null };
    const sig = JSON.stringify(v);
    if (sig !== aideModelsSig) { aideModelsSig = sig; aideModelList = v; broadcast('aide'); }
    // As the app starts, Codex's sign-in is still being checked: until its list is in, it's asked again in
    // ten seconds, for a minute and a half, rather than in ten minutes.
    const waiting = !v.claude || (!v.codex && !!codexActive().publicState().enabled);
    if (!waiting) aideModelsTries = 0;
    else if (aideModelsTries++ < 9) { const t = setTimeout(() => loadAideModels(true), 10e3); if (t.unref) t.unref(); }
  }).catch(err => log(`Companion: the models: ${err.message}`));
}
const aideView = () => {
  const ms = aideModels();
  return { on: aide.on, who: aide.who, alpha: aide.alpha, assistants: aideLib.PROVIDERS.filter(p => p !== 'cursor' || config().cursor.enabled).map(p => ({ provider: p, name: aideLib.PROV_NAME[p], ok: aideReady(p), models: aideLib.modelsFor(p, ms[p]) })), groups: aide.view(aideRows()) };
};
// The key, or a new question on the page: the chat to carry on in the group it belongs to, or a new one.
async function aideOpen(c, body) {
  aide.prepare();
  const group = body.group ? { key: String(body.group), name: aide.nameOf(String(body.group)) } : aide.classify(body.app);
  const key = aide.ensureGroup(group);
  const rows = aideRows();
  const wanted = body.sessionId ? rows.find(r => r.id.toLowerCase() === String(body.sessionId).toLowerCase()) : null;
  if (body.sessionId && !wanted) throw fail(404, 'That Companion conversation is no longer available.');
  const asked = aideLib.whoOf(body.who || aide.who);
  const who = wanted && wanted.provider !== asked.provider ? aideLib.whoOf(wanted.provider) : asked;
  // A model the assistant no longer lists (renamed, or gone with an update) falls back to its usual one.
  const known = aideModels()[who.provider];
  const model = who.model && (!known || !known.length || known.some(m => m.value === who.model)) ? who.model : null;
  const account = who.provider === 'claude' ? body.account || mainAccount().id : undefined;
  // Quick questions: medium effort, unless you've chosen another for Companion's chats.
  const effort = who.provider === 'gemini' ? {} : { defaultEffort: 'medium' };
  const last = wanted || (body.fresh ? null : aide.latest(key, rows.filter(r => r.provider === who.provider)));
  const info = last ? await openChat(c, { sessionId: last.id, mode: 'resume', provider: last.provider, account, ...effort, ...(!wanted && last.provider === who.provider && model ? { model } : {}) })
    : await openChat(c, { cwd: aide.dir, mode: 'new', provider: who.provider, account, ...effort, ...(model ? { model } : {}) });
  const chat = chats.get(info.key);
  chat.aide = true; chat.aideGroup = wanted ? aide.groupOfChat(wanted.id) : key;
  if (chat.sessionId) aide.note(chat.sessionId, chat.aideGroup);
  // Already running, on another model of the same assistant: this one answers from now on.
  if (!wanted && info.attached && last && last.provider === who.provider && model && chat.setModel && chat.model !== model) Promise.resolve().then(() => chat.setModel(model)).catch(err => log(`Companion: ${err.message}`));
  // Who answers now: an older question carries on with its own model.
  const now = !wanted && model ? `${who.provider}:${model}` : `${chat.provider || 'claude'}${chat.model ? `:${chat.model}` : ''}`;
  return { ...attachedInfo(chat), group: { key: chat.aideGroup, name: aide.nameOf(chat.aideGroup) }, who: aideLib.whoOf(now).id };
}

// One chat that can see and steer the others, through a small MCP server (lib/commander-mcp.js)
// that calls the /api/commander/tool/* routes below with this launch's token. It runs in its own
// folder (commander/, which holds its CLAUDE.md) as the Claude account you pick.
const COMMANDER_DIR = path.join(DATA_DIR, 'commander');
const MCP_SCRIPT = path.join(APP_DIR, 'lib', 'commander-mcp.js');
const SAFE_ARG = /^[\w.:=\/-]+$/;
const READ_TOOLS = ['mcp__switcher__list_sessions', 'mcp__switcher__read_session', 'mcp__switcher__search_chats'];
// Sub-sessions you made here, plus the ones the Claude desktop app knows about (its own win).
const orgView = () => { const v = organize.view(); v.parents = { ...desktop.parents(), ...v.parents }; v.commander.cwd = COMMANDER_DIR; v.commander.key = commanderLive()?.key || null; return v; };
const isCommanderId = id => !!id && String(organize.commander().sessionId || '').toLowerCase() === String(id).toLowerCase();
function commanderLive() {
  for (const ch of chats.chats.values()) if (ch.isCommander && ch.state !== 'ended') return ch;
  const id = organize.commander().sessionId;
  return id ? chats.bySession(id) : null;
}
const COMMANDER_NOTES = `# Commander

You are the Commander in the user's Session Switcher. The user runs many Claude Code, Codex and Gemini chats at
once; you watch them and help keep them moving. You don't work on code yourself here.

Your tools (from the \`switcher\` MCP server):

- \`list_sessions\`: every chat that's running or recently used, with its state (working, needs
  approval, has a question, idle, waiting in its terminal, not running), group, parent chat and
  last line. Start here. \`headless: true\` marks a run a script or another agent started
  (\`claude -p\`, the Agent SDK, \`codex exec\`): unless the user has turned it off, those are on a
  list of their own, so don't count a finished one as waiting on them.
- \`read_session\`: a chat's latest messages. Read before you nudge.
- \`search_chats\`: every chat that mentions something, Claude's, Codex's and Gemini's, by what was said in it. For "which chat
  was it where we...?". Then \`read_session\` the one you want.
- \`recent_changes\`: what the chats in a project have changed lately, and which files two chats were
  changing at the same time. For "what happened while I was away?".
- \`send_message\`: nudge a chat. It arrives marked "From Commander", and the chat shows a note, so
  the user can always see what you sent. Keep nudges short and specific ("Carry on with the plan you
  proposed; run the tests when done."). It can't type into a chat running in a terminal.
- \`answer_permission\`: allow or deny a waiting request. Only works when the user has turned it on;
  otherwise tell the user what's waiting.
- \`start_sub_session\`: start a new chat linked to a parent chat, with a task.
- \`archive_chats\`: archive chats (never deleted; the user can bring them back from Archived). Use it
  when the user asks you to tidy up: finished helper and script runs, old routine runs, tests and
  probes. Leave bug chats, chats that are working or waiting on the user, and chats with unmerged
  work alone unless the user says otherwise. Say which chats you archived, by title.
- \`create_routine\` appears only if Session Switcher has routines (scheduled prompts).

How to work:

- Say plainly what you did and what you found, chat by chat. Use the chats' titles, not ids.
- Don't nudge a chat that is working; wait for it to finish its turn.
- Ask the user before anything that would delete, publish, push, spend money or send messages to
  people. When unsure, ask him instead of nudging.
- Never approve a request the user hasn't allowed you to, and never claim a chat did something you
  haven't read in it.
`;
// Writes the Commander's folder and its MCP config (with this launch's token; readable only by you).
function writeCommanderFiles() {
  fs.mkdirSync(COMMANDER_DIR, { recursive: true });
  fs.writeFileSync(path.join(COMMANDER_DIR, 'CLAUDE.md'), COMMANDER_NOTES);
  // The temp folder by its full name: Windows can give it in short form (C:\Users\RUNNER~1\…), and a ~ can't be
  // passed to Claude Code.
  let tmp = os.tmpdir();
  try { tmp = fs.realpathSync.native(tmp); } catch { /* as it is */ }
  const dir = path.join(tmp, 'claude-switcher');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `commander-mcp-${PORT}.json`);
  const arg = file.replace(/\\/g, '/'); // Claude Code takes forward slashes on Windows too
  if (!SAFE_ARG.test(arg)) throw fail(500, `The Commander’s settings file would be at ${file}, and that path has characters Session Switcher can’t pass to Claude Code.`);
  // (In the desktop app, with ELECTRON_RUN_AS_NODE: see lib/commander-config.js.)
  const config = require('./lib/commander-config').commanderMcpConfig({ execPath: process.execPath, script: MCP_SCRIPT, port: PORT, token: TOKEN, tokenFile: TOKEN_FILE, runAsNode: RUN_AS_NODE });
  fs.writeFileSync(file, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
  return arg;
}
// The Commander's chat is always called "Commander" (its transcript appears a moment after it starts).
function nameCommander(id, tries = 8) {
  setTimeout(() => {
    try { if (sessions.find(id).session.title !== 'Commander') { sessions.rename(id, 'Commander'); broadcast('sessions'); } }
    catch { if (tries > 1) nameCommander(id, tries - 1); }
  }, 2500);
}
// Two opens at once (a double click, a restart reopening it as you click) start one Commander: the second waits for
// the first and then finds it running.
let commanderOpening = null;
function openCommander(c, body = {}) {
  if (commanderOpening) {
    // Two overlapping fresh requests should replace the old conversation just once.
    if (body.fresh && commanderOpening.fresh) return commanderOpening.promise;
    return commanderOpening.promise.catch(() => null).then(() => openCommander(c, body));
  }
  const promise = openCommanderNow(c, body);
  commanderOpening = { promise, fresh: !!body.fresh };
  const done = () => { if (commanderOpening?.promise === promise) commanderOpening = null; };
  promise.then(done, done);
  return promise;
}
async function openCommanderNow(c, body = {}) {
  const live = commanderLive();
  if (live && !body.fresh) return { ...attachedInfo(live), commander: true };
  const set = organize.commander();
  const a = acc.findAccount(c, body.account || set.accountId || (mainAccount() && mainAccount().id));
  await guarded(a);
  acc.prepareForLaunch(c, a);
  if (set.accountId !== a.id) organize.setCommander({ accountId: a.id });
  const mcp = writeCommanderFiles();
  let sessionId = body.fresh ? null : set.sessionId;
  if (sessionId) { try { sessions.find(sessionId); } catch { sessionId = null; } }
  const pref = chatPrefs.get({ sessionId, cwd: COMMANDER_DIR, provider: 'claude' });
  const chat = chats.open({ cfg: c, account: a, cwd: COMMANDER_DIR, sessionId, permissionMode: chatLib.MODES.includes(pref.mode) ? pref.mode : null, model: pref.model, effort: pref.effort, title: 'Commander', folder: 'Commander', extraArgs: ['--mcp-config', mcp, '--allowedTools', ...READ_TOOLS] });
  // Only retire the previous Commander after the new launch succeeds. A late session
  // event from the previous chat must never reclaim the Commander's saved ID.
  if (live) {
    live.isCommander = false;
    if (live.state === 'ready' || (live.state === 'starting' && !live.activity.lastPrompt)) live.stop();
    else live.turnDone().then(() => { if (live.state === 'ready' && !live.isCommander) live.stop(); });
  }
  chat.isCommander = true;
  if (!sessionId && set.sessionId) organize.setCommander({ sessionId: null });
  if (sessionId) { sessions.recordLaunch(sessionId, a, 'app'); nameCommander(sessionId); }
  log(`Commander: ${sessionId ? `resume ${sessionId}` : 'new'} as ${a.name}`);
  broadcast('organize', orgView());
  return { ...chat.info(), attached: false, commander: true };
}

// What a chat is doing, in words the Commander can act on.
function stateWord(x) {
  if (x.phase === 'waiting') return (x.pending || []).some(p => p.question) ? 'has a question' : 'needs approval';
  if (x.phase === 'waiting-terminal') return 'waiting in its terminal';
  if (['thinking', 'writing', 'tool', 'starting'].includes(x.phase)) return 'working';
  if (x.phase === 'ended') return 'stopped';
  return 'idle';
}
const iso = t => (t ? new Date(t).toISOString() : null);
function commanderSessions(filter = 'active', groupName = '') {
  const projects = sessionsWithCodex().projects;
  const known = new Map();
  for (const p of projects) for (const s of p.sessions) known.set(s.id.toLowerCase(), { s, p });
  const view = orgView();
  const groupName_ = id => { const g = organize.groupOf(id); return g ? g.name : null; };
  const rows = new Map();
  for (const x of activityList()) {
    if (!x.sessionId || x.parentKey || isCommanderId(x.sessionId)) continue;
    const k = x.sessionId.toLowerCase(), f = known.get(k);
    rows.set(k, {
      id: x.sessionId, title: (f && f.s.title) || x.title || 'New chat', folder: (f && f.p.name) || x.folder || null, cwd: (f && f.p.cwd) || x.cwd || null, assistant: assistantName(x.provider),
      state: stateWord(x), where: x.source === 'app' ? 'Session Switcher' : x.source === 'terminal' ? 'a terminal' : 'another app', account: x.accountName || null,
      lastLine: chatLib.one(x.lastText || '', 400), lastPrompt: chatLib.one(x.lastPrompt || '', 200),
      pending: (x.pending || []).map(p => ({ requestId: p.requestId, tool: p.toolName, summary: p.summary || null, question: !!p.question })),
      updated: iso(x.lastEventAt), finishedTurnAt: iso(x.finishedAt), ...(x.keep ? { keepWorkingUntil: iso(x.keep.until) } : {}),
    });
  }
  const addKnown = id => {
    const k = String(id).toLowerCase(), f = known.get(k);
    if (rows.has(k) || !f || isCommanderId(id)) return;
    rows.set(k, { id: f.s.id, title: f.s.title, folder: f.p.name, cwd: f.p.cwd, assistant: assistantName(f.s.provider), state: 'not running', where: null, account: f.s.lastOpened ? f.s.lastOpened.accountName : null, lastLine: '', lastPrompt: f.s.lastPrompt || f.s.firstPrompt || '', pending: [], updated: iso(f.s.updated) });
  };
  for (const g of view.groups) g.chats.forEach(addKnown);
  for (const [child, parent] of Object.entries(view.parents)) { addKnown(child); addKnown(parent); }
  if (filter === 'all' || filter === 'archived') [...known.values()].sort((a, b) => b.s.updated - a.s.updated).slice(0, 40).forEach(f => addKnown(f.s.id));
  // Chats archived in Switcher Lite are out of every list, the Commander's included (unless it asks for 'archived').
  let archivedLite = {}; try { archivedLite = (liteStore.get().archived || {}).chats || {}; } catch { /* none */ }
  // headless: started by a script or another agent (lib/headless.js), on the page's Headless runs list.
  let out = [...rows.values()].filter(r => (filter === 'archived') === !!archivedLite[r.id]).map(r => { const f = known.get(String(r.id).toLowerCase()); return { ...r, ...(f && f.s.headless ? { headless: true } : {}), group: groupName_(r.id), parent: organize.parentOf(r.id), subSessions: organize.childrenOf(r.id) }; });
  const WAIT = ['needs approval', 'has a question', 'waiting in its terminal', 'idle'];
  if (filter === 'working') out = out.filter(r => r.state === 'working');
  // (A headless run that's finished isn't waiting on anyone: only one that needs approval or has a question is.)
  else if (filter === 'waiting') out = out.filter(r => WAIT.includes(r.state) && r.state !== 'not running' && !(r.headless && r.state === 'idle'));
  else if (filter === 'idle') out = out.filter(r => r.state === 'idle' || r.state === 'not running');
  if (groupName) out = out.filter(r => r.group && r.group.toLowerCase() === String(groupName).toLowerCase());
  const rank = r => (['needs approval', 'has a question', 'waiting in its terminal'].includes(r.state) ? 0 : r.state === 'idle' ? 1 : r.state === 'working' ? 2 : 3);
  out.sort((a, b) => rank(a) - rank(b) || String(b.updated || '').localeCompare(String(a.updated || '')));
  return { sessions: out, groups: view.groups.map(g => g.name), approvalsAllowed: !!organize.commander().allowApprove, at: new Date().toISOString() };
}
async function commanderRead(id, count) {
  const n = Math.max(1, Math.min(14, Number(count) || 6));
  if (isCommanderId(id)) throw fail(400, 'That’s the Commander itself.');
  let p;
  if (isCodexId(id)) { const cx = codexFind(id); p = { session: { id: cx.thread.id, title: cx.session ? cx.session.title : 'Codex chat', folder: cx.folder }, messages: await codex.preview(cx.thread.id).catch(() => []) }; }
  else if (isCursorId(id)) { const r = cursor.row(id); p = { session: { id, title: r.title, folder: path.basename(r.cwd) }, messages: cursor.preview(id) }; }
  else if (isGeminiId(id)) { const r = geminiRow(id); if (!r) throw fail(404, 'That Gemini chat isn’t in the list any more.'); p = { session: { id: r.id, title: r.title, folder: r.cwd ? path.basename(r.cwd) : null }, messages: gemini.preview(r.id) }; }
  else p = await sessions.preview(id);
  const assistant = isCodexId(id) ? 'Codex' : isCursorId(id) ? 'Cursor' : isGeminiId(id) ? 'Gemini' : 'Claude';
  const x = activityList().find(y => y.sessionId && y.sessionId.toLowerCase() === p.session.id.toLowerCase());
  return {
    id: p.session.id, title: p.session.title, folder: p.session.folder, assistant, state: x ? stateWord(x) : 'not running',
    group: (organize.groupOf(p.session.id) || {}).name || null, parent: organize.parentOf(p.session.id),
    pending: x ? (x.pending || []).map(q => ({ requestId: q.requestId, tool: q.toolName, summary: q.summary || null, detail: q.detail || null, question: !!q.question })) : [],
    // Mid-turn, what it's saying and doing right now, which its record may not have yet.
    ...(x && stateWord(x) === 'working' ? { rightNow: { doing: x.tool ? `${x.tool}${x.detail ? `: ${chatLib.one(x.detail, 200)}` : ''}` : x.phase || null, lastWords: chatLib.one(x.lastText || '', 600) } } : {}),
    messages: p.messages.slice(-n).map(m => (m.role === 'you' && /^From Commander:/.test(m.text) ? { from: 'Commander', at: m.at, text: m.text.replace(/^From Commander:\s*/, '') } : { from: m.role === 'you' ? 'the user' : assistant, at: m.at, text: m.text })),
  };
}
// A chat the Commander can write to: running in the window, or opened there now. It shares the window's opening lock
// (openChat), so two Commander sends, or a send and the window, start one chat for a conversation, not two.
function chatForCommander(c, id) {
  const k = String(id || '').toLowerCase();
  if (!k) return chatForCommanderNow(c, id);
  if (opening.has(k)) return opening.get(k).catch(() => null).then(() => chatForCommander(c, id));
  const p = chatForCommanderNow(c, id);
  opening.set(k, p);
  p.then(() => opening.delete(k), () => opening.delete(k));
  return p;
}
async function chatForCommanderNow(c, id) {
  if (isCommanderId(id)) throw fail(400, 'That’s the Commander itself.');
  const live = chats.bySession(id);
  if (live) return { chat: live, opened: false };
  if (isCodexId(id)) {
    const cx = codexFind(id);
    if (!cx.exists) throw fail(400, `Its folder ${cx.cwd} no longer exists.`);
    const inst = codexForThread(cx.thread.id);
    requireCodexSignedIn(inst);
    const pref = chatPrefs.get({ sessionId: cx.thread.id, cwd: cx.cwd, provider: 'codex' });
    const chat = inst.open({ cfg: c, cwd: cx.cwd, threadId: cx.thread.id, mode: pref.mode, model: modelFits(inst, pref.model) ? pref.model : null, effort: pref.effort, title: (cx.session && cx.session.title) || 'Codex chat', folder: cx.folder });
    sessions.recordLaunch(cx.thread.id, inst.ACCOUNT, 'app');
    return { chat, opened: true };
  }
  if (isCursorId(id)) return { chat: await openCursorFor(c, { sessionId: id }), opened: true };
  if (isGeminiId(id)) {
    const r = geminiRow(id);
    if (!r) throw fail(404, 'That Gemini chat isn’t in the list any more.');
    return { chat: await openGeminiFor(c, { sessionId: r.id, cwd: r.cwd, title: r.title }), opened: true };
  }
  const { project, session } = sessions.find(id);
  if (!project.exists) throw fail(400, `Its folder ${project.cwd} no longer exists.`);
  const now = await sys.runningSessions().catch(() => ({}));
  running = now;
  if (now[session.id.toLowerCase()]) throw fail(409, `“${session.title}” is running in a terminal, so the Commander can’t type into it. Tell the user instead.`);
  const elsewhere = activityList().find(x => x.source === 'elsewhere' && x.sessionId && x.sessionId.toLowerCase() === session.id.toLowerCase());
  if (elsewhere && stateWord(elsewhere) === 'working') throw fail(409, `“${session.title}” is working in another app (like the desktop app), so the Commander can’t open it here. Tell the user instead.`);
  const a = await accountForCommander(c, session.id);
  acc.prepareForLaunch(c, a);
  const pref = chatPrefs.get({ sessionId: session.id, cwd: project.cwd, provider: 'claude' });
  const chat = chats.open({ extraArgs: chatArgs(project.cwd), cfg: c, account: a, cwd: project.cwd, sessionId: session.id, permissionMode: chatLib.MODES.includes(pref.mode) ? pref.mode : null, model: pref.model, effort: pref.effort, title: session.title, folder: project.name });
  sessions.recordLaunch(session.id, a, 'app');
  return { chat, opened: true };
}
// The account a chat opens as for the Commander: the one it last ran as, else the Commander's own.
async function accountForCommander(c, sessionId) {
  const live = sessionId && chats.bySession(sessionId);
  const last = sessionId && sessions.lastOpened(sessionId);
  const ids = [live && live.account && live.account.id, last && last.account, organize.commander().accountId, mainAccount() && mainAccount().id];
  let why = '';
  for (const id of [...new Set(ids.filter(Boolean))]) {
    const a = c.accounts.find(x => x.id === id); if (!a) continue;
    try { await guarded(a); return a; } catch (err) { why = err.message; }
  }
  throw fail(409, `None of the user’s Claude accounts can open it right now. ${why}`);
}
const cmdNote = (chat, text) => chat.emit(chatLib.notice('commander', text));
async function commanderSend(c, id, text) {
  text = String(text || '').trim().slice(0, 20000);
  if (!text) throw fail(400, 'Write the message to send.');
  const { chat, opened } = await chatForCommander(c, id);
  if (chat.pending && chat.pending.size) throw fail(409, `“${chat.title}” is waiting on a permission request. Answer it with answer_permission if the user allowed that, or tell the user.`);
  const wasBusy = chat.state === 'busy';
  cmdNote(chat, `The Commander ${opened ? 'opened this chat and ' : ''}sent the message below.`);
  await pairs.send(chat, `From Commander: ${text}`);
  log(`Commander nudged ${chat.sessionId || id}: ${chatLib.one(text, 120)}`);
  scheduleActivity();
  return { ok: true, title: chat.title, opened, note: opened ? 'It wasn’t running, so it was opened in Session Switcher and the message was sent.' : wasBusy ? 'Sent. It was working, so it reads this after its current step.' : 'Sent.' };
}
function commanderAnswer(id, { decision, requestId, reason }) {
  if (!organize.commander().allowApprove) throw fail(403, 'The user hasn’t allowed the Commander to answer permission requests. Tell them what’s waiting instead.');
  if (!['allow', 'deny'].includes(decision)) throw fail(400, 'Choose allow or deny.');
  const chat = chats.bySession(id);
  if (!chat || !chat.pending.size) throw fail(404, 'Nothing is waiting for permission in that chat (only chats running in Session Switcher’s window can be answered).');
  const rid = requestId || (chat.pending.size === 1 ? [...chat.pending.keys()][0] : null);
  if (!rid) throw fail(400, 'More than one request is waiting; say which with request_id.');
  const p = chat.pending.get(rid);
  if (!p) throw fail(404, 'That request isn’t waiting any more.');
  if (p.event.questions) throw fail(400, 'That’s a multiple-choice question for the user; the Commander can’t answer it. Tell the user.');
  let what = (p.event.view && p.event.view.summary) || p.event.toolName;
  if (/^(Write|Edit|MultiEdit|NotebookEdit|Read|Delete)$/.test(p.event.toolName) && what) what = path.basename(what);
  cmdNote(chat, `The Commander ${decision === 'allow' ? 'allowed' : 'denied'}: ${p.event.toolName}${what && what !== p.event.toolName ? ` (${what})` : ''}${reason ? `. Why: ${reason}` : ''}.`);
  chat.answer(rid, { decision, message: decision === 'deny' ? `From Commander: ${reason || 'Not now.'}` : '' });
  log(`Commander ${decision === 'allow' ? 'allowed' : 'denied'} ${p.event.toolName} in ${chat.sessionId}`);
  return { ok: true, title: chat.title, decision };
}
// A new chat in the same folder as another one (Claude or Codex, as that one is), with the folder's
// usual choices, for the chat to run under it as a sub-chat.
async function openSubChat(c, pid) {
  let cwd, folder, title, chat;
  if (isCodexId(pid)) {
    const cx = codexFind(pid); cwd = cx.cwd; folder = cx.folder; title = cx.session ? cx.session.title : 'a Codex chat';
    if (!cx.exists) throw fail(400, `Its folder ${cwd} no longer exists.`);
    const inst = codexForThread(pid); requireCodexSignedIn(inst);
    const pref = chatPrefs.get({ cwd, provider: 'codex' });
    chat = inst.open({ cfg: c, cwd, mode: pref.mode, model: modelFits(inst, pref.model) ? pref.model : null, effort: pref.effort, title: 'New Codex chat', folder });
  } else if (isCursorId(pid)) {
    const r = cursor.row(pid); cwd = r.cwd; folder = path.basename(cwd); title = r.title;
    chat = await openCursorFor(c, { cwd, accountId: r.accountId });
  } else if (isGeminiId(pid)) {
    const r = geminiRow(pid);
    if (!r) throw fail(404, 'That Gemini chat isn’t in the list any more.');
    cwd = r.cwd; folder = r.cwd ? path.basename(r.cwd) : ''; title = r.title || 'a Gemini chat';
    chat = await openGeminiFor(c, { cwd, title: 'New Gemini chat' });
  } else {
    const { project, session } = sessions.find(pid); cwd = project.cwd; folder = project.name; title = session.title;
    if (!project.exists) throw fail(400, `Its folder ${cwd} no longer exists.`);
    const a = await accountForCommander(c, pid);
    acc.prepareForLaunch(c, a);
    const pref = chatPrefs.get({ cwd, provider: 'claude' });
    chat = chats.open({ extraArgs: chatArgs(cwd), cfg: c, account: a, cwd, permissionMode: chatLib.MODES.includes(pref.mode) ? pref.mode : null, model: pref.model, effort: pref.effort, title: 'New chat', folder });
  }
  chat.parentSession = pid;
  return { chat, cwd, folder, title };
}
// A side chat (Switcher Lite): a sub-chat beside this one that starts knowing its latest messages,
// for a quick question or a try at something without derailing it. It stays under its parent.
// What the chats in a project have changed, partners included: their conversations are their chat's too.
function projectChanges(p, since) {
  const convos = [];
  for (const s of p.sessions) {
    convos.push({ id: s.id, by: s.provider || 'claude', chat: s.id });
    for (const [kind, thread] of Object.entries(chatPrefs.crewOf(s.id) || {})) if (thread) convos.push({ id: thread, by: kind, chat: s.id });
    const cx = chatPrefs.companionOf(s.id);
    if (cx && !convos.some(c => c.id === cx)) convos.push({ id: cx, by: 'codex', chat: s.id });
  }
  return projectNow.history(convos, chatExtras, { since });
}
// Short names for chats that only have their first words (lib/namer.js).
const chatRow = id => { const low = String(id).toLowerCase(); for (const p of sessionsWithCodex().projects) { const s = p.sessions.find(x => x.id.toLowerCase() === low); if (s) return s; } return null; };
// A title that's only the start of the first message isn't a name. One the program gave it, or you did, is.
function namedByFirstWords(row) {
  const t = String(row.title || '').replace(/…$/, '').trim(), first = String(row.firstPrompt || row.preview || '').trim();
  return !first || !t || first.startsWith(t.slice(0, 30));
}
function namingAccount(chat) {
  if (chat && (!chat.provider || chat.provider === 'claude') && chat.account) return chat.account;
  const c = config();
  return c.accounts.find(a => { const p = acc.publicAccount(c, a); return p.signedIn && (!p.lock || p.lock.ok); }) || null;
}
async function renameChat(id, name) {
  if (isCursorId(id)) { cursor.rename(id, name); broadcast('sessions'); return; }
  if (isGeminiId(id)) { const title = gemini.rename(id, name); const live = chats.bySession(id); if (live) live.title = title; geminiRows.at = 0; broadcast('sessions'); return; }
  if (isCodexId(id)) { await codex.rename(id, name); codexSessions(0); return; }
  for (let i = 0; ; i++) {
    // A chat that's just been made may not be listed for a moment.
    try { sessions.rename(id, name); forgetMerged(); broadcast('sessions'); return; } catch (err) { if (i >= 4) throw err; await new Promise(r => setTimeout(r, 2000)); }
  }
}
// A chat that started here, after its first reply.
function nameAfterFirstReply(chat) {
  if (!chat || chat.nameAsked || chat.aside || chat.parentKey || chat.fork || chat.startedAs || !chat.sessionId || chat.cwd === COMMANDER_DIR || raceCopyAt(chat.cwd)) return;
  const a = chat.activity;
  if (!a || !a.finishedAt || a.ok === false || !a.lastPrompt) return;
  chat.nameAsked = true;
  const row = chatRow(chat.sessionId), account = namingAccount(chat);
  if (!account || (row && (row.renamed || !namedByFirstWords(row)))) return;
  namer.note({ id: chat.sessionId, first: a.lastPrompt, reply: a.lastText, folder: chat.folder || path.basename(chat.cwd || ''), account });
}
// Name ideas for renaming a chat: what it's about now, to a small fast model (lib/lite-guess.js).
async function nameIdeas(id) {
  let title = '', folder = '';
  try {
    const cx = codexFind(id), gm = cursor.row(id) || (!cx && isGeminiId(id) ? geminiRow(id) : null);
    if (cx) { title = (cx.session && cx.session.title) || ''; folder = cx.folder || ''; }
    else if (gm) { title = gm.title || ''; folder = gm.cwd ? path.basename(gm.cwd) : ''; }
    else { const f = sessions.find(id); title = f.session.title || ''; folder = f.project.name || ''; }
  } catch { throw fail(404, 'That chat can’t be read.'); }
  const context = await otherChatBlock({ id }).catch(() => '');
  let model = null; try { model = liteStore.get().guessModel || null; } catch { /* the fastest there is */ }
  return { names: await require('./lib/lite-guess').suggestNames({ model, title, folder, context }) };
}
async function startSideChat(c, parentId, text) {
  text = String(text || '').trim().slice(0, 20000);
  if (!text) throw fail(400, 'Type your question.');
  const pid = parentFor(parentId);
  const { chat, title } = await openSubChat(c, pid);
  chat.title = `Side: ${text.split('\n')[0].slice(0, 60)}`;
  await waitReady(chat, 45000);
  if (chat.state === 'ended') throw fail(500, 'The side chat stopped as it started.');
  const ctx = await otherChatBlock({ id: pid }).catch(() => '');
  chat.send(`${ctx}You're a side chat opened beside “${title}”, another chat in this folder; that chat carries on separately. Help with this:\n\n${text}`);
  for (let i = 0; i < 40 && !chat.sessionId && chat.state !== 'ended'; i++) await new Promise(r => setTimeout(r, 250));
  // Named for your question, not for the context it was sent with (once its conversation is on disk).
  const name = `Side: ${text.split('\n')[0].slice(0, 60)}`;
  const nameIt = async (tries = 0) => {
    try {
      if (!chat.sessionId) throw new Error('no id yet');
      if (chat.provider === 'gemini') {
        if (!gemini.publicState().checked) await gemini.refreshAccount().catch(() => null);
        requireGeminiReady();
        await chat.stop();
        const r = await sys.openAgyTerminal(c, geminiLib.agyPath(c.gemini.command), chat.cwd, id, String(chat.title || '').slice(0, 32));
        if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
        sessions.recordLaunch(id, geminiLib.ACCOUNT, 'resume');
        broadcast('sessions');
        return send(res, 200, r);
      }
      if (chat.provider === 'codex') { await codex.rename(chat.sessionId, name); codexSessions(0); } else if (chat.provider === 'cursor') { cursor.rename(chat.sessionId, name); broadcast('sessions'); } else if (chat.provider === 'gemini') { gemini.rename(chat.sessionId, name); geminiRows.at = 0; broadcast('sessions'); } else { sessions.rename(chat.sessionId, name); broadcast('sessions'); }
    } catch { if (tries < 12) setTimeout(() => nameIt(tries + 1), 1500); }
  };
  nameIt();
  log(`Side chat from ${pid}: ${chatLib.one(text, 120)}`);
  return { key: chat.key, sessionId: chat.sessionId || null, provider: chat.provider || 'claude' };
}
async function commanderSub(c, parentId, task, includeContext = true) {
  task = String(task || '').trim().slice(0, 20000);
  if (!task) throw fail(400, 'Say what the sub-session should do.');
  const pid = parentFor(parentId);
  const { chat, folder, title } = await openSubChat(c, pid);
  const last = includeContext ? await lastReply(pid).catch(() => '') : '';
  cmdNote(chat, 'The Commander started this sub-session and sent it the task below.');
  chat.send(`From Commander: ${task}\n\nContext: you’re a sub-session of “${title}”, another chat in this folder.${last ? ` Its latest reply:\n\n${last.split('\n').map(l => `> ${l}`).join('\n')}` : ''}`);
  const parentLive = chats.bySession(pid);
  if (parentLive) cmdNote(parentLive, `The Commander started a sub-session from this chat: ${chatLib.one(task, 160)}`);
  log(`Commander started a sub-session of ${pid}: ${chatLib.one(task, 120)}`);
  for (let i = 0; i < 40 && !chat.sessionId && chat.state !== 'ended'; i++) await new Promise(r => setTimeout(r, 500));
  return { ok: true, session: chat.sessionId || null, folder, note: chat.sessionId ? 'Started, and the task was sent.' : 'Started; it shows in list_sessions once it has an id.' };
}
// ---------- restart ----------
// A fresh copy of the app takes over from this one. This one notes the open chats and stops them (as
// Quit does) and exits; the new copy waits for it to be gone, takes the port, and reopens those chats.
// The window reconnects by itself. "When replies finish" waits until no chat in the window is
// starting, working or waiting for an OK.
let restartWait = null, restartStarting = false, restartError = null;
// The nightly self-check: at half past three in the morning, when nothing is working, the app runs its
// own tests and compares every theme with how it looked last time, at low priority, and keeps the
// result. Anything that failed shows on the hub and in Setup → Problems. (Setup can turn it off.)
const SELFCHECK_FILE = path.join(DATA_DIR, 'selfcheck.json');
let selfCheck = store.loadOwnJson(SELFCHECK_FILE, null, log);
let selfCheckRun = null, selfCheckChild = null;
const selfCheckLib = require('./lib/selfcheck');
function runSelfCheck(why) {
  if (selfCheckRun) return selfCheckRun;
  if (!fs.existsSync(path.join(APP_DIR, 'tests', 'run.js'))) return Promise.resolve(null);
  const started = Date.now();
  // Each run is stopped at 40 minutes, with everything it started (its browsers, its copy of the app),
  // and when this app quits or restarts meanwhile (lib/selfcheck.js).
  const pass = async args => {
    if (shuttingDown) return { code: 0, out: '' };
    const run = selfCheckLib.startRun({ cwd: APP_DIR, args, env: { ...process.env, ...RUN_AS_NODE }, limitMs: 40 * 60e3 });
    selfCheckChild = run;
    try { return await run.done; } finally { if (selfCheckChild === run) selfCheckChild = null; }
  };
  selfCheckRun = (async () => {
    log(`Self-check started (${why}).`);
    await selfCheckLib.sweepLeftovers({ log });
    const a = await pass([]), b = await pass(['look checks']);
    const failures = [];
    for (const r of [a, b]) {
      for (const f of selfCheckLib.readFailures(r.out)) if (!failures.includes(f)) failures.push(f);
      if (r.timedOut) failures.push(`The tests took over 40 minutes and were stopped${failures.length ? '' : `: ${r.out.trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 240)}`}`);
      else if (r.code && !failures.length) failures.push(`The tests stopped early: ${r.out.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300)}`);
    }
    if (shuttingDown) return selfCheck;   // stopped partway by a quit or restart: nothing to report
    selfCheck = { at: new Date().toISOString(), ok: !failures.length, ms: Date.now() - started, failures: failures.slice(0, 30), why };
    try { store.writeJsonAtomic(SELFCHECK_FILE, selfCheck); } catch (err) { log(`Couldn’t save selfcheck.json: ${err.message}`); }
    for (const f of failures.slice(0, 10)) noteProblem('Self-check', f, '');
    log(`Self-check finished: ${failures.length ? `${failures.length} failed` : 'all good'}.`);
    return selfCheck;
  })().finally(() => { selfCheckRun = null; });
  return selfCheckRun;
}
setInterval(() => {
  const d = new Date(), c = config();
  if (c.prefs && c.prefs.nightlyCheck === false) return;
  if (d.getHours() !== 3 || d.getMinutes() < 30 || busyChats() || selfCheckRun || sys.DRY_RUN) return;
  if (selfCheck && new Date(selfCheck.at).toDateString() === d.toDateString()) return;
  runSelfCheck('nightly').catch(err => log(`Self-check failed to run: ${err.message}`));
}, 5 * 60e3).unref();
// Working: mid-reply, or with work it started still running in the background (a restart would end it).
// A watch on an artifact the chat published (Claude Code arms one on every publish) runs as long as
// the chat does; it isn't work, so it doesn't hold a restart back.
const realWorkInBackground = c => (c.background || []).some(t => !/^live updates for artifact\b/i.test(String(t.description || '')));
// Chats the keeper holds carry on over a restart (see handOver), so they don't hold one back.
// (Every running chat, not only those with a conversation id yet: a new chat still starting, or a new Codex chat waiting
// for its thread, would lose its start or first message.)
const busyChats = () => [...chats.chats.values()].filter(ch => ch.state !== 'ended').map(ch => ch.info()).filter(c => { const ch = chats.chats.get(c.key); if (keeper && keeper.usable() && ch && ch.kept && ch.kept()) return false; return ['starting', 'busy', 'waiting'].includes(c.state) || (c.state === 'ready' && realWorkInBackground(c)); }).length;
function restartState() { return restartWait ? { pending: true, waitingOn: busyChats(), since: restartWait.since } : { pending: false }; }
async function restartNow(why) {
  if (shuttingDown || restartStarting) return false;
  restartStarting = true; restartError = null;
  log(`Restarting (${why}).`);
  if (restartWait) { clearInterval(restartWait.timer); restartWait = null; }
  try {
    flushDrafts();
    chatPrefs.flush();
    if (!writeOpenChats()) throw new Error('Could not save the open chats.');
    store.writeJsonAtomic(RESTART_FILE, { at: Date.now(), from: process.pid });
    // In the desktop app, the app starts the new copy once this one has gone.
    if (SHELL) toShell({ type: 'restart' });
    else await restartLib.startReplacement({ executable: process.execPath, args: process.argv.slice(1), cwd: process.cwd(), env: { ...process.env, ...OWN_ENV, ...(SHELL ? {} : { SWITCHER_SHELL: '' }), ...(keeper && keeper.usable() ? { SWITCHER_KEEP_TOKEN: TOKEN } : {}), SWITCHER_RESTART_FROM: String(process.pid) } });   // part of the desktop app only if this copy was
  } catch (err) {
    restartStarting = false;
    restartError = `Couldn’t start the new copy: ${err.message}`;
    log(restartError);
    try { fs.unlinkSync(RESTART_FILE); } catch { /* already consumed */ }
    writeOpenChats();
    broadcast('restart', { pending: false, error: restartError });
    return false;
  }
  broadcast('restart', { pending: false, restarting: true });
  chatPrefs.flush();
  phone.stop();
  // The chats the keeper holds carry on; the next copy picks them up (see handOver).
  await settleForHandover();
  handOver();
  stopForQuit();
  for (const x of codexAll()) if (!(handingOver && x.serverSnapshot())) x.stop(true);
  exitAfterStop();
  return true;
}
function restartWhenIdle() {
  if (restartWait) return;
  let last = -1;
  restartWait = {
    since: Date.now(),
    timer: setInterval(() => {
      const n = busyChats();
      if (!n) return restartNow('replies finished');
      if (n !== last) { last = n; broadcast('restart', restartState()); }
      return undefined;
    }, 1000),
  };
  log('Will restart when replies finish.');
  broadcast('restart', restartState());
}
function cancelRestart() {
  if (!restartWait) return;
  clearInterval(restartWait.timer); restartWait = null;
  log('Restart called off.');
  broadcast('restart', restartState());
}
// The app's files changed since it started (an update, say): a restart would bring in the new version.
let diskBuild = { at: 0, id: BUILD };
function newBuildReady() {
  if (Date.now() - diskBuild.at > 20000) diskBuild = { at: Date.now(), id: handover.buildId(APP_DIR) };
  return diskBuild.id !== BUILD;
}
setInterval(() => { const was = diskBuild.id !== BUILD; if (newBuildReady() !== was) broadcast('update', { ready: !was }); }, 60000).unref();
// Reopens chats (each started again, resuming its conversation, as the account it ran as).
// ---------- chats left running from before ----------
// Closed without stopping its chats (an installer, a crash, Task Manager), the app leaves Claude Code
// running in them, which nothing can reach any more. Its chat then looked open elsewhere ("in a
// terminal"), so it couldn't be opened here, only copied, and copies piled up. Now each one of the
// chats that were open in the window is left to finish what it was doing (its conversation, and its
// helpers' and background work's files, quiet for a while), then stopped and opened here again, the
// chat itself, where it was.
const STARTED_AT = Date.now();
function leftoverDone(id, l) {
  let phase = null;
  try { phase = tailOf(sessions.fileFor(id)).phase; } catch { /* can't tell: it gets the longer wait */ }
  return sys.leftoverFinished({ written: lastWriteOf(id), since: l.since, phase });
}
function lastWriteOf(id) {
  let latest = 0;
  const seen = f => { try { latest = Math.max(latest, fs.statSync(f).mtimeMs); } catch { /* not there */ } };
  let file = null;
  try { file = sessions.fileFor(id); } catch { return 0; }
  seen(file);
  // Its helpers (subagents) and background work write beside it, in a folder named after it.
  const dir = path.join(path.dirname(file), id);
  const walk = (d, depth) => { let names = []; try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const n of names) { const p = path.join(d, n.name); if (n.isDirectory()) { if (depth < 2) walk(p, depth + 1); } else seen(p); } };
  walk(dir, 0);
  return latest;
}
let leftoverBusy = false;
async function checkLeftovers() {
  if (sys.DRY_RUN || shuttingDown || leftoverBusy) return;
  // Looked for in the first minutes after a start (they're from before it), and while any are still finishing.
  if (Date.now() - STARTED_AT > 3 * 60e3 && !leftovers.size) return;
  const wanted = new Map(OPEN_LAST_TIME.filter(c => !['codex', 'gemini', 'cursor'].includes(c.provider)).map(c => [String(c.sessionId).toLowerCase(), c]));
  if (!wanted.size) return;
  leftoverBusy = true;
  try {
    const found = (await sys.leftoverChats(process.pid)).filter(x => wanted.has(x.sessionId));
    for (const x of found) {
      if (leftovers.has(x.sessionId)) continue;
      const c = wanted.get(x.sessionId);
      leftovers.set(x.sessionId, { pid: x.pid, title: c.title || x.sessionId, since: Date.now() });
      log(`“${c.title || x.sessionId}” was left running from before the restart (process ${x.pid}): it opens here again once it has finished what it was doing.`);
      scheduleActivity();
    }
    for (const [id, l] of leftovers) {
      const still = found.find(x => x.sessionId === id);
      const { quiet, done } = leftoverDone(id, l);
      if (still && !done) continue;
      if (still) { log(`“${l.title}” has finished (quiet for ${Math.round(quiet / 1000)} s): stopping what was left running (process ${still.pid}) and opening it here again.`); sys.killPid(still.pid); }
      leftovers.delete(id);
      sys.forget('running');
      // Once it's gone (a few seconds), the chat itself opens here, as it was.
      setTimeout(() => reopenChats([wanted.get(id)], 'that was left running from before').catch(err => log(`Couldn’t open “${l.title}” again: ${err.message}`)), still ? 4000 : 0).unref();
      scheduleActivity();
    }
  } catch (err) { log(`Couldn’t look for chats left running: ${err.message}`); }
  finally { leftoverBusy = false; }
}
setTimeout(() => checkLeftovers(), 8000).unref();
setInterval(() => checkLeftovers(), 30e3).unref();
async function reopenChats(list, what) {
  const reopened = [], failed = [];
  // Chats left running from before are found first: they open here by themselves once they've finished.
  await checkLeftovers().catch(() => {});
  // Codex chats are found in Codex's own list, which loads a moment after a start: wait for it (and
  // for Codex's sign-in to be checked), or they'd look like chats that no longer exist.
  if (list.some(c => c.provider === 'codex') && config().codex.enabled) {
    try {
      await codexChecked(codexActive());
      await codex.list({ maxAgeMs: 0, lastOpened: sessions.lastOpened });
    } catch (err) { log(`Codex wasn’t ready to reopen its chats: ${err.message}`); }
  }
  for (const c of list) {
    try {
      if (chats.bySession(c.sessionId)) { reopened.push(c.sessionId); continue; }
      // Not over a copy the Claude app or a terminal has open (this app's own copies are gone by now;
      // a moment's grace in case one is still closing).
      if (c.provider !== 'codex') {
        let open = (await sys.runningSessions().catch(() => ({})))[String(c.sessionId).toLowerCase()];
        if (open) { await new Promise(r => setTimeout(r, 3000)); sys.forget('running'); open = (await sys.runningSessions().catch(() => ({})))[String(c.sessionId).toLowerCase()]; }
        if (open || leftovers.has(String(c.sessionId).toLowerCase())) { failed.push({ sessionId: c.sessionId, title: c.title, error: leftovers.has(String(c.sessionId).toLowerCase()) ? 'finishing from before the restart; it opens here by itself when it’s done' : 'open in the Claude app or a terminal', leftover: leftovers.has(String(c.sessionId).toLowerCase()) }); continue; }
      }
      // The Commander comes back as the Commander: started any other way, it has no tools.
      if (isCommanderId(c.sessionId)) await openCommander(config(), { account: c.accountId });
      else await openChat(config(), { account: c.accountId, sessionId: c.sessionId, mode: 'resume', provider: c.provider, force: true, ...(c.permissionMode ? { permissionMode: c.permissionMode } : {}), ...(c.model ? { model: c.model } : {}), ...(c.fast ? { fast: true } : {}) });
      reopened.push(c.sessionId);
    } catch (err) { failed.push({ sessionId: c.sessionId, title: c.title, error: err.message }); }
  }
  log(`Reopened ${reopened.length} chat${reopened.length === 1 ? '' : 's'} ${what}${failed.length ? `; ${failed.length} couldn’t (${failed.map(f => `“${f.title || f.sessionId}”: ${f.error}`).join('; ')})` : ''}.`);
  // Tried twice and still not back: the card on the hub offers them, so they aren't forgotten.
  if (failed.length && /again/.test(what)) offerAgain(list.filter(c => failed.some(f => f.sessionId === c.sessionId && !f.leftover)));
  // Just after a start, Codex (and an account's sign-in) may not be ready yet: those get one more try.
  if (failed.length && !/again/.test(what)) {
    setTimeout(() => {
      const again = list.filter(c => failed.some(f => f.sessionId === c.sessionId && !f.leftover));
      if (!again.length) return;
      reopenChats(again, `${what}, trying again`).catch(err => log(`Couldn’t reopen chats: ${err.message}`));
    }, 15000).unref();
  }
  return { reopened, failed };
}

// ---------- chat window ----------

// "Attach file": anything that isn't an inline image (videos, PDFs, sound, documents) is saved in
// the chat's project folder under attachments/<date>/, so Claude or Codex can open it by path.
const UPLOAD_MAX = 2 * 1024 * 1024 * 1024;
function uploadFile(req, res, url) {
  const chat = chats.get(url.searchParams.get('key'));
  const raw = String(url.searchParams.get('name') || 'file').split(/[\\/]/).pop();
  const name = raw.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(-120) || 'file';
  // Phones often send files without saying their size first (chunked), so the size is checked as it arrives.
  const size = Number(req.headers['content-length'] || 0);
  if (size > UPLOAD_MAX) throw fail(413, 'Files up to 2 GB can be attached.');
  const day = new Date().toISOString().slice(0, 10);
  const dir = path.join(chat.cwd, 'attachments', day);
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  // The name is reserved as it's chosen (two of the same name at once get two names), and each has
  // a temporary file of its own while it arrives.
  let dest = null;
  for (let i = 1; !dest && i < 1000; i++) {
    const cand = path.join(dir, i === 1 ? name : `${stem} (${i})${ext}`);
    try { fs.closeSync(fs.openSync(cand, 'wx')); dest = cand; } catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  if (!dest) throw fail(409, 'Too many files with that name today.');
  const tmp = `${dest}.${crypto.randomBytes(4).toString('hex')}.part`;
  const unreserve = () => fs.unlink(dest, () => {});
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    let got = 0, finished = false, settled = false, oversized = false;
    const failUpload = (status, msg) => {
      if (settled) return;
      settled = true;
      log(`Attach failed for ${name}: ${msg}`);
      fs.unlink(tmp, () => {});
      unreserve();
      reject(fail(status, msg));
    };
    req.on('data', c => {
      got += c.length;
      if (got > UPLOAD_MAX && !oversized) {
        oversized = true;
        req.unpipe(out);
        out.destroy();
        req.resume();
        failUpload(413, 'Files up to 2 GB can be attached.');
      }
    });
    req.on('aborted', () => { out.destroy(); log(`Attach of ${name} was interrupted after ${Math.round(got / 1024)} KB.`); fs.unlink(tmp, () => {}); unreserve(); if (!settled) { settled = true; resolve(); } });
    out.on('error', err => failUpload(500, `Couldn’t save that file: ${err.message}`));
    out.on('finish', () => { finished = true; });
    out.on('close', () => {
      if (!finished || settled) return;
      if (!got) return failUpload(400, 'That file arrived empty. Try attaching it again.');
      let renamed = false, lastErr = null;
      for (let i = 0; i < 6; i++) {
        try { fs.renameSync(tmp, dest); renamed = true; break; } catch (err) {
          lastErr = err;
          if (!['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) break;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (i + 1));
        }
      }
      if (!renamed) return failUpload(500, `Couldn’t save that file: ${lastErr ? lastErr.message : 'rename failed'}`);
      settled = true;
      log(`Attached ${path.relative(chat.cwd, dest)} (${Math.round(got / 1024)} KB)`);
      send(res, 200, { path: dest, rel: path.relative(chat.cwd, dest).replace(/\\/g, '/'), name: path.basename(dest), size: got });
      resolve();
    });
    req.pipe(out);
  });
}

// Videos, sound and PDFs, streamed (with byte ranges, so players can seek). Same rules as the viewer.
function sendMedia(req, res, url) {
  const q = Object.fromEntries(url.searchParams);
  const f = filesLib.locate(fileBase(q), q.path);
  const mime = filesLib.MEDIA_TYPES[path.extname(f.path).toLowerCase()];
  if (!f.isFile || !mime) throw fail(400, 'That file can’t be played here.');
  const size = fs.statSync(f.path).size;
  const head = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' };
  // Lite's Download button: the same file, saved under its own name.
  if (q.download) head['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(f.path))}`;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return require('stream').pipeline(fs.createReadStream(f.path, { start, end }), res, () => {});
  }
  res.writeHead(200, { ...head, 'Content-Length': size });
  return require('stream').pipeline(fs.createReadStream(f.path), res, () => {});
}

function validImages(images) {
  if (images === undefined) return [];
  if (!Array.isArray(images) || images.length > 10) throw fail(400, 'Attach at most 10 images at a time.');
  return images.map(img => {
    if (!img || !chatLib.IMAGE_TYPES.has(img.mediaType) || typeof img.data !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(img.data)) throw fail(400, 'Images must be PNG, JPEG, GIF or WebP.');
    if (img.data.length * 0.75 > chatLib.LIMITS.imageBytes) throw fail(413, 'One of the images is over 5 MB. Try a smaller one.');
    return { mediaType: img.mediaType, data: img.data };
  });
}

// Chat ids for the routes that take several (up to 2,000): strings, each a chat id.
function chatIdsOf(body) {
  const list = Array.isArray(body.ids) ? body.ids : [];
  if (!list.length || list.length > 2000 || list.some(id => typeof id !== 'string' || !/^[\w-]{8,80}$/.test(id))) throw fail(400, 'Which chats?');
  return [...new Set(list)];
}
// handleChat has the /api/chat/ addresses, but for these, and these others. (tests/workspace.test.js checks each is reachable.)
const NOT_IN_HANDLE_CHAT = ['/api/chat/rename', '/api/chat/done'];
const IN_HANDLE_CHAT = ['/api/run'];
async function handleChat(req, res, url, body, c, remote = false) {
  switch (url.pathname) {
    // With who its partner is (or would be), and its crew, so the window shows the right ones before they've started.
    case '/api/chat/open': {
      // The Commander's own chat reopens through its own route (it needs its tools).
      if ((body.mode || 'resume') === 'resume' && isCommanderId(body.sessionId)) return send(res, 200, await openCommander(c, {}));
      const info = await openChat(c, body);
      if (body.mode === 'new' && (body.model || body.effort) && info?.key) { const ch = chats.get(info.key); remember(ch, { ...(body.model ? { model: body.model } : {}), ...(body.effort && ch.effort ? { effort: ch.effort } : {}) }); }
      // A sub-session remembers the chat it was started from once it has an id (see onSession).
      if (body.mode === 'new' && body.parent && info && info.key) { try { chats.get(info.key).parentSession = parentFor(body.parent); } catch { /* it ended already */ } }
      let mate = null, crew = {};
      try { const lead = pairs.leadOf(chats.get(info.key)); mate = pairs.kindFor(lead); crew = crewInfo(lead); } catch { /* gone */ }
      return send(res, 200, { ...info, mate, ...crew });
    }
    // A chat's events, over the window's one live connection (lib/streams.js).
    case '/api/chat/watch': {
      const chat = chats.get(body.key);
      if (!streams.watch(cleanId(body.stream), cleanId(body.sub), chat, Number(body.after) || 0)) throw fail(409, 'That window isn’t connected.');
      return send(res, 200, { ok: true });
    }
    case '/api/chat/unwatch': streams.unwatch(cleanId(body.stream), cleanId(body.sub)); return send(res, 200, { ok: true });
    case '/api/chat/attach': { const ch = chats.get(body.key); let mate = null; try { mate = pairs.kindFor(pairs.leadOf(ch)); } catch { /* gone */ } return send(res, 200, { ...attachedInfo(ch), mate }); }
    // Continue in a fresh chat: this chat writes a handoff (what the work is for, what's done, where it
    // stands, what's next), and the window opens a new chat in the same folder with it. The request
    // goes into this chat's own conversation, like any message you'd send it.
    case '/api/chat/handoff': {
      const chat = chats.get(body.key);
      if (chat.state === 'ended') throw fail(409, 'This chat has stopped. Start it again first.');
      if (chat.state !== 'ready') throw fail(409, `${assistantName(chat.provider)} is still working. Ask for the handoff once it’s done.`);
      const from = chat.seq || 0, done = chat.turnDone();
      await pairs.send(chat, HANDOFF_ASK);
      const ev = await Promise.race([done, new Promise(r => setTimeout(() => r({ kind: 'timeout' }), 15 * 60e3).unref())]);
      const text = chat.buffer.filter(e => e.seq > from && e.kind === 'assistant')
        .map(e => (e.blocks || []).filter(b => b.type === 'text').map(b => b.text).join('\n\n')).join('\n\n').trim();
      if (!text) throw fail(502, ev.kind === 'timeout' ? 'The handoff took too long; the chat is still working on it.' : ev.kind === 'ended' ? 'The chat stopped before it wrote the handoff.' : 'The handoff came back empty. Try again, or start a sub-session with a brief.');
      return send(res, 200, { text });
    }
    case '/api/chat/send': {
      // to: 'partner' (the other assistant in this chat, started if need be), 'both' (they take
      // turns), or the chat `key` itself.
      let text = typeof body.text === 'string' ? body.text.slice(0, 200000) : '';
      const images = validImages(body.images);
      if (!text.trim() && !images.length) throw fail(400, 'Type a message or attach an image.');
      const chat = chats.get(body.key), lead = pairs.leadOf(chat);
      if (chat.aide && body.to && body.to !== 'me') throw fail(400, 'Companion’s chats have no partners: they can only use the web, and a partner could do more.');
      // "@chat[…]": other chats you brought in; their latest messages go along, before your words.
      if (Array.isArray(body.refs) && body.refs.length) text = (await Promise.all(body.refs.slice(0, 3).map(otherChatBlock))).join('') + text;
      if (body.to === 'both' || body.to === 'all') { await pairs.sendBoth(lead, text, images, { accountId: body.account, kind: body.kind, kinds: Array.isArray(body.kinds) ? body.kinds.map(String).slice(0, pairsLib.KINDS.length) : null }); return send(res, 200, { ok: true }); }
      // group: the ones you picked (Together), in order; the chat's own one may sit out. They take
      // turns, or with how: 'parallel' all start on it at once.
      if (body.to === 'group') {
        const kinds = Array.isArray(body.kinds) ? body.kinds.map(String).slice(0, pairsLib.KINDS.length) : [];
        await (body.how === 'parallel' ? pairs.sendTogether : pairs.sendGroup)(lead, text, images, { accountId: body.account, kinds });
        return send(res, 200, { ok: true });
      }
      if (body.to === 'plan') { await pairs.planFirst(lead, text, images, { accountId: body.account, kind: body.kind, by: typeof body.by === 'string' ? body.by : null }); return send(res, 200, { ok: true }); }
      const target = body.to === 'partner' ? await pairs.ensure(lead, { accountId: body.account, kind: body.kind }) : chat;
      // after: wait for the other one to finish first (you chose "Send when it's done").
      if (body.clientMessageId && !body.to && !body.after && !images.length && !body.refs?.length) {
        await receipts.deliver(target.key, text, body.clientMessageId, () => pairs.send(target, text, []));
        // The phone may have lost the draft clear as well as the response.
        // A later draft is protected by the original edit timestamp.
        if (body.draftId && body.draftId === target.sessionId && Number.isSafeInteger(body.draftAt) && body.draftAt > 0) {
          setDraft(String(body.draftId).toLowerCase(), '', body.draftAt);
        }
      } else await (body.after ? pairs.sendAfter(target, text, images) : pairs.send(target, text, images));
      return send(res, 200, { ok: true, key: target.key });
    }
    case '/api/run': {
      // Run, stop or restart a project, or set the command it runs with.
      const p = projectAt(body.cwd);
      if (!p || !p.exists) throw fail(404, 'Pick one of your projects.');
      if (body.command !== undefined) runner.setCommand(p.cwd, body.command);
      if (body.action === 'stop') return send(res, 200, await runner.stop(p.cwd));
      if (body.action === 'restart') { await runner.stop(p.cwd); return send(res, 200, runner.start(p.cwd)); }
      if (body.action === 'start') return send(res, 200, runner.start(p.cwd));
      return send(res, 200, runner.status(p.cwd));
    }
    case '/api/chat/branch': {
      // A new chat from one of this chat's replies (lib/branch.js); the original stays as it is.
      const id = String(body.sessionId || '');
      if (isCodexId(id) || isCursorId(id) || isGeminiId(id)) throw fail(400, 'Branching works for Claude chats.');
      let f;
      try { f = sessions.find(id); } catch { throw fail(404, 'That chat’s file wasn’t found.'); }
      const r = branchSession(sessions.fileFor(id), String(body.mid || ''), crypto.randomUUID());
      try { sessions.rename(r.id, `↳ ${f.session.title || 'Branch'}`.slice(0, 120)); } catch { /* keeps its first message as its name */ }
      sessionsChanged();
      log(`Branched chat ${id} into ${r.id} (${r.lines} lines).`);
      return send(res, 200, { sessionId: r.id });
    }
    case '/api/chat/aside': {
      // A side question: a separate chat in the same project that can only look (Claude's plan mode,
      // Codex's read-only), told the chat's latest messages, so the chat itself isn't derailed.
      const lead = pairs.leadOf(chats.get(body.key));
      const q = typeof body.text === 'string' ? body.text.trim().slice(0, 20000) : '';
      if (!q) throw fail(400, 'Type your question.');
      const prov = lead.provider === 'codex' ? 'codex' : 'claude';
      const ctx = lead.sessionId ? await otherChatBlock({ id: lead.sessionId }).catch(() => '') : '';
      // (A Gemini chat's question goes to Claude, as your main account: "gemini" isn't a Claude account.)
      const claudeAs = ['gemini', 'cursor'].includes(lead.provider) ? (mainAccount() || config().accounts[0] || {}).id : lead.account.id;
      const info = await openChat(config(), { account: prov === 'codex' ? null : claudeAs, cwd: lead.cwd, mode: 'new', provider: prov, permissionMode: prov === 'codex' ? 'read-only' : 'plan' });
      const aside = chats.get(info.key);
      aside.aside = true; aside.title = `Aside: ${q.split('\n')[0].slice(0, 50)}`;
      broadcast('live', chats.live()); scheduleActivity();
      await waitReady(aside, 45000);
      if (aside.sessionId) chatPrefs.setDone(aside.sessionId, true);   // in case its id came before it was marked a side question
      aside.send(`${ctx.replace('its latest messages, for context (that chat carries on separately)', 'its latest messages, for context. This is a quick side question about it, asked beside that chat; answer it briefly and don’t change any files')}${q}`, []);
      return send(res, 200, { key: aside.key, provider: prov });
    }
    case '/api/chat/aside-end': {
      // Closed: the side chat stops, and is set aside as done (it's still there, under Done).
      let aside = null; try { aside = chats.get(body.key); } catch { return send(res, 200, { ok: true }); }
      if (!aside.aside) throw fail(400, 'That isn’t a side question.');
      if (aside.sessionId) chatPrefs.setDone(aside.sessionId, true);
      await aside.stop().catch(() => {});
      return send(res, 200, { ok: true });
    }
    case '/api/chat/permission': {
      const decision = ['allow', 'always', 'deny'].includes(body.decision) ? body.decision : null;
      if (!decision) throw fail(400, 'Choose allow or deny.');
      // Exactly the request the card showed: one that's gone is "already answered" (409), never the next one.
      if (body.requestId == null || String(body.requestId) === '') throw fail(400, 'Say which request this answers.');
      let answers;
      if (body.answers !== undefined) {
        if (!body.answers || typeof body.answers !== 'object' || Array.isArray(body.answers)) throw fail(400, 'Bad answers.');
        answers = {};
        for (const [k, v] of Object.entries(body.answers).slice(0, 10)) answers[String(k).slice(0, 2000)] = String(v).slice(0, 4000);
      }
      chats.get(body.key).answer(String(body.requestId ?? ''), { decision, message: typeof body.message === 'string' ? body.message.slice(0, 4000) : '', answers });
      return send(res, 200, { ok: true });
    }
    case '/api/chat/interrupt': {
      const chat = chats.get(body.key);
      keepWorking.stop(keepOwnId(pairs.leadOf(chat)), 'stop');   // Stop means stop: it isn't told to carry on a few minutes later
      await chat.interrupt();
      return send(res, 200, { ok: true });
    }
    // Codex not answering a Stop: its app-server is started afresh (the chats on it open their conversations
    // again on the new one; lib/codex.js CodexChat.serverDied). For a chat with Codex as its partner, the partner's.
    case '/api/chat/codex-restart': {
      const chat = chats.get(body.key);
      const cx = chat.provider === 'codex' ? chat : [...chats.chats.values()].find(c => c.parentKey === chat.key && c.provider === 'codex' && c.state !== 'ended');
      if (!cx || !cx.srv || typeof cx.srv.restart !== 'function') throw fail(400, 'There’s no Codex here to restart.');
      const running = !!cx.srv.proc;
      return send(res, 200, { ok: true, running, restarted: cx.srv.restart('You restarted Codex', { unlessRecent: true }) });
    }
    case '/api/chat/keep': {
      const lead = pairs.leadOf(chats.get(body.key));
      if (isCommanderId(lead.sessionId)) throw fail(400, 'The Commander doesn’t need keeping at it.');
      const id = keepOwnId(lead);
      if (body.action === 'off') { if (id) keepWorking.stop(id); } else {
        if (!id) throw fail(409, 'Send it a message first: it isn’t its own conversation until its first reply.');
        keepWorking.start({ id, until: Number(body.until), quietMinutes: Number(body.quiet), note: body.note, how: body.how });
      }
      scheduleActivity();
      return send(res, 200, { keep: id ? keepWorking.view(id) : null });
    }
    case '/api/chat/compact': await chats.get(body.key).compact(); return send(res, 200, { ok: true });
    // MCP in a chat: its servers (for /mcp), signing in to one (through the chat's own Claude Code, so the
    // tools load right there; a Codex chat signs in through its account's Codex), connecting one again.
    case '/api/chat/mcp': return send(res, 200, await mcpAuth.chatServers(mcpChat(body.key)));
    case '/api/chat/mcp-signin': {
      const chat = mcpChat(body.key), provider = chat.provider || 'claude';
      return send(res, 200, { flow: await mcpAuth.start({ provider, account: chat.account, name: String(body.name || ''), chat: provider === 'claude' ? chat : null, cwd: chat.cwd, local: !remote }) });
    }
    case '/api/chat/mcp-reconnect': return send(res, 200, await mcpAuth.reconnect(mcpChat(body.key), String(body.name || '')));
    // "Make a pull request": the chat is asked to, following its repository's own PR instructions.
    case '/api/chat/make-pr': {
      const chat = chats.get(body.key);
      if (chat.state === 'ended') throw fail(409, 'This chat has stopped. Start it again first.');
      const where = await prs.slugOf(chat.cwd).catch(() => ({}));
      await pairs.send(chat, prsLib.makePrPrompt(typeof body.note === 'string' ? body.note : '', where.slug || null));
      return send(res, 200, { ok: true });
    }
    case '/api/chat/undo': {
      const chat = chats.get(body.key), r = await chat.undoTurn(body.turn, !!body.force);
      if (r && r.restored && r.restored.length) {
        (chat.undoneFiles || (chat.undoneFiles = [])).push(r.restored);
        // The others in the chat hear too: they may have built on what's gone.
        for (const m of pairs.matesOf(chat)) if (m.live) (m.live.partnerUndone || (m.live.partnerUndone = [])).push(r.restored);
      }
      return send(res, 200, r);
    }
    case '/api/chat/review': return send(res, 200, await startReview(chats.get(body.key), body.files, body.base, ['claude', 'both'].includes(body.by) ? body.by : 'codex', typeof body.account === 'string' ? body.account : null));
    // stop: stop after the current step; otherwise start, from a finished review with findings.
    case '/api/chat/resume-at': return send(res, 200, resumeAt(chats.get(body.key), String(body.at || ''), !!body.cancel));
    case '/api/chat/review-loop': {
      const chat = chats.get(body.key);
      if (body.stop) return send(res, 200, reviewLoop.stop(chat));
      const r = body.review || {};
      const findings = Array.isArray(r.findings) ? r.findings.slice(0, 40) : [];
      reviewLoop.start(chat, { id: String(r.id || ''), what: String(r.what || ''), base: r.base ? String(r.base) : null, findings, files: Array.isArray(body.files) ? body.files : [] });
      return send(res, 200, { ok: true });
    }
    case '/api/chat/mode': {
      { const ch = chats.chats.get(String(body.key || '')); if (ch) delete ch.fullWas; }
      const chat = chats.get(body.key);
      await chat.setMode(body.mode);
      remember(chat, { mode: chat.permissionMode });
      // Its partner follows (Codex in a Claude chat, or Claude in a Codex chat), from its next turn.
      for (const mate of chat.parentKey ? [] : pairs.crewOf(chat).filter(p => p.state !== 'ended')) {
        const m = followMode(chat.provider || 'claude', chat.permissionMode, mate.provider || 'claude');
        if (m) { try { await mate.setMode(m); } catch (err) { log(`The partner couldn’t follow the mode: ${err.message}`); } }
      }
      return send(res, 200, { ok: true });
    }
    case '/api/chat/model-default': {
      return send(res, 200, { model: chatPrefs.chooseModel(body.provider, body.model) });
    }
    case '/api/chat/model': {
      // Switches the model and/or effort for the next replies, and remembers the choice.
      const chat = chats.get(body.key);
      if (body.model) await chat.setModel(String(body.model));
      if (body.effort) await chat.setEffort(String(body.effort));
      if (typeof body.fast === 'boolean' && typeof chat.setFast === 'function') chat.setFast(body.fast);
      remember(chat, { ...(body.model ? { model: chat.model } : {}), ...(body.effort ? { effort: chat.effort } : {}), ...(typeof body.fast === 'boolean' ? { fast: body.fast ? 'on' : null } : {}) });
      if (body.model) chatPrefs.chooseModel(/:/.test(chat.model) ? 'ollama' : chat.provider || 'claude', chat.model);
      return send(res, 200, chat.modelInfo());
    }
    case '/api/chat/companion': {
      // The other assistant, working inside this chat (Codex in a Claude chat, Claude in a Codex chat).
      const lead = pairs.leadOf(chats.get(body.key));
      if (lead.aide) throw fail(400, 'Companion’s chats have no partners: they can only use the web, and a partner could do more.');
      return send(res, 200, (await pairs.ensure(lead, { accountId: body.account, kind: body.kind })).info());
    }
    case '/api/chat/stop': {
      const chat = chats.get(body.key);
      // Carrying on as another account stops it too, to start again: that's still keeping at it.
      if (!body.switching) keepWorking.stop(keepOwnId(pairs.leadOf(chat)), 'stop');
      // Switching accounts changes the main one only: its partner keeps running and is its partner again
      // once it resumes (openChatNow, pairs.adopt). Not taken up again within a minute, it stops after all.
      if (!chat.parentKey && !body.switching) for (const p of pairs.crewOf(chat)) { try { await p.stop(); } catch { /* already gone */ } }
      if (!chat.parentKey && body.switching) {
        chat.switchingAway = true;
        const crew = pairs.crewOf(chat);
        if (crew.length) setTimeout(() => { for (const p of crew) if (p.state !== 'ended' && p.parentKey === chat.key) p.stop(); }, 60000).unref();
      }
      await chat.stop();
      return send(res, 200, { ok: true });
    }
    case '/api/chat/to-terminal': {
      // Moves a chat from the window to a terminal: stop it here, then resume it there as the same account.
      // Everything is checked before the chat is stopped, so a failure never leaves you with neither.
      const chat = chats.get(body.key);
      if (chat.provider === 'cursor') throw noCursorTerminal();
      keepWorking.stop(keepOwnId(pairs.leadOf(chat)), 'off');
      const id = chat.sessionId;
      if (!id) throw fail(400, 'This chat hasn’t started yet, so there’s nothing to move. Send a message first.');
      if (chat.provider === 'gemini') {
        if (!gemini.publicState().checked) await gemini.refreshAccount().catch(() => null);
        requireGeminiReady();
        await chat.stop();
        const r = await sys.openAgyTerminal(c, geminiLib.agyPath(c.gemini.command), chat.cwd, id, String(chat.title || '').slice(0, 32));
        if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
        sessions.recordLaunch(id, geminiLib.ACCOUNT, 'resume');
        broadcast('sessions');
        return send(res, 200, r);
      }
      if (chat.provider === 'codex') {
        await chat.stop();
        const inst = codexById(chat.account && chat.account.id) || codexActive();
        const r = await sys.openCodexTerminal(inst.config(), chat.cwd, `resume ${id}`, String(chat.title || '').slice(0, 32));
        if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
        sessions.recordLaunch(id, inst.ACCOUNT, 'resume');
        return send(res, 200, r);
      }
      const { project, session } = sessions.find(id);
      const a = acc.findAccount(c, chat.account.id);
      await guarded(a);
      await chat.stop();
      acc.prepareForLaunch(c, a);
      const r = await sys.openTerminal(c, a, project.cwd, `--resume ${session.id}`, session.title.slice(0, 32));
      if (!r.ok && !r.dryRun) throw fail(500, `Couldn’t open a terminal: ${r.error}`);
      sessions.recordLaunch(session.id, a, 'resume');
      return send(res, 200, r);
    }
  }
  throw fail(404, 'Not found.');
}

// The chat a new sub-session is started from: any chat in the list, by id.
function parentFor(id) {
  if (isCodexId(id)) return codexFind(id).thread.id;
  if (isCursorId(id)) return id;
  if (isGeminiId(id)) { const r = geminiRow(id); if (!r) throw fail(404, 'That Gemini chat isn’t in the list any more.'); return r.id; }
  return sessions.find(id).session.id;
}
// What a chat last said, in full (up to a few thousand characters), for a sub-session's brief.
async function lastReply(id, max = 6000) {
  let items = [];
  if (isCodexId(id)) items = (await codex.history(id, null, null)).items || [];
  else if (isCursorId(id)) items = cursor.history(id).items;
  else if (isGeminiId(id)) items = gemini.history(id).items;
  else items = (await chatLib.readHistory(sessions.fileFor(id), { limit: 30 })).items;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== 'assistant') continue;
    const text = (it.blocks || []).filter(b => b.type === 'text').map(b => b.text).join('\n\n').trim();
    if (text) return text.length > max ? `${text.slice(0, max)}…` : text;
  }
  return '';
}
// A running chat's details for the window, with its paired Codex helper's id if it has one.
function attachedInfo(chat) {
  return { ...chat.info(), attached: true, companionThread: chat.sessionId && !chat.parentKey ? chatPrefs.companionOf(chat.sessionId) : null, ...crewInfo(chat) };
}
// Remembers what you chose for a chat, and as its project's default for new chats.
function remember(chat, changes) {
  chat.choices = { ...(chat.choices || {}), ...changes };
  chatPrefs.set({ sessionId: chat.sessionId, cwd: chat.cwd, provider: chat.provider || 'claude' }, changes);
}
// Remembers a model and effort for this chat only (not as its project's default), so it resumes on them: now if it
// has an id, else once it has one (see onSession). Empty ones are left out.
function keepForChat(chat, choice) {
  const keep = Object.fromEntries(Object.entries(choice).filter(([, v]) => v));
  if (!chat || !Object.keys(keep).length) return;
  if (chat.sessionId) chatPrefs.set({ sessionId: chat.sessionId, provider: chat.provider || 'claude' }, keep);
  else chat.choices = { ...(chat.choices || {}), ...keep };
}

function chatEvents(req, res, url) {
  const chat = chats.get(url.searchParams.get('key'));
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.write('retry: 2000\n\n');
  const after = Math.max(Number(url.searchParams.get('after') || 0), Number(req.headers['last-event-id'] || 0) || 0);
  if (!boundedWrite(res, `event: hello\ndata: ${JSON.stringify(chat.info())}\n\n`)) return;
  for (const ev of chat.buffer) if (ev.seq > after && !boundedWrite(res, `id: ${ev.seq}\nevent: chat\ndata: ${JSON.stringify(ev)}\n\n`)) return;
  // The end of the replay, so a window opening both of a duo's chats can put the two in time order.
  if (!boundedWrite(res, 'event: replayed\ndata: {}\n\n')) return;
  chat.clients.add(res);
  const ping = setInterval(() => boundedWrite(res, ': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); chat.clients.delete(res); });
}

// ---------- http ----------

const CSP_BASE = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self'; frame-ancestors 'self'";
const CSP = `${CSP_BASE.replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:* ws://localhost:*")}; frame-src 'self' http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*`;
// Lite's side viewer shows links beside a chat (previews, dev servers on this Mac), so its page may
// frame web pages and local servers. The full app's page keeps the stricter policy.
// Lite's Home Screen icon for the look you picked (Safari reads it from the page, not from scripts).
function liteIconPath() { let skin = 'plain'; try { skin = String(liteStore.get().look.skin).replace(/-pro$/, ''); } catch { /* plain */ } return `/ui-lite/icon-${['plain', 'imperial', 'rebel'].includes(skin) ? skin : 'plain'}.png`; }
const LITE_CSP = `${CSP_BASE}; frame-src 'self' https: http://localhost:* http://127.0.0.1:* http://*.localhost:*`;

// Serves the app. Phone access (lib/remote.js) checks the phone's pairing first, then calls this
// with remote = true; the PC's own window only ever comes through 127.0.0.1.
async function handleRequest(req, res, { remote = false } = {}) {
  const host = req.headers.host || '';
  if (!remote && host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) { res.writeHead(403); return res.end('Forbidden'); }
  const fwd = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  if (req.headers.origin && (remote ? (req.headers.origin !== `http://${host}` && req.headers.origin !== `https://${host}` && !(fwd && req.headers.origin === `https://${fwd}`)) : !ORIGINS.has(req.headers.origin))) { res.writeHead(403); return res.end('Forbidden'); }
  let url;
  try { url = new URL(req.url, `http://${host}`); } catch { res.writeHead(400); return res.end('Bad request'); }
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      const html = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8').replace('__TOKEN__', TOKEN).replace('__REMOTE__', remote ? 'true' : 'false');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      return res.end(html);
    }
    // Switcher Lite: its own page and files, the same token and rules as the full app.
    if (req.method === 'GET' && (url.pathname === '/lite' || url.pathname === '/lite/')) {
      // Opened here: from now on (and after restarts) its background checks run.
      try { if (liteStore.markUsed()) log('Switcher Lite opened here for the first time; its background checks start.'); liteRoutes.startSampling(); } catch (err) { log(`Lite: ${err.message}`); }
      const html = fs.readFileSync(path.join(APP_DIR, 'ui-lite', 'index.html'), 'utf8').replace('/apple-touch-icon.png', liteIconPath()).replace('__ICON__', liteIconPath()).replace('__TOKEN__', TOKEN).replace('__REMOTE__', remote ? 'true' : 'false');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': LITE_CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      return res.end(html);
    }
    // Its Home Screen manifest (notifications use the app's own service worker, /sw.js).
    if (req.method === 'GET' && url.pathname === '/lite.webmanifest') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(fs.readFileSync(path.join(APP_DIR, 'ui-lite', 'manifest.json'), 'utf8').replace(/\/apple-touch-icon\.png", "sizes": "180x180"/, `${liteIconPath()}", "sizes": "512x512"`));
    }
    // Lite's own Home Screen icons, one per look.
    if (req.method === 'GET' && /^\/ui-lite\/icon-(plain|imperial|rebel)\.png$/.test(url.pathname)) {
      let buf;
      try { buf = fs.readFileSync(path.join(APP_DIR, url.pathname.slice(1))); } catch { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      return res.end(buf);
    }
    if (req.method === 'GET' && /^\/ui-lite\/[a-z0-9-]+\.(js|css)$/.test(url.pathname)) {
      let text;
      try { text = fs.readFileSync(path.join(APP_DIR, url.pathname.slice(1)), 'utf8'); } catch { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': `${url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript'}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(text);
    }
    // Fonts and their licence, sound cues and the themes' paintings (art/, WebP only; their originals in art/src/ stay unserved).
    if (req.method === 'GET' && /^\/(fonts\/(?:[a-z0-9-]+\.woff2|OFL\.txt)|sounds\/[a-z0-9-]+\.mp3|art\/[a-z0-9-]+\.webp)$/.test(url.pathname)) {
      let data;
      try { data = fs.readFileSync(path.join(APP_DIR, url.pathname.slice(1))); } catch { res.writeHead(404); return res.end(); }
      const ext = path.extname(url.pathname);
      res.writeHead(200, { 'Content-Type': ext === '.mp3' ? 'audio/mpeg' : ext === '.webp' ? 'image/webp' : ext === '.txt' ? 'text/plain; charset=utf-8' : 'font/woff2', 'Cache-Control': 'max-age=604800', 'X-Content-Type-Options': 'nosniff' });
      return res.end(data);
    }
    const STATIC = { '/theme.js': 'text/javascript', '/styles.css': 'text/css', ...(remote ? { '/sw.js': 'text/javascript' } : {}) };
    const type = STATIC[url.pathname] || (/^\/ui\/(?:vendor\/)?[a-z0-9-]+\.js$/.test(url.pathname) ? 'text/javascript' : /^\/ui\/(?:vendor\/)?[a-z0-9-]+\.css$/.test(url.pathname) ? 'text/css' : null);
    if (req.method === 'GET' && type) {
      let text;
      try { text = fs.readFileSync(path.join(APP_DIR, url.pathname.slice(1)), 'utf8'); } catch { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(text);
    }
    if (req.method === 'GET' && url.pathname === '/api/chat/events') {
      if (url.searchParams.get('token') !== TOKEN) { res.writeHead(403); return res.end(); }
      return chatEvents(req, res, url);
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      if (url.searchParams.get('token') !== TOKEN) { res.writeHead(403); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      // (Activity is only sent when it changed: one that connects gets it as it is now, even if its own read of it fails.)
      activitySaid = ''; scheduleActivity();
      boundedWrite(res, `event: chat-focus\ndata: ${JSON.stringify(liteStore.focusView())}\n\n`);
      boundedWrite(res, `event: tasks\ndata: ${JSON.stringify(queueSnapshot())}\n\n`);
      const ping = setInterval(() => boundedWrite(res, ': ping\n\n'), 25000);
      // A window that names itself takes its chats over this one connection too (lib/streams.js).
      const stream = cleanId(url.searchParams.get('stream'));
      const leave = stream ? streams.open(stream, res) : null;
      req.on('close', () => { clearInterval(ping); clients.delete(res); if (leave) leave(); });
      pollRunning();
      return;
    }
    // Asked by a copy that's starting up: is this the same app and the same code? Nothing private.
    if (req.method === 'GET' && url.pathname === '/api/version') return send(res, 200, { app: 'session-switcher', version: APP_VERSION, build: BUILD, pid: process.pid });
    if (url.pathname.startsWith('/api/')) {
      // Handing chats over to the next copy: changes now would be lost, so they wait for it.
      if (handingOver && req.method !== 'GET') { res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '3' }); return res.end(JSON.stringify({ error: 'Switcher is restarting. Try again in a moment.' })); }
      // Images shown with <img> can't send headers, so that one read-only route also takes the token in the URL.
      const imageGet = req.method === 'GET' && (url.pathname === '/api/image' || url.pathname === '/api/media' || url.pathname === '/api/themes/art') && url.searchParams.get('token') === TOKEN;
      // Switcher Lite's gallery: a picture Codex generated (or its thumbnail), by thread and file name.
      if (req.method === 'GET' && url.pathname === '/api/lite/gimg' && url.searchParams.get('token') === TOKEN) {
        const q = url.searchParams, f = q.get('thumb') ? await liteRoutes.images.thumbReady(q.get('thread'), q.get('file')) : liteRoutes.images.fileFor(q.get('thread'), q.get('file'));
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': /\.jpe?g$/i.test(f) ? 'image/jpeg' : /\.webp$/i.test(f) ? 'image/webp' : 'image/png', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return require('stream').pipeline(fs.createReadStream(f), res, () => {});
      }
      if (imageGet && url.pathname === '/api/media') return sendMedia(req, res, url);
      // The notification's buttons and the Android app's connection have no page token: the phone's
      // pairing (and, for Allow/Deny, a one-time token) is what lets them in.
      // A laptop of yours copying your work (lib/mirror.js): its pairing is what lets it in, and the
      // header (which a web page elsewhere can't send without asking first) shows it's the app itself.
      if (remote && req.device && url.pathname.startsWith('/api/mirror/') && req.headers['x-switcher-mirror'] === '1') return await mirrorApi(req, res, url);
      // A chat's browser tools (lib/browser-mcp.js): the chat's own key lets them reach its own tabs, and nothing else.
      if (!remote && req.method === 'POST' && url.pathname === '/api/browser/tool' && req.headers['x-switcher-browser']) {
        const b = await readBody(req, 256 * 1024);
        return send(res, 200, await browser.callTool(String(req.headers['x-switcher-browser']), b.name, b.arguments));
      }
      const pushAct = remote && req.device && ((req.method === 'POST' && (url.pathname === '/api/push/act' || url.pathname === '/api/push/reply')) || (req.method === 'GET' && url.pathname === '/api/notify/stream'));
      if (req.headers['x-switcher-token'] !== TOKEN && !imageGet && !pushAct) return send(res, 403, { error: 'This page is out of date. Reload it.', reason: 'stale' });
      return await handleApi(req, res, url, remote);
    }
    res.writeHead(404); res.end('Not found');
  } catch (err) {
    if (!err.status || err.status >= 500) { log(`Error on ${req.method} ${url.pathname}: ${err.stack || err.message}`); noteProblem('PC', `${req.method} ${url.pathname}: ${err.message}`, err.stack); }
    // The app's own messages are written for you; a slip inside (a missing file, a code error) isn't, so it
    // says so plainly (the details are in switcher.log).
    const internal = !err.status && (err.code || err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError || err instanceof SyntaxError);
    if (!res.headersSent) send(res, err.status || 500, { error: internal ? 'Something went wrong on the PC. The details are in switcher.log; trying again usually helps.' : err.message, reason: err.reason });
    else if (!res.writableEnded) res.end();
  }
  return undefined;
}
const server = http.createServer((req, res) => { handleRequest(req, res); });
// Local-only WebSocket endpoint for the docked interactive Terminal (never attached to the remote phone server).
server.on('upgrade', (req, socket, head) => {
  const host = req.headers.host || '';
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return wsLib.rejectUpgrade(socket, 403, 'Forbidden');
  if (req.headers.origin && !ORIGINS.has(req.headers.origin)) return wsLib.rejectUpgrade(socket, 403, 'Forbidden');
  const sfs = req.headers['sec-fetch-site'];
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return wsLib.rejectUpgrade(socket, 403, 'Forbidden');
  let url;
  try { url = new URL(req.url, `http://${host}`); } catch { return wsLib.rejectUpgrade(socket, 400, 'Bad Request'); }
  if (url.pathname !== '/ws/terminal') return wsLib.rejectUpgrade(socket, 404, 'Not Found');
  const tok = Buffer.from(String(url.searchParams.get('token') || ''), 'utf8');
  const exp = Buffer.from(TOKEN, 'utf8');
  if (tok.length !== exp.length || !crypto.timingSafeEqual(tok, exp)) return wsLib.rejectUpgrade(socket, 403, 'Forbidden');
  const id = url.searchParams.get('id');
  if (!id) return wsLib.rejectUpgrade(socket, 400, 'Missing terminal id');
  const ws = wsLib.acceptUpgrade(req, socket, head);
  if (ws) terminals.attach(id, ws);
  return undefined;
});

// Phone access: off unless turned on in Setup.
const phone = remoteLib.createRemote({ dataDir: DATA_DIR, appDir: APP_DIR, version: APP_VERSION, log, getPrefs: () => config().prefs, handle: handleRequest });

// ---------- your home PC and a laptop of yours (lib/mirror.js on the PC, lib/homepc.js on the laptop) ----------
// What this PC offers to copy: the folders your chats and projects are in, and each tool's own folder.
function mirrorPlan() {
  const c = config();
  const projects = [], parents = [];
  try { for (const p of sessionsWithCodex().projects) if (p.exists) projects.push(p.cwd); } catch { /* no chats yet */ }
  try {
    const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'projects.json'), 'utf8'));
    if (reg.lastParent) parents.push(reg.lastParent);
    for (const a of reg.added || []) if (a && a.cwd) projects.push(a.cwd);
  } catch { /* none added */ }
  const main = path.resolve(c.mainConfigDir);
  const claudeDirs = [{ id: 'main', name: 'Main', dir: main, main: true }];
  for (const a of c.accounts) if (a.configDir && path.resolve(a.configDir) !== main && !claudeDirs.some(d => d.dir === path.resolve(a.configDir))) claudeDirs.push({ id: a.id, name: a.name, dir: path.resolve(a.configDir), main: false });
  return mirrorLib.plan({ projects, parents, claudeDirs, codexHome: codexHomes.MAIN_HOME(), geminiHome: GEMINI_HOME(), dataDir: DATA_DIR });
}
const mirror = mirrorLib.createMirror({ getPlan: mirrorPlan, dataDir: DATA_DIR, log });
async function mirrorApi(req, res, url) {
  // Off until it's turned on at this computer (Setup → Your home PC): a pairing alone doesn't open your files.
  if (config().prefs.homePcShare !== true) {
    if (req.method === 'PUT') req.resume();
    throw fail(403, 'Copying isn’t turned on on your home PC. At the PC, open Setup → Your home PC and turn on “This is my home PC”.', 'share-off');
  }
  const q = url.searchParams, route = `${req.method} ${url.pathname}`;
  if (route === 'GET /api/mirror/plan') { log(`Copy to a laptop: “${req.device.name}” asked what there is.`); return send(res, 200, { ...mirrorPlan(), claude: mirrorLib.claudeExtras() }); }
  if (route === 'GET /api/mirror/list') return mirror.list(res, q.get('root'));
  if (route === 'GET /api/mirror/file') return mirror.get(req, res, q.get('root'), q.get('p'));
  if (route === 'PUT /api/mirror/file') return send(res, 200, await mirror.put(req, res, q.get('root'), q.get('p'), q.get('base'), q.get('mtime')));
  throw fail(404, 'Not found.');
}
// This computer as the laptop: your home PC's Session Switcher in the window, and copies both ways.
const homePc = homePcLib.createHomePc({ dataDir: DATA_DIR, log, proxyPort: Number(OWN_ENV.SWITCHER_HOME_PORT) || PORT + 13, tailscale: args => tailscale(args), onChange: () => broadcast('homepc') });
// Both halves are off until you turn them on: this computer as the home PC (homePcShare, changed only at
// the computer itself, never from a paired device), and this computer as the laptop (paired, or not).
const homePcView = () => { const p = config().prefs; return { ...homePc.status(), share: p.homePcShare === true, phoneOn: !!(p.phone && p.phone.enabled) }; };
async function homePcApi(req, res, route, remote) {
  if (remote) throw fail(403, 'That can only be done at the computer itself.');
  if (route === 'GET /api/homepc') {
    if (homePc.settings().key && Date.now() - (homePc.status().checkedAt || 0) > 10000) await homePc.probe();
    return send(res, 200, homePcView());
  }
  if (route === 'POST /api/homepc/share') {
    const on = (await readBody(req)).on === true;
    config().prefs.homePcShare = on;
    save();
    phone.longRequests();   // a big file sent back may take longer than a request is usually given
    log(`Home PC: letting a paired laptop copy your work is ${on ? 'on' : 'off'}.`);
    broadcast('homepc');
    return send(res, 200, homePcView());
  }
  if (route === 'POST /api/homepc/find') return send(res, 200, await homePc.find());
  if (route === 'POST /api/homepc/stop') { homePc.stopCopy(); return send(res, 200, homePcView()); }
  if (route === 'POST /api/homepc/forget') { homePc.forget(); return send(res, 200, homePcView()); }
  const b = await readBody(req);
  if (route === 'POST /api/homepc/pair') { await homePc.pair({ address: b.address, port: b.port, code: b.code }); return send(res, 200, homePcView()); }
  if (route === 'POST /api/homepc/copy') { await homePc.start(b.dir === 'up' ? 'up' : 'down', { force: !!b.force, all: !!b.all }); return send(res, 200, homePcView()); }
  if (route === 'POST /api/homepc/use') { homePc.setUse(b.use); return send(res, 200, homePcView()); }
  if (route === 'POST /api/homepc/showing') { homePc.setShowing(b); return send(res, 200, homePcView()); }
  throw fail(404, 'Not found.');
}

// ---------- notifications on phones (lib/push.js; the phone's side: the Android app, sw.js, ui/push.js) ----------
const pushes = pushLib.createPush({ dataDir: DATA_DIR, log });
// Switcher Lite's own alerts (a plan at its floor, a reset lapsing, routines) go out the same way.
liteRoutes.usePush(async msg => {
  let sent = 0;
  const id = msg.id || `${msg.tag || msg.kind || 'lite'}:${msg.at || Date.now()}`;
  for (const w of appWatchers) {
    if (pushLib.wants(pushes.appPrefs(w.device.id), { kind: msg.kind, sessionId: msg.sessionId || null })) { toApp(w, { ...msg, id }); sent++; }
  }
  if (!pushes.count()) return sent;
  const out = await pushes.notify({ ...msg, liteIcon: liteIconPath() }, prefs => pushLib.wants(prefs, { kind: msg.kind, sessionId: msg.sessionId || null }));
  return sent + out.filter(o => o.status >= 200 && o.status < 300).length;
});
pushes.keepDevices(phone.status().devices.map(d => d.id));
// Your pull requests, watched (lib/prwatch.js): every four minutes while GitHub is signed in, what changed on yours and
// who asked for your review is told to the window (a notification there), kept two days for the welcome-back card, and
// sent to a paired phone. Setup can turn it off. The test copy of the app doesn't look by itself (/api/prs/watch, in a
// dry run only, gives it what to compare).
const prWatchLib = require('./lib/prwatch');
const PRWATCH_FILE = path.join(DATA_DIR, 'pr-watch.json');
let prWatch = store.loadOwnJson(PRWATCH_FILE, null, () => {});
let prWatching = false, prWatchGeneration = 0;
function resetPrWatch() {
  prWatchGeneration++;
  prWatch = null;
  try { fs.unlinkSync(PRWATCH_FILE); } catch { /* none */ }
}
async function watchPrs({ board = null, login = null } = {}) {
  // Off: what was kept goes too, so turning it on again later starts afresh rather than telling days of changes.
  if (config().prefs.prNotices === false) { if (prWatch) resetPrWatch(); return []; }
  if (prWatching) return [];
  prWatching = true;
  const generation = prWatchGeneration;
  try {
    let list, me = login;
    try {
      if (board) list = board;
      else { const b = await prs.board({ fresh: true }); if (b.partial) return []; list = b.prs; me = b.login; }   // half an answer isn't the whole list
    } catch { return []; }   // GitHub not signed in, or offline: next time
    if (generation !== prWatchGeneration || config().prefs.prNotices === false) return [];
    const who = me?.toLowerCase() || null, before = (prWatch?.login || null) === who ? prWatch : null;
    const snap = prWatchLib.snapshot(list, me, before?.snap), now = Date.now();
    // Review requests already told (two weeks), so one that drops out of GitHub's list and comes back isn't told again.
    const asked = Object.fromEntries(Object.entries(before?.asked || {}).filter(([, at]) => now - at < 14 * 864e5));
    const events = before?.snap ? prWatchLib.changes(before.snap, snap, now, new Set(Object.keys(asked))) : [];
    for (const e of events) if (e.kind === 'review-asked') asked[`${e.repo.toLowerCase()}#${e.number}`] = now;
    for (const [k, st] of Object.entries(snap)) if (st.review && !asked[k] && !before?.snap) asked[k] = now;
    const kept = [...events, ...(before?.events || [])].filter(e => now - e.at < 2 * 864e5).slice(0, 40);
    prWatch = { at: now, login: who, snap, events: kept, asked };
    try { store.writeJsonAtomic(PRWATCH_FILE, prWatch); } catch (err) { log(`Couldn’t save pr-watch.json: ${err.message}`); }
    if (events.length) {
      invalidateRelatedBoard();
      log(`PRs: ${events.map(e => e.title).join('; ')}.`);
      broadcast('pr-events', { events: events.map(e => ({ ...e, action: prWatchLib.ACTION[e.kind] })) });
      for (const e of events) {
        const msg = { kind: 'pr', id: e.id, tag: `pr:${e.repo}#${e.number}`, title: e.title, body: e.body, at: e.at, ttl: 6 * 3600 };
        for (const w of appWatchers) { const pf = pushes.appPrefs(w.device.id); if (pushLib.wants(pf, { kind: 'pr' }) && !holdForDigest(`app:${w.device.id}`, pf, msg)) toApp(w, msg); }
        if (pushes.count()) await pushes.notify(msg, (pf, sb) => pushLib.wants(pf, { kind: 'pr' }) && !holdForDigest(`web:${sb.endpoint}`, pf, msg)).catch(() => {});
      }
    }
    return events;
  } finally { prWatching = false; }
}
if (!sys.DRY_RUN) { const t = setTimeout(() => { watchPrs(); const i = setInterval(watchPrs, 4 * 60e3); if (i.unref) i.unref(); }, 90e3); if (t.unref) t.unref(); }
const pushSeen = { map: new Map(), primed: false };
// Allow/Deny on a notification: one-time tokens, each for one request, for an hour.
const pushActs = new Map();
// Reply from a notification: one-time tokens, each for one chat, for six hours.
const pushReplies = new Map();
setInterval(() => { const now = Date.now(); for (const m of [pushActs, pushReplies]) for (const [k, v] of m) if (v.exp < now) m.delete(k); }, 5 * 60e3).unref();
// The single question a chat is asking (its text and choices), if that's what it waits on.
function questionOf(key, requestId) {
  try {
    const p = chats.get(key).pending.get(requestId);
    const qs = p && p.event && p.event.questions;
    return qs && qs.length === 1 && qs[0].options ? qs[0] : null;
  } catch { return null; }
}
let pushTimer = null;
function schedulePush() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; sendPushes().catch(err => log(`Push: ${err.message}`)); }, 900);
}
// A chat's crew, for its window: who's in it (running, or from before), each running one's key, and
// each one's conversation (for its earlier messages).
function crewInfo(chat) {
  if (!chat || chat.parentKey) return {};
  let kinds = [], running = {}, threads = {};
  try {
    kinds = pairs.kindsIn(chat);
    for (const p of pairs.crewOf(chat)) if (p.state !== 'ended') running[p.provider || 'claude'] = p.key;
    if (chat.sessionId) { const c = chatPrefs.crewOf(chat.sessionId); for (const k of Object.keys(c)) threads[k] = c[k]; }
  } catch { /* not paired */ }
  return { crew: { kinds, running, threads } };
}
const chatTitleOf = x => {
  if (x.parentKey) { try { const p = chats.get(x.parentKey); return `${RACE_NAMES[x.provider] || 'Codex'} · ${chatTitleOf(p.summary())}`; } catch { /* gone */ } }
  if (x.sessionId && x.provider !== 'codex') { try { const t = sessions.find(x.sessionId).session.title; if (t) return t; } catch { /* not saved yet */ } }
  return x.title || 'A chat';
};
const pushLine = t => String(t || '').replace(/`{3}[\s\S]*?(`{3}|$)/g, ' ').replace(/[*_#>`]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').split(/\r?\n/).map(l => l.trim()).filter(Boolean).pop() || '';
function wantsToText(p) {
  if (p.question) return 'Has a question for you';
  if (p.detail) return `Wants to run: ${p.detail}`;
  return p.summary ? `Wants to ${p.toolName === 'Delete' ? 'delete' : p.toolName === 'Edit' || p.toolName === 'Write' ? 'edit' : 'use'}: ${p.summary}` : `Wants to use ${p.toolName || 'a tool'}`;
}
// The Android apps connected right now (each listens on /api/notify/stream while on your Wi-Fi).
const appWatchers = new Set();   // { res, device }
// You wrote to this chat (or its partner) in the last three hours: its replies are ones you're waiting for.
const RECENT_MS = 3 * 3600e3;
function yourRecentOf(x) {
  const since = new Date(Date.now() - RECENT_MS).toISOString();
  const wrote = c => { try { const ch = chats.get(c); return ch.buffer.some(e => e.kind === 'user' && e.local && (e.at || '') >= since); } catch { return false; } };
  return wrote(x.key) || (x.parentKey ? wrote(x.parentKey) : false);
}
const sidOf = x => (x.parentKey ? (() => { try { return chats.get(x.parentKey).sessionId; } catch { return null; } })() : x.sessionId);
// One notification's message. id tells the phone whether it has shown this one already.
function pushMessage(n, now = Date.now()) {
  const x = n.chat;
  if (n.kind === 'clear') return { kind: 'clear', tag: `needs-${x.key}`, key: x.key, at: now };
  const title = chatTitleOf(x), folder = x.folder ? ` · ${x.folder}` : '';
  if (n.kind === 'needs') {
    const p = n.pending;
    let act = null, choices = null, body = wantsToText(p);
    if (!p.question) { act = crypto.randomBytes(18).toString('base64url'); pushActs.set(act, { key: x.key, requestId: p.requestId, exp: now + 3600e3 }); }
    else {
      // One question with a few answers: each answer is a button on the notification.
      const q = questionOf(x.key, p.requestId);
      if (q) {
        body = q.question;
        if (!q.multiSelect && q.options.length >= 2 && q.options.length <= 3) {
          choices = q.options.map(o => { const t = crypto.randomBytes(18).toString('base64url'); pushActs.set(t, { key: x.key, requestId: p.requestId, answers: { [q.question]: o.label }, exp: now + 3600e3 }); return { label: o.label.slice(0, 40), token: t }; });
        }
      }
    }
    return { kind: 'needs', id: `${x.key}:${p.requestId}`, title: `${title} needs you`, body: String(body).slice(0, 220), chatTitle: title, tag: `needs-${x.key}`, key: x.key, sessionId: x.sessionId || null, act, choices, at: now, ttl: 3600 };
  }
  // A reply can be answered from the notification: a token for that chat, for six hours.
  const reply = crypto.randomBytes(18).toString('base64url');
  pushReplies.set(reply, { key: x.key, exp: now + 6 * 3600e3 });
  return { kind: 'reply', reply, who: assistantName(x.provider), id: `${x.key}:${x.finishedAt}`, title: `${title} replied`, body: (pushLine(x.lastText) || 'Finished its turn.').slice(0, 200) + folder, chatTitle: title, tag: `reply-${x.key}`, key: x.key, sessionId: x.sessionId || null, at: now, ttl: 6 * 3600 };
}
const toApp = (w, msg) => { try { w.res.write(`data: ${JSON.stringify(msg)}\n\n`); } catch { /* gone; its close handler tidies up */ } };
// Quiet digests: a phone that gathers replies gets one notification every 15 or 60 minutes listing
// them, instead of one each. "Needs your OK" is never held back.
const digests = new Map();   // 'app:<device>' or 'web:<endpoint>' -> { due, items: [msg] }
function holdForDigest(target, prefs, msg) {
  if (msg.kind !== 'reply' || !prefs.digest) return false;
  const d = digests.get(target) || { due: Date.now() + prefs.digest * 60e3, items: [] };
  d.items = [...d.items.filter(x => x.key !== msg.key), msg].slice(-20);
  digests.set(target, d);
  return true;
}
function digestMessage(items, now = Date.now()) {
  if (items.length === 1) return items[0];
  const last = items[items.length - 1];
  return { kind: 'reply', reply: null, digest: true, id: `digest:${now}`, title: `${items.length} chats replied`, body: items.map(x => x.chatTitle).join(' · ').slice(0, 220), chatTitle: last.chatTitle, tag: 'reply-digest', key: last.key, sessionId: last.sessionId, at: now, ttl: 6 * 3600 };
}
async function flushDigests(all = false) {
  const now = Date.now();
  for (const [target, d] of digests) {
    if (!all && d.due > now) continue;
    digests.delete(target);
    const msg = digestMessage(d.items, now);
    if (target.startsWith('app:')) { for (const w of appWatchers) if (`app:${w.device.id}` === target) toApp(w, msg); }
    else if (pushes.count()) await pushes.notify(msg, (prefs, s) => `web:${s.endpoint}` === target);
  }
}
setInterval(() => { flushDigests().catch(err => log(`Push digest failed: ${err.message}`)); }, 60e3).unref();
async function sendPushes() {
  const summaries = chats.summaries();
  const fresh = pushLib.news(summaries, pushSeen);
  for (const e of keepEndedNews.splice(0)) { const chat = summaries.find(x => x.key === e.key); if (chat) fresh.push({ kind: 'reply', chat, keepEnded: e.words }); }
  if (!fresh.length || (!pushes.count() && !appWatchers.size)) return;
  const now = Date.now();
  for (const [k, v] of pushActs) if (v.exp < now) pushActs.delete(k);
  for (const [k, v] of pushReplies) if (v.exp < now) pushReplies.delete(k);
  for (const n of fresh) {
    // Being kept at it (lib/keepworking.js), a reply isn't something to be woken for. A question still is.
    if (n.kind === 'reply' && !n.keepEnded && keepWorking.has(sidOf(n.chat)) && !n.chat.fork) continue;
    const msg = pushMessage(n, now);
    if (n.keepEnded) { msg.id = `${msg.id}:kept`; msg.body = n.keepEnded.slice(0, 200); }
    // Per phone: its alert level for the chat (a partner goes by its chat), and its quiet hours.
    const recent = n.kind === 'reply' ? yourRecentOf(n.chat) : true;
    const want = prefs => msg.kind === 'clear' || pushLib.wants(prefs, { kind: n.kind, sessionId: sidOf(n.chat), yourRecent: recent });
    for (const w of appWatchers) { const p = pushes.appPrefs(w.device.id); if (want(p) && !holdForDigest(`app:${w.device.id}`, p, msg)) toApp(w, msg); }
    if (msg.kind !== 'clear' && pushes.count()) await pushes.notify({ ...msg, liteIcon: liteIconPath() }, (p, s) => want(p) && !holdForDigest(`web:${s.endpoint}`, p, msg));
  }
}
// What's waiting right now, for an app that has just connected (back on your Wi-Fi): approvals, and
// replies since it last heard.
function waitingNow(since) {
  const out = [];
  for (const x of chats.summaries()) {
    if (!x.key || x.aside) continue;   // as live: side questions never notify
    for (const p of x.pending || []) out.push({ kind: 'needs', chat: x, pending: p });
    if (x.phase === 'idle' && x.finishedAt && x.finishedAt > since && !(x.pending || []).length && !keepWorking.has(sidOf(x))) out.push({ kind: 'reply', chat: x });
  }
  return out;
}
async function pushApi(req, res, route, remote) {
  const dev = remote ? req.device : null;
  // The Android app's connection: notifications as they happen, while it's on your Wi-Fi.
  if (route === 'GET /api/notify/stream') {
    if (!dev) throw fail(403, 'Only a paired phone listens here.');
    const since = Math.max(0, Number(new URL(req.url, 'http://x').searchParams.get('since')) || 0);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const w = { res, device: dev };
    res.write(`retry: 5000\ndata: ${JSON.stringify({ kind: 'hello', pc: os.hostname(), at: Date.now() })}\n\n`);
    const prefs = pushes.appPrefs(dev.id);
    for (const n of waitingNow(since)) if (pushLib.wants(prefs, { kind: n.kind, sessionId: sidOf(n.chat), yourRecent: n.kind === 'reply' ? yourRecentOf(n.chat) : true })) toApp(w, { ...pushMessage(n), catchUp: true });
    appWatchers.add(w);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 25000);
    req.on('close', () => { clearInterval(ping); appWatchers.delete(w); });
    return undefined;
  }
  const body = req.method === 'POST' ? await readBody(req) : {};
  if (route === 'GET /api/push') return send(res, 200, { key: pushes.publicKey(), phone: !!dev, subscribed: dev ? pushes.count(dev.id) > 0 : false, phones: pushes.count(), prefs: dev ? pushes.prefsOf(dev.id) : null });
  if (route === 'POST /api/push/act') {
    const a = pushActs.get(String(body.token || ''));
    if (!a || !dev || a.exp < Date.now()) throw fail(410, 'That one was already answered, or has expired.');
    pushActs.delete(String(body.token));
    const decision = body.decision === 'allow' ? 'allow' : 'deny';
    let chat;
    try { chat = chats.get(a.key); } catch { throw fail(410, 'That chat has stopped.'); }
    if (!chat.pending.has(a.requestId)) throw fail(410, 'That one was already answered.');
    // The other buttons on the same notification go with it.
    for (const [k, v] of pushActs) if (v.key === a.key && v.requestId === a.requestId) pushActs.delete(k);
    if (a.answers) chat.answer(a.requestId, { decision: 'allow', message: '', answers: a.answers });
    else chat.answer(a.requestId, { decision, message: '' });
    log(`Push: “${dev.name}” ${a.answers ? 'answered a question' : `chose ${decision}`} from a notification.`);
    return send(res, 200, { ok: true });
  }
  // Reply from a notification: your words go to that chat, caught up as usual (lib/pairs.js).
  if (route === 'POST /api/push/reply') {
    const a = pushReplies.get(String(body.token || ''));
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 20000) : '';
    if (!a || !dev || a.exp < Date.now()) throw fail(410, 'That reply can’t be sent any more. Open the chat to answer.');
    if (!text) throw fail(400, 'Type a reply.');
    let chat;
    try { chat = chats.get(a.key); } catch { throw fail(410, 'That chat has stopped. Open it to answer.'); }
    if (chat.state === 'ended') throw fail(410, 'That chat has stopped. Open it to answer.');
    pushReplies.delete(String(body.token));
    await pairs.send(chat, text, []);
    log(`Push: “${dev.name}” replied from a notification.`);
    return send(res, 200, { ok: true });
  }
  if (!dev) throw fail(403, 'Turn notifications on from the phone itself.');
  if (route === 'POST /api/notify/prefs') { pushes.setAppPrefs(dev.id, body.prefs || {}); return send(res, 200, { ok: true }); }
  if (route === 'POST /api/notify/test') {
    let n = 0;
    for (const w of appWatchers) if (w.device.id === dev.id) { toApp(w, { kind: 'test', id: `test:${Date.now()}`, title: 'Session Switcher', body: 'Notifications work on this phone.', tag: 'test', at: Date.now() }); n++; }
    return send(res, 200, { ok: n > 0, why: n ? null : 'The app isn’t connected for notifications yet. Turn them on, and give it a moment.' });
  }
  const sub = body.subscription || {};
  if (route === 'POST /api/push/subscribe') { pushes.subscribe(dev.id, sub, body.prefs || {}); log(`Push: notifications on for “${dev.name}”.`); return send(res, 200, { ok: true }); }
  if (route === 'POST /api/push/prefs') return send(res, 200, { ok: pushes.setPrefs(dev.id, String(body.endpoint || ''), body.prefs || {}) });
  if (route === 'POST /api/push/unsubscribe') { pushes.unsubscribe(dev.id, String(body.endpoint || '')); return send(res, 200, { ok: true }); }
  if (route === 'POST /api/push/test') {
    const out = await pushes.notify({ kind: 'test', title: 'Session Switcher', body: 'Notifications work on this phone.', tag: 'test', at: Date.now(), ttl: 300 }, (p, sb) => sb.deviceId === dev.id);
    const ok = out.some(o => o.status >= 200 && o.status < 300);
    return send(res, 200, { ok, why: ok ? null : out.length ? `The push service said ${out[0].status || 'nothing'}.` : 'This phone isn’t signed up for notifications.' });
  }
  throw fail(404, 'Not found.');
}

// ---------- Tailscale: the phone's secure (https) address, which push notifications need ----------
const TS_EXE = process.platform === 'win32' ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'), 'tailscale'] : ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
function tailscale(args, timeout = 8000) {
  const { execFile } = require('child_process');
  const tryAt = i => new Promise(resolve => {
    if (i >= TS_EXE.length) return resolve({ ok: false, missing: true, out: '' });
    execFile(TS_EXE[i], args, { timeout, windowsHide: true }, (err, out, errOut) => {
      if (err && err.code === 'ENOENT') return resolve(tryAt(i + 1));
      resolve({ ok: !err, out: String(out || '') + String(errOut || ''), timedOut: !!(err && err.killed) });
    });
  });
  return tryAt(0);
}
async function tailscaleStatus() {
  const port = phone.status().port;
  const st = await tailscale(['status', '--json']);
  if (st.missing) return { installed: false };
  let j = {};
  try { j = JSON.parse(st.out.slice(st.out.indexOf('{'))); } catch { /* not running */ }
  const self = j.Self || {};
  const dns = String(self.DNSName || '').replace(/\.$/, '');
  const serve = await tailscale(['serve', 'status', '--json']);
  const serving = serve.ok && new RegExp(`(127\\.0\\.0\\.1|localhost):${port}\\b`).test(serve.out);
  return { installed: true, running: j.BackendState === 'Running', dns, url: dns ? `https://${dns}` : null, serving, port };
}
async function tailscaleServe() {
  const port = phone.status().port;
  if (!phone.status().listening) throw fail(409, 'Turn phone access on first.');
  const r = await tailscale(['serve', '--bg', `http://127.0.0.1:${port}`], 20000);
  if (r.missing) throw fail(409, 'Tailscale isn’t installed on this PC.');
  // HTTPS certificates are off for this tailnet: Tailscale gives a link to turn them on.
  const link = (r.out.match(/https:\/\/login\.tailscale\.com\/\S+/) || [])[0] || null;
  if (link) return { ...(await tailscaleStatus()), enable: link };
  if (!r.ok) throw fail(500, `Tailscale couldn’t set it up: ${r.out.trim().split(/\r?\n/).slice(-3).join(' ')}`);
  log(`Phone access: Tailscale now serves it over https (port ${port}).`);
  return await tailscaleStatus();
}

const appUrl = `http://127.0.0.1:${PORT}/`;
// The page the app window opens on: Switcher Lite, if lite.json says so (Look → "Open Lite on start").
const startUrl = () => { try { return liteStore.get().openLite ? `${appUrl}lite` : appUrl; } catch { return appUrl; } };
const openRunning = () => { console.log(`Already running at ${appUrl}. Opening it.`); sys.openAppWindow(startUrl(), config().prefs).finally(() => setTimeout(() => process.exit(0), 800)); };
let handedOver = false;
server.on('error', err => {
  if (err.code === 'EADDRINUSE' && !handedOver) {
    // Something is on the port. If it's this same build, bring its window up. If it's an older
    // copy, or one started before an update, replace it, so the window isn't stuck on old code.
    handedOver = true;
    handover.takeOver({ port: PORT, version: APP_VERSION, build: BUILD, appDir: APP_DIR, sys, log })
      .then(next => {
        if (next === 'start') return server.listen(PORT, '127.0.0.1');
        if (next === 'busy') log(`Another program is using port ${PORT}. Close it, or set SWITCHER_PORT to start Session Switcher on a different port.`);
        return openRunning();
      })
      .catch(e => { log(`Couldn’t check the copy that’s running: ${e.message}`); openRunning(); });
  } else if (err.code === 'EADDRINUSE') {
    openRunning();
  } else {
    log(`Server error: ${err.stack || err.message}`);
    process.exit(1);
  }
});
process.on('uncaughtException', err => { log(`Unexpected error: ${err.stack || err.message}`); noteProblem('PC', err.message, err.stack); });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopForQuit(); for (const x of codexAll()) { try { x.stop(true); } catch { /* not running */ } } exitAfterStop(); });
process.on('exit', () => { try { routines.stop(); } catch { /* not started */ } try { mcpAuth.stopAll(); } catch { /* not started */ } stopForQuit(); try { chatPrefs.flush(); organize.flush(); dayTotals.flush(); } catch { /* best effort */ } handover.clearLock(PORT, process.pid); });
// In the desktop app: if the app itself goes (it crashed, or was ended in Task Manager), this server
// goes too, keeping what it can, rather than staying behind on the port with no window.
if (SHELL) process.on('disconnect', () => {
  if (shuttingDown) return;
  log('The desktop app has gone; stopping too.');
  try { writeOpenChats(); store.writeJsonAtomic(RESTART_FILE, { at: Date.now(), from: process.pid }); } catch { /* best effort */ }
  stopForQuit();
  for (const x of codexAll()) { try { x.stop(true); } catch { /* not running */ } }
  exitAfterStop();
});
// A test copy of the app (tests/run.js) goes when the run that started it does, however that ends
// (a kill included). SWITCHER_EXIT_WITH_PARENT is the run's process id. The copy the run started has
// a pipe from it as its input, which closes with it; a copy it restarts into (which inherits the
// setting, not the pipe) watches for the run's process to go. One left behind on a Mac once kept
// serving the run's leftover browser pages for nine days.
const EXIT_WITH_RUN = SHELL ? 0 : Number(OWN_ENV.SWITCHER_EXIT_WITH_PARENT) || 0;
if (EXIT_WITH_RUN) {
  const runGone = why => {
    if (shuttingDown) return;
    log(`The test run that started this copy has gone (${why}); stopping too.`);
    try { stopForQuit(); } catch (err) { log(`Stopping: ${err.message}`); }
    for (const x of codexAll()) { try { x.stop(true); } catch { /* not running */ } }
    exitAfterStop();
  };
  if (!process.env.SWITCHER_RESTART_FROM) {
    for (const ev of ['end', 'close', 'error']) process.stdin.on(ev, () => runGone('its pipe closed'));
    process.stdin.resume();
  }
  setInterval(() => { try { process.kill(EXIT_WITH_RUN, 0); } catch (err) { if (err.code !== 'EPERM') runGone('its process ended'); } }, 3000).unref();
}
process.on('unhandledRejection', err => { log(`Unexpected error: ${err && (err.stack || err.message)}`); noteProblem('PC', err && err.message, err && err.stack); });

// Started by Restart: the copy being replaced is still exiting, so wait for it (up to 20 s) first.
const restartFrom = Number(process.env.SWITCHER_RESTART_FROM) || 0;
delete process.env.SWITCHER_RESTART_FROM;
function replacedGone() {
  const until = Date.now() + 20000;
  return new Promise((resolve, reject) => {
    const tick = () => {
      let alive = true;
      try { process.kill(restartFrom, 0); } catch (err) { alive = err.code === 'EPERM'; }
      if (!alive) return setTimeout(resolve, 150);
      if (Date.now() > until) return reject(new Error('The previous copy did not exit; leaving it running.'));
      return setTimeout(tick, 120);
    };
    tick();
  });
}
if (restartFrom && process.send) process.send({ type: restartLib.READY, pid: process.pid });
(restartFrom ? replacedGone() : Promise.resolve()).then(() => server.listen(PORT, '127.0.0.1', () => {
  taskList = loadTasks();
  ownsQueue = true;
  scheduleQueue();
  log(`Session Switcher ${APP_VERSION} running at ${appUrl}${sys.DRY_RUN ? ' (preview mode: nothing is launched)' : ''}${restartFrom ? ' (restarted)' : ''}`);
  handover.writeLock(PORT, { pid: process.pid, version: APP_VERSION, build: BUILD, dir: APP_DIR, token: TOKEN });
  publishToken();
  console.log('Keep this window open while you use it, or use “Quit” in the app.');
  sys.cleanupLaunchScripts();
  // Hidden browsers and test copies of the app an earlier self-check or test run left running (a Mac or Linux; lib/selfcheck.js).
  if (!sys.DRY_RUN) setTimeout(() => { selfCheckLib.sweepLeftovers({ log }).catch(() => {}); }, 20000).unref();
  for (const a of config().accounts) {
    if (a.isDefault) continue;
    const r = acc.ensureLinks(cfg, a);
    if (r.done.length) log(`${a.name}: linked ${r.done.join(', ')}`);
    if (r.errors.length) log(`${a.name}: couldn’t link ${r.errors.join('; ')}`);
  }
  sessionsSig = sessionsSignature();
  sessions.refreshIndex();
  const accountsIn = pollAccounts(0);
  accountsIn.then(() => setTimeout(() => refreshAllUsage(0), 1500));
  // Chats carried over by the keeper first; the rest of the ones that were open are reopened.
  const keptIn = takeOverKept().catch(err => { log(`Keeper: ${err.message}`); return new Set(); });
  if (restarted && restarted.chats.length) Promise.all([accountsIn, keptIn]).then(([, taken]) => { const rest = restarted.chats.filter(c => !taken.has(String(c.sessionId).toLowerCase())); return rest.length ? reopenChats(rest, 'after the restart') : null; }).catch(err => log(`Couldn’t reopen chats after the restart: ${err.message}`));
  if (config().cursor.enabled) setTimeout(() => { for (const a of cursor.accounts()) cursor.refreshAccount(a.id).catch(() => {}); }, 2500);
  if (config().gemini.enabled) setTimeout(() => { gemini.refreshAccount().then(() => broadcast('accounts')).catch(() => {}); }, 3000);
  if (config().codex.enabled) setTimeout(() => {
    codex.refreshAccount().then(() => codexSessions(0)).catch(() => {});
    for (const x of codexAll()) x.refreshAccount().then(st => { if (st.signedIn) x.refreshUsage(); }).catch(() => {});
  }, 2500);
  startWatching();
  routines.start();
  // Lite's hourly plan checks and its helpers (chat guesses, PR checks): only where Lite is used.
  if (liteStore.get().used) liteRoutes.startSampling();
  phone.sync().catch(err => log(`Phone access: ${err.message}`));
  // After a restart the window that was open reconnects by itself.
  if (!restartFrom) sys.openAppWindow(startUrl(), config().prefs);
})).catch(err => { log(`Couldn’t take over after restart: ${err.message}`); process.exit(1); });
