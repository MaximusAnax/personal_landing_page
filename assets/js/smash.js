/* Smash House Board. Talks to the server on the Mac mini; falls back to the last board
   this phone saw when the server cannot be reached, and queues games logged meanwhile. */
(() => {
  const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
  const API = LOCAL ? "http://localhost:8642" : (document.body.dataset.api || "").replace(/\/$/, "");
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
  let offline = false;
  let notice = "";
  let draft = null;        // the game being logged
  let lastResult = null;   // what the "done" screen shows
  let boardKind = "current";
  let boardPrev = false;

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const enc = encodeURIComponent;
  const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  const me = () => store.get("me", "");
  const when = (iso) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const signed = (n) => (n > 0 ? "+" + n : String(n));
  const mmss = (s) => (s ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") : "");
  const stocksText = (n) => (n === 1 ? "1 stock left" : n + " stocks left");

  async function api(path, opts = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method: opts.body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", "X-House-Code": opts.code ?? store.get("code", "") },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
    } catch (e) {
      throw { status: 0, message: "The server cannot be reached." };
    }
    if (opts.blob && res.ok) return res.blob();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw { status: res.status, message: data.error || "Something went wrong." };
    return data;
  }

  function setState(s) {
    state = s;
    offline = false;
    store.set("state", s);
  }

  async function refresh() {
    try {
      setState(await api("/api/state"));
      await flushQueue();
    } catch (e) {
      if (e.status === 401) { store.del("code"); return; }
      offline = true;
    }
  }

  // ---------- rating preview (same formula as the server) ----------

  function findPlayer(tag) { return state ? state.players.find((p) => same(p.tag, tag)) : null; }
  function ratingOf(tag) { const p = findPlayer(tag); return p ? p.rating : state.config.start; }
  function points(rw, rl, stocks) {
    const exp = 1 / (1 + Math.pow(10, (rl - rw) / 400));
    return Math.max(1, Math.round(state.config.k * (1 - exp) * state.config.stock_bonus[stocks]));
  }
  function stakesHtml(a, b) {
    const ra = ratingOf(a), rb = ratingOf(b);
    const line = (w, l, rw, rl) => `<div><span>If <b>${esc(w)}</b> wins</span><span class="num">+${points(rw, rl, 1)} to +${points(rw, rl, 3)}</span></div>`;
    return `<div class="stakes">${line(a, b, ra, rb)}${line(b, a, rb, ra)}
      <p class="muted small">The loser drops by the same amount. The higher number is for a 3-stock.</p></div>`;
  }

  // ---------- offline queue ----------

  async function flushQueue() {
    let queue = store.get("queue", []);
    while (queue.length) {
      try {
        const out = await api("/api/games", { body: queue[0] });
        setState(out.state);
      } catch (e) {
        if (e.status === 0) break;
        notice = `A saved game (${queue[0].p1} vs ${queue[0].p2}) was not accepted: ${e.message}`;
      }
      queue = queue.slice(1);
      store.set("queue", queue);
    }
  }

  // ---------- chrome ----------

  function chrome(tab) {
    const queued = store.get("queue", []).length;
    const parts = [];
    if (offline && state) parts.push(`The server cannot be reached. This is the board as of ${when(state.generated_at)}.`);
    if (queued) parts.push(`${queued} game${queued > 1 ? "s" : ""} saved on this phone, waiting to send.`);
    if (notice) parts.push(notice);
    banner.hidden = !parts.length;
    banner.textContent = parts.join(" ");
    tabs.hidden = false;
    tabs.querySelectorAll("a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
    whoBtn.hidden = false;
    whoBtn.textContent = me() || "Who are you?";
  }
  whoBtn.addEventListener("click", () => { location.hash = "#/me"; });

  // ---------- gate ----------

  function renderGate(msg) {
    tabs.hidden = true; whoBtn.hidden = true; banner.hidden = true;
    app.innerHTML = `<h1>House code</h1>
      <p class="muted">Ask anyone who plays at the house.</p>
      <form id="gate"><label for="code">Code</label>
      <input id="code" type="password" autocomplete="off" required />
      <p class="error" role="alert">${esc(msg || "")}</p>
      <button class="btn go" type="submit">Enter</button></form>`;
    document.getElementById("gate").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const code = document.getElementById("code").value.trim();
      try {
        await api("/api/auth", { body: {}, code });
        store.set("code", code);
        await refresh();
        route();
      } catch (e) {
        renderGate(e.status === 401 ? "That is not the code." : e.message);
      }
    });
  }

  // ---------- board ----------

  function boardRows(b, period) {
    if (!b.ranked.length) return `<p class="muted">Nobody has ${b.min_games} games here yet.</p>`;
    return `<ol class="board">${b.ranked.slice(0, 10).map((r) => `<li><a href="#/p/${enc(r.tag)}">
      <span class="rank num">${r.rank}</span>
      <span class="tag">${esc(r.tag)}<span class="rec num">${r.wins}-${r.losses}</span></span>
      <span class="score num">${r.rating}${period && r.gain ? `<span class="gain ${r.gain > 0 ? "up" : "down"}">${r.gain > 0 ? "▲" : "▼"} ${Math.abs(r.gain)} overall</span>` : ""}</span>
    </a></li>`).join("")}</ol>`;
  }

  function awardsHtml(a) {
    if (!a) return "";
    const card = (k, v, d) => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`;
    const cards = [];
    if (a.most_improved) cards.push(card("Most improved", esc(a.most_improved.tag), `+${a.most_improved.value} rating`));
    if (a.most_wins) cards.push(card("Most wins", esc(a.most_wins.tag), `${a.most_wins.value} wins`));
    if (a.most_stocks) cards.push(card("Most stocks kept", esc(a.most_stocks.tag), `${a.most_stocks.value} stocks`));
    if (a.biggest_upset) cards.push(card("Biggest upset", esc(a.biggest_upset.tag), `over ${esc(a.biggest_upset.over)}, +${a.biggest_upset.value}`));
    return cards.length ? `<h2>Awards</h2><div class="cards">${cards.join("")}</div>` : "";
  }

  function renderBoard() {
    chrome("board");
    const period = boardKind === "week" || boardKind === "month";
    const key = period && boardPrev ? "last_" + boardKind : boardKind;
    const b = state.boards[key];
    const names = { current: "Now", week: "Week", month: "Month", alltime: "All time" };
    const explain = {
      current: `Ongoing rating, for players with a game in the last ${state.config.active_days} days.`,
      week: "Everyone starts level each week. Only this week's games count.",
      month: "Everyone starts level each month. Only this month's games count.",
      alltime: "Ongoing rating from every game ever logged.",
    }[boardKind];
    app.innerHTML = `
      <div class="seg" role="group" aria-label="Board">${Object.keys(names).map((k) =>
        `<button type="button" data-kind="${k}" aria-pressed="${k === boardKind}">${names[k]}</button>`).join("")}</div>
      <div class="sub"><strong>${esc(b.label)}</strong>
        ${period ? `<button class="link" type="button" id="prev">${boardPrev ? "Show current" : "Show previous"}</button>` : ""}</div>
      <p class="muted small">${explain}</p>
      ${boardRows(b, period)}
      ${b.short.length ? `<h2>Still qualifying</h2><ul class="rows">${b.short.map((r) =>
        `<li><a href="#/p/${enc(r.tag)}"><div class="line1"><span>${esc(r.tag)}</span><span class="num">${r.rating}</span></div>
         <div class="line2">${r.needs} more game${r.needs > 1 ? "s" : ""} to appear</div></a></li>`).join("")}</ul>` : ""}
      ${awardsHtml(b.awards)}`;
    app.querySelectorAll("[data-kind]").forEach((btn) => btn.addEventListener("click", () => {
      boardKind = btn.dataset.kind; boardPrev = false; renderBoard();
    }));
    const prev = document.getElementById("prev");
    if (prev) prev.addEventListener("click", () => { boardPrev = !boardPrev; renderBoard(); });
  }

  // ---------- logging a game ----------

  function shrink(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = () => reject(new Error("That file is not a photo."));
      img.src = URL.createObjectURL(file);
    });
  }

  function newDraft(extra) {
    return Object.assign({ p1: me(), p2: "", winner: "", stocks: null, length: "", image: null, char1: null, char2: null, note: "" }, extra);
  }

  function renderLogStart(msg) {
    chrome("log");
    app.innerHTML = `<h1>Log a game</h1>
      <p class="muted">1v1, no items, three stocks. Take the photo while the results screen is still up.</p>
      <label class="btn go big" for="shot">Scan the results screen</label>
      <input id="shot" type="file" accept="image/*" capture="environment" hidden />
      <button class="btn" type="button" id="manual">Type it in</button>
      <p class="error" role="alert">${esc(msg || "")}</p>`;
    document.getElementById("manual").addEventListener("click", () => { draft = newDraft(); renderLog(); });
    document.getElementById("shot").addEventListener("change", async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      let image;
      try { image = await shrink(file); } catch (e) { return renderLogStart(e.message); }
      if (offline || !state.config.scan) {
        draft = newDraft({ image, note: "The photo is attached. Fill in the result below." });
        return renderLog();
      }
      app.innerHTML = `<h1>Reading the photo</h1><p class="muted">This can take a few seconds.</p>`;
      try {
        const s = await api("/api/scan", { body: { image } });
        const known = (t) => (findPlayer(t) || {}).tag || t || "";
        draft = newDraft({
          image, p1: known(s.p1), p2: known(s.p2), winner: known(s.winner), stocks: s.stocks,
          length: mmss(s.duration_s), char1: s.char1, char2: s.char2,
          note: "Check every field against the screen before you submit.",
        });
      } catch (e) {
        draft = newDraft({ image, note: e.message });
      }
      renderLog();
    });
  }

  function renderLog() {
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
        <label for="len">Game length, if the screen shows it (m:ss)</label>
        <input id="len" type="text" inputmode="numeric" placeholder="2:45" value="${esc(d.length)}" />
        ${both ? stakesHtml(d.p1.trim(), d.p2.trim()) : ""}
        ${d.image ? `<img class="thumb" alt="Your photo of the results screen" src="${d.image}" />` : ""}
        <p class="error" role="alert" id="err"></p>
        <button class="btn go" type="submit">Submit game</button>
        <button class="btn" type="button" id="cancel">Start over</button>
      </form>`;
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
    document.getElementById("log").addEventListener("submit", (ev) => { ev.preventDefault(); read(); submitGame(); });
  }

  async function submitGame() {
    const d = draft, err = document.getElementById("err");
    const fail = (m) => { err.textContent = m; };
    const p1 = d.p1.trim(), p2 = d.p2.trim();
    if (!p1 || !p2) return fail("Enter both player tags.");
    if (same(p1, p2)) return fail("A game needs two different players.");
    if (!same(d.winner, p1) && !same(d.winner, p2)) return fail("Pick the winner.");
    if (![1, 2, 3].includes(d.stocks)) return fail("Pick how many stocks the winner had left.");
    let duration = null;
    if (d.length.trim()) {
      const m = d.length.trim().match(/^(\d{1,2}):([0-5]\d)$/);
      if (!m) return fail("Write the length as minutes:seconds, like 2:45, or leave it empty.");
      duration = +m[1] * 60 + +m[2] || null;
    }
    const body = {
      p1, p2, winner: same(d.winner, p1) ? p1 : p2, stocks: d.stocks, duration_s: duration,
      char1: d.char1, char2: d.char2, image: d.image, logged_by: me() || null,
      played_at: new Date().toISOString(),
      client_id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
    };
    app.querySelector("button[type=submit]").disabled = true;
    try {
      const out = await api("/api/games", { body });
      setState(out.state);
      lastResult = { id: out.game_id, moves: out.moves };
    } catch (e) {
      if (e.status !== 0) { app.querySelector("button[type=submit]").disabled = false; return fail(e.message); }
      offline = true;
      const queue = store.get("queue", []).concat([body]);
      if (!store.set("queue", queue)) {
        // Phone storage is full: keep the result, drop the photo.
        body.image = null;
        if (!store.set("queue", store.get("queue", []).concat([body]))) {
          app.querySelector("button[type=submit]").disabled = false;
          return fail("The server cannot be reached and this phone has no room to save the game. Try again shortly.");
        }
      }
      lastResult = { queued: true, p1, p2 };
    }
    draft = null;
    location.hash = "#/done";
  }

  function renderDone() {
    chrome("log");
    const r = lastResult;
    if (!r) return renderLogStart();
    if (r.queued) {
      app.innerHTML = `<h1>Saved on this phone</h1>
        <p>The server cannot be reached, so ${esc(r.p1)} vs ${esc(r.p2)} is waiting here. It will be sent the next time this page opens with the server back, and the board will update then.</p>
        <a class="btn go" href="#/log">Log another</a><a class="btn" href="#/">See the board</a>`;
      return;
    }
    const g = state.games.find((x) => x.id === r.id);
    if (!g) return renderLogStart();
    const move = (m) => {
      if (m.from === null) return `<span>${esc(m.tag)}</span><span class="up">▲ joins at #${m.to}</span>`;
      if (m.to === null) return `<span>${esc(m.tag)}</span><span class="down">▼ off the board</span>`;
      const up = m.to < m.from;
      return `<span>${esc(m.tag)}</span><span class="${up ? "up" : "down"}">${up ? "▲" : "▼"} #${m.from} to #${m.to}</span>`;
    };
    app.innerHTML = `<div class="result">
        <div class="delta num">+${g.delta}</div>
        <p><b>${esc(g.winner)}</b> beat ${esc(g.loser)} with ${stocksText(g.stocks)}.</p>
        <p class="muted">${esc(g.reason)}</p>
      </div>
      <ul class="moves">
        <li><span>${esc(g.winner)}</span><span class="num">${g.w_before} to ${g.w_before + g.delta}</span></li>
        <li><span>${esc(g.loser)}</span><span class="num">${g.l_before} to ${g.l_before - g.delta}</span></li>
        ${r.moves.map((m) => `<li>${move(m)}</li>`).join("")}
      </ul>
      ${r.moves.length ? "" : `<p class="muted small">No change in the order of the Now board.</p>`}
      <a class="btn go" href="#/log">Log another</a><a class="btn" href="#/">See the board</a>`;
  }

  // ---------- games ----------

  function gameRow(g) {
    const pending = state.pending_edits.some((e) => e.game_id === g.id);
    return `<li><a href="#/game/${g.id}">
      <div class="line1"><span>${esc(g.winner)} beat ${esc(g.loser)}</span><span class="num up">+${g.delta}</span></div>
      <div class="line2">${when(g.at)} · ${stocksText(g.stocks)}${g.duration_s ? " · " + mmss(g.duration_s) : ""}${pending ? " · change requested" : ""}</div>
    </a></li>`;
  }

  function renderGames() {
    chrome("games");
    const list = state.games.slice(-60).reverse();
    app.innerHTML = `<h1>Games</h1>${list.length ? `<ul class="rows">${list.map(gameRow).join("")}</ul>`
      : `<p class="muted">No games yet. Log the first one.</p>`}`;
  }

  function renderGame(id) {
    chrome("games");
    const g = state.games.find((x) => x.id === +id);
    if (!g) { app.innerHTML = `<h1>Game not found</h1><p class="muted">It may have been removed.</p>`; return; }
    const edit = state.pending_edits.find((e) => e.game_id === g.id);
    const chars = g.char1 && g.char2 ? `<p class="muted small">${esc(g.p1)} played ${esc(g.char1)}, ${esc(g.p2)} played ${esc(g.char2)}.</p>` : "";
    const editHtml = edit
      ? `<h2>Change requested</h2><p>${esc(edit.requested_by)} asked to ${edit.void ? "remove this game" :
          `change it to: <b>${esc(edit.new_winner)}</b> won with ${stocksText(edit.new_stocks)}`}. The other player in the game has to approve.</p>
         <div class="row2"><button class="btn go" type="button" data-resolve="approve">Approve</button>
         <button class="btn" type="button" data-resolve="reject">Reject</button></div>`
      : `<h2>Something wrong?</h2><p class="muted small">A change only applies once the other player approves it.</p>
         <label>Winner</label><div class="pick">${[g.p1, g.p2].map((t) => `<button type="button" data-w="${esc(t)}" aria-pressed="${t === g.winner}">${esc(t)}</button>`).join("")}</div>
         <label>Winner's stocks left</label><div class="pick">${[1, 2, 3].map((n) => `<button type="button" data-s="${n}" aria-pressed="${n === g.stocks}">${n}</button>`).join("")}</div>
         <button class="btn" type="button" id="ask">Request this change</button>
         <button class="btn" type="button" id="void">Request removing this game</button>`;
    app.innerHTML = `<h1>${esc(g.winner)} beat ${esc(g.loser)}</h1>
      <p class="muted">${when(g.at)} · ${stocksText(g.stocks)}${g.duration_s ? " · " + mmss(g.duration_s) : ""}${g.logged_by ? " · logged by " + esc(g.logged_by) : ""}</p>
      <p>${esc(g.reason)} <b class="num">${esc(g.winner)} +${g.delta}, ${esc(g.loser)} −${g.delta}.</b></p>${chars}
      ${g.photo ? `<button class="btn" type="button" id="photo">Show the photo</button>` : `<p class="muted small">No photo was attached to this game.</p>`}
      ${editHtml}<p class="error" role="alert" id="err"></p>`;
    const err = document.getElementById("err");
    const act = async (path, body) => {
      if (!me()) { location.hash = "#/me"; return; }
      try { setState((await api(path, { body: Object.assign({ by: me() }, body) })).state); renderGame(id); }
      catch (e) { err.textContent = e.message; }
    };
    const photo = document.getElementById("photo");
    if (photo) photo.addEventListener("click", async () => {
      try {
        const url = URL.createObjectURL(await api(`/api/photo/${g.id}`, { blob: true }));
        photo.outerHTML = `<img class="thumb" alt="Photo of the results screen for this game" src="${url}" />`;
      } catch (e) { err.textContent = e.message; }
    });
    app.querySelectorAll("[data-resolve]").forEach((b) => b.addEventListener("click", () => act(`/api/edits/${edit.id}/${b.dataset.resolve}`, {})));
    let w = g.winner, s = g.stocks;
    const press = (sel, val) => app.querySelectorAll(sel).forEach((b) => b.setAttribute("aria-pressed", String(val(b))));
    app.querySelectorAll("[data-w]").forEach((b) => b.addEventListener("click", () => { w = b.dataset.w; press("[data-w]", (x) => x.dataset.w === w); }));
    app.querySelectorAll("[data-s]").forEach((b) => b.addEventListener("click", () => { s = +b.dataset.s; press("[data-s]", (x) => +x.dataset.s === s); }));
    const ask = document.getElementById("ask");
    if (ask) ask.addEventListener("click", () => act(`/api/games/${g.id}/edits`, { winner: w, stocks: s }));
    const vd = document.getElementById("void");
    if (vd) vd.addEventListener("click", () => act(`/api/games/${g.id}/edits`, { void: true }));
  }

  // ---------- players ----------

  function renderPlayers() {
    chrome("players");
    app.innerHTML = `<h1>Players</h1>${state.players.length ? `<ul class="rows">${state.players.map((p) =>
      `<li><a href="#/p/${enc(p.tag)}"><div class="line1"><span>${esc(p.tag)}</span><span class="num">${p.rating}</span></div>
       <div class="line2 num">${p.wins}-${p.losses}${p.last ? " · last played " + when(p.last) : " · no games yet"}</div></a></li>`).join("")}</ul>`
      : `<p class="muted">Nobody yet. A player appears the first time their tag is in a logged game.</p>`}`;
  }

  function historyOf(tag) {
    const pts = [{ r: state.config.start, label: "Start" }];
    state.games.forEach((g) => {
      if (g.winner === tag) pts.push({ r: g.w_before + g.delta, label: `Beat ${g.loser}, +${g.delta}`, at: g.at });
      else if (g.loser === tag) pts.push({ r: g.l_before - g.delta, label: `Lost to ${g.winner}, −${g.delta}`, at: g.at });
    });
    return pts;
  }

  function chartHtml(pts) {
    if (pts.length < 3) return `<p class="muted small">The rating chart appears after two games.</p>`;
    const W = 320, H = 150, L = 36, R = 10, T = 30, B = 10;
    const rs = pts.map((p) => p.r);
    const lo = Math.floor((Math.min(...rs) - 10) / 10) * 10, hi = Math.ceil((Math.max(...rs) + 10) / 10) * 10;
    const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
    const y = (r) => T + ((hi - r) * (H - T - B)) / (hi - lo);
    const ticks = [...new Set([lo, state.config.start, hi])].filter((t) => t >= lo && t <= hi);
    return `<div class="chart" data-chart>
      <div class="tip"><span data-tip-l></span><b class="num" data-tip-r></b></div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Rating after each game, from ${pts[0].r} to ${pts[pts.length - 1].r}">
        ${ticks.map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join("")}
        <path class="path" d="${pts.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p.r).toFixed(1)).join(" ")}"/>
        <line class="cross" data-cross y1="${T}" y2="${H - B}" x1="0" x2="0" visibility="hidden"/>
        <circle class="dot" data-dot r="5" cx="${x(pts.length - 1)}" cy="${y(pts[pts.length - 1].r)}"/>
      </svg></div>`;
  }

  function wireChart(pts) {
    const box = app.querySelector("[data-chart]");
    if (!box) return;
    const svg = box.querySelector("svg"), dot = box.querySelector("[data-dot]"), cross = box.querySelector("[data-cross]");
    const W = 320, L = 36, R = 10;
    const show = (i, hover) => {
      const p = pts[i];
      box.querySelector("[data-tip-l]").textContent = (p.at ? when(p.at) + " · " : "") + p.label;
      box.querySelector("[data-tip-r]").textContent = p.r;
      const path = svg.querySelector(".path").getAttribute("d").split(/[ML]/).filter(Boolean)[i].trim().split(" ");
      dot.setAttribute("cx", path[0]); dot.setAttribute("cy", path[1]);
      cross.setAttribute("x1", path[0]); cross.setAttribute("x2", path[0]);
      cross.setAttribute("visibility", hover ? "visible" : "hidden");
    };
    const at = (ev) => {
      const box2 = svg.getBoundingClientRect();
      const vx = ((ev.clientX - box2.left) / box2.width) * W;
      const i = Math.round(((vx - L) / (W - L - R)) * (pts.length - 1));
      show(Math.max(0, Math.min(pts.length - 1, i)), true);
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
    const opps = [...new Set(state.games.filter((g) => g.winner === p.tag || g.loser === p.tag).map((g) => (g.winner === p.tag ? g.loser : g.winner)))];
    const pts = historyOf(p.tag);
    const mine = state.games.filter((g) => g.winner === p.tag || g.loser === p.tag).slice(-8).reverse();
    app.innerHTML = `<h1>${esc(p.tag)}</h1>
      <p class="muted">${same(p.tag, me()) ? "This is you. " : ""}${now ? `#${now.rank} right now.` : "Not on the Now board."}</p>
      <div class="cards">
        ${card("Rating", p.rating, "started at " + state.config.start)}
        ${card("Record", `${p.wins}-${p.losses}`, p.games ? Math.round((100 * p.wins) / p.games) + "% won" : "no games")}
        ${card("Stocks kept", p.stocks_kept, p.wins ? (p.stocks_kept / p.wins).toFixed(1) + " per win" : "in wins")}
        ${card("Ducks", p.ducks, "challenges turned down")}
      </div>
      ${me() && !same(p.tag, me()) ? `<a class="btn go" href="#/vs/${enc(me())}/${enc(p.tag)}">You vs ${esc(p.tag)}</a>` : ""}
      <h2>Rating after each game</h2>${chartHtml(pts)}
      ${opps.length ? `<h2>Head to head</h2><ul class="rows">${opps.map((o) => { const v = versus(p.tag, o); return `<li><a href="#/vs/${enc(p.tag)}/${enc(o)}">
        <div class="line1"><span>vs ${esc(o)}</span><span class="num">${v.aWins}-${v.bWins}</span></div></a></li>`; }).join("")}</ul>` : ""}
      ${mine.length ? `<h2>Recent games</h2><ul class="rows">${mine.map(gameRow).join("")}</ul>` : ""}`;
    wireChart(pts);
  }

  function renderVs(rawA, rawB) {
    chrome("players");
    const a = (findPlayer(rawA) || { tag: rawA }).tag, b = (findPlayer(rawB) || { tag: rawB }).tag;
    const v = versus(a, b);
    const canDuck = me() && same(a, me()) && findPlayer(a) && findPlayer(b);
    app.innerHTML = `<h1>${esc(a)} vs ${esc(b)}</h1>
      <div class="cards">
        <div class="card"><div class="k">${esc(a)}</div><div class="v num">${v.aWins} wins</div><div class="d num">rated ${ratingOf(a)}</div></div>
        <div class="card"><div class="k">${esc(b)}</div><div class="v num">${v.bWins} wins</div><div class="d num">rated ${ratingOf(b)}</div></div>
      </div>
      <h2>What is at stake</h2>${stakesHtml(a, b)}
      ${canDuck ? `<button class="btn" type="button" id="duck">${esc(b)} turned down my challenge</button>
        <p class="muted small">This adds one to ${esc(b)}'s ducks count on their page.</p>` : ""}
      <p class="error" role="alert" id="err"></p>
      ${v.games.length ? `<h2>Their games</h2><ul class="rows">${v.games.slice().reverse().map(gameRow).join("")}</ul>` : `<p class="muted">They have not played each other yet.</p>`}`;
    const duck = document.getElementById("duck");
    if (duck) duck.addEventListener("click", async () => {
      if (!confirm(`Record that ${b} turned down a game against you?`)) return;
      try { setState((await api("/api/ducks", { body: { challenger: a, ducker: b } })).state); location.hash = `#/p/${enc(b)}`; }
      catch (e) { document.getElementById("err").textContent = e.message; }
    });
  }

  function renderMe() {
    chrome("");
    app.innerHTML = `<h1>Who are you?</h1>
      <p class="muted">This phone remembers your tag so the page can show your stats. It is not a password.</p>
      <div class="rows">${state.players.map((p) => `<button class="btn ${same(p.tag, me()) ? "go" : ""}" type="button" data-me="${esc(p.tag)}">${esc(p.tag)}</button>`).join("")}</div>
      <form id="newme"><label for="tag">Not listed? Enter your in-game tag exactly</label>
        <input id="tag" type="text" maxlength="20" autocomplete="off" />
        <button class="btn" type="submit">Use this tag</button></form>
      <button class="link" type="button" id="lock">Forget the house code on this phone</button>`;
    const pick = (t) => { store.set("me", t); location.hash = `#/p/${enc(t)}`; };
    app.querySelectorAll("[data-me]").forEach((b) => b.addEventListener("click", () => pick(b.dataset.me)));
    document.getElementById("newme").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const t = document.getElementById("tag").value.trim().replace(/\s+/g, " ");
      if (t) pick((findPlayer(t) || { tag: t }).tag);
    });
    document.getElementById("lock").addEventListener("click", () => { store.del("code"); renderGate(); });
  }

  // ---------- router ----------

  function route() {
    if (!API) {
      app.innerHTML = `<h1>Not connected yet</h1><p class="muted">The server address has not been set for this page.</p>`;
      return;
    }
    if (!store.get("code", "")) return renderGate();
    if (!state) {
      chrome("");
      tabs.hidden = true;
      app.innerHTML = `<h1>Server unreachable</h1><p class="muted">This phone has not loaded the board before, so there is nothing saved to show. Try again in a bit.</p>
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
    if (API && store.get("code", "")) await refresh();
    route();
  }

  window.addEventListener("hashchange", () => { notice = ""; route(); });
  document.addEventListener("visibilitychange", () => {
    // Coming back to the tab: pick up games other people logged, unless a form is open.
    if (document.visibilityState === "visible" && !draft && !/^#\/(log|game|me)/.test(location.hash)) start();
  });
  if (state) route();   // show the saved board at once, then update it
  start();
})();
