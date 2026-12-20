// Motif: scoreboard. A game clock that runs from `start` to `end`, with the score.
// Scores move in a straight line between each side's `from` and `to`, so the only real numbers
// are the ones the post states; everything in between is interpolated.
// Wide screens (ctx.kit.wide()): small scoreboard cards sit in the margin beside the paragraphs named in
// `asides`. A plain card is frozen at `start`; a `run` card plays the game from `start` to `end` as its
// paragraph's top rises from 75% to 25% of the viewport (kit.through). The top-bar readout is hidden.
// Narrower: the readout is the board made small, a dark chip in the bar (score, period and clock, score;
// the leading score in the accent), sized to the board's proportions. The opening board glides into the
// top bar (ctx.kit.glide) and lands on the chip, which shows `start` until then and runs the clock to
// `end` just before the closing board scrolls in; then the chip flies back down and lands as the closing
// board, and the bar stays empty after it. The opening note leaves with its board; the closing notes
// fade in once the board has landed.
// Readers who ask for reduced motion get no movement: the panels and the chip show their states, and
// the `run` card switches in one step from `start` to `end` as its paragraph's top passes 55% of the
// viewport (the same threshold as the doors), so the result is not given away early.
// Settings are documented in src/_includes/motifs/scoreboard.njk.
window.Motifs = window.Motifs || {};
window.Motifs.scoreboard = function (ctx) {
  var c = ctx.config, inst = ctx.inst, kit = ctx.kit, art = ctx.article;
  var total = (c.minutes || 24) * 60;
  var periods = c.periods && c.periods.length ? c.periods : ["Q3", "Q4"];
  var per = (c.periodMinutes || (c.minutes || 24) / periods.length) * 60;
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function clamp(n) { return Math.min(1, Math.max(0, n)); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // The game at progress p: interpolated scores and the clock.
  function state(p) {
    var a = Math.round(c.a.from + (c.a.to - c.a.from) * p);
    var b = Math.round(c.b.from + (c.b.to - c.b.from) * p);
    var clock = c.start || "START";
    if (p >= 1) clock = c.end || "FINAL";
    else if (p > 0) {
      var left = Math.ceil(total * (1 - p));           // seconds left in the game
      var idx = Math.min(periods.length - 1, Math.floor((total - left) / per));
      var inPeriod = left - (periods.length - 1 - idx) * per;
      clock = periods[idx] + " " + pad(Math.floor(inPeriod / 60)) + ":" + pad(inPeriod % 60);
    }
    return { a: a, b: b, clock: clock };
  }

  // Margin cards: match paragraphs first, since a card's text would join its paragraph's text.
  var paras = Array.prototype.slice.call(art.querySelectorAll(".prose p, .prose li"));
  var cards = [];
  (c.asides || []).forEach(function (spec) {
    var para = paras.filter(function (p) { return p.textContent.indexOf(spec.after) !== -1; })[0];
    if (!para) { console.warn('scoreboard motif: no paragraph contains "' + spec.after + '"'); return; }
    cards.push({ spec: spec, para: para });
  });
  cards.forEach(function (card, i) {
    var box = el("span", "sb-card"), board = el("span", "board");
    var sideA = el("span"), sideB = el("span"), mid = el("i");
    card.na = el("strong"); card.nb = el("strong"); card.clock = el("b");
    sideA.append(card.na, el("span", "mono", c.a.abbr));
    sideB.append(card.nb, el("span", "mono", c.b.abbr));
    mid.append(card.clock, el("span", "mono", c.event || ""));
    card.sa = sideA; card.sb = sideB;
    board.append(sideA, mid, sideB);
    box.append(board);
    if (card.spec.note) box.append(el("span", "sb-card__note mono", card.spec.note));
    kit.aside(card.para, box, i, 230);
    card.shown = null;
  });
  function paint(card, p) {
    if (card.shown === p) return;
    card.shown = p;
    var s = state(p);
    card.na.textContent = s.a; card.nb.textContent = s.b; card.clock.textContent = s.clock;
    card.sa.className = s.a > s.b ? "win" : "";
    card.sb.className = s.b > s.a ? "win" : "";
  }

  var board = art.querySelector(".panel .board");
  var endBoard = art.querySelector(".panel--closing .board");
  var startNotes = board && board.parentNode.querySelector("figcaption");
  var endNotes = endBoard && endBoard.parentNode.querySelector("figcaption");

  // Narrow readout: the board made small. A dark chip with the same three cells (score, period and
  // clock, score), as wide as the board is in proportion, so the flying board lands squarely on it.
  var chip = null, glide = null;
  if (inst) {
    chip = el("span", "sb-mini");
    chip.setAttribute("role", "img");
    chip.na = el("strong"); chip.nb = el("strong"); chip.clock = el("b");
    chip.append(chip.na, chip.clock, chip.nb);
    inst.textContent = "";
    inst.append(chip);
    inst.removeAttribute("aria-hidden");               // the chip carries a text equivalent (aria-label)
    // The board flies up onto the chip, and at the end the chip flies back down onto the closing board.
    // Brief cross-fade at the small end only, with the chip solid beneath the fading board.
    if (board) glide = kit.glide(board, chip, null, endBoard ? { target: endBoard } : null, { fade: 0.12, fadeBack: 0.04, under: true });
  }
  function fit() {
    if (!chip || !board) return;
    var w = board.offsetWidth, h = board.offsetHeight;
    chip.style.width = w && h ? Math.round(30 * w / h) + "px" : "";
  }
  fit();
  var said = null;
  function readout(q) {
    var s = state(q), key = s.a + "/" + s.b + "/" + s.clock;
    if (key === said) return;
    said = key;
    chip.na.textContent = s.a; chip.nb.textContent = s.b; chip.clock.textContent = s.clock;
    chip.na.className = s.a > s.b ? "win" : "";
    chip.nb.className = s.b > s.a ? "win" : "";
    chip.setAttribute("aria-label", c.a.name + " " + s.a + ", " + c.b.name + " " + s.b + ", " + s.clock);
  }
  // Notes belong to the board they sit under: narrow, the opening note leaves with its board and the
  // closing notes arrive once the board has landed (a short CSS fade). Otherwise they are just there.
  function notes(n, on) { if (n) n.classList.toggle("is-away", !on); }

  return {
    resize: fit,
    update: function (p) {
      var st = glide ? glide() : null;
      var still = kit.still(), wide = kit.wide(), y = window.scrollY;
      var flying = st && !wide && !still;
      notes(startNotes, !flying || st.out <= 0);
      notes(endNotes, !flying || st.home <= 0 || st.home >= 1);
      if (wide) {
        cards.forEach(function (card) {
          // Reduced motion: a run card switches in one step from `start` to `end` once its paragraph's
          // top passes 55% of the viewport (the doors' threshold), and back above it.
          paint(card, !card.spec.run ? 0 : still ? (card.para.getBoundingClientRect().top < window.innerHeight * 0.55 ? 1 : 0)
            : kit.through(card.para, 0.75, 0.25));
        });
      }
      if (!chip) return;
      // Narrow: the readout starts where the board lands, at `start`, and reaches `end` just before it flies
      // back down onto the closing board (or with the reading, if there is no closing board).
      var q = p;
      if (flying) {
        if (st.from < Infinity) q = clamp((y - st.landed) / Math.max(1, st.from - 20 - st.landed));
        else {
          var p0 = kit.progressAt(st.landed);
          q = p0 >= 1 ? p : clamp((p - p0) / (1 - p0));
        }
      }
      readout(q);
    },
  };
};
