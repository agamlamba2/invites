(function () {
  const C = window.INVITE_CONFIG;
  const $ = (s, r = document) => r.querySelector(s);
  const PARTY = new Date(C.PARTY_AT).getTime();
  const DEADLINE = new Date(C.DEADLINE_AT).getTime();
  const LS = "xmas2026";
  const DEMO = !C.API_URL;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const PREVIEW = new URLSearchParams(location.search).get("preview") === "reveal";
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
    if (action === "wishlist") { const x = find(p.token); if (!x) throw new Error("Unknown RSVP"); x.items = p.items; x.mode = p.mode; save(); return Promise.resolve({ ok: true }); }
    if (action === "reveal" || action === "lookup") {
      const x = action === "reveal" ? find(p.token) : db.people.find(q => q.email === p.email.toLowerCase() && q.name.toLowerCase() === p.name.trim().toLowerCase());
      if (!x) throw new Error("We couldn't find that RSVP.");
      if (Date.now() <= DEADLINE && !p.force) return Promise.resolve({ ok: true, state: "waiting", token: x.token, name: x.name, count: db.people.length });
      const pool = db.people.filter(q => q.mode === "dealer" || (q.items || []).length >= 2);
      const idx = pool.indexOf(x), n = pool.length;
      if (n < 2 || idx < 0) return Promise.resolve({ ok: true, state: "waiting", token: x.token, name: x.name, count: n });
      const t = pool[(idx + 1) % n];
      return Promise.resolve({ ok: true, state: "assigned", token: x.token, name: x.name, pool: pool.map(q => q.name), match: { name: t.name, mode: t.mode, items: t.items } });
    }
    if (action === "attendees") {
      const by = st => db.people.filter(x => x.status === st).map(x => x.name);
      return Promise.resolve({ ok: true, yes: by("yes"), maybe: by("maybe") });
    }
    return Promise.reject(new Error("Unknown action"));
  }

  /* ---------- RSVP flow ---------- */
  const form = $("#rsvpForm");

  // Mobile: digits only, always starting 04, shown as 04XX XXX XXX
  function fmtMobile(v) {
    let d = String(v).replace(/\D/g, "");
    if (d.startsWith("614")) d = "0" + d.slice(2);   // +61 4XX… → 04XX…
    if (d.startsWith("4")) d = "0" + d;               // 4XX… → 04XX…
    d = d.slice(0, 10);
    return [d.slice(0, 4), d.slice(4, 7), d.slice(7, 10)].filter(Boolean).join(" ");
  }
  form.elements.mobile.addEventListener("input", e => { e.target.value = fmtMobile(e.target.value); });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const err = $("#formError"); err.textContent = "";
    const f = new FormData(form);
    const d = { status: f.get("status"), name: (f.get("name") || "").trim(), email: (f.get("email") || "").trim(), mobile: (f.get("mobile") || "").trim() };
    if (!d.status) return err.textContent = "Please choose yes, maybe or can't make it.";
    if (d.name.length < 2) return err.textContent = "Please enter your name.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return err.textContent = "Please enter a valid email address.";
    if (d.mobile && !/^04\d{2} \d{3} \d{3}$/.test(d.mobile)) return err.textContent = "Mobile should be 10 digits starting with 04, e.g. 0412 345 678 (or leave it blank).";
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
    const mode = f.get("mode") === "dealer" ? "dealer" : "ideas";
    for (let i = 0; i < 3 && mode === "ideas"; i++) {
      const what = (f.get("what" + i) || "").trim(), price = f.get("price" + i), url = (f.get("url" + i) || "").trim();
      if (!what && !price && !url) continue;
      if (!what) return err.textContent = `Item ${i + 1}: please say what it is.`;
      const pr = parseFloat(price);
      if (!(pr > 0) || pr > C.MAX_PRICE) return err.textContent = `Item ${i + 1}: price must be more than $0 and no more than $${C.MAX_PRICE}.`;
      if (!/^https?:\/\/\S+\.\S+/i.test(url)) return err.textContent = `Item ${i + 1}: please add a link starting with https://`;
      items.push({ what, price: pr, url });
    }
    if (mode === "ideas" && items.length < 2) return err.textContent = "Please add at least 2 gift ideas, or choose Dealer's Choice.";
    const btn = $("#wishBtn"); btn.disabled = true;
    try {
      await api("wishlist", { token: me().token, mode, items });
      closeModals();
      const m = me(); m.wishes = items.length; m.mode = mode; setMe(m);
      const link = linkFor(m.token);
      $("#privateLink").value = link;
      $("#doneText").textContent = m.status === "no"
        ? "Thanks for letting us know — you're still in the Secret Santa pool, so your match will get a gift to you."
        : "Your RSVP and wish list are saved, and you're in the Secret Santa pool. Names are drawn automatically after 10 December.";
      $("#doneModal").hidden = false;
      form.reset(); tick(); showAlready(); loadReveal();
    } catch (ex) { err.textContent = ex.message; }
    btn.disabled = false;
  });
  // Ideas vs Dealer's Choice toggle
  const NOTE_IDEAS = `Add <b>2–3 things</b> you'd love, each <b>$${C.MAX_PRICE} or less</b>, with a link to where it can be found. Your Secret Santa will see these.`;
  const NOTE_DEALER = `Your Secret Santa will pick something for you — a surprise! They'll keep it to $${C.MAX_PRICE} or less.`;
  document.querySelectorAll('#wishForm [name=mode]').forEach(r => r.addEventListener("change", () => {
    const dealer = $("#wishForm [name=mode]:checked").value === "dealer";
    $("#wishFields").hidden = dealer;
    $("#modeNote").innerHTML = dealer ? NOTE_DEALER : NOTE_IDEAS;
    $("#wishError").textContent = "";
  }));

  $("#copyLink").onclick = async () => { try { await navigator.clipboard.writeText($("#privateLink").value); $("#copyLink").textContent = "Copied ✓"; } catch (e) { $("#privateLink").select(); } };
  $("#doneClose").onclick = closeModals;
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#doneModal").hidden) closeModals(); });

  function showAlready() { $("#alreadyBox").hidden = !me(); loadGuests(); }

  // "Who's coming" is public: anyone with the link can see the names (never emails or mobiles)
  async function loadGuests() {
    const box = $("#guestList"), m = me();
    try {
      let r;
      try { r = await api("attendees", {}); }
      catch (e1) {
        // an older version of the Sheet script only answers guests who have RSVP'd: retry as them
        if (!m) throw e1;
        r = await api("attendees", { token: m.token });
      }
      const group = (title, names) => names.length
        ? `<div class="gl-group"><h5>${title} (${names.length})</h5><ul class="chips">${names.map(n => `<li${m && n === m.name ? ' class="me"' : ""}>${esc(n)}</li>`).join("")}</ul></div>` : "";
      const html = (group("Coming", r.yes) + group("Maybe", r.maybe)) || '<p class="muted">No RSVPs yet — be the first!</p>';
      if (box.dataset.sig !== html) { box.innerHTML = html; box.dataset.sig = html; } // only touch the DOM when the list changed
      $("#guestNote").textContent = "Updates automatically";
    } catch (ex) {
      // keep showing the last list if a refresh fails; otherwise say what went wrong
      if (!box.innerHTML) box.innerHTML = '<p class="muted">The guest list couldn\'t be loaded just now. It will retry automatically.</p>';
      $("#guestNote").textContent = ex && ex.message ? "(" + ex.message + ")" : "";
      box.dataset.sig = "";
    }
  }
  $("#editWishes").onclick = () => openWish(me().name);

  /* ---------- reveal ---------- */
  async function loadReveal(res) {
    if (PREVIEW) return;
    const box = $("#revealBox");
    try {
      const r = res || (me() ? await api("reveal", { token: me().token }) : null);
      if (!r) { box.innerHTML = ""; return; }
      if (r.token && !me()) setMe({ token: r.token, name: r.name });
      if (r.state === "assigned") {
        renderAssigned(box, r, !!(me() && localStorage.getItem(LS + ":revealed:" + me().token)));
      } else {
        box.innerHTML = ""; // still waiting for the draw: the notice + explanation above already say so
      }
    } catch (ex) { box.innerHTML = `<p class="error">${esc(ex.message)}</p>`; }
  }
  /* ---- lotto-style reveal: pull the lever, names spin down the reel and land on your match ---- */
  const nameDiv = (n, cls) => `<div${cls ? ` class="${cls}"` : ""}>${esc(n)}</div>`;
  const nameCls = n => (n.length > 16 ? "long" : "");

  function resultHTML(r) {
    const m = r.match, first = esc(String(m.name).split(" ")[0]);
    let body;
    if (m.mode === "dealer") {
      body = `<div class="dealer">🎲 <b>${first} chose Dealer's Choice!</b><br>Buy anything you think they'd love — up to $${C.MAX_PRICE}.</div>`;
    } else if ((m.items || []).length) {
      const list = m.items.map(i => `<li>${esc(i.what)} — <b>$${Number(i.price).toFixed(2)}</b><br><a href="${esc(i.url)}" target="_blank" rel="noopener nofollow">View item →</a></li>`).join("");
      body = `<p class="lead">Pick one of ${first}'s ideas — or buy your own surprise (up to $${C.MAX_PRICE}):</p><ol>${list}</ol>`;
    } else {
      body = `<div class="dealer">${first} hasn't listed any ideas — buy your own surprise (up to $${C.MAX_PRICE})!</div>`;
    }
    return `<div class="result">${body}<p class="fine muted">🤫 Keep it secret until the party!</p></div>`;
  }

  function renderAssigned(box, r, already, preview) {
    const win = r.match.name, h = 84;
    if (already || calm.matches) {          // already revealed before (or reduced motion): show straight away
      box.innerHTML = `<div class="slot"><div class="reel-wrap"><div class="reel landed"><div class="strip">${nameDiv(win, nameCls(win))}</div></div></div></div>${resultHTML(r)}`;
      if (!already && !preview) localStorage.setItem(LS + ":revealed:" + (me() || {}).token, "1");
      return;
    }
    // build a long strip of shuffled names that ends on the winner
    const others = (r.pool && r.pool.length ? r.pool : [win]).filter(n => n !== win);
    const names = others.length ? others : ["🎁", "🎄", "🎅"];
    const seq = [];
    for (let i = 0; i < 34; i++) seq.push(names[Math.floor(Math.random() * names.length)]);
    seq.push(win);
    box.innerHTML = `<div class="slot">
      <div class="reel-wrap">
        <div class="reel" aria-live="polite"><div class="strip">${seq.map(n => nameDiv(n, nameCls(n))).join("")}</div></div>
        <button type="button" class="lever" aria-label="Pull the lever to reveal your Secret Santa match"><i class="stick"></i><i class="ball"></i><i class="base"></i></button>
      </div>
      <p class="slot-hint">🎰 Pull the lever to find out who you're gifting!</p></div>`;
    const lever = box.querySelector(".lever"), reel = box.querySelector(".reel"), strip = box.querySelector(".strip");
    // start the reel showing the first name; the strip's final slot is the winner
    lever.addEventListener("click", () => {
      lever.disabled = true; lever.classList.add("pulled");
      box.querySelector(".slot-hint").textContent = "Good luck… 🍀";
      const dist = (seq.length - 1) * h;
      setTimeout(() => {
        const anim = strip.animate([
          { transform: "translateY(0)" },
          { transform: `translateY(${-dist - 12}px)`, offset: .94 },
          { transform: `translateY(${-dist}px)` }
        ], { duration: 5200, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" });
        setTimeout(() => lever.classList.remove("pulled"), 700);
        anim.onfinish = () => {
          strip.style.transform = `translateY(${-dist}px)`;
          reel.classList.add("landed");
          if (!preview) localStorage.setItem(LS + ":revealed:" + me().token, "1");
          box.querySelector(".slot-hint").remove();
          lever.remove();
          box.querySelector(".slot").insertAdjacentHTML("afterend", resultHTML(r));
        };
      }, 380);
    });
  }

  // ?preview=reveal lets you try the lotto effect now, before the draw exists (sample data only)
  if (PREVIEW) {
    const sample = { ok: true, state: "assigned", name: "You", pool: ["Alex Lamba", "Priya Nair", "Sam Wilson", "Jordan Lee", "Mei Chen", "Tom Baker", "Aisha Khan", "Chris Rossi"],
      match: { name: "Priya Nair", mode: "ideas", items: [{ what: "Scented candle", price: 18, url: "https://example.com/candle" }, { what: "Board game", price: 29.95, url: "https://example.com/game" }] } };
    $("#reveal").scrollIntoView();
    renderAssigned($("#revealBox"), sample, false, true);
  }

  /* ---------- share invite (with instructions) ---------- */
  $("#shareBtn").addEventListener("click", async () => {
    const url = location.origin + location.pathname;
    const text = `Hi! 🎄 We'd like to invite you to our Christmas Party on Saturday 26 December 2026, 11:30 AM at 7 Smith Street, Epping NSW.\n\nHow it works:\n1. Open the invite and RSVP (yes, maybe or can't make it) by 10 December.\n2. Add 2–3 Secret Santa gift hints ($${C.MAX_PRICE} or less) — or choose Dealer's Choice to get a surprise.\n3. After 10 December, come back and pull the lever to randomly find out who you're gifting.\n4. Bring a dish or drink to share, and wear your Christmas casuals!\n\n${url}`;
    const btn = $("#shareBtn");
    try {
      if (navigator.share) { await navigator.share({ title: "Lamba Christmas Party", text }); return; }
      await navigator.clipboard.writeText(text);
      btn.textContent = "Copied! Paste it into your message ✓";
      setTimeout(() => btn.textContent = "📨 Share this invite", 3500);
    } catch (e) { /* share dialog dismissed */ }
  });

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

  // keep "Who's coming" fresh: every 60s while the page is visible, and when you return to the tab
  setInterval(() => { if (!document.hidden) loadGuests(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadGuests(); });

  /* ---------- travel segmented control ---------- */
  const seg = $(".seg"), tabs = [...document.querySelectorAll(".seg [role=tab]")];
  const gel = document.createElement("span");
  gel.className = "gel"; gel.setAttribute("aria-hidden", "true"); seg.prepend(gel);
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
