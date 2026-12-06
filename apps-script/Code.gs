/**
 * Backend for the Christmas Party invite site (GitHub Pages).
 * Stores RSVPs in the Google Sheet this script is attached to, and runs the
 * Secret Santa draw automatically once RSVPs close.
 *
 * Setup: see ../README.md ("Backend setup").
 */
var DEADLINE = new Date('2026-12-20T23:59:59+11:00').getTime();
var MAX_PRICE = 30;
var PEOPLE = 'People';
var DRAW = 'Draw';
var HEAD = ['token', 'name', 'email', 'mobile', 'status', 'items', 'created', 'updated', 'mode'];

function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { out = route_(req); } finally { lock.releaseLock(); }
  } catch (err) {
    out = { ok: false, error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, service: 'xmas-invite' })).setMimeType(ContentService.MimeType.JSON);
}

function route_(r) {
  switch (r.action) {
    case 'rsvp': return rsvp_(r);
    case 'wishlist': return wishlist_(r);
    case 'reveal': return reveal_(findByToken_(r.token));
    case 'lookup': return reveal_(findByNameEmail_(r.name, r.email));
    case 'attendees': return attendees_(r);
    default: throw new Error('Unknown action');
  }
}

/* ---------- sheet helpers ---------- */
function sheet_(name, header) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) sh.appendRow(header);
  return sh;
}
function people_() {
  var sh = sheet_(PEOPLE, HEAD);
  if (sh.getRange(1, 9).getValue() === '') sh.getRange(1, 9).setValue('mode'); // older sheets: add the new column header
  var vals = sh.getDataRange().getValues();
  var rows = [];
  for (var i = 1; i < vals.length; i++) {
    var v = vals[i];
    rows.push({ row: i + 1, token: String(v[0]), name: v[1], email: String(v[2]).toLowerCase(), mobile: v[3], status: v[4], items: v[5] ? JSON.parse(v[5]) : [], mode: v[8] === 'dealer' ? 'dealer' : 'ideas' });
  }
  return { sh: sh, rows: rows };
}
function findByToken_(t) {
  t = String(t || '');
  var p = people_();
  for (var i = 0; i < p.rows.length; i++) if (t && p.rows[i].token === t) return p.rows[i];
  throw new Error("We couldn't find that RSVP.");
}
function findByNameEmail_(name, email) {
  var p = people_();
  email = String(email || '').trim().toLowerCase();
  name = String(name || '').trim().toLowerCase();
  for (var i = 0; i < p.rows.length; i++)
    if (p.rows[i].email === email && String(p.rows[i].name).trim().toLowerCase() === name) return p.rows[i];
  throw new Error("We couldn't find that RSVP.");
}

/* ---------- actions ---------- */
function rsvp_(r) {
  var name = String(r.name || '').trim().slice(0, 80);
  var email = String(r.email || '').trim().toLowerCase().slice(0, 120);
  var mobile = String(r.mobile || '').trim().slice(0, 30);
  var status = String(r.status || '');
  if (name.length < 2) throw new Error('Please enter your name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Please enter a valid email.');
  if (['yes', 'maybe', 'no'].indexOf(status) < 0) throw new Error('Please choose yes, maybe or no.');
  var now = new Date();
  var p = people_();
  for (var i = 0; i < p.rows.length; i++) {
    if (p.rows[i].email === email) { // re-RSVP: update the existing entry
      p.sh.getRange(p.rows[i].row, 2, 1, 4).setValues([[name, email, mobile, status]]);
      p.sh.getRange(p.rows[i].row, 8).setValue(now);
      return { ok: true, token: p.rows[i].token };
    }
  }
  if (now.getTime() > DEADLINE) throw new Error('RSVPs have closed.');
  var token = Utilities.getUuid().replace(/-/g, '');
  p.sh.appendRow([token, name, email, mobile, status, '', now, now]);
  return { ok: true, token: token };
}

