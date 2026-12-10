'use strict';
// The small edits the Skills page makes to each assistant's own files (lib/skills.js uses these):
//  - Claude Code's settings.json: "skillOverrides": { "<name>": "off" | "user-invocable-only" | ... }. Every other
//    key, the order of the keys and the indenting are kept.
//  - Codex's config.toml: a [[skills.config]] block with the skill's SKILL.md path and enabled = false. Codex 0.169
//    hides a skill by its path (the link's path or the real one both work). Only those lines are added or taken
//    out: comments and everything else in the file stay byte for byte.
//  - A skill's own agents/openai.yaml: policy: allow_implicit_invocation: false is Codex's Manual (it runs only when
//    called with $name). Only that line (and a "policy:" line we needed for it) is added or taken out.
//  - Links: one real copy of a skill, and links to it from each assistant's folder. A junction on Windows (no admin
//    rights needed), a symlink on a Mac or Linux. Where neither can be made the folder is copied instead.
// Each edit is a pure function of the file's text, so tests can check them without touching any real file.

const fs = require('fs');
const path = require('path');

const IS_WIN = process.platform === 'win32';

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

// Written to a temp file first and renamed over the old one, so a crash never leaves half a file. The new file
// keeps the old one's mode (a 0600 settings.json on a Mac stays 0600).
function writeTextAtomic(file, text) {
  // A settings file that's a link (an extra account sharing the main one's) is written where it leads, so the link
  // stays a link instead of becoming a copy of its own.
  try { if (fs.lstatSync(file).isSymbolicLink()) file = fs.realpathSync(file); } catch { /* a new file, or a link to nothing: written as named */ }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  let mode = null;
  if (!IS_WIN) { try { mode = fs.statSync(file).mode & 0o7777; } catch { /* a new file */ } }
  fs.writeFileSync(tmp, text, mode == null ? undefined : { mode });
  if (mode != null) {
    // writeFileSync's mode goes through the umask; chmod sets it exactly.
    try { fs.chmodSync(tmp, mode); } catch (err) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw err; }
  }
  for (let tries = 0; ; tries++) {
    try { fs.renameSync(tmp, file); return; } catch (err) {
      // OneDrive or a virus scanner can hold the file for a moment.
      if (tries < 10 && ['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); continue; }
      try { fs.unlinkSync(tmp); } catch { /* gone */ }
      throw err;
    }
  }
}

// Paths compared the way the file system does: case doesn't matter on Windows (or on a Mac's usual disk, but
// there a skill's path is written by us with the case it has).
function samePath(a, b) {
  if (!a || !b) return false;
  const n = p => { const r = path.resolve(String(p)); return IS_WIN ? r.replace(/\//g, '\\').toLowerCase() : r; };
  return n(a) === n(b);
}
// The folder a path really is, links followed (the native call: one system call instead of one per part of the path).
const realOrNull = p => { try { return fs.realpathSync.native(p); } catch { return null; } };

// ---------- Claude Code: settings.json ----------

// The value a skill has in skillOverrides, or null when it isn't there (which means on).
function overrideIn(text, name) {
  if (text == null || !text.trim()) return null;
  let j; try { j = JSON.parse(text); } catch { return null; }
  const o = j && typeof j === 'object' && j.skillOverrides;
  return o && typeof o === 'object' && typeof o[name] === 'string' ? o[name] : null;
}

// The new text with skillOverrides[name] set to value (or taken out for null). Throws if the file isn't JSON:
// it's the user's own settings, so it's never replaced by a fresh one.
function setOverrideText(text, name, value) {
  let j = {};
  if (text != null && text.trim()) {
    try { j = JSON.parse(text); } catch (err) { throw Object.assign(new Error(`Claude’s settings.json isn’t valid JSON (${err.message}). Fix it, then try again.`), { status: 409 }); }
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw Object.assign(new Error('Claude’s settings.json doesn’t hold settings. Fix it, then try again.'), { status: 409 });
  }
  const cur = j.skillOverrides && typeof j.skillOverrides === 'object' && !Array.isArray(j.skillOverrides) ? j.skillOverrides : null;
  if ((cur ? cur[name] : undefined) === (value == null ? undefined : value)) return text == null ? null : text;   // already so
  const next = { ...(cur || {}) };
  if (value == null) delete next[name]; else next[name] = value;
  if (Object.keys(next).length) j.skillOverrides = next; else delete j.skillOverrides;
  const indent = (text && (/\n([ \t]+)"/.exec(text) || [])[1]) || '  ';
  const eol = text && text.includes('\r\n') ? '\r\n' : '\n';
  let out = JSON.stringify(j, null, indent);
  if (eol !== '\n') out = out.replace(/\n/g, eol);
  return text == null || /\r?\n$/.test(text) ? out + eol : out;
}

// ---------- Codex: config.toml ----------

const HEADER_RE = /^[ \t]*\[\[?[ \t]*([A-Za-z0-9_.\-"' ]+?)[ \t]*\]\]?[ \t]*(#.*)?\r?\n?$/;
const SKILLS_HEADER_RE = /^[ \t]*\[\[[ \t]*skills\.config[ \t]*\]\][ \t]*(#.*)?\r?\n?$/;

function tomlString(raw) {
  const v = String(raw).trim();
  if (v.startsWith("'")) { const end = v.indexOf("'", 1); return end > 0 ? v.slice(1, end) : null; }
  if (v.startsWith('"')) {
    const m = /^"((?:[^"\\]|\\.)*)"/.exec(v);
    if (!m) return null;
    try { return JSON.parse(`"${m[1].replace(/\\U([0-9a-fA-F]{8})/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))}"`); } catch { return m[1].replace(/\\\\/g, '\\'); }
  }
  return null;
}

// The file as lines (each keeps its own line ending), and every [[skills.config]] block in it.
function tomlBlocks(text) {
  const lines = String(text || '').split(/(?<=\n)/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const headers = [];
  let inMulti = null;
  lines.forEach((ln, i) => {
    if (!inMulti && HEADER_RE.test(ln)) headers.push(i);
    for (const q of ['"""', "'''"]) {
      const n = ln.split(q).length - 1;
      if (n % 2 === 1) { if (!inMulti) inMulti = q; else if (inMulti === q) inMulti = null; }
    }
  });
  const blocks = [];
  headers.forEach((h, k) => {
    if (!SKILLS_HEADER_RE.test(lines[h])) return;
    let end = k + 1 < headers.length ? headers[k + 1] : lines.length;
    while (end - 1 > h && !lines[end - 1].trim()) end--;   // blank lines after it belong to whatever follows
    const b = { start: h, end, path: null, name: null, enabled: null, pathLine: -1, enabledLine: -1, minimal: true };
    for (let i = h + 1; i < end; i++) {
      const m = /^[ \t]*([A-Za-z_][\w-]*|"[^"]*")[ \t]*=[ \t]*(.*?)\r?\n?$/.exec(lines[i]);
      if (!m) { if (lines[i].trim()) b.minimal = false; continue; }
      const key = m[1].replace(/"/g, '');
      if (key === 'path') { b.path = tomlString(m[2]); b.pathLine = i; } else if (key === 'name') { b.name = tomlString(m[2]); } else if (key === 'enabled') { b.enabled = /^true\b/.test(m[2].trim()) ? true : /^false\b/.test(m[2].trim()) ? false : null; b.enabledLine = i; } else b.minimal = false;
    }
    blocks.push(b);
  });
  return { lines, blocks };
}

const matches = (b, paths, name = null) => (b.path && paths.some(p => samePath(b.path, p) || (realOrNull(b.path) && realOrNull(b.path) === realOrNull(p))))
  || (!b.path && !!name && !!b.name && b.name.toLowerCase() === String(name).toLowerCase());

// What config.toml says about a skill: false (switched off), true (switched on), or null (nothing, so on).
function tomlSkillState(text, paths, name = null) {
  const list = [].concat(paths).filter(Boolean);
  const { blocks } = tomlBlocks(text);
  let state = null;
  for (const b of blocks) if (matches(b, list, name) && b.enabled !== null) state = b.enabled;
  return state;
}

// Every path config.toml switches off (and any names, which this Codex also honours).
function tomlDisabled(text) {
  const { blocks } = tomlBlocks(text);
  return { paths: blocks.filter(b => b.enabled === false && b.path).map(b => b.path), names: blocks.filter(b => b.enabled === false && !b.path && b.name).map(b => b.name) };
}

// A TOML basic string: it takes the same escapes as JSON for anything a path can hold.
const tomlQuote = s => JSON.stringify(String(s));

// The new text with the skill switched off (false), on (true) or with nothing said about it (null). `paths` are
// the SKILL.md paths it may be listed under; the first one is written for a new block.
function tomlSetSkill(text, paths, enabled, name = null) {
  const list = [].concat(paths).filter(Boolean);
  const src = text == null ? '' : String(text);
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const { lines, blocks } = tomlBlocks(src);
  const mine = blocks.filter(b => matches(b, list, name));
  const drop = new Set(), set = new Map(), insertAfter = new Map();
  if (enabled === null) {
    for (const b of mine) {
      if (b.minimal) {
        for (let i = b.start; i < b.end; i++) drop.add(i);
        if (b.start > 0 && !lines[b.start - 1].trim() && !drop.has(b.start - 1)) drop.add(b.start - 1);
      } else if (b.enabledLine >= 0) drop.add(b.enabledLine);
    }
  } else {
    if (!mine.length) {
      let out = src;
      if (out && !out.endsWith('\n')) out += eol;
      if (out.trim()) out += eol;
      return `${out}[[skills.config]]${eol}path = ${tomlQuote(list[0])}${eol}enabled = ${enabled}${eol}`;
    }
    for (const b of mine) {
      if (b.enabledLine >= 0) set.set(b.enabledLine, lines[b.enabledLine].replace(/=([ \t]*)(true|false)\b/, `=$1${enabled}`));
      else insertAfter.set(b.pathLine >= 0 ? b.pathLine : b.start, `enabled = ${enabled}${eol}`);
    }
  }
  let out = '';
  lines.forEach((ln, i) => {
    if (drop.has(i)) return;
    let l = set.has(i) ? set.get(i) : ln;
    if (insertAfter.has(i)) { if (!/\n$/.test(l)) l += eol; l += insertAfter.get(i); }
    out += l;
  });
  return out;
}

// ---------- Codex: a skill's agents/openai.yaml ----------

// false when the file says Codex mustn't pick the skill by itself (Manual), else null.
function yamlImplicit(text) {
  if (!text) return null;
  const m = /^[ \t]+allow_implicit_invocation[ \t]*:[ \t]*([^\s#]+)/m.exec(text);
  return m && /^(false|no|off)$/i.test(m[1]) ? false : null;
}

// The new text with allow_implicit_invocation: false (allow = false) or without it (null). Returns null for a file
// that would be left empty, so the caller removes it.
function yamlSetImplicit(text, allow) {
  const src = text == null ? '' : String(text);
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const lines = src.split(/(?<=\n)/).filter((l, i, a) => !(l === '' && i === a.length - 1));
  const keyAt = lines.findIndex(l => /^[ \t]+allow_implicit_invocation[ \t]*:/.test(l));
  const policyAt = lines.findIndex(l => /^policy[ \t]*:[ \t]*(#.*)?\r?\n?$/.test(l));
  if (allow === false) {
    if (keyAt >= 0) { lines[keyAt] = lines[keyAt].replace(/:([ \t]*)[^\s#]+/, ':$1false'); return lines.join(''); }
    if (policyAt >= 0) {
      const child = lines.slice(policyAt + 1).find(l => /^[ \t]+\S/.test(l));
      const indent = child ? /^[ \t]+/.exec(child)[0] : '  ';
      if (!/\n$/.test(lines[policyAt])) lines[policyAt] += eol;
      lines.splice(policyAt + 1, 0, `${indent}allow_implicit_invocation: false${eol}`);
      return lines.join('');
    }
    let out = lines.join('');
    if (out && !out.endsWith('\n')) out += eol;
    return `${out}policy:${eol}  allow_implicit_invocation: false${eol}`;
  }
  if (keyAt < 0) return src || null;
  lines.splice(keyAt, 1);
  const p = lines.findIndex(l => /^policy[ \t]*:[ \t]*(#.*)?\r?\n?$/.test(l));
  if (p >= 0) {
    const next = lines.slice(p + 1).find(l => l.trim());
    if (!next || !/^[ \t]+\S/.test(next)) lines.splice(p, 1);   // "policy:" with nothing left under it
  }
  const out = lines.join('');
  return out.trim() ? out : null;
}

// ---------- links ----------

const lstatOrNull = p => { try { return fs.lstatSync(p); } catch { return null; } };

// What's at a link's place: nothing (null), a link (with where it leads, or null if that's gone), or a real folder.
function entryAt(at) {
  const st = lstatOrNull(at);
  if (!st) return null;
  if (st.isSymbolicLink()) return { at, link: true, target: realOrNull(at), broken: !realOrNull(at) };
  return { at, link: false, target: realOrNull(at), dir: st.isDirectory() };
}

// Links `at` to the real folder `target`. Returns 'link', or 'copy' where no link could be made.
function makeLink(target, at) {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  try { fs.symlinkSync(path.resolve(target), at, IS_WIN ? 'junction' : 'dir'); return 'link'; } catch (err) {
    if (lstatOrNull(at)) throw err;
    fs.cpSync(target, at, { recursive: true, filter: s => { const st = lstatOrNull(s); return !(st && st.isSymbolicLink()); } });
    return 'copy';
  }
}

// Takes away a link (never the folder it leads to).
function removeLink(at) {
  const st = lstatOrNull(at);
  if (!st) return false;
  if (!st.isSymbolicLink()) throw Object.assign(new Error(`${at} is a folder, not a link.`), { status: 409 });
  try { fs.unlinkSync(at); } catch (err) { if (IS_WIN && ['EPERM', 'EISDIR'].includes(err.code)) fs.rmdirSync(at); else throw err; }
  return true;
}

module.exports = {
  readText, writeTextAtomic, samePath, realOrNull, lstatOrNull,
  overrideIn, setOverrideText,
  tomlBlocks, tomlSkillState, tomlDisabled, tomlSetSkill,
  yamlImplicit, yamlSetImplicit,
  entryAt, makeLink, removeLink, IS_WIN,
};
