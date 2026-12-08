'use strict';
// Pure-JS SentencePiece/BPE wake-word compiler for sherpa-onnx-kws-zipformer-gigaspeech-3.3M.
// Compiles any user English wake phrase (e.g. "hey switcher") into tokens.txt BPE tokens
// formatted as: ▁HEY ▁SWITCH ER :1.50 #0.25 @HEY_SWITCHER (zero Python or CLI needed).
const fs = require('fs');

const SP = '\u2581'; // SentencePiece word-boundary marker '▁'

function parseTokenVocab(text) {
  const vocab = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const sp = line.lastIndexOf(' ');
    const tok = sp > 0 ? line.slice(0, sp) : line;
    if (tok && !tok.startsWith('<')) vocab.add(tok);
  }
  return vocab;
}

function loadTokenVocab(tokensFile) {
  if (!tokensFile || !fs.existsSync(tokensFile)) return new Set();
  return parseTokenVocab(fs.readFileSync(tokensFile, 'utf8'));
}

// Optimal fewest-token segmentation (DP) of a single word against tokens.txt.
// Tie-breaks by preferring longer leading subwords, matching SentencePiece/BPE merges.
function tokenizeWord(word, vocab) {
  const clean = String(word || '').toUpperCase().replace(/[^A-Z']/g, '');
  if (!clean) return [];
  const target = `${SP}${clean}`;
  const n = target.length;
  // dp[i] = best token array for target[i..n], or null.
  const dp = new Array(n + 1).fill(null);
  dp[n] = [];
  for (let i = n - 1; i >= 0; i--) {
    let best = null;
    for (let j = n; j > i; j--) {
      const piece = target.slice(i, j);
      if (!vocab.has(piece)) continue;
      if (!dp[j]) continue;
      const cand = [piece, ...dp[j]];
      if (!best || cand.length < best.length || (cand.length === best.length && piece.length > best[0].length)) {
        best = cand;
      }
    }
    // Fallback if leading '▁' wasn't part of a combined token: allow standalone '▁' or skip marker.
    if (!best && i === 0 && target[0] === SP && dp[1]) {
      best = vocab.has(SP) ? [SP, ...dp[1]] : dp[1];
    }
    dp[i] = best;
  }
  if (dp[0] && dp[0].length) return dp[0];
  // Last-resort character fallback.
  const fallback = [];
  for (let i = 0; i < clean.length; i++) {
    const c = i === 0 && vocab.has(`${SP}${clean[i]}`) ? `${SP}${clean[i]}` : clean[i];
    if (vocab.has(c)) fallback.push(c);
  }
  return fallback;
}

function compileKeywordLine(phrase, vocab, { boost = 1.5, threshold = 0.25 } = {}) {
  const words = String(phrase || '')
    .replace(/[^a-zA-Z0-9\s']/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '';
  const tokens = [];
  for (const w of words) {
    const parts = tokenizeWord(w, vocab);
    if (!parts.length) return '';
    tokens.push(...parts);
  }
  const tag = words.map(w => w.toUpperCase().replace(/[^A-Z0-9]/g, '')).filter(Boolean).join('_');
  const b = Number.isFinite(Number(boost)) ? Number(boost).toFixed(2) : '1.50';
  const t = Number.isFinite(Number(threshold)) ? Number(threshold).toFixed(2) : '0.25';
  return `${tokens.join(' ')} :${b} #${t} @${tag}`;
}

function compileKeywordsText(phrasesText, vocab, opts = {}) {
  const parts = String(phrasesText || '').split(/[,\r\n]+/).map(s => s.trim()).filter(Boolean);
  const lines = [];
  for (const p of parts) {
    const line = compileKeywordLine(p, vocab, opts);
    if (line) lines.push(line);
  }
  return lines.join('\n');
}

function compileKeywordsFile(phrasesText, tokensFile, opts = {}) {
  const vocab = loadTokenVocab(tokensFile);
  if (!vocab.size) return '';
  return compileKeywordsText(phrasesText, vocab, opts);
}

module.exports = {
  SP,
  parseTokenVocab,
  loadTokenVocab,
  tokenizeWord,
  compileKeywordLine,
  compileKeywordsText,
  compileKeywordsFile,
};
