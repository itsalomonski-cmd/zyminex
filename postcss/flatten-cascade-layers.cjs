// PostCSS plugin: flatten CSS cascade layers (`@layer`) for engines that do
// not support them.
//
// WHY: Tailwind CSS v4 emits almost every style inside `@layer theme/base/
// utilities`. Browsers and renderers without cascade-layer support (Chrome/
// Android WebView < 99, Safari < 15.4, Firefox < 97, many older Smart-TV
// browsers and SEO/screenshot crawlers) drop every rule inside an `@layer`
// block, so the site renders as raw, unstyled HTML (blue links, bullets,
// unsized images).
//
// HOW: the `@layer` wrappers are removed and every rule keeps its original
// position. Layer priority is preserved by raising selector specificity with
// `:not(#\#)` (see layer-boost.cjs): a later layer always gets more ID weight
// than any rule of an earlier layer can have, and unlayered rules get the most
// (UNLAYERED_BOOST), which is how cascade layers order normal declarations.
// Same technique as @csstools/postcss-cascade-layers.
//
// Limitations (checked against the current build): nested layers are not
// remapped, and the reversed priority of `!important` across layers is not
// reproduced. The plugin warns when either could change the result (a nested
// layer, or the same property marked !important in more than one layer), so a
// future change cannot silently alter the cascade.

const {
  UNLAYERED_BOOST,
  splitSelectorList,
  idCount,
  boostSelectorList,
} = require('./layer-boost.cjs');

function insideKeyframes(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'atrule' && /keyframes$/i.test(p.name)) return true;
  }
  return false;
}

function layerAncestors(node) {
  const names = [];
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'atrule' && p.name.toLowerCase() === 'layer') names.unshift(p.params.trim());
  }
  return names;
}

const plugin = () => ({
  postcssPlugin: 'flatten-cascade-layers',
  OnceExit(root, { result }) {
    // 1. Layer order = order of first appearance (statement or block form).
    const order = [];
    const register = (name) => { if (name && !order.includes(name)) order.push(name); };
    let hasLayers = false;
    root.walkAtRules(/^layer$/i, (at) => {
      hasLayers = true;
      if (layerAncestors(at).length) {
        result.warn('Nested @layer found; it is flattened without remapping its order.', { node: at });
      }
      if (at.nodes) register(at.params.trim());
      else at.params.split(',').map((s) => s.trim()).forEach(register);
    });
    if (!hasLayers) return;

    // 2. Rank every style rule: layer index, or `order.length` when unlayered.
    const unlayeredRank = order.length;
    const rules = [];
    const importantRanks = new Map(); // property -> Set of ranks using !important
    root.walkRules((rule) => {
      if (insideKeyframes(rule)) return;
      const layers = layerAncestors(rule);
      const rank = layers.length ? order.indexOf(layers[0]) : unlayeredRank;
      rule.walkDecls((d) => {
        if (!d.important) return;
        if (!importantRanks.has(d.prop)) importantRanks.set(d.prop, new Set());
        importantRanks.get(d.prop).add(rank);
      });
      rules.push({ rule, rank });
    });
    // Layers reverse the priority of !important declarations; flattening does
    // not. That only matters when the same property is !important in more than
    // one rank, so warn in exactly that case.
    for (const [prop, ranks] of importantRanks) {
      if (ranks.size > 1) {
        result.warn(`"${prop}" is !important in several layers; their relative priority may change.`);
      }
    }

    // 3. Boost per layer: strictly above (boost + max IDs) of every lower layer.
    const maxIds = new Array(unlayeredRank + 1).fill(0);
    const used = new Array(unlayeredRank + 1).fill(false);
    for (const { rule, rank } of rules) {
      used[rank] = true;
      for (const s of splitSelectorList(rule.selector)) maxIds[rank] = Math.max(maxIds[rank], idCount(s));
    }
    const boost = new Array(unlayeredRank + 1).fill(0);
    let ceiling = -1; // highest (boost + maxIds) of the lower, non-empty layers
    for (let r = 0; r < unlayeredRank; r++) {
      if (!used[r]) continue;
      boost[r] = ceiling + 1;
      ceiling = Math.max(ceiling, boost[r] + maxIds[r]);
    }
    // Unlayered CSS always gets the fixed UNLAYERED_BOOST, shared with the
    // article <style> block, which is boosted at render time.
    if (ceiling + 1 > UNLAYERED_BOOST) {
      throw new Error(
        `flatten-cascade-layers: layers need a boost of ${ceiling + 1} but UNLAYERED_BOOST is ` +
          `${UNLAYERED_BOOST}. Raise UNLAYERED_BOOST in postcss/layer-boost.cjs.`
      );
    }
    boost[unlayeredRank] = UNLAYERED_BOOST;

    // 4. Rewrite selectors.
    for (const { rule, rank } of rules) {
      if (boost[rank] > 0) rule.selector = boostSelectorList(rule.selector, boost[rank]);
    }

    // 5. Remove the layer wrappers, keeping their contents in place.
    root.walkAtRules(/^layer$/i, (at) => {
      if (at.nodes && at.nodes.length) at.replaceWith(at.nodes);
      else at.remove();
    });
  },
});
plugin.postcss = true;

module.exports = plugin;
