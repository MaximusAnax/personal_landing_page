// Reading pages: theme toggle, reading progress, and the motif host. No dependencies.
//
// A motif script (assets/js/motifs/<name>.js) registers a factory on window.Motifs:
//   window.Motifs.<name> = function (ctx) { return { update(p), resize(), redraw() }; };
// ctx = { article, config, inst, root, kit }. `p` is reading progress from 0 to 1.
// `inst` is the small readout in the top bar; a motif may fill it or leave it empty.
//
// `kit` holds what the two display modes share:
//   kit.wide()   true at 1160px and up: the motif's pieces sit in the page margin beside the paragraphs
//                they belong to, and the top-bar readout is hidden.
//   kit.still()  true when the reader asks for reduced motion.
//   kit.aside(paragraph, node, index, widthPx)  puts `node` in the margin beside `paragraph` (wide only;
//                hidden below 1160px). Even indexes go right, odd go left, so neighbours never collide.
//                Find paragraphs by their text BEFORE adding asides: SVG text inside an aside adds to
//                the paragraph's textContent.
//   kit.glide(source, miniEl, setup, back)  below 1160px, the opening panel's drawing (`source`: an SVG,
//                an HTML block or a canvas) shrinks and glides into the top-bar slot of `miniEl` as the
//                reader scrolls past it. The flyer is a copy at the source's own size, moved and scaled with
//                a CSS transform (uniform scale, landing centred on the target). Optional `setup(clone)` is
//                called once with the flying copy, to put it in the state it should fly in (blocks flies
//                the ordered kitchen) or to fill it (cloneNode does not copy a canvas's pixels, so maze
//                keeps the clone and draws into it).
//                Optional `back = { target, setup, hide }`: the return at the end of the post. As the
//                closing panel's drawing (`target`) scrolls in from the bottom, the miniature leaves the bar
//                (fading `hide`, default `miniEl`, e.g. the whole readout), grows, and lands on it; `target`
//                is hidden until then, and the readout stays hidden after. Starts when target's top enters
//                the viewport, lands by 55% of its height (pulled in on short pages), never overlaps the
//                opening flight.
//                Optional `opts = { fade, fadeBack, under }`: the cross-fade between flyer and miniature
//                runs over the last `fade` of the opening flight and the first `fadeBack` (default
//                `fade`) of the return (default 0.3); with `under`, the miniature is shown fully beneath
//                the fading flyer instead of fading too (no see-through moment). Scoreboard uses
//                { fade: 0.12, fadeBack: 0.04, under: true }.
//                Returns a function to call from the motif's update(); it returns { out, home, landed,
//                from, to } (flight progress and the scroll positions where they land and start) so a
//                motif can time its readout. Scroll-linked, reverses on the way back, off for reduced
//                motion and on wide screens.
//   kit.through(el, from, to)  0 to 1 as el's top rises from `from` to `to` (fractions of the viewport),
//                pulled in near the end of a short page so it always reaches 1.
//   kit.progressAt(y)  the reading progress at scroll position y (to start a readout where the glide lands).
// Asides and the flyer are extras: without JavaScript the panels render as they always did.
(function () {
  var root = document.documentElement;

  function currentTheme() {
    var set = root.getAttribute("data-theme");
    if (set) return set;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  var toggle = document.querySelector(".theme-toggle");

  var art = document.querySelector("article.post");
  var motif = null;

  if (toggle) {
    toggle.addEventListener("click", function () {
      var next = currentTheme() === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("theme", next); } catch (e) {}
      if (motif && motif.redraw) motif.redraw();
    });
  }
  if (!art) return;

  var bar = document.getElementById("bar");
  var inst = document.getElementById("inst");
  var col = art.querySelector(".col");
  var h1 = art.querySelector("h1");
  var p = 0;

  var wideMq = window.matchMedia ? window.matchMedia("(min-width: 1160px)") : null;
  var stillMq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function clamp(n) { return Math.min(1, Math.max(0, n)); }
  function ease(t) { return t * t * (3 - 2 * t); }
  function mix(a, b, t) { return a + (b - a) * t; }

  var kit = {
    wide: function () { return !!(wideMq && wideMq.matches); },
    still: function () { return !!(stillMq && stillMq.matches); },
    aside: function (para, node, index, width) {
      var s = document.createElement("span");
      s.className = "aside aside--" + (index % 2 ? "l" : "r");
      s.setAttribute("aria-hidden", "true");
      s.style.setProperty("--aw", width + "px");
      s.appendChild(node);
      para.insertBefore(s, para.firstChild);
      para.classList.add("has-aside");
      root.classList.add("has-asides");
      return s;
    },
    glide: function (source, miniEl, setup, back, opts) {
      var fadeAt = (opts && opts.fade) || 0.3, fadeBack = (opts && opts.fadeBack) || fadeAt, under = !!(opts && opts.under);
      function flyerOf(node, fill) {
        var f = document.createElement("div");
        f.className = "flyer";
        f.setAttribute("aria-hidden", "true");
        f.hidden = true;
        var copy = node.cloneNode(true);
        copy.removeAttribute("role");
        copy.removeAttribute("aria-label");
        copy.removeAttribute("id");
        copy.style.width = copy.style.height = "100%";
        f.appendChild(copy);
        document.body.appendChild(f);
        if (fill) fill(copy);
        return f;
      }
      var out = flyerOf(source, setup);
      var home = back ? flyerOf(back.target, back.setup) : null;
      var hideEl = (back && back.hide) || miniEl;

      function vis(el, on, op) {
        el.style.visibility = on ? "" : "hidden";
        el.style.opacity = op == null ? "" : op;
      }
      // Put flyer f at node rect r, shrunk uniformly toward the centre of rect m by e (0: at r, 1: on m).
      function place(f, r, m, e, op) {
        var s1 = Math.min(m.width / Math.max(1, r.width), m.height / Math.max(1, r.height));
        var tx = m.left + (m.width - r.width * s1) / 2, ty = m.top + (m.height - r.height * s1) / 2;
        f.hidden = false;
        f.style.width = r.width + "px";
        f.style.height = r.height + "px";
        f.style.transform = "translate(" + mix(r.left, tx, e) + "px," + mix(r.top, ty, e) + "px) scale(" + mix(1, s1, e) + ")";
        f.style.opacity = op;
      }
      // Returns where things stand: out (0 to 1, the opening flight), home (0 to 1, the return flight),
      // and the scroll positions where the opening flight lands (landed) and the return starts and ends.
      return function () {
        out.hidden = true;
        if (home) home.hidden = true;
        vis(source, true); vis(miniEl, true);
        if (hideEl !== miniEl) vis(hideEl, true);
        if (back) vis(back.target, true);
        var st = { out: 1, home: 0, landed: 0, from: Infinity, to: Infinity };
        if (kit.wide() || kit.still()) return st;

        var y = window.scrollY, vh = window.innerHeight;
        var r = source.getBoundingClientRect();
        var barB = bar ? bar.getBoundingClientRect().bottom : 0;
        st.out = clamp((barB + 12 - r.top) / Math.max(1, r.height));
        st.landed = r.bottom + y - barB - 12;
        if (back) {
          // The return: starts as the closing panel's top enters the viewport, lands by 55% of its height.
          // Pulled in on short pages so it lands by the bottom, and never starts before the opening lands.
          var top = back.target.getBoundingClientRect().top + y;
          var y0 = top - vh, y1 = Math.min(top - vh * 0.55, document.documentElement.scrollHeight - vh);
          if (y1 <= y0) y0 = y1 - vh * 0.2;
          y0 = Math.max(y0, st.landed + 1);
          y1 = Math.max(y1, y0 + 1);
          st.from = y0; st.to = y1;
          st.home = clamp((y - y0) / (y1 - y0));
        }

        if (st.out <= 0) { vis(miniEl, false); return st; }
        if (st.out < 1) {
          var m = miniEl.getBoundingClientRect(), fade = clamp((st.out - 1 + fadeAt) / fadeAt);
          vis(source, false);
          vis(miniEl, fade > 0, under ? 1 : fade);
          place(out, r, m, ease(st.out), 1 - fade);
          st.home = 0;
          return st;
        }
        if (st.home <= 0) return st;
        if (st.home >= 1) { vis(hideEl, false); return st; }
        // The miniature leaves the bar and grows back into the closing panel.
        var t = back.target.getBoundingClientRect(), mm = miniEl.getBoundingClientRect(), f2 = clamp(st.home / fadeBack);
        vis(back.target, false);
        vis(hideEl, f2 < 1, under ? 1 : 1 - f2);
        place(home, t, mm, 1 - ease(st.home), f2);
        return st;
      };
    },
    // 0 to 1 as el's top rises from `from` to `to` (fractions of the viewport height). Near the end of a
    // short page the range is pulled in so it still reaches 1 at the bottom.
    through: function (el, from, to) {
      var vh = window.innerHeight, y = window.scrollY, top = el.getBoundingClientRect().top + y;
      var y0 = top - vh * from, y1 = Math.min(top - vh * to, document.documentElement.scrollHeight - vh);
      if (y1 <= y0) y0 = y1 - vh * (from - to) * 0.5;
      return clamp((y - y0) / Math.max(1, y1 - y0));
    },
    // Reading progress (the `p` motifs get) at scroll position y.
    progressAt: function (y) {
      var barH = bar ? bar.offsetHeight : 0;
      var top = col.getBoundingClientRect().top + window.scrollY;
      var start = top - barH;
      var end = Math.max(start + 240, top + col.offsetHeight - window.innerHeight * 0.8);
      return clamp((y - start) / (end - start));
    },
  };

  var name = art.dataset.motif;
  if (name && window.Motifs && window.Motifs[name]) {
    try {
      motif = window.Motifs[name]({ article: art, config: JSON.parse(art.dataset.motifConfig || "{}"), inst: inst, root: root, kit: kit });
    } catch (e) { motif = null; console.warn("motif " + name + " failed to start:", e); }
  }

  function update() {
    var barH = bar ? bar.offsetHeight : 0;
    var top = col.getBoundingClientRect().top + window.scrollY;
    var start = top - barH;
    var end = Math.max(start + 240, top + col.offsetHeight - window.innerHeight * 0.8);
    p = Math.min(1, Math.max(0, (window.scrollY - start) / (end - start)));
    root.style.setProperty("--p", p.toFixed(4));
    if (bar) bar.classList.toggle("is-deep", h1.getBoundingClientRect().bottom < barH);
    if (motif && motif.update) motif.update(p);
  }

  var ticking = 0;
  window.addEventListener("scroll", function () {
    if (!ticking) ticking = requestAnimationFrame(function () { ticking = 0; update(); });
  }, { passive: true });
  window.addEventListener("resize", function () {
    if (motif && motif.resize) motif.resize();
    update();
  });
  function onMode() { if (motif && motif.resize) motif.resize(); update(); }
  [wideMq, stillMq].forEach(function (q) { if (q && q.addEventListener) q.addEventListener("change", onMode); });
  if (window.matchMedia) {
    var mq = window.matchMedia("(prefers-color-scheme: dark)");
    if (mq.addEventListener) mq.addEventListener("change", function () { if (motif && motif.redraw) motif.redraw(); });
  }
  if (motif && motif.resize) motif.resize();
  update();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(update);
})();
