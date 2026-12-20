// Motif: doors. Each item's `after` is matched to the paragraph containing those words, so an answer
// never shows before the post gives it.
// Wide screens (ctx.kit.wide()): each door is a piece in the margin beside its paragraph. It is a shut door
// with its label until the paragraph's top passes 55% of the viewport height, then it takes its answer;
// the "yes" door opens as that paragraph rises from 55% to 25%. The top-bar readout is hidden.
// Narrower: the opening drawing glides into the top bar (ctx.kit.glide) and stays as the readout: the
// three doors and the latest answer the reader has reached, with a small pulse when it changes. At the
// end the readout flies back down and lands as the closing panel, drawn with the last door open.
// Wide: the last door in the closing panel swings open as the panel scrolls in.
// Readers who ask for reduced motion get the end states, with no movement.
// Settings are documented in src/_includes/motifs/doors.njk.
window.Motifs = window.Motifs || {};
window.Motifs.doors = function (ctx) {
  var art = ctx.article, inst = ctx.inst, kit = ctx.kit, shown = -2;
  // Match paragraphs before any aside is added: an aside's SVG text would join the paragraph's text.
  var paras = Array.prototype.slice.call(art.querySelectorAll(".prose p"));
  var items = (ctx.config.items || []).map(function (item) {
    var el = paras.filter(function (p) { return p.textContent.indexOf(item.after) !== -1; })[0];
    if (!el) console.warn('doors motif: no paragraph contains "' + item.after + '"');
    return { label: item.label, answer: item.answer, yes: item.kind === "yes", el: el };
  });
  function clamp(n) { return Math.min(1, Math.max(0, n)); }

  // now: index of the last answered door (-1 for none). k: how far the "yes" door is open, 0 to 1.
  // Each door group carries data-i, so a clone holding a single door still knows which item it is.
  function stage(svg) {
    var doors = Array.prototype.map.call(svg.querySelectorAll(".door"), function (g) {
      return { g: g, i: +g.getAttribute("data-i"), x: +g.getAttribute("data-x"), leaf: g.querySelector(".door__leaf"),
        knob: g.querySelector(".door__knob"), glow: g.querySelector(".door__glow"), light: g.querySelector(".door__light"),
        label: g.querySelector(".door__label") };
    });
    return function (now, k) {
      doors.forEach(function (d) {
        var on = d.i <= now, item = items[d.i];
        d.g.classList.toggle("is-on", on);
        if (d.label && item) d.label.textContent = on ? item.answer : item.label;
        if (!d.glow) return;
        var open = on ? k * k * (3 - 2 * k) : 0, xf = d.x + 90 - 56 * open, s = 14 * open;
        d.leaf.setAttribute("points", d.x + ",30 " + xf + "," + (30 + s) + " " + xf + "," + (170 - s) + " " + d.x + ",170");
        d.knob.setAttribute("cx", d.x + (xf - d.x) * 0.88);
        d.glow.setAttribute("opacity", open);
        d.light.setAttribute("opacity", 0.3 * open);
      });
    };
  }

  var openSvg = art.querySelector('[data-doors="panel"]');
  var endSvg = art.querySelector('[data-doors="closing"]');
  var end = stage(endSvg);

  // Margin pieces: one door each, cut from the closing drawing. The long floor line is clipped by the viewBox.
  var asides = items.map(function (item, i) {
    if (!item.el) return null;
    var svg = endSvg.cloneNode(true);
    svg.removeAttribute("role");
    svg.removeAttribute("aria-label");
    svg.removeAttribute("data-doors");
    var x0 = 0;
    Array.prototype.forEach.call(svg.querySelectorAll(".door"), function (g) {
      if (+g.getAttribute("data-i") !== i) g.parentNode.removeChild(g);
      else x0 = +g.getAttribute("data-x");
    });
    svg.setAttribute("viewBox", (x0 - 40) + " 18 170 222");
    kit.aside(item.el, svg, i, 200);
    return { i: i, el: item.el, yes: item.yes, set: stage(svg) };
  }).filter(Boolean);

  var mini = null, text = null, glide = null, miniSvg = null;
  if (inst) {
    miniSvg = endSvg.cloneNode(true);
    miniSvg.removeAttribute("role");
    miniSvg.removeAttribute("aria-label");
    miniSvg.removeAttribute("data-doors");
    miniSvg.setAttribute("viewBox", "60 20 480 186");
    text = document.createElement("span");
    inst.append(miniSvg, text);
    mini = stage(miniSvg);
    // The return flight lands the miniature (and its readout) on the closing panel, drawn in its final state.
    if (openSvg) glide = kit.glide(openSvg, miniSvg, null, {
      target: endSvg, hide: inst,
      setup: function (svg) { svg.removeAttribute("data-doors"); stage(svg)(items.length - 1, 1); },
    });
    inst.addEventListener("animationend", function () { inst.classList.remove("is-pulse"); });
  }

  return {
    update: function () {
      var vh = window.innerHeight, y = window.scrollY, now = -1, still = kit.still();
      items.forEach(function (item, i) {
        if (item.el && item.el.getBoundingClientRect().bottom < vh * 0.5) now = i;
      });

      // Closing. Wide: the door opens as the panel scrolls in, always finishing before the page runs out.
      // Narrower: the miniature (door already open) flies back down onto it, so it is drawn open.
      var r = endSvg.getBoundingClientRect();
      var below = document.documentElement.scrollHeight - (r.bottom + y);
      var from = r.height * 0.6, to = r.height + Math.min(vh * 0.3, below * 0.8);
      end(items.length - 1, still || !kit.wide() ? 1 : clamp((vh - r.top - from) / (to - from)));

      // Margin pieces: answered once the paragraph's top passes 55% of the viewport; "yes" opens by 25%.
      if (kit.wide()) {
        asides.forEach(function (a) {
          var top = a.el.getBoundingClientRect().top, on = top < vh * 0.55;
          a.set(on ? a.i : -1, !on ? 0 : still ? 1 : clamp((vh * 0.55 - top) / (vh * 0.3)));
        });
      }

      if (glide) glide();
      if (!mini || now === shown) return;
      if (shown !== -2 && !kit.wide()) {
        inst.classList.remove("is-pulse");
        void inst.offsetWidth;                                   // restart the pulse
        inst.classList.add("is-pulse");
      }
      shown = now;
      mini(now, 1);
      text.textContent = "";
      text.className = now >= 0 && items[now].yes ? "lead" : "";
      if (now < 0) return;
      var b = document.createElement("b");
      b.textContent = items[now].answer;
      text.append(items[now].label + ": ", b);
    },
  };
};
