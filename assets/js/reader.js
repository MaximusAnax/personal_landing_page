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
//   kit.glide(panelSvg, miniEl, setup)  below 1160px, the opening panel's drawing shrinks and glides into the
//                top-bar slot of `miniEl` as the reader scrolls past it. Returns a function to call from
//                the motif's update(). Scroll-linked, reverses on the way back, off for reduced motion.
//                Optional `setup(clone)` is called once with the flying copy, to put it in the state it
//                should fly in (blocks flies the ordered kitchen).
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
    glide: function (panelSvg, miniEl, setup) {
      var flyer = document.createElement("div");
      flyer.className = "flyer";
      flyer.setAttribute("aria-hidden", "true");
      flyer.hidden = true;
      var copy = panelSvg.cloneNode(true);
      copy.removeAttribute("role");
      copy.removeAttribute("aria-label");
      copy.style.width = copy.style.height = "100%";
      flyer.appendChild(copy);
      document.body.appendChild(flyer);
      if (setup) setup(copy);

      function show(panel, mini, miniOpacity) {
        flyer.hidden = true;
        panelSvg.style.visibility = panel ? "" : "hidden";
        miniEl.style.visibility = mini ? "" : "hidden";
        miniEl.style.opacity = miniOpacity == null ? "" : miniOpacity;
      }
      return function () {
        if (kit.wide()) return show(true, true);
        if (kit.still()) return show(true, true);
        var r = panelSvg.getBoundingClientRect();
        var barB = bar ? bar.getBoundingClientRect().bottom : 0;
        var g = clamp((barB + 12 - r.top) / Math.max(1, r.height));
        if (g <= 0) return show(true, false);
        if (g >= 1) return show(true, true);
        var m = miniEl.getBoundingClientRect(), e = ease(g), fade = clamp((g - 0.7) / 0.3);
        panelSvg.style.visibility = "hidden";
        miniEl.style.visibility = fade > 0 ? "" : "hidden";
        miniEl.style.opacity = fade;
        flyer.hidden = false;
        flyer.style.left = mix(r.left, m.left, e) + "px";
        flyer.style.top = mix(r.top, m.top, e) + "px";
        flyer.style.width = mix(r.width, m.width, e) + "px";
        flyer.style.height = mix(r.height, m.height, e) + "px";
        flyer.style.opacity = 1 - fade;
      };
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
