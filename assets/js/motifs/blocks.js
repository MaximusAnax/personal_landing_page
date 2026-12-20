// Motif: blocks. The same twelve pieces move between three arrangements: 0 disarray, 1 stations, 2 building.
// Each piece is kitchen equipment drawn from above (grill slab with patties, fryer basket, shake cup) and
// turns into architecture (beam with round windows, fluted column, upper window) as it moves from 1 to 2,
// tied to its own eased progress. What each piece looks like is in src/_includes/motifs/blocks.njk.
// Opening panel, both modes: orders itself (0 to 1) on the first scroll, done before it reaches the top bar.
// Wide screens (ctx.kit.wide()): two copies sit in the margin. One beside the `settle` paragraph orders the
// kitchen into stations (0 to 1) as that paragraph's top rises from 70% to 25% of the viewport; one beside
// the `build` paragraph turns the stations into the building (1 to 2) as its top rises from 75% to 35%.
// The closing panel then shows the finished building, and the top-bar miniature is hidden.
// Narrower: the ordered kitchen glides into the top bar (ctx.kit.glide) and stays as the miniature, which
// holds until the `build` paragraph reaches mid-screen and is the building by the time the closing panel
// comes into view; the closing panel restacks itself (1 to 2) as it scrolls in.
// Never quite solved: the loose cup (the table row with an "almost in" pose) moves last and never seats.
// When the building is done it hovers above the open space, tilted; over the scroll left to the bottom of
// the page it creeps closer (both modes, closing panel only), ending just above it. Aside B and the
// miniature end in the "almost in" pose without the creep.
// Positions live in blocks.njk; this file only moves pieces between them.
// Readers who ask for reduced motion get the finished arrangements, with no movement.
window.Motifs = window.Motifs || {};
window.Motifs.blocks = function (ctx) {
  var art = ctx.article, inst = ctx.inst, c = ctx.config, kit = ctx.kit;

  function clamp(n) { return Math.min(1, Math.max(0, n)); }
  function mix(a, b, t) { return a + (b - a) * t; }

  function stage(svg) {
    var ground = svg.querySelector(".blocks__ground"), slot = svg.querySelector(".blocks__slot"), names = svg.querySelector(".blocks__names"), last = -1;
    function all(el, sel) { return Array.prototype.slice.call(el.querySelectorAll(sel)); }
    var pieces = all(svg, "[data-at]").map(function (el) {
      return { el: el, at: el.getAttribute("data-at").split(" ").map(Number), kit: all(el, ".blocks__kit"), arch: all(el, ".blocks__arch"),
        patties: all(el, ".blocks__patty"), lid: el.querySelector(".blocks__lid"), k: -1 };
    });
    // Build from the ground up: the lower a piece ends, the sooner it leaves. The loose piece (the one with
    // an "almost in" pose, at[8] and at[9]) ends highest, so it is always the last to move.
    var order = pieces.slice().sort(function (a, b) { return b.at[6] - a.at[6] || a.at[5] - b.at[5]; });
    pieces.forEach(function (r, i) { r.kitchenTurn = i; r.buildTurn = order.indexOf(r); });

    function local(t, turn) {                              // each piece takes its turn, eased
      var x = clamp(t * 1.7 - 0.7 * turn / (pieces.length - 1));
      return x * x * (3 - 2 * x);
    }
    // k: how far this piece has turned from kitchen equipment into architecture, 0 to 1.
    function look(r, k) {
      if (k === r.k) return;
      r.k = k;
      r.kit.forEach(function (e) { e.setAttribute("opacity", 1 - k); });
      r.arch.forEach(function (e) { e.setAttribute("opacity", k); });
      r.patties.forEach(function (e) { e.setAttribute("r", 11 - 2 * k); });      // patties become round windows
      if (r.lid) {                                                               // a lid becomes a square window
        r.lid.setAttribute("rx", 13 - 10 * k);
        r.lid.setAttribute("fill-opacity", 0.12 + 0.88 * k);
      }
    }
    // t: arrangement, 0 to 2. c: how far the loose piece has crept from its hover pose toward its
    // "almost in" pose, 0 to 1. It never reaches the open space itself.
    return function (t, c) {
      c = c || 0;
      if (t + "/" + c === last) return;
      last = t + "/" + c;
      pieces.forEach(function (r) {
        var a = r.at, k;
        if (t <= 1) {
          k = local(t, r.kitchenTurn);
          r.el.setAttribute("transform", "translate(" + mix(a[0], a[3], k) + " " + mix(a[1], a[4], k) + ") rotate(" + a[2] * (1 - k) + ")");
          look(r, 0);
        } else {
          k = local(t - 1, r.buildTurn);
          var y = a.length > 8 ? mix(a[6], a[8], c) : a[6], turn = a.length > 8 ? mix(a[7], a[9], c) : a[7];
          r.el.setAttribute("transform", "translate(" + mix(a[3], a[5], k) + " " + mix(a[4], y, k) + ") rotate(" + turn * k + ")");
          look(r, k);
        }
      });
      names.setAttribute("opacity", t <= 1 ? mix(0.45, 1, t) : clamp(1 - (t - 1) * 4));
      ground.setAttribute("opacity", clamp((t - 1) * 4));
      slot.setAttribute("opacity", clamp((t - 1.75) * 4));     // the open space shows last
    };
  }

  function copy(svg) {
    var s = svg.cloneNode(true);
    s.removeAttribute("role");
    s.removeAttribute("aria-label");
    s.removeAttribute("data-blocks");
    return s;
  }
  function find(words, key) {
    var el = words ? paras.filter(function (p) { return p.textContent.indexOf(words) !== -1; })[0] : null;
    if (!el) console.warn("blocks motif: no paragraph contains " + key + ' "' + words + '"');
    return el;
  }

  var openSvg = art.querySelector('[data-blocks="panel"]');
  var endSvg = art.querySelector('[data-blocks="closing"]');
  var open = openSvg ? stage(openSvg) : null, end = stage(endSvg);

  // Match paragraphs before any aside is added: an aside's SVG text would join the paragraph's text.
  var paras = Array.prototype.slice.call(art.querySelectorAll(".prose p"));
  var settle = find(c.settle, "settle"), build = find(c.build, "build");

  // Margin pieces: [paragraph, its stage, where it starts and ends in the viewport, the arrangements it spans].
  var asides = [];
  [[settle, 0.70, 0.25, 0], [build, 0.75, 0.35, 1]].forEach(function (a, i) {
    if (!a[0]) return;
    var svg = copy(endSvg);
    kit.aside(a[0], svg, i, 320);
    asides.push({ el: a[0], from: a[1], to: a[2], base: a[3], set: stage(svg) });
  });

  var mini = null, glide = null;
  if (inst) {
    var miniSvg = copy(endSvg);
    inst.append(miniSvg);
    mini = stage(miniSvg);
    // The flyer carries the ordered kitchen, which is what the opening panel shows by then.
    if (openSvg) glide = kit.glide(openSvg, miniSvg, function (svg) { stage(svg)(1); });
  }

  return {
    update: function (p) {
      if (glide) glide();
      var still = kit.still(), wide = kit.wide();
      var y = window.scrollY, vh = window.innerHeight;
      var barB = document.getElementById("bar").getBoundingClientRect().bottom;

      // Opening: orders itself on the first scroll, done at 85% of the way to the top bar (before the glide).
      if (open) {
        var reach = openSvg.getBoundingClientRect().top + y - barB;
        open(still ? 1 : clamp(y / Math.max(1, reach * 0.85)));
      }

      if (wide) {
        asides.forEach(function (a) {
          var top = a.el.getBoundingClientRect().top;
          a.set(a.base + (still ? 1 : clamp((vh * a.from - top) / (vh * (a.from - a.to)))), 1);   // ends almost in
        });
      }

      // Closing: wide screens already saw the move beside the text, so show the building. Narrower: it
      // starts when most of the panel is in view, and always finishes before the page runs out.
      // Both modes: once the building is done, the loose piece creeps over the scroll that is left.
      var r = endSvg.getBoundingClientRect();
      var below = document.documentElement.scrollHeight - (r.bottom + y);
      var from = r.height * 0.6, to = r.height + Math.min(vh * 0.3, below * 0.8);
      var done = r.top + y - vh + to, bottom = document.documentElement.scrollHeight - vh;
      var creep = still ? 1 : clamp((y - done) / Math.max(1, bottom - done));
      if (wide || still) end(2, creep);
      else end(1 + clamp((vh - r.top - from) / (to - from)), creep);

      if (!mini || wide) return;
      if (still) return mini(2, 1);
      // Miniature: lands as the ordered kitchen, holds until the `build` paragraph reaches mid-screen, and
      // is the building by the time the closing panel comes into view.
      var mid = 1 + clamp(p);
      if (build) {
        var s = build.getBoundingClientRect().bottom + y - vh / 2;
        var stop = Math.max(s + 1, r.top + y - vh);
        mid = 1 + clamp((y - s) / (stop - s));
      }
      mini(mid, 1);
    },
  };
};
