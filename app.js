(function () {
  const C = window.INVITE_CONFIG;
  const $ = (s, r = document) => r.querySelector(s);
  const PARTY = new Date(C.PARTY_AT).getTime();
  const DEADLINE = new Date(C.DEADLINE_AT).getTime();
  const LS = "xmas2026";
  const DEMO = !C.API_URL;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- countdowns ---------- */
  function tick() {
    const now = Date.now();
    fill($("#partyCountdown"), PARTY - now);
    fill($("#deadlineCountdown"), DEADLINE - now);
    const closed = now > DEADLINE;
    $("#closedMsg").hidden = !closed;
    $("#rsvpForm").hidden = closed || !!me();
  }
  function fill(el, ms) {
    ms = Math.max(0, ms);
    const v = { d: Math.floor(ms / 864e5), h: Math.floor(ms / 36e5) % 24, m: Math.floor(ms / 6e4) % 60, s: Math.floor(ms / 1e3) % 60 };
    for (const k in v) el.querySelector(`[data-u=${k}]`).textContent = String(v[k]).padStart(k === "d" ? 1 : 2, "0");
  }

  /* ---------- local identity ---------- */
  function me() { try { return JSON.parse(localStorage.getItem(LS + ":me")); } catch (e) { return null; } }
  function setMe(m) { localStorage.setItem(LS + ":me", JSON.stringify(m)); }
  function linkFor(token) { return location.origin + location.pathname + "?me=" + token + "#reveal"; }

  /* ---------- API (Google Apps Script, or local preview store) ---------- */
  async function api(action, payload) {
    if (DEMO) return demo(action, payload);
    const res = await fetch(C.API_URL, {
      method: "POST", redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" }, // avoids CORS preflight
      body: JSON.stringify({ action, ...payload })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "Something went wrong");
    return data;
  }

  function demo(action, p) {
    const db = JSON.parse(localStorage.getItem(LS + ":db") || '{"people":[],"draw":null}');
    const save = () => localStorage.setItem(LS + ":db", JSON.stringify(db));
    const find = t => db.people.find(x => x.token === t);
    if (action === "rsvp") {
      let x = db.people.find(q => q.email === p.email.toLowerCase());
      if (!x) { x = { token: crypto.randomUUID().replace(/-/g, ""), items: [] }; db.people.push(x); }
      Object.assign(x, { name: p.name, email: p.email.toLowerCase(), mobile: p.mobile, status: p.status });
      save(); return Promise.resolve({ ok: true, token: x.token });
    }
    if (action === "wishlist") { const x = find(p.token); if (!x) throw new Error("Unknown RSVP"); x.items = p.items; save(); return Promise.resolve({ ok: true }); }
    if (action === "reveal" || action === "lookup") {
      const x = action === "reveal" ? find(p.token) : db.people.find(q => q.email === p.email.toLowerCase() && q.name.toLowerCase() === p.name.trim().toLowerCase());
      if (!x) throw new Error("We couldn't find that RSVP.");
      if (Date.now() <= DEADLINE && !p.force) return Promise.resolve({ ok: true, state: "waiting", token: x.token, name: x.name, count: db.people.length });
      const ids = db.people.map(q => q.token);
      const idx = ids.indexOf(x.token), n = ids.length;
      if (n < 2) return Promise.resolve({ ok: true, state: "waiting", token: x.token, name: x.name, count: n });
      const t = db.people[(idx + 1) % n];
      return Promise.resolve({ ok: true, state: "assigned", token: x.token, name: x.name, match: { name: t.name, items: t.items } });
    }
    if (action === "attendees") {
      if (!find(p.token)) throw new Error("Unknown RSVP");
      const by = st => db.people.filter(x => x.status === st).map(x => x.name);
      return Promise.resolve({ ok: true, yes: by("yes"), maybe: by("maybe") });
    }
    return Promise.reject(new Error("Unknown action"));
  }

  /* ---------- RSVP flow ---------- */
  const form = $("#rsvpForm");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const err = $("#formError"); err.textContent = "";
    const f = new FormData(form);
    const d = { status: f.get("status"), name: (f.get("name") || "").trim(), email: (f.get("email") || "").trim(), mobile: (f.get("mobile") || "").trim() };
    if (!d.status) return err.textContent = "Please choose yes, maybe or can't make it.";
    if (d.name.length < 2) return err.textContent = "Please enter your name.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return err.textContent = "Please enter a valid email address.";
    if (d.mobile && !/^[+\d][\d\s().-]{5,}$/.test(d.mobile)) return err.textContent = "That mobile number doesn't look right (or leave it blank).";
    if (Date.now() > DEADLINE) return err.textContent = "RSVPs have closed.";
    const btn = $("#rsvpBtn"); btn.disabled = true; btn.textContent = "Sending…";
    try {
      const r = await api("rsvp", d);
      setMe({ token: r.token, name: d.name, status: d.status });
      openWish(d.name);
    } catch (ex) { err.textContent = ex.message; }
    btn.disabled = false; btn.textContent = "Send RSVP";
  });

  /* ---------- wish list modal ---------- */
  function openWish(name) { $("#wmName").textContent = name; $("#wishError").textContent = ""; $("#wishModal").hidden = false; document.body.style.overflow = "hidden"; }
  function closeModals() { document.querySelectorAll(".modal").forEach(m => m.hidden = true); document.body.style.overflow = ""; }

  $("#wishForm").addEventListener("submit", async e => {
    e.preventDefault();
    const err = $("#wishError"); err.textContent = "";
    const f = new FormData(e.target), items = [];
    for (let i = 0; i < 3; i++) {
      const what = (f.get("what" + i) || "").trim(), price = f.get("price" + i), url = (f.get("url" + i) || "").trim();
      if (!what && !price && !url) continue;
      if (!what) return err.textContent = `Item ${i + 1}: please say what it is.`;
      const pr = parseFloat(price);
      if (!(pr > 0) || pr > C.MAX_PRICE) return err.textContent = `Item ${i + 1}: price must be more than $0 and no more than $${C.MAX_PRICE}.`;
      if (!/^https?:\/\/\S+\.\S+/i.test(url)) return err.textContent = `Item ${i + 1}: please add a link starting with https://`;
      items.push({ what, price: pr, url });
    }
    if (items.length < 2) return err.textContent = "Please add at least 2 gift ideas.";
    const btn = $("#wishBtn"); btn.disabled = true;
    try {
      await api("wishlist", { token: me().token, items });
      closeModals();
      const m = me(); m.wishes = items.length; setMe(m);
      const link = linkFor(m.token);
      $("#privateLink").value = link;
      $("#doneText").textContent = m.status === "no"
        ? "Thanks for letting us know — you're still in the Secret Santa pool, so your match will get a gift to you."
        : "Your RSVP and wish list are saved, and you're in the Secret Santa pool. Names are drawn automatically after 20 December.";
      $("#doneModal").hidden = false;
      form.reset(); tick(); showAlready(); loadReveal();
    } catch (ex) { err.textContent = ex.message; }
    btn.disabled = false;
  });
  $("#copyLink").onclick = async () => { try { await navigator.clipboard.writeText($("#privateLink").value); $("#copyLink").textContent = "Copied ✓"; } catch (e) { $("#privateLink").select(); } };
  $("#doneClose").onclick = closeModals;
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#doneModal").hidden) closeModals(); });

  function showAlready() { $("#alreadyBox").hidden = !me(); $("#guests").hidden = !me(); if (me()) loadGuests(); }

  async function loadGuests() {
    const box = $("#guestList"), m = me();
    try {
      const r = await api("attendees", { token: m.token });
      const group = (title, names) => names.length
        ? `<div class="gl-group"><h5>${title} (${names.length})</h5><ul class="chips">${names.map(n => `<li${n === m.name ? ' class="me"' : ""}>${esc(n)}</li>`).join("")}</ul></div>` : "";
      box.innerHTML = (group("Coming", r.yes) + group("Maybe", r.maybe)) || '<p class="muted">You are the first to RSVP!</p>';
    } catch (ex) { box.innerHTML = ""; }
  }
  $("#editWishes").onclick = () => openWish(me().name);
  $("#openReveal").onclick = () => $("#reveal").scrollIntoView();

  /* ---------- reveal ---------- */
  async function loadReveal(res) {
    const box = $("#revealBox");
    try {
      const r = res || (me() ? await api("reveal", { token: me().token }) : null);
      if (!r) { box.innerHTML = ""; return; }
      if (r.token && !me()) setMe({ token: r.token, name: r.name });
      if (r.state === "assigned") {
        const list = (r.match.items || []).map(i => `<li>${esc(i.what)} — $${Number(i.price).toFixed(2)} · <a href="${esc(i.url)}" target="_blank" rel="noopener nofollow">link</a></li>`).join("") || "<li>No wish list yet — get creative!</li>";
        box.innerHTML = `<h3 class="script small">You're buying for ${esc(r.match.name)} 🎁</h3><p>Keep it secret! Their ideas ($${C.MAX_PRICE} or less):</p><ol>${list}</ol>`;
      } else {
        box.innerHTML = `<p>Hi ${esc(r.name || "")}! You're in the pool 🎅 — the draw happens automatically after entries close on <b>20 December</b>. Check back then.</p>`;
      }
    } catch (ex) { box.innerHTML = `<p class="error">${esc(ex.message)}</p>`; }
  }
  $("#lookupForm").addEventListener("submit", async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try { const r = await api("lookup", { name: f.get("name"), email: f.get("email") }); setMe({ token: r.token, name: r.name }); showAlready(); tick(); loadReveal(r); }
    catch (ex) { $("#revealBox").innerHTML = `<p class="error">${esc(ex.message)}</p>`; }
  });

  /* ---------- init ---------- */
  const qp = new URLSearchParams(location.search).get("me");
  if (qp && /^[a-f0-9]{16,64}$/i.test(qp)) {
    api("reveal", { token: qp }).then(r => { setMe({ token: r.token || qp, name: r.name }); showAlready(); tick(); loadReveal(r); }).catch(() => {});
  }
  $("#demoBanner").hidden = !DEMO;
  tick(); setInterval(tick, 1000); showAlready(); loadReveal();

  /* ---------- travel segmented control ---------- */
  const seg = $(".seg"), tabs = [...document.querySelectorAll(".seg [role=tab]")];
  const gel = document.createElement("span");
  gel.className = "gel"; gel.setAttribute("aria-hidden", "true"); seg.prepend(gel);
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let gelPos = null;
  // Gel effect: the pill stretches toward its target, squashes slightly mid-move, then settles with a bounce.
  function moveGel(t, animate) {
    const to = { l: t.offsetLeft, w: t.offsetWidth };
    if (animate && gelPos && !calm.matches && gel.animate && (gelPos.l !== to.l)) {
      const a = gelPos, l = Math.min(a.l, to.l), r = Math.max(a.l + a.w, to.l + to.w);
      gel.animate([
        { left: a.l + "px", width: a.w + "px", transform: "scale(1,1)" },
        { left: l + "px", width: (r - l) + "px", transform: "scale(1,.84)", offset: .45 },
        { left: to.l + "px", width: to.w + "px", transform: "scale(1,1)" }
      ], { duration: 640, easing: "cubic-bezier(.3,1.3,.5,1)" });
    }
    gel.style.left = to.l + "px"; gel.style.width = to.w + "px"; gelPos = to;
  }
  const activeTab = () => tabs.find(x => x.getAttribute("aria-selected") === "true");
  const settle = () => moveGel(activeTab(), false);
  settle(); addEventListener("resize", settle);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(settle);

  function pickTab(t, focus) {
    moveGel(t, true);
    tabs.forEach(x => {
      const on = x === t;
      x.setAttribute("aria-selected", on);
      x.tabIndex = on ? 0 : -1;
      document.getElementById(x.getAttribute("aria-controls")).hidden = !on;
    });
    if (focus) t.focus();
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => pickTab(t));
    t.addEventListener("keydown", e => {
      if (e.key === "ArrowRight") pickTab(tabs[(i + 1) % tabs.length], true);
      if (e.key === "ArrowLeft") pickTab(tabs[(i + tabs.length - 1) % tabs.length], true);
    });
  });

  /* ---------- gentle snowfall ---------- */
  const cv = $("#snow"), cx = cv.getContext("2d");
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    let W, H, flakes = [];
    const size = () => { W = cv.width = innerWidth; H = cv.height = innerHeight; };
    size(); addEventListener("resize", size);
    for (let i = 0; i < 70; i++) flakes.push({ x: Math.random() * 2000, y: Math.random() * 1200, r: Math.random() * 2.6 + .8, v: Math.random() * .7 + .3, o: Math.random() * .5 + .35 });
    (function frame(t) {
      cx.clearRect(0, 0, W, H);
      for (const f of flakes) {
        f.y += f.v; f.x += Math.sin((t / 1500) + f.r) * .3;
        if (f.y > H) { f.y = -5; f.x = Math.random() * W; }
        cx.beginPath(); cx.arc(f.x % W, f.y, f.r, 0, 7); cx.fillStyle = `rgba(255,255,255,${f.o})`;
        cx.shadowColor = "rgba(150,140,110,.5)"; cx.shadowBlur = 3; cx.fill();
      }
      requestAnimationFrame(frame);
    })(0);
  }
})();
