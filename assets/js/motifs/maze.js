// Motif: maze. A depth-first maze is generated on load; its solution draws in as the reader scrolls.
// Wide screens (ctx.kit.wide()): small mazes sit in the margin beside the paragraphs named in `asides`,
// getting bigger down the page (v1 simple, v3 interesting). Each is its own fresh maze, drawn in the page
// colors, and solves itself as its paragraph's top rises from 75% to 25% of the viewport (pulled in at
// the end of the page so the last one still finishes; kit.through). The top-bar
// readout is hidden.
// Narrower: the main maze glides into the top bar (ctx.kit.glide) and lands on a miniature of the same
// maze with the same solve progress, beside the percentage (the text is hidden at 520px and below).
// "New maze" regenerates the main maze, and with it the miniature and the flyer.
// Readers who ask for reduced motion get every maze solved, with no movement.
// Settings are documented in src/_includes/motifs/maze.njk.
window.Motifs = window.Motifs || {};
window.Motifs.maze = function (ctx) {
  var root = ctx.root, inst = ctx.inst, kit = ctx.kit, c = ctx.config;
  var cv = ctx.article.querySelector("#maze");
  var again = ctx.article.querySelector("#remaze");
  if (!cv) return {};
  var M = null, p = 0;
  function clamp(n) { return Math.min(1, Math.max(0, n)); }

  function gen(c, r) {
    var walls = [], seen = new Uint8Array(c * r), dx = [0, 1, 0, -1], dy = [-1, 0, 1, 0], stack = [0], i, d;
    for (i = 0; i < c * r; i++) walls.push([1, 1, 1, 1]); // N, E, S, W
    seen[0] = 1;
    while (stack.length) {
      i = stack[stack.length - 1];
      var x = i % c, y = (i / c) | 0, opts = [];
      for (d = 0; d < 4; d++) {
        var nx = x + dx[d], ny = y + dy[d];
        if (nx >= 0 && ny >= 0 && nx < c && ny < r && !seen[ny * c + nx]) opts.push(d);
      }
      if (!opts.length) { stack.pop(); continue; }
      d = opts[(Math.random() * opts.length) | 0];
      var j = (y + dy[d]) * c + x + dx[d];
      walls[i][d] = 0; walls[j][(d + 2) % 4] = 0; seen[j] = 1; stack.push(j);
    }
    // Shortest path from the first cell to the last, breadth-first.
    var prev = new Int32Array(c * r).fill(-1), q = [0];
    prev[0] = 0;
    for (var k = 0; k < q.length; k++) {
      i = q[k];
      for (d = 0; d < 4; d++) {
        if (walls[i][d]) continue;
        var n = (((i / c) | 0) + dy[d]) * c + (i % c) + dx[d];
        if (prev[n] < 0) { prev[n] = i; q.push(n); }
      }
    }
    var path = [];
    i = c * r - 1;
    while (i !== 0) { path.push(i); i = prev[i]; }
    path.push(0); path.reverse();
    return { walls: walls, path: path, c: c, r: r };
  }

  function colors(panel) {
    var cs = getComputedStyle(root);
    return panel ? [cs.getPropertyValue("--panel-ink").trim(), cs.getPropertyValue("--panel-accent").trim()]
                 : [cs.getPropertyValue("--ink").trim(), cs.getPropertyValue("--accent").trim()];
  }

  // Draw maze m on canvas el, `w` CSS pixels wide, solved to `prog`. `thin` keeps lines legible when tiny.
  function draw(el, w, m, prog, col, thin) {
    if (!m || !w || !el.width) return;
    var g = el.getContext("2d"), cc = m.c, r = m.r, s = w / cc, dpr = el.width / w, i;
    var ink = col[0], acc = col[1];
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cc * s, r * s);
    g.strokeStyle = ink; g.lineWidth = thin ? 0.8 : 1; g.globalAlpha = thin ? 0.7 : 0.55; g.beginPath();
    for (i = 0; i < cc * r; i++) {
      var x = (i % cc) * s, y = ((i / cc) | 0) * s;
      if (m.walls[i][0]) { g.moveTo(x, y + 0.5); g.lineTo(x + s, y + 0.5); }
      if (m.walls[i][3]) { g.moveTo(x + 0.5, y); g.lineTo(x + 0.5, y + s); }
    }
    g.moveTo(cc * s - 0.5, 0); g.lineTo(cc * s - 0.5, r * s);
    g.moveTo(0, r * s - 0.5); g.lineTo(cc * s, r * s - 0.5);
    g.stroke(); g.globalAlpha = 1;

    function pt(n) { return [((n % cc) + 0.5) * s, (((n / cc) | 0) + 0.5) * s]; }
    var path = m.path, f = prog * (path.length - 1), n = Math.floor(f), h = pt(path[0]);
    g.strokeStyle = acc; g.fillStyle = acc; g.lineWidth = Math.max(thin ? 1.2 : 2, s * 0.22); g.lineJoin = g.lineCap = "round";
    g.beginPath(); g.moveTo(h[0], h[1]);
    for (i = 1; i <= n; i++) { h = pt(path[i]); g.lineTo(h[0], h[1]); }
    if (n < path.length - 1) {
      var a = pt(path[n]), b = pt(path[n + 1]);
      h = [a[0] + (b[0] - a[0]) * (f - n), a[1] + (b[1] - a[1]) * (f - n)];
      g.lineTo(h[0], h[1]);
    }
    g.stroke();
    g.beginPath(); g.arc(h[0], h[1], s * 0.28, 0, 7); g.fill();
    var e = pt(path[path.length - 1]);
    g.lineWidth = thin ? 1 : 1.5; g.beginPath(); g.arc(e[0], e[1], s * 0.3, 0, 7); g.stroke();
  }

  function fit(el, w, h) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    el.style.width = w + "px"; el.style.height = h + "px";
    el.width = Math.round(w * dpr); el.height = Math.round(h * dpr);
  }

  // Margin mazes: match the paragraphs (or list items) first, then add the canvases.
  var items = Array.prototype.slice.call(ctx.article.querySelectorAll(".prose p, .prose li"));
  var smalls = [];
  (c.asides || []).forEach(function (spec) {
    var el = items.filter(function (x) { return x.textContent.indexOf(spec.after) !== -1; })[0];
    if (!el) { console.warn('maze motif: no paragraph contains "' + spec.after + '"'); return; }
    smalls.push({ el: el, n: spec.size || 5, m: null, prog: 0, w: 0, cv: document.createElement("canvas") });
  });
  smalls.forEach(function (sm, i) {
    sm.cv.className = "maze-aside";
    sm.m = gen(sm.n, sm.n);
    kit.aside(sm.el, sm.cv, i, 150);
  });
  function drawSmall(sm) { draw(sm.cv, sm.w, sm.m, sm.prog, colors(false), true); }
  function sizeSmalls() {
    smalls.forEach(function (sm) {
      var w = sm.cv.parentNode.clientWidth;               // 0 while asides are hidden (narrow screens)
      if (!w) return;
      sm.w = w; fit(sm.cv, w, w);
      drawSmall(sm);
    });
  }

  // Miniature in the top bar: the same maze and progress, about 30px tall.
  var mini = null, label = null, flying = null, glide = null;
  if (inst) {
    mini = document.createElement("canvas");
    mini.className = "maze-mini";
    label = document.createElement("span");
    inst.append(mini, label);
    glide = kit.glide(cv, mini, function (copy) { flying = copy; });
  }

  function drawMain() {
    if (!M) return;
    var W = cv.clientWidth;
    draw(cv, W, M, p, colors(true), false);
    if (flying) draw(flying, W, M, p, colors(true), false);
    if (mini) draw(mini, mini.clientWidth || parseFloat(mini.style.width), M, p, colors(false), true);
  }

  function size(fresh) {
    var W = cv.clientWidth;
    if (!W) return;
    var cols = W > 560 ? 30 : 17, rows = 9, cell = W / cols;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.style.height = cell * rows + "px";                 // width stays 100% (CSS)
    cv.width = Math.round(W * dpr); cv.height = Math.round(cell * rows * dpr);
    if (flying) { flying.width = cv.width; flying.height = cv.height; }
    if (mini) fit(mini, 30 * cols / rows, 30);
    if (fresh || !M || M.c !== cols) M = gen(cols, rows);
    drawMain();
  }

  if (again) again.addEventListener("click", function () { size(true); });

  return {
    update: function (progress) {
      p = progress;
      if (glide) glide();
      if (label) {
        label.innerHTML = "<span>Maze</span> <span class=\"" + (p >= 1 ? "lead" : "") + "\"><b>" + (p >= 1 ? "Solved" : Math.round(p * 100) + "%") + "</b></span>";
      }
      drawMain();
      if (kit.wide()) {
        var still = kit.still();
        smalls.forEach(function (sm) {
          var q = still ? 1 : kit.through(sm.el, 0.75, 0.25);
          if (q === sm.prog) return;
          sm.prog = q;
          drawSmall(sm);
        });
      }
    },
    resize: function () { size(false); sizeSmalls(); },
    redraw: function () { drawMain(); smalls.forEach(drawSmall); },
  };
};