function wishlist_(r) {
  var me = findByToken_(r.token);
  var mode = r.mode === 'dealer' ? 'dealer' : 'ideas';
  var sh = people_().sh;
  if (mode === 'dealer') { // "Dealer's Choice": no ideas, the gift giver picks a surprise
    sh.getRange(me.row, 6).setValue('[]');
    sh.getRange(me.row, 9).setValue('dealer');
    sh.getRange(me.row, 8).setValue(new Date());
    return { ok: true };
  }
  var items = (r.items || []).slice(0, 3).map(function (i) {
    var price = Number(i.price);
    var url = String(i.url || '').trim();
    var what = String(i.what || '').trim().slice(0, 100);
    if (!what) throw new Error('Each item needs a description.');
    if (!(price > 0 && price <= MAX_PRICE)) throw new Error('Each item must cost no more than $' + MAX_PRICE + '.');
    if (!/^https?:\/\/\S+\.\S+/i.test(url)) throw new Error('Each item needs a link starting with https://');
    return { what: what, price: price, url: url.slice(0, 500) };
  });
  if (items.length < 2) throw new Error('Please add at least 2 gift ideas, or choose Dealer\'s Choice.');
  sh.getRange(me.row, 6).setValue(JSON.stringify(items));
  sh.getRange(me.row, 9).setValue('ideas');
  sh.getRange(me.row, 8).setValue(new Date());
  return { ok: true };
}

/** Names only (never email/mobile), and only for people who have RSVP'd themselves. */
function attendees_(r) {
  findByToken_(r.token);
  var yes = [], maybe = [];
  people_().rows.forEach(function (p) {
    if (p.status === 'yes') yes.push(p.name); else if (p.status === 'maybe') maybe.push(p.name);
  });
  return { ok: true, yes: yes, maybe: maybe };
}

function reveal_(me) {
  if (Date.now() <= DEADLINE) {
    return { ok: true, state: 'waiting', token: me.token, name: me.name };
  }
  ensureDraw_();
  var d = sheet_(DRAW, ['giver', 'receiver']).getDataRange().getValues();
  for (var i = 1; i < d.length; i++) {
    if (String(d[i][0]) === me.token) {
      var t = findByToken_(d[i][1]);
      // names of everyone in the draw, used for the spinning "lotto" reel on the site
      var pool = people_().rows.filter(inPool_).map(function (p) { return p.name; });
      return { ok: true, state: 'assigned', token: me.token, name: me.name, pool: pool,
               match: { name: t.name, mode: t.mode, items: t.items } };
    }
  }
  return { ok: true, state: 'waiting', token: me.token, name: me.name, note: 'You were not in the draw (no wish list submitted before entries closed).' };
}

/* ---------- the draw ---------- */
function inPool_(p) { return p.mode === 'dealer' || p.items.length >= 2; }

function ensureDraw_() {
  var sh = sheet_(DRAW, ['giver', 'receiver']);
  if (sh.getLastRow() > 1) return; // already drawn
  // Everyone who finished sign-up (RSVP + wish list or Dealer's Choice) is in the pool.
  var pool = people_().rows.filter(inPool_).map(function (p) { return p.token; });
  if (pool.length < 2) return;
  for (var i = pool.length - 1; i > 0; i--) { // Fisher–Yates shuffle
    var j = Math.floor(Math.random() * (i + 1));
    var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
  }
  // One big loop: each person gives to the next, last gives to first. Nobody draws themselves.
  var rows = pool.map(function (t, k) { return [t, pool[(k + 1) % pool.length]]; });
  sh.getRange(2, 1, rows.length, 2).setValues(rows);
}

/** Run once from the Apps Script editor to schedule the automatic draw. */
function installDrawTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'runDraw') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('runDraw').timeBased().at(new Date(DEADLINE + 60 * 1000)).create();
}
function runDraw() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { ensureDraw_(); } finally { lock.releaseLock(); }
}
