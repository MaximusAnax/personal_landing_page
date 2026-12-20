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
// holds until the `build` paragraph reaches mid-screen and is the finished building a little before the
// closing panel comes into view. Then it flies back down (the glide's return) and lands as the closing
// panel, which is static at the finished building.
// Never quite solved: once the building is complete, the next storey fades in above it as a planned
// outline (gold dashes), never built: in the closing panel (narrow: after the building has landed, over the
// scroll that is left), in aside B, and in the miniature only with reduced motion (no return flight).
// Positions live in blocks.njk; this file only moves pieces between them.
// Readers who ask for reduced motion get no movement: the panels and asides show their finished
// arrangements, and the narrow miniature shows the stations until the `build` paragraph's top passes 55%
// of the viewport (the doors' threshold), then switches in one step to the building.
window.Motifs = window.Motifs || {};
window.Motifs.blocks = function (ctx) {
  var art = ctx.article, inst = ctx.inst, c = ctx.config, kit = ctx.kit;

  function clamp(n) { return Math.min(1, Math.max(0, n)); }
  function mix(a, b, t) { return a + (b - a) * t; }

  function stage(svg) {
    var ground = svg.querySelector(".blocks__ground"), plan = svg.querySelector(".blocks__plan"), names = svg.querySelector(".blocks__names"), last = -1;
    function all(el, sel) { return Array.prototype.slice.call(el.querySelectorAll(sel)); }
    var pieces = all(svg, "[data-at]").map(function (el) {
      return { el: el, at: el.getAttribute("data-at").split(" ").map(Number), kit: all(el, ".blocks__kit"), arch: all(el, ".blocks__arch"),
        patties: all(el, ".blocks__patty"), lid: el.querySelector(".blocks__lid"), k: -1 };
    });
    // Build from the ground up: the lower a piece ends, the sooner it leaves.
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
    // t: arrangement, 0 to 2.
    return function (t) {
      if (t === last) return;
      last = t;
      pieces.forEach(function (r) {
        var a = r.at, k;
        if (t <= 1) {
          k = local(t, r.kitchenTurn);
          r.el.setAttribute("transform", "translate(" + mix(a[0], a[3], k) + " " + mix(a[1], a[4], k) + ") rotate(" + a[2] * (1 - k) + ")");
          look(r, 0);
        } else {
          k = local(t - 1, r.buildTurn);
          r.el.setAttribute("transform", "translate(" + mix(a[3], a[5], k) + " " + mix(a[4], a[6], k) + ")");
          look(r, k);
        }
      });
      names.setAttribute("opacity", t <= 1 ? mix(0.45, 1, t) : clamp(1 - (t - 1) * 4));
      ground.setAttribute("opacity", clamp((t - 1) * 4));
      plan.setAttribute("opacity", clamp((t - 1.75) * 4));     // the planned storey shows last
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
    // In narrow mode the next floor is not part of the miniature: it appears only after the building has
    // flown back down into the closing panel.
    glide = kit.glide(openSvg || endSvg, miniSvg, function (svg) { stage(svg)(1); }, {
      target: endSvg,
      setup: function (svg) { stage(svg)(2); svg.querySelector(".blocks__plan").setAttribute("opacity", 0); },
    });
  }

  return {
    update: function (p) {
      var st = glide ? glide() : null;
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
          a.set(a.base + (still ? 1 : clamp((vh * a.from - top) / (vh * (a.from - a.to)))));
        });
      }

      // Closing: always the finished building. Wide screens saw the move beside the text; narrow ones saw
      // it in the miniature, which flies back down onto this panel. The planned next floor then fades in
      // over the scroll that is left (narrow), or is simply there (wide, reduced motion).
      var r = endSvg.getBoundingClientRect(), plan = endSvg.querySelector(".blocks__plan");
      end(2);
      if (wide || still || !st || st.to === Infinity) plan.setAttribute("opacity", 1);
      else {
        var bottom = document.documentElement.scrollHeight - vh;
        plan.setAttribute("opacity", st.home < 1 ? 0 : bottom - st.to < 40 ? 1 : clamp((y - st.to) / (bottom - st.to)));
      }

      if (!mini || wide) return;
      // Reduced motion: the stations, then in one step the building once the `build` paragraph's top passes
      // 55% of the viewport (the doors' threshold), and back above it. No building before then.
      if (still) return mini(!build || build.getBoundingClientRect().top < vh * 0.55 ? 2 : 1);
      // Miniature: lands as the ordered kitchen, holds until the `build` paragraph reaches mid-screen, and
      // is the building a little before the return flight starts. No next floor in the miniature.
      var mid = 1 + clamp(p);
      if (build) {
        var s = build.getBoundingClientRect().bottom + y - vh / 2;
        var stop = Math.max(s + 1, Math.min(r.top + y - vh, st ? st.from : Infinity) - vh * 0.2);
        mid = 1 + clamp((y - s) / (stop - s));
      }
      mini(mid);
      miniSvg.querySelector(".blocks__plan").setAttribute("opacity", 0);
    },
  };
};
