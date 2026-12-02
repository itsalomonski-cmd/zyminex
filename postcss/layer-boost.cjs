// Shared helpers for flattening CSS cascade layers (see flatten-cascade-layers.cjs).
//
// Layer priority is reproduced by adding `:not(#\#)` to selectors. This
// pseudo-class matches every element (no element has the id "#") but counts as
// one ID in specificity, so it raises a rule above any rule with fewer IDs.
//
// UNLAYERED_BOOST is the weight given to *unlayered* CSS. It is fixed (not
// computed per build) because unlayered CSS also exists outside the Tailwind
// bundle: the article <style> block in lib/blog.ts is rendered into each post
// at request time and is boosted with the same value in
// app/blog/[slug]/page.tsx. The PostCSS plugin fails the build if the layers
// ever need more weight than this, so the two cannot silently drift apart.

/** Weight (number of `:not(#\#)`) given to all unlayered CSS. */
const UNLAYERED_BOOST = 5;

const BOOST = ':not(#\\#)';
const LEGACY_PSEUDO_ELEMENTS = /^:(before|after|first-line|first-letter)(?![\w-])/i;

/**
 * Split a selector list on top-level commas (respects escapes, (), [], quotes).
 * @param {string} list
 * @returns {string[]}
 */
function splitSelectorList(list) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (ch === '\\') { i++; continue; }
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) { parts.push(list.slice(start, i)); start = i + 1; }
  }
  parts.push(list.slice(start));
  return parts;
}

/**
 * Index where the boost goes: the end of the subject (last) compound selector,
 * but before any pseudo-element, since a pseudo-element must come last.
 * @param {string} sel
 * @returns {number}
 */
function insertionIndex(sel) {
  let depth = 0;
  let quote = null;
  let compoundStart = 0;
  let pseudoElement = -1;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === '\\') { i++; continue; }
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') { depth++; continue; }
    if (ch === ')' || ch === ']') { depth--; continue; }
    if (depth !== 0) continue;
    if (/[\s>+~]/.test(ch)) {
      // A combinator starts a new compound (ignore trailing whitespace).
      if (sel.slice(i).trim() !== '') { compoundStart = i + 1; pseudoElement = -1; }
      continue;
    }
    if (ch === ':' && pseudoElement === -1 && i >= compoundStart) {
      if (sel[i + 1] === ':' || LEGACY_PSEUDO_ELEMENTS.test(sel.slice(i))) pseudoElement = i;
    }
  }
  if (pseudoElement !== -1) return pseudoElement;
  return sel.replace(/\s+$/, '').length;
}

/**
 * Number of ID selectors in a selector.
 * @param {string} sel
 * @returns {number}
 */
function idCount(sel) {
  let n = 0;
  let quote = null;
  let bracket = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === '\\') { i++; continue; }
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    else if (ch === '#' && bracket === 0) n++;
  }
  return n;
}

/**
 * Add `times` boosts to one complex selector.
 * @param {string} sel
 * @param {number} times
 * @returns {string}
 */
function boostSelector(sel, times) {
  if (times <= 0) return sel;
  const lead = sel.match(/^\s*/)[0];
  const body = sel.slice(lead.length);
  const at = insertionIndex(body);
  return lead + body.slice(0, at) + BOOST.repeat(times) + body.slice(at);
}

/**
 * Add `times` boosts to every selector of a selector list.
 * @param {string} list
 * @param {number} times
 * @returns {string}
 */
function boostSelectorList(list, times) {
  return splitSelectorList(list).map((s) => boostSelector(s, times)).join(',');
}

/** Index just past the `}` matching the `{` at `open` (skips strings/comments). */
function matchBrace(css, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < css.length; i++) {
    const ch = css[i];
    if (ch === '\\') { i++; continue; }
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); i = e === -1 ? css.length : e + 1; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return i + 1; }
  }
  return css.length;
}

/**
 * Boost every style rule in a plain CSS string (used for unlayered CSS that is
 * not part of the PostCSS bundle). Grouping at-rules (@media, @supports,
 * @container) are recursed into; @keyframes, @font-face etc. are left as-is.
 * Top-level comments are dropped.
 * @param {string} css
 * @param {number} [times]
 * @returns {string}
 */
function boostCssText(css, times = UNLAYERED_BOOST) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    // Skip whitespace and comments between rules.
    const ws = css.slice(i).match(/^(\s|\/\*[\s\S]*?\*\/)+/);
    if (ws) { out += ws[0].replace(/\/\*[\s\S]*?\*\//g, ''); i += ws[0].length; continue; }
    // Read the prelude up to `{` or `;`.
    let j = i;
    let quote = null;
    let paren = 0;
    for (; j < css.length; j++) {
      const ch = css[j];
      if (ch === '\\') { j++; continue; }
      if (quote) { if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '(') paren++;
      else if (ch === ')') paren--;
      else if (paren === 0 && (ch === '{' || ch === ';')) break;
    }
    const prelude = css.slice(i, j);
    if (j >= css.length || css[j] === ';') { out += css.slice(i, j + 1); i = j + 1; continue; }
    const end = matchBrace(css, j);
    const body = css.slice(j + 1, end - 1);
    const trimmed = prelude.trim();
    if (trimmed.startsWith('@')) {
      if (/^@(media|supports|container|document)\b/i.test(trimmed)) {
        out += prelude + '{' + boostCssText(body, times) + '}';
      } else {
        out += css.slice(i, end);
      }
    } else {
      out += boostSelectorList(prelude, times) + '{' + body + '}';
    }
    i = end;
  }
  return out;
}

module.exports = {
  UNLAYERED_BOOST,
  splitSelectorList,
  insertionIndex,
  idCount,
  boostSelector,
  boostSelectorList,
  boostCssText,
};
