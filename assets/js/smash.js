/* Smash House Board.
   Reading: the boards are a JSON file on the static host; the page never asks the Mac mini
   for a board, so it works whether or not the mini is up.
   Writing: three small calls to the mini (read a camera frame, submit a game, dispute or
   settle a game), each needing the house code. Games logged while the mini is unreachable
   wait on this phone and are sent later. No image is kept anywhere. */
(() => {
  const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
  const API = LOCAL ? "http://localhost:8642" : (document.body.dataset.api || "").replace(/\/$/, "");
  // The board file sits at an address with a long random part. That part is not in this
  // page or the repo: it arrives in the link people are sent (…/smash/#k=KEY) and is then
  // remembered on the phone.
  const keyInLink = location.hash.match(/^#k=([A-Za-z0-9_-]{3,})$/);
  if (keyInLink) {
    try { localStorage.setItem("smash.key", JSON.stringify(keyInLink[1])); } catch (e) { /* private mode */ }
    history.replaceState(null, "", location.pathname + "#/");
  }
  const KEY = (keyInLink && keyInLink[1]) || (() => { try { return JSON.parse(localStorage.getItem("smash.key")); } catch (e) { return null; } })() || (LOCAL ? "dev" : "");
  const TEMPLATE = LOCAL ? "http://localhost:8642/export/{key}/state.json" : (document.body.dataset.state || "");
  const STATE_URL = TEMPLATE && KEY ? TEMPLATE.replace("{key}", KEY) : "";
  const app = document.getElementById("app");
  const banner = document.getElementById("banner");
  const tabs = document.getElementById("tabs");
  const whoBtn = document.getElementById("who");

  const store = {
    get(k, d) { try { const v = localStorage.getItem("smash." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("smash." + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { localStorage.removeItem("smash." + k); },
  };

  let state = store.get("state", null);
  let stale = false;       // true when the board file could not be fetched and a saved copy is shown
  let notice = "";
  let draft = null;        // the game being logged
  let lastResult = null;   // what the "done" screen shows
  let boardKind = "current";
  let boardPrev = false;
  let camera = null;       // the live camera stream while scanning

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const enc = encodeURIComponent;
  const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  const me = () => store.get("me", "");
  const when = (iso) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const mmss = (s) => (s ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") : "");
  const stocksText = (n) => (n === 1 ? "1 stock left" : n + " stocks left");
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  async function api(path, body) {
    let res;
    try {
      res = await fetch(API + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-House-Code": store.get("code", "") },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw { status: 0, message: "The server cannot be reached." };
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) store.del("code");
    if (!res.ok) throw Object.assign({ status: res.status, message: data.error || "Something went wrong." }, data);
    return data;
  }

  async function refresh() {
    try {
      const res = await fetch(STATE_URL, { cache: "no-store" });
      if (!res.ok) throw new Error("bad status");
      state = await res.json();
      stale = false;
      store.set("state", state);
    } catch (e) {
      stale = true;
    }
    await flushQueue();
  }

  // The board file is published a few seconds after a change and the host may serve a copy
  // up to about ten seconds old, so after a write the page looks again a little later.
  function catchUp() {
    setTimeout(async () => {
      await refresh();
      if (!draft && !/^#\/(log|game|me|done)/.test(location.hash)) route();
    }, 15000);
  }

  // ---------- rating and league preview (same rules as rating.py) ----------

  function findPlayer(tag) { return state ? state.players.find((p) => same(p.tag, tag)) : null; }
  function points(rw, rl, stocks) {
    const exp = 1 / (1 + Math.pow(10, (rl - rw) / 400));
    return Math.max(1, Math.floor(state.config.k * (1 - exp) * state.config.stock_bonus[stocks] + 0.5));
  }
  function nextLeague(current, r) {
    const floors = state.config.league_floors;
    const natural = floors.slice(1).filter((f) => r >= f).length;
    if (natural > current) return natural;
    while (current > 0 && r < floors[current] - state.config.demote_buffer) current -= 1;
    return current;
  }

  function stakesHtml(a, b) {
    const pa = findPlayer(a), pb = findPlayer(b);
    if (state.launch && state.launch.active) {
      return `<div class="stakes"><p class="muted small">Placement game. No points move until everyone has played everyone twice; then all ratings are worked out together.</p></div>`;
    }
    if (!pa || !pb || !pa.placed || !pb.placed) {
      const who = [[a, pa], [b, pb]].filter(([, p]) => !p || !p.placed).map(([t]) => esc(t)).join(" and ");
      return `<div class="stakes"><p class="muted small">${who} ${!pa || !pb || (!pa.placed && !pb.placed) ? "are" : "is"} still in placement, so the points for this game stay hidden. It still counts.</p></div>`;
    }
    const hints = [];
    const side = (w, l) => {
      const lo = points(w.rating, l.rating, 1), hi = points(w.rating, l.rating, 3);
      const names = state.config.leagues;
      if (nextLeague(w.league, w.rating + lo) > w.league) hints.push(`A win promotes ${esc(w.tag)} to ${esc(names[nextLeague(w.league, w.rating + lo)])}.`);
      else if (nextLeague(w.league, w.rating + hi) > w.league) hints.push(`A 3-stock win promotes ${esc(w.tag)} to ${esc(names[nextLeague(w.league, w.rating + hi)])}.`);
      if (nextLeague(l.league, l.rating - lo) < l.league) hints.push(`A loss drops ${esc(l.tag)} to ${esc(names[nextLeague(l.league, l.rating - lo)])}.`);
      return `<div><span>If <b>${esc(w.tag)}</b> wins</span><span class="num">+${lo} to +${hi}</span></div>`;
    };
    const lines = side(pa, pb) + side(pb, pa);
    return `<div class="stakes">${lines}
      ${hints.map((h) => `<p class="hint">${h}</p>`).join("")}
      <p class="muted small">The loser drops by the same amount. The higher number is for a 3-stock.</p></div>`;
  }

  // ---------- games waiting on this phone ----------

  async function flushQueue() {
    if (!API || !store.get("code", "")) return;
    let queue = store.get("queue", []);
    while (queue.length) {
      try {
        await api("/games", queue[0]);
      } catch (e) {
        if (e.status === 0 || e.status === 401 || e.status === 429) break;
        if (e.code === "possible_duplicate") {
          notice = `A saved game (${queue[0].p1} vs ${queue[0].p2}) looks like one already logged, so it was not sent. Log it again if it was a different game.`;
        } else {
          notice = `A saved game (${queue[0].p1} vs ${queue[0].p2}) was not accepted: ${e.message}`;
        }
      }
      queue = queue.slice(1);
      store.set("queue", queue);
    }
  }

  // ---------- chrome ----------

  function chrome(tab) {
    stopCamera();
    const queued = store.get("queue", []).length;
    const parts = [];
    if (stale && state) parts.push(`The board could not be refreshed. This is how it stood on ${when(state.generated_at)}.`);
    if (queued) parts.push(`${plural(queued, "game")} saved on this phone, waiting to send.`);
    if (notice) parts.push(notice);
    banner.hidden = !parts.length;
    banner.textContent = parts.join(" ");
    tabs.hidden = false;
    tabs.querySelectorAll("a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
    whoBtn.hidden = false;
    whoBtn.textContent = me() || "Who are you?";
  }
  whoBtn.addEventListener("click", () => { location.hash = "#/me"; });

  // Logging and disputes need the house code; reading the boards does not.
  function needCode(msg) {
    if (store.get("code", "")) return false;
    chrome("");
    app.innerHTML = `<h1>House code</h1>
      <p class="muted">Needed to log or change a game. Ask anyone who plays at the house.</p>
      <form id="gate"><label for="code">Code</label>
      <input id="code" type="password" autocomplete="off" required />
      <p class="error" role="alert">${esc(msg || "")}</p>
      <button class="btn go" type="submit">Continue</button></form>`;
    document.getElementById("gate").addEventListener("submit", (ev) => {
      ev.preventDefault();
      store.set("code", document.getElementById("code").value.trim());
      route();
    });
    return true;
  }

  // ---------- board ----------

  function boardRows(b, period) {
    if (!b.ranked.length) {
      return `<p class="muted">${period ? `Nobody has ${b.min_games} games in this period yet.` : "Nobody is placed yet."}</p>`;
    }
    return `<ol class="board">${b.ranked.slice(0, 10).map((r) => `<li><a href="#/p/${enc(r.tag)}">
      <span class="rank num">${r.rank}</span>
      <span class="tag">${esc(r.tag)}<span class="rec">${period ? `<span class="num">${r.wins}-${r.losses}</span>` : `${esc(r.label)} · <span class="num">${r.wins}-${r.losses}</span>`}</span></span>
      <span class="score num">${r.rating}${period && r.gain ? `<span class="gain ${r.gain > 0 ? "up" : "down"}">${r.gain > 0 ? "▲" : "▼"} ${Math.abs(r.gain)} overall</span>` : ""}</span>
    </a></li>`).join("")}</ol>`;
  }

  function awardsHtml(a) {
    if (!a) return "";
    const card = (k, v, d) => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`;
    const cards = [];
    if (a.most_improved) cards.push(card("Most improved", esc(a.most_improved.tag), `+${a.most_improved.value} rating`));
    if (a.most_wins) cards.push(card("Most wins", esc(a.most_wins.tag), plural(a.most_wins.value, "win")));
    if (a.most_stocks) cards.push(card("Most stocks kept", esc(a.most_stocks.tag), plural(a.most_stocks.value, "stock")));
    if (a.biggest_upset) cards.push(card("Biggest upset", esc(a.biggest_upset.tag), `over ${esc(a.biggest_upset.over)}, +${a.biggest_upset.value}`));
    return cards.length ? `<h2>Awards</h2><div class="cards">${cards.join("")}</div>` : "";
  }

  function placementText(p) {
    const pl = p.placement;
    return `${pl.games} of ${pl.need_games} games, ${pl.opponents} of ${pl.need_opponents} opponents`;
  }

  function placementHtml() {
    const L = state.launch;
    if (L && L.active) {
      return `<h2>Placement</h2>
        <p>${L.done} of ${L.total} placement games played. Ratings and leagues stay hidden until everyone has played everyone twice, then they are all revealed together.</p>
        ${L.remaining.length ? `<ul class="rows">${L.remaining.map((r) => `<li><a href="#/vs/${enc(r.a)}/${enc(r.b)}">
          <div class="line1"><span>${esc(r.a)} vs ${esc(r.b)}</span><span class="num">${plural(r.left, "game")} left</span></div></a></li>`).join("")}</ul>` : ""}`;
    }
    const waiting = state.players.filter((p) => !p.placed && p.games);
    if (!waiting.length) return "";
    return `<h2>In placement</h2><ul class="rows">${waiting.map((p) => `<li><a href="#/p/${enc(p.tag)}">
      <div class="line1"><span>${esc(p.tag)}</span><span class="num">${p.wins}-${p.losses}</span></div>
      <div class="line2">${placementText(p)}</div></a></li>`).join("")}</ul>`;
  }

  function renderBoard() {
    chrome("board");
    const period = boardKind === "week" || boardKind === "month";
    const b = state.boards[period && boardPrev ? "last_" + boardKind : boardKind];
    const names = { current: "Now", week: "Week", month: "Month", alltime: "All time" };
    const explain = {
      current: `Ongoing rating, for placed players with a game in the last ${state.config.active_days} days.`,
      week: "Everyone starts level each week. Only this week's games count.",
      month: "Everyone starts level each month. Only this month's games count.",
      alltime: "Ongoing rating from every game since placement.",
    }[boardKind];
    app.innerHTML = `
      <div class="seg" role="group" aria-label="Board">${Object.keys(names).map((k) =>
        `<button type="button" data-kind="${k}" aria-pressed="${k === boardKind}">${names[k]}</button>`).join("")}</div>
      <div class="sub"><strong>${esc(b.label)}</strong>
        ${period ? `<button class="link" type="button" id="prev">${boardPrev ? "Show current" : "Show previous"}</button>` : ""}</div>
      <p class="muted small">${explain}</p>
      ${boardRows(b, period)}
      ${period && b.short.length ? `<h2>Still qualifying</h2><ul class="rows">${b.short.map((r) =>
        `<li><a href="#/p/${enc(r.tag)}"><div class="line1"><span>${esc(r.tag)}</span><span class="num">${r.wins}-${r.losses}</span></div>
         <div class="line2">${plural(r.needs, "more game")} to appear</div></a></li>`).join("")}</ul>` : ""}
      ${period ? awardsHtml(b.awards) : placementHtml()}`;
    app.querySelectorAll("[data-kind]").forEach((btn) => btn.addEventListener("click", () => {
      boardKind = btn.dataset.kind; boardPrev = false; renderBoard();
    }));
    const prev = document.getElementById("prev");
    if (prev) prev.addEventListener("click", () => { boardPrev = !boardPrev; renderBoard(); });
  }

  // ---------- logging a game ----------

  function stopCamera() {
    if (camera) { camera.getTracks().forEach((t) => t.stop()); camera = null; }
  }

  function newDraft(extra) {
    return Object.assign({ p1: me(), p2: "", winner: "", stocks: null, length: "", char1: null, char2: null, stats: null, note: "" }, extra);
  }

  function renderLogStart(msg) {
    if (needCode()) return;
    chrome("log");
    const canScan = state.config.scan && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    app.innerHTML = `<h1>Log a game</h1>
      <p class="muted">1v1, no items, three stocks. Scan while the stats screen is still up.</p>
      ${canScan ? `<button class="btn go big" type="button" id="scan">Scan the results screen</button>` : ""}
      <button class="btn ${canScan ? "" : "go big"}" type="button" id="manual">Type it in</button>
      ${canScan ? "" : `<p class="muted small">Scanning is not available right now, so results are typed in.</p>`}
      <p class="error" role="alert">${esc(msg || "")}</p>`;
    document.getElementById("manual").addEventListener("click", () => { draft = newDraft(); renderLog(); });
    const scan = document.getElementById("scan");
    if (scan) scan.addEventListener("click", renderScan);
  }

  // Live scan. One frame is not trusted: frames are read one after another and the result
  // is accepted only when the same complete result (winner, loser, stocks, Out-at time) has
  // been read SCAN_NEED times and is at least SCAN_LEAD times as common as any other
  // complete result. A frame that misses a field does not reset anything. The server still
  // sees one frame in, one read out; the agreement is here. Settings come from a live test
  // on a phone: about 1.3 frames a second, a normal game locking in about 5 seconds.
  const SCAN_NEED = 3, SCAN_LEAD = 3, SCAN_GAP_MS = 250, SCAN_MAX_MS = 45000, SCAN_WIDTH = 1920;
  const SCAN_FIELDS = ["winner", "loser", "stocks", "duration_s"];
  const SCAN_AIM = "Fill the preview with the TV screen, with both player panels and the stat rows in view.";
  const SCAN_HINTS = {
    tags: "No known players on this screen yet. Fill the preview with the TV and hold steady. If someone is new, type this result in.",
    stocks: "Can't read the KOs and Falls numbers. Move closer so the stat rows are larger.",
    "out at": "Can't see the \"Out at\" time. If a panel shows extra detail, flip it back.",
    winner: "Can't tell who won. Make sure both panels are fully in view.",
    duration_s: "Can't see the \"Out at\" time. If a panel shows extra detail, flip it back.",
  };

  async function renderScan() {
    chrome("log");
    app.innerHTML = `<h1>Point at the stats screen</h1>
      <video class="cam" id="cam" autoplay playsinline muted></video>
      <div class="stakes" aria-live="polite">
        <p class="scan-status" id="status">Opening the camera</p>
        <p class="muted small" id="hint">${SCAN_AIM} You can start before the stats are up. Frames are read and thrown away; no picture is saved.</p>
        <div class="dots" id="dots" aria-hidden="true"></div>
        <div><span class="muted">Winner</span><b id="f_w">–</b></div>
        <div><span class="muted">Loser</span><b id="f_l">–</b></div>
        <div><span class="muted">Stocks left</span><b class="num" id="f_s">–</b></div>
        <div><span class="muted">Out at</span><b class="num" id="f_t">–</b></div>
      </div>
      <button class="btn" type="button" id="stop" hidden>Stop</button>
      <button class="btn go" type="button" id="partial" hidden>Use what was read and fill in the rest</button>
      <button class="btn" type="button" id="again" hidden>Scan again</button>
      <button class="btn" type="button" id="manual">Type it in instead</button>`;
    const el = (id) => document.getElementById(id);
    const video = el("cam");
    const status = (text, cls) => { el("status").textContent = text; el("status").className = "scan-status " + (cls || ""); };
    const dots = (n) => { el("dots").innerHTML = Array.from({ length: SCAN_NEED }, (_, i) => `<span class="${i < n ? "on" : ""}"></span>`).join(""); };
    const show = (f) => {
      el("f_w").textContent = f.winner || "–"; el("f_l").textContent = f.loser || "–";
      el("f_s").textContent = f.stocks ?? "–"; el("f_t").textContent = mmss(f.duration_s) || "–";
    };
    const known = (t) => (findPlayer(t) || {}).tag || t || "";
    const scanId = Math.random().toString(36).slice(2, 12);
    let frames = 0, started = 0, best = null;
    const toDraft = (f, stats, outcome, note) => newDraft({
      p1: known(f.winner), p2: known(f.loser), winner: known(f.winner), stocks: f.stocks, length: mmss(f.duration_s),
      char1: f.char1 || null, char2: f.char2 || null, stats: stats || null, note,
      // Sent with the game so the server can log what the person changed from the read.
      scan: { id: scanId, outcome, frames, seconds: +((Date.now() - started) / 1000).toFixed(1),
        read: { winner: f.winner || null, loser: f.loser || null, stocks: f.stocks ?? null, duration_s: f.duration_s ?? null } },
    });
    el("manual").addEventListener("click", () => { draft = newDraft(); renderLog(); });
    el("again").addEventListener("click", renderScan);
    el("partial").addEventListener("click", () => {
      if (best) { draft = toDraft(best, null, "partial", "Some fields could not be read. Fill them in from the screen."); renderLog(); }
    });
    dots(0);

    let stream;
    try {
      // Ask for the sharpest picture the camera has: the text on a TV across the room is small.
      stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    } catch (e) {
      status("Camera blocked", "down");
      el("hint").textContent = "Allow camera access for this page, or type the result in.";
      return;
    }
    if (document.getElementById("cam") !== video) { stream.getTracks().forEach((t) => t.stop()); return; }   // left this screen meanwhile
    camera = stream;
    video.srcObject = stream;
    status("Looking for the results screen", "warn");
    el("stop").hidden = false;

    const canvas = document.createElement("canvas");
    let sent = "", cam = "";
    const grab = () => {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!vw) return null;
      // Send what the preview shows (the 16:9 box, cropped the way the page crops it), not the
      // whole sensor frame: held upright, most of a phone's frame is wall around the TV.
      const box = 16 / 9;
      let sw = vw, sh = vh;
      if (vw / vh > box) sw = Math.round(vh * box); else sh = Math.round(vw / box);
      const k = Math.min(1, SCAN_WIDTH / sw);
      canvas.width = Math.round(sw * k); canvas.height = Math.round(sh * k);
      canvas.getContext("2d").drawImage(video, Math.round((vw - sw) / 2), Math.round((vh - sh) / 2), sw, sh, 0, 0, canvas.width, canvas.height);
      sent = canvas.width + "x" + canvas.height; cam = vw + "x" + vh;
      return canvas.toDataURL("image/jpeg", 0.85);
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const fieldsOf = (s) => ({ winner: s.winner, loser: s.winner ? (same(s.winner, s.p1) ? s.p2 : s.p1) : null,
      stocks: s.stocks, duration_s: s.duration_s });
    const sig = (f) => SCAN_FIELDS.map((k) => String(f[k]).toLowerCase()).join("/");
    const seen = {}, tally = {};     // complete results by signature; every value seen, per field
    const consensus = () => {
      // Per field, the most common value, only if seen twice and twice as often as the runner-up,
      // so one odd frame cannot put a wrong name on screen.
      const out = {};
      let any = false;
      for (const k of SCAN_FIELDS) {
        const e = Object.values(tally[k] || {}).sort((a, b) => b.n - a.n);
        out[k] = e.length && e[0].n >= 2 && (e.length < 2 || e[0].n >= 2 * e[1].n) ? e[0].v : null;
        any = any || out[k] != null;
      }
      if (out.winner && same(out.winner, out.loser)) out.loser = null;
      return any ? out : null;
    };
    const stopScan = (why) => {
      stopCamera();
      el("stop").hidden = true; el("again").hidden = false; dots(0);
      best = consensus();
      const head = why === "timeout" ? "No steady read after 45 seconds" : "Stopped";
      if (best) {
        show(best);
        const gaps = [["winner", "winner"], ["loser", "loser"], ["stocks", "stocks left"], ["duration_s", "Out at time"]]
          .filter(([k]) => best[k] == null).map(([, n]) => n);
        status(head, "warn");
        el("hint").textContent = gaps.length ? `The best read so far is shown. Not read: ${gaps.join(", ")}.` : "The best read so far is shown. Check it against the screen.";
        el("partial").hidden = false;
      } else {
        show({});
        status(why === "timeout" ? "Nothing read after 45 seconds" : "Stopped", "warn");
        el("hint").textContent = "Nothing was read. Scan again, or type the result in.";
      }
    };
    el("stop").addEventListener("click", () => { if (camera === stream) stopScan("stopped"); });
    started = Date.now();            // the clock starts when scanning starts, often before the stats are up

    while (camera === stream) {     // chrome() and stopScan() clear `camera`
      if (Date.now() - started > SCAN_MAX_MS) return stopScan("timeout");
      const image = grab();
      if (!image) { await wait(200); continue; }
      frames++;
      let s = null, problem = null;
      try { s = await api("/read", { image, scan: { id: scanId, frame: frames, size: sent, camera: cam } }); } catch (e) { problem = e; }
      if (camera !== stream) return;
      if (problem) {
        if (problem.status === 401) return renderLogStart();
        if (problem.status === 422) {
          // Expected while the stats are not up yet, so no alarm unless it is a screen that will never work.
          const cpu = problem.code === "cpu";
          status(cpu ? "CPU games aren't ranked" : problem.code === "other" ? "Looking for the results screen" : "Not the stats screen yet", cpu ? "down" : "warn");
          el("hint").textContent = problem.code === "other" ? SCAN_AIM : problem.message;
        } else if (problem.status === 429) {
          status("Pausing for a moment", "warn");
          el("hint").textContent = "Too many frames at once. Scanning resumes in a few seconds.";
          await wait(5000);
        } else {
          // The reader or the server failed (not the screen): stop and open the typed form,
          // keeping whatever had already been read steadily.
          stopCamera();
          const kept = consensus();
          const why = problem.status === 0
            ? "The server cannot be reached, so the screen cannot be scanned. Type the result in: it is saved on this phone and sent when the server is back."
            : problem.message;
          draft = kept ? toDraft(kept, null, "partial", why) : newDraft({ note: why });
          return renderLog();
        }
        await wait(SCAN_GAP_MS);
        continue;
      }
      const f = fieldsOf(s);
      for (const k of SCAN_FIELDS) {
        if (f[k] == null) continue;
        const slot = ((tally[k] = tally[k] || {})[String(f[k]).toLowerCase()] ||= { v: f[k], n: 0 });
        slot.n++;
      }
      show(f);
      if (!s.missing.length) {
        const k = sig(f);
        seen[k] = (seen[k] || 0) + 1;
        const others = Object.entries(seen).reduce((m, [key, n]) => (key === k ? m : Math.max(m, n)), 0);
        dots(Math.min(seen[k], SCAN_NEED));
        if (seen[k] >= SCAN_NEED && seen[k] >= SCAN_LEAD * others) {
          stopCamera();
          const flip = !same(s.winner, s.p1);     // the draft lists the winner first
          const st = s.stats && s.stats.p1 ? (flip ? { p1: s.stats.p2, p2: s.stats.p1 } : s.stats) : null;
          draft = toDraft(Object.assign(f, { char1: flip ? s.char2 : s.char1, char2: flip ? s.char1 : s.char2 }), st, "locked",
            `${SCAN_NEED} matching reads. Check it against the screen, then submit.`);
          return renderLog();
        }
        status("Reading… hold still", "warn");
        el("hint").textContent = "Got a full read, checking it against the next frames.";
      } else {
        status("Looking for the results screen", "warn");
        el("hint").textContent = SCAN_HINTS[s.why] || SCAN_HINTS[s.missing.find((m) => SCAN_HINTS[m])] || SCAN_AIM;
      }
      await wait(SCAN_GAP_MS);
    }
  }

  function renderLog() {
    if (needCode()) return;
    if (!draft) return renderLogStart();
    chrome("log");
    const d = draft;
    const both = d.p1.trim() && d.p2.trim() && !same(d.p1, d.p2);
    const newTags = [d.p1, d.p2].filter((t) => t.trim() && !findPlayer(t));
    app.innerHTML = `<h1>Confirm the result</h1>
      ${d.note ? `<p class="muted">${esc(d.note)}</p>` : ""}
      <form id="log">
        <div class="row2">
          <div><label for="p1">Player 1 tag</label><input id="p1" type="text" list="tags" maxlength="20" autocomplete="off" value="${esc(d.p1)}" /></div>
          <div><label for="p2">Player 2 tag</label><input id="p2" type="text" list="tags" maxlength="20" autocomplete="off" value="${esc(d.p2)}" /></div>
        </div>
        <datalist id="tags">${state.players.map((p) => `<option value="${esc(p.tag)}">`).join("")}</datalist>
        ${newTags.length ? `<p class="muted small">New to the board: ${newTags.map(esc).join(", ")}. Check the spelling matches the in-game tag.</p>` : ""}
        <label>Winner</label>
        <div class="pick">${[d.p1, d.p2].map((t, i) => `<button type="button" data-winner="${i}" ${t.trim() ? "" : "disabled"}
          aria-pressed="${!!t.trim() && same(t, d.winner)}">${esc(t.trim() || "Player " + (i + 1))}</button>`).join("")}</div>
        <label>Winner's stocks left</label>
        <div class="pick">${[1, 2, 3].map((n) => `<button type="button" data-stocks="${n}" aria-pressed="${d.stocks === n}">${n}</button>`).join("")}</div>
        <label for="len">Loser's "Out at" time (m:ss), if you have it</label>
        <input id="len" type="text" inputmode="numeric" placeholder="2:45" value="${esc(d.length)}" />
        ${both ? stakesHtml(d.p1.trim(), d.p2.trim()) : ""}
        <p class="error" role="alert" id="err"></p>
        <div id="dup"></div>
        <button class="btn go" type="submit">Submit game</button>
        <button class="btn" type="button" id="cancel">Start over</button>
      </form>
      <p class="muted small">The game counts as soon as you submit. The player who lost has ${state.config.dispute_hours} hours to dispute it.</p>`;
    const read = () => {
      d.p1 = document.getElementById("p1").value; d.p2 = document.getElementById("p2").value;
      d.length = document.getElementById("len").value;
    };
    ["p1", "p2"].forEach((id) => document.getElementById(id).addEventListener("change", () => { read(); renderLog(); }));
    app.querySelectorAll("[data-winner]").forEach((b) => b.addEventListener("click", () => {
      read(); d.winner = [d.p1, d.p2][+b.dataset.winner].trim(); renderLog();
    }));
    app.querySelectorAll("[data-stocks]").forEach((b) => b.addEventListener("click", () => {
      read(); d.stocks = +b.dataset.stocks; renderLog();
    }));
    document.getElementById("cancel").addEventListener("click", () => { draft = null; renderLogStart(); });
    document.getElementById("log").addEventListener("submit", (ev) => { ev.preventDefault(); read(); submitGame(false); });
  }

  async function submitGame(notDuplicate) {
    const d = draft, err = document.getElementById("err"), button = app.querySelector("button[type=submit]");
    const fail = (m) => { err.textContent = m; button.disabled = false; };
    const p1 = d.p1.trim(), p2 = d.p2.trim();
    if (!p1 || !p2) return fail("Enter both player tags.");
    if (same(p1, p2)) return fail("A game needs two different players.");
    if (!same(d.winner, p1) && !same(d.winner, p2)) return fail("Pick the winner.");
    if (![1, 2, 3].includes(d.stocks)) return fail("Pick how many stocks the winner had left.");
    let duration = null;
    if (d.length.trim()) {
      const m = d.length.trim().match(/^(\d{1,2}):([0-5]\d)$/);
      if (!m) return fail("Write the time as minutes:seconds, like 2:45, or leave it empty.");
      duration = +m[1] * 60 + +m[2] || null;
    }
    if (!d.body) {
      d.body = { played_at: new Date().toISOString(), client_id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()) };
    }
    const body = Object.assign(d.body, {
      p1, p2, winner: same(d.winner, p1) ? p1 : p2, stocks: d.stocks, duration_s: duration,
      char1: d.char1, char2: d.char2, stats: d.stats, logged_by: me() || null, not_duplicate: !!notDuplicate,
      scan: d.scan || null,
    });
    button.disabled = true;
    try {
      const out = await api("/games", body);
      lastResult = out.duplicate ? { duplicate: true, p1, p2 } : out.result;
    } catch (e) {
      if (e.status === 401) return renderLog();
      if (e.code === "possible_duplicate") {
        button.disabled = false;
        document.getElementById("dup").innerHTML = `<div class="stakes"><p>${esc(e.message)}</p>
          <p class="muted small">Already logged: ${esc(e.existing.winner)} won with ${stocksText(e.existing.stocks)}, ${when(e.existing.at)}.</p>
          <button class="btn" type="button" id="different">Yes, a different game</button>
          <button class="btn" type="button" id="samegame">No, it is the same game</button></div>`;
        document.getElementById("different").addEventListener("click", () => submitGame(true));
        document.getElementById("samegame").addEventListener("click", () => { draft = null; location.hash = "#/games"; });
        return;
      }
      if (e.status !== 0) return fail(e.message);
      if (!store.set("queue", store.get("queue", []).concat([body]))) {
        return fail("The server cannot be reached and this phone has no room to save the game. Try again shortly.");
      }
      lastResult = { queued: true, p1, p2 };
    }
    draft = null;
    location.hash = "#/done";
    refresh().then(() => { if (location.hash === "#/done") chrome("log"); });
    catchUp();
  }

  const EVENT_TEXT = {
    placed: (e) => `placed in ${e.label}`, promoted: (e) => `▲ promoted to ${e.label}`,
    demoted: (e) => `▼ dropped to ${e.label}`, rank_up: (e) => `▲ up to ${e.label}`, rank_down: (e) => `▼ down to ${e.label}`,
  };
  const eventClass = (e) => (e.kind === "demoted" || e.kind === "rank_down" ? "down" : "up");

  function renderDone() {
    chrome("log");
    const r = lastResult;
    if (!r) return renderLogStart();
    const again = `<a class="btn go" href="#/log">Log another</a><a class="btn" href="#/">See the board</a>`;
    if (r.queued) {
      app.innerHTML = `<h1>Saved on this phone</h1>
        <p>The server cannot be reached, so ${esc(r.p1)} vs ${esc(r.p2)} is waiting here. It is sent the next time this page opens with the server back.</p>${again}`;
      return;
    }
    if (r.duplicate) {
      app.innerHTML = `<h1>Already logged</h1><p>That exact game between ${esc(r.p1)} and ${esc(r.p2)} is already on the board, so it was not added twice.</p>${again}`;
      return;
    }
    const move = (m) => {
      if (m.from === null) return `<span>${esc(m.tag)}</span><span class="up">▲ joins the Now board at #${m.to}</span>`;
      if (m.to === null) return `<span>${esc(m.tag)}</span><span class="down">▼ off the Now board</span>`;
      const up = m.to < m.from;
      return `<span>${esc(m.tag)}</span><span class="${up ? "up" : "down"}">${up ? "▲" : "▼"} #${m.from} to #${m.to}</span>`;
    };
    const ratingLine = (tag, before, sign) => (before === null || r.delta === null ? ""
      : `<li><span>${esc(tag)}</span><span class="num">${before} to ${before + sign * r.delta}</span></li>`);
    app.innerHTML = `<div class="result">
        ${r.phase === "launch" ? `<div class="delta small-delta">Placement</div>` : `<div class="delta num">+${r.delta}</div>`}
        <p><b>${esc(r.winner)}</b> beat ${esc(r.loser)} with ${stocksText(r.stocks)}.</p>
        <p class="muted">${esc(r.reason)}</p>
      </div>
      <ul class="moves">
        ${r.events.map((e) => `<li><span>${esc(e.tag)}</span><span class="${eventClass(e)}">${esc(EVENT_TEXT[e.kind](e))}</span></li>`).join("")}
        ${ratingLine(r.winner, r.w_before, 1)}${ratingLine(r.loser, r.l_before, -1)}
        ${r.moves.map((m) => `<li>${move(m)}</li>`).join("")}
      </ul>
      <p class="muted small">${esc(r.loser)} has ${state.config.dispute_hours} hours to dispute this. The boards catch up shortly.</p>${again}`;
  }

  // ---------- games ----------

  function gameRow(g) {
    const flag = state.proposals[g.id] ? " · change proposed" : "";
    return `<li><a href="#/game/${g.id}">
      <div class="line1"><span>${esc(g.winner)} beat ${esc(g.loser)}</span>${g.delta === null ? `<span class="muted">placement</span>` : `<span class="num up">+${g.delta}</span>`}</div>
      <div class="line2">${when(g.at)} · ${stocksText(g.stocks)}${g.duration_s ? " · " + mmss(g.duration_s) : ""}${flag}</div>
    </a></li>`;
  }

  function renderGames() {
    chrome("games");
    const list = state.games.slice(-60).reverse();
    app.innerHTML = `<h1>Games</h1>
      ${state.frozen.length ? `<h2>Disputed, not counting until settled</h2><ul class="rows">${state.frozen.map((g) => `<li><a href="#/game/${g.id}">
        <div class="line1"><span>${esc(g.winner)} beat ${esc(g.loser)}</span><span class="down">disputed</span></div>
        <div class="line2">${when(g.at)} · ${stocksText(g.stocks)} · disputed by ${esc(g.disputed_by)}</div></a></li>`).join("")}</ul><h2>Counted</h2>` : ""}
      ${list.length ? `<ul class="rows">${list.map(gameRow).join("")}</ul>` : `<p class="muted">No games yet. Log the first one.</p>`}`;
  }

  function renderGame(id) {
    chrome("games");
    const frozen = state.frozen.find((x) => x.id === +id);
    const g = frozen || state.games.find((x) => x.id === +id);
    if (!g) { app.innerHTML = `<h1>Game not found</h1><p class="muted">It may have been removed, or the board has not caught up yet.</p>`; return; }
    const proposal = frozen ? frozen.proposal : state.proposals[g.id];
    const iPlayed = me() && (same(me(), g.p1) || same(me(), g.p2));
    const hoursLeft = frozen ? 0 : state.config.dispute_hours - (Date.now() - new Date(g.posted_at)) / 36e5;
    const canDispute = !frozen && same(me(), g.loser) && hoursLeft > 0;
    const describe = (p) => (p.kind === "void" ? "remove this game" : p.kind === "keep" ? "keep the result as logged"
      : `change it to: <b>${esc(p.new_winner)}</b> won with ${stocksText(p.new_stocks)}`);

    let actions = "";
    if (proposal) {
      actions = `<h2>Proposed</h2><p>${esc(proposal.by)} proposed to ${describe(proposal)}. The other player has to agree.</p>
        ${iPlayed && !same(me(), proposal.by) ? `<div class="row2"><button class="btn go" type="button" data-act="approve">Agree</button>
          <button class="btn" type="button" data-act="reject">Refuse</button></div>` : ""}`;
    } else if (iPlayed) {
      actions = `<h2>${frozen ? "Settle it" : "Something wrong?"}</h2>
        <p class="muted small">Whatever you propose applies only when the other player agrees.</p>
        ${canDispute ? `<button class="btn" type="button" data-act="dispute">Dispute this game (${Math.ceil(hoursLeft)}h left)</button>
          <p class="muted small">Disputing takes the game off the boards until you both agree.</p>` : ""}
        <label>Winner</label><div class="pick">${[g.p1, g.p2].map((t) => `<button type="button" data-w="${esc(t)}" aria-pressed="${t === g.winner}">${esc(t)}</button>`).join("")}</div>
        <label>Winner's stocks left</label><div class="pick">${[1, 2, 3].map((n) => `<button type="button" data-s="${n}" aria-pressed="${n === g.stocks}">${n}</button>`).join("")}</div>
        <button class="btn" type="button" data-propose="change">Propose this correction</button>
        <button class="btn" type="button" data-propose="void">Propose removing the game</button>
        ${frozen ? `<button class="btn" type="button" data-propose="keep">Propose keeping it as logged</button>` : ""}`;
    } else {
      actions = `<p class="muted small">${me() ? "Only the two players in a game can dispute or change it." : "Tell the page who you are (top right) to dispute or change a game you played."}</p>`;
    }

    app.innerHTML = `<h1>${esc(g.winner)} beat ${esc(g.loser)}</h1>
      <p class="muted">${when(g.at)} · ${stocksText(g.stocks)}${g.duration_s ? " · out at " + mmss(g.duration_s) : ""}${g.logged_by ? " · logged by " + esc(g.logged_by) : ""}</p>
      ${frozen ? `<p class="down">Disputed by ${esc(g.disputed_by)} on ${when(g.disputed_at)}. It does not count until both players agree.</p>`
        : `<p>${esc(g.reason)}${g.delta === null ? "" : ` <b class="num">${esc(g.winner)} +${g.delta}, ${esc(g.loser)} −${g.delta}.</b>`}</p>`}
      ${g.char1 && g.char2 ? `<p class="muted small">${esc(g.p1)} played ${esc(g.char1)}, ${esc(g.p2)} played ${esc(g.char2)}.</p>` : ""}
      ${actions}<p class="error" role="alert" id="err"></p>`;

    let w = g.winner, s = g.stocks;
    const press = (sel, val) => app.querySelectorAll(sel).forEach((b) => b.setAttribute("aria-pressed", String(val(b))));
    app.querySelectorAll("[data-w]").forEach((b) => b.addEventListener("click", () => { w = b.dataset.w; press("[data-w]", (x) => x.dataset.w === w); }));
    app.querySelectorAll("[data-s]").forEach((b) => b.addEventListener("click", () => { s = +b.dataset.s; press("[data-s]", (x) => +x.dataset.s === s); }));
    const send = async (body) => {
      if (needCode()) return;
      try {
        await api("/resolve", Object.assign({ game_id: g.id, by: me() }, body));
        await refresh();
        catchUp();
        notice = "Recorded. If this page still shows the old state, the board has not caught up yet.";
        renderGame(id);
      } catch (e) {
        if (e.status === 401) return needCode("That is not the code.");
        document.getElementById("err").textContent = e.message;
      }
    };
    app.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => send({ action: b.dataset.act })));
    app.querySelectorAll("[data-propose]").forEach((b) => b.addEventListener("click", () =>
      send({ action: "propose", kind: b.dataset.propose, winner: w, stocks: s })));
  }

  // ---------- players ----------

  function renderPlayers() {
    chrome("players");
    app.innerHTML = `<h1>Players</h1>${state.players.length ? `<ul class="rows">${state.players.map((p) =>
      `<li><a href="#/p/${enc(p.tag)}"><div class="line1"><span>${esc(p.tag)}</span><span class="num">${p.placed ? p.rating : "in placement"}</span></div>
       <div class="line2">${p.placed ? esc(p.label) + " · " : ""}<span class="num">${p.wins}-${p.losses}</span>${p.last ? " · last played " + when(p.last) : " · no games yet"}</div></a></li>`).join("")}</ul>`
      : `<p class="muted">Nobody yet. A player appears the first time their tag is in a logged game.</p>`}`;
  }

  function historyOf(tag) {
    // Only games where this player's rating was already public.
    const pts = [];
    state.games.forEach((g) => {
      if (g.delta === null) return;
      if (g.winner === tag && g.w_before !== null) {
        if (!pts.length) pts.push({ r: g.w_before, label: "Placed" });
        pts.push({ r: g.w_before + g.delta, label: `Beat ${g.loser}, +${g.delta}`, at: g.at });
      } else if (g.loser === tag && g.l_before !== null) {
        if (!pts.length) pts.push({ r: g.l_before, label: "Placed" });
        pts.push({ r: g.l_before - g.delta, label: `Lost to ${g.winner}, −${g.delta}`, at: g.at });
      }
    });
    return pts;
  }

  function chartHtml(pts) {
    if (pts.length < 3) return `<p class="muted small">The rating chart appears after two games as a placed player.</p>`;
    const W = 320, H = 150, L = 36, R = 10, T = 30, B = 10;
    const rs = pts.map((p) => p.r);
    const lo = Math.floor((Math.min(...rs) - 10) / 10) * 10, hi = Math.ceil((Math.max(...rs) + 10) / 10) * 10;
    const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
    const y = (r) => T + ((hi - r) * (H - T - B)) / (hi - lo);
    const floors = state.config.league_floors.slice(1).filter((f) => f > lo && f < hi);
    const ticks = [...new Set([lo, ...floors, hi])];
    return `<div class="chart" data-chart>
      <div class="tip"><span data-tip-l></span><b class="num" data-tip-r></b></div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Rating after each game, from ${pts[0].r} to ${pts[pts.length - 1].r}">
        ${ticks.map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join("")}
        <path class="path" d="${pts.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p.r).toFixed(1)).join(" ")}"/>
        <line class="cross" data-cross y1="${T}" y2="${H - B}" x1="0" x2="0" visibility="hidden"/>
        <circle class="dot" data-dot r="5" cx="${x(pts.length - 1)}" cy="${y(pts[pts.length - 1].r)}"/>
      </svg>
      ${floors.length ? `<p class="muted small">Lines at ${floors.join(", ")} are league boundaries.</p>` : ""}</div>`;
  }

  function wireChart(pts) {
    const box = app.querySelector("[data-chart]");
    if (!box) return;
    const svg = box.querySelector("svg"), dot = box.querySelector("[data-dot]"), cross = box.querySelector("[data-cross]");
    const W = 320, L = 36, R = 10;
    const coords = svg.querySelector(".path").getAttribute("d").split(/[ML]/).filter(Boolean).map((s) => s.trim().split(" "));
    const show = (i, hover) => {
      const p = pts[i];
      box.querySelector("[data-tip-l]").textContent = (p.at ? when(p.at) + " · " : "") + p.label;
      box.querySelector("[data-tip-r]").textContent = p.r;
      dot.setAttribute("cx", coords[i][0]); dot.setAttribute("cy", coords[i][1]);
      cross.setAttribute("x1", coords[i][0]); cross.setAttribute("x2", coords[i][0]);
      cross.setAttribute("visibility", hover ? "visible" : "hidden");
    };
    const at = (ev) => {
      const b = svg.getBoundingClientRect();
      const vx = ((ev.clientX - b.left) / b.width) * W;
      show(Math.max(0, Math.min(pts.length - 1, Math.round(((vx - L) / (W - L - R)) * (pts.length - 1)))), true);
    };
    svg.addEventListener("pointermove", at);
    svg.addEventListener("pointerdown", at);
    svg.addEventListener("pointerleave", () => show(pts.length - 1, false));
    show(pts.length - 1, false);
  }

  function versus(a, b) {
    const games = state.games.filter((g) => (g.winner === a && g.loser === b) || (g.winner === b && g.loser === a));
    return { games, aWins: games.filter((g) => g.winner === a).length, bWins: games.filter((g) => g.winner === b).length };
  }

  function renderPlayer(raw) {
    chrome("players");
    const p = findPlayer(raw);
    if (!p) { app.innerHTML = `<h1>${esc(raw)}</h1><p class="muted">No games logged under this tag yet.</p>`; return; }
    const now = state.boards.current.ranked.find((r) => r.tag === p.tag);
    const card = (k, v, d) => `<div class="card"><div class="k">${k}</div><div class="v num">${v}</div><div class="d">${d}</div></div>`;
    const played = state.games.filter((g) => g.winner === p.tag || g.loser === p.tag);
    const opps = [...new Set(played.map((g) => (g.winner === p.tag ? g.loser : g.winner)))];
    const pts = p.placed ? historyOf(p.tag) : [];
    const launching = state.launch && state.launch.active;
    app.innerHTML = `<h1>${esc(p.tag)}</h1>
      <p class="muted">${same(p.tag, me()) ? "This is you. " : ""}${p.placed ? (now ? `#${now.rank} right now.` : "Placed, but no game recently enough for the Now board.")
        : launching ? "In launch placement. Rating and league appear when everyone has played everyone twice."
        : `In placement: ${placementText(p)}.`}</p>
      <div class="cards">
        ${p.placed ? card("League", esc(p.label), "rating " + p.rating) : card("League", "Not placed", "rating hidden")}
        ${card("Record", `${p.wins}-${p.losses}`, p.games ? Math.round((100 * p.wins) / p.games) + "% won" : "no games")}
        ${card("Stocks kept", p.stocks_kept, p.wins ? (p.stocks_kept / p.wins).toFixed(1) + " per win" : "in wins")}
        ${card("Opponents", opps.length, "different players faced")}
      </div>
      ${me() && !same(p.tag, me()) ? `<a class="btn go" href="#/vs/${enc(me())}/${enc(p.tag)}">You vs ${esc(p.tag)}</a>` : ""}
      ${p.placed ? `<h2>Rating after each game</h2>${chartHtml(pts)}` : ""}
      ${opps.length ? `<h2>Head to head</h2><ul class="rows">${opps.map((o) => { const v = versus(p.tag, o); return `<li><a href="#/vs/${enc(p.tag)}/${enc(o)}">
        <div class="line1"><span>vs ${esc(o)}</span><span class="num">${v.aWins}-${v.bWins}</span></div></a></li>`; }).join("")}</ul>` : ""}
      ${played.length ? `<h2>Recent games</h2><ul class="rows">${played.slice(-8).reverse().map(gameRow).join("")}</ul>` : ""}`;
    wireChart(pts);
  }

  function renderVs(rawA, rawB) {
    chrome("players");
    const pa = findPlayer(rawA), pb = findPlayer(rawB);
    const a = pa ? pa.tag : rawA, b = pb ? pb.tag : rawB;
    const v = versus(a, b);
    const side = (tag, p, wins) => `<div class="card"><div class="k">${esc(tag)}</div><div class="v num">${plural(wins, "win")}</div>
      <div class="d">${p && p.placed ? esc(p.label) + " · " + p.rating : "in placement"}</div></div>`;
    app.innerHTML = `<h1>${esc(a)} vs ${esc(b)}</h1>
      <div class="cards">${side(a, pa, v.aWins)}${side(b, pb, v.bWins)}</div>
      <h2>What is at stake</h2>${stakesHtml(a, b)}
      ${v.games.length ? `<h2>Their games</h2><ul class="rows">${v.games.slice().reverse().map(gameRow).join("")}</ul>` : `<p class="muted">They have not played each other yet.</p>`}`;
  }

  function renderMe() {
    chrome("");
    app.innerHTML = `<h1>Who are you?</h1>
      <p class="muted">This phone remembers your tag so the page can show your stats and let you dispute your own games. It is not a password.</p>
      <div>${state.players.map((p) => `<button class="btn ${same(p.tag, me()) ? "go" : ""}" type="button" data-me="${esc(p.tag)}">${esc(p.tag)}</button>`).join("")}</div>
      <form id="newme"><label for="tag">Not listed? Enter your in-game tag exactly</label>
        <input id="tag" type="text" maxlength="20" autocomplete="off" />
        <button class="btn" type="submit">Use this tag</button></form>
      ${store.get("code", "") ? `<button class="link" type="button" id="lock">Forget the house code on this phone</button>` : ""}`;
    const pick = (t) => { store.set("me", t); location.hash = `#/p/${enc(t)}`; };
    app.querySelectorAll("[data-me]").forEach((b) => b.addEventListener("click", () => pick(b.dataset.me)));
    document.getElementById("newme").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const t = document.getElementById("tag").value.trim().replace(/\s+/g, " ");
      if (t) pick((findPlayer(t) || { tag: t }).tag);
    });
    const lock = document.getElementById("lock");
    if (lock) lock.addEventListener("click", () => { store.del("code"); renderMe(); });
  }

  // ---------- router ----------

  function route() {
    if (!STATE_URL) {
      app.innerHTML = TEMPLATE
        ? `<h1>Open your invite link</h1><p class="muted">This board opens from the link you were sent by someone at the house. Open that link once on this phone and it will be remembered.</p>`
        : `<h1>Not connected yet</h1><p class="muted">The address of the board data has not been set for this page.</p>`;
      return;
    }
    if (!state) {
      stopCamera();
      tabs.hidden = true;
      app.innerHTML = `<h1>Board unavailable</h1><p class="muted">The board could not be loaded and this phone has no saved copy. Try again in a bit.</p>
        <button class="btn" type="button" id="retry">Try again</button>`;
      document.getElementById("retry").addEventListener("click", start);
      return;
    }
    const parts = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
    window.scrollTo(0, 0);
    switch (parts[0]) {
      case "log": return renderLog();
      case "done": return renderDone();
      case "games": return renderGames();
      case "game": return renderGame(parts[1]);
      case "players": return renderPlayers();
      case "p": return renderPlayer(parts[1] || "");
      case "vs": return renderVs(parts[1] || "", parts[2] || "");
      case "me": return renderMe();
      default: return renderBoard();
    }
  }

  async function start() {
    if (STATE_URL) await refresh();
    route();
  }

  window.addEventListener("hashchange", () => { notice = ""; route(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return stopCamera();
    // Coming back to the tab: pick up games other people logged, unless a form is open.
    if (!draft && !/^#\/(log|game|me)/.test(location.hash)) start();
  });
  if (state && STATE_URL) route();   // show the saved board at once, then update it
  start();
})();
