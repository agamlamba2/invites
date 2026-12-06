/**
 * Backend for the Christmas Party invite site (GitHub Pages).
 * Stores RSVPs in the Google Sheet this script is attached to, and runs the
 * Secret Santa draw automatically once RSVPs close.
 *
 * Setup: see ../README.md ("Backend setup").
 */
var DEADLINE = new Date('2026-12-10T23:59:59+11:00').getTime();
var MAX_PRICE = 30;
var PEOPLE = 'People';
var DRAW = 'Draw';
// Columns of the People sheet. 'gifts' is the readable column (product names, hyperlinked);
// 'gift_data' is a hidden column holding the same gifts as JSON, which the website reads back.
var HEAD = ['token', 'name', 'email', 'mobile', 'status', 'gifts', 'mode', 'gift_data'];
var LABEL = { gifts: 'Gifts' };
// Header names we accept for each column (case-insensitive), so you can rename headers in the Sheet.
var ALIASES = {
  token: ['token'], name: ['name'], email: ['email'], mobile: ['mobile', 'phone'], status: ['status', 'rsvp'],
  gifts: ['gifts', 'items'], mode: ['mode'], gift_data: ['gift_data']
};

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

// Open the web-app URL in a browser to check the deployment:
//   .../exec                  -> shows the script version (so you can tell the latest code is live)
//   .../exec?action=attendees -> shows the public guest list exactly as the website sees it
function doGet(e) {
  var out;
  try {
    out = (e && e.parameter && e.parameter.action === 'attendees')
      ? attendees_({})
      : { ok: true, service: 'xmas-invite', version: 'public-guest-list' };
  } catch (err) {
    out = { ok: false, error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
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
  if (sh.getLastRow() === 0) {
    sh.appendRow(header);
    if (name === PEOPLE) sh.hideColumns(HEAD.indexOf('gift_data') + 1);
  }
  return sh;
}
/** Finds columns by their header name, so columns can be renamed, deleted or reordered in the Sheet safely. */
function cols_(sh) {
  var n = Math.max(sh.getLastColumn(), 1);
  var hdr = sh.getRange(1, 1, 1, n).getValues()[0];
  var c = {};
  hdr.forEach(function (h, i) {
    var key = String(h).trim().toLowerCase();
    if (!key) return;
    Object.keys(ALIASES).forEach(function (k) { if (!c[k] && ALIASES[k].indexOf(key) >= 0) c[k] = i + 1; });
  });
  HEAD.forEach(function (name) {
    if (!c[name]) { // a needed column is missing: add it at the end
      var col = sh.getLastColumn() + 1;
      sh.getRange(1, col).setValue(LABEL[name] || name);
      if (name === 'gift_data') sh.hideColumns(col);
      c[name] = col;
    }
  });
  return c;
}
function parseItems_(s) {
  try { var a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
/** Writes the readable Gifts cell: one line per product, each name hyperlinked to its URL. */
function showGifts_(sh, row, col, items, mode) {
  var cell = sh.getRange(row, col);
  if (!items.length) {
    cell.setValue(mode === 'dealer' ? "Dealer's Choice" : '');
    return;
  }
  var text = items.map(function (i) { return i.what; }).join('\n');
  var b = SpreadsheetApp.newRichTextValue().setText(text);
  var pos = 0;
  items.forEach(function (i) { b.setLinkUrl(pos, pos + i.what.length, i.url); pos += i.what.length + 1; });
  cell.setRichTextValue(b.build()).setWrap(true);
}
function people_() {
  var sh = sheet_(PEOPLE, HEAD.map(function (h) { return LABEL[h] || h; }));
  var c = cols_(sh);
  var vals = sh.getDataRange().getValues();
  var rows = [], legacy = [];
  for (var i = 1; i < vals.length; i++) {
    var v = vals[i];
    if (!v[c.token - 1]) continue; // skip blank rows
    var mode = v[c.mode - 1] === 'dealer' ? 'dealer' : 'ideas';
    var data = v[c.gift_data - 1], shown = v[c.gifts - 1], items = [];
    if (data) items = parseItems_(data);
    else if (typeof shown === 'string' && shown.charAt(0) === '[') { // older rows: JSON was stored in the Gifts column
      items = parseItems_(shown);
      legacy.push({ row: i + 1, items: items, mode: mode });
    }
    rows.push({
      row: i + 1,
      token: String(v[c.token - 1]),
      name: v[c.name - 1],
      email: String(v[c.email - 1]).toLowerCase(),
      mobile: v[c.mobile - 1],
      status: v[c.status - 1],
      items: items,
      mode: mode
    });
  }
  legacy.forEach(function (l) { // one-time tidy-up: move JSON to the hidden column, show names + links instead
    sh.getRange(l.row, c.gift_data).setValue(JSON.stringify(l.items));
    showGifts_(sh, l.row, c.gifts, l.items, l.mode);
  });
  return { sh: sh, c: c, rows: rows };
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
  var mobile = String(r.mobile || '').replace(/\D/g, '');
  if (mobile.indexOf('614') === 0) mobile = '0' + mobile.slice(2);
  if (mobile && !/^04\d{8}$/.test(mobile)) throw new Error('Mobile should be 10 digits starting with 04 (or leave it blank).');
  if (mobile) mobile = mobile.slice(0, 4) + ' ' + mobile.slice(4, 7) + ' ' + mobile.slice(7); // 0412 345 678 (stored as text so the leading 0 is kept)
  var status = String(r.status || '');
  if (name.length < 2) throw new Error('Please enter your name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Please enter a valid email.');
  if (['yes', 'maybe', 'no'].indexOf(status) < 0) throw new Error('Please choose yes, maybe or no.');
  var now = new Date();
  var p = people_();
  for (var i = 0; i < p.rows.length; i++) {
    if (p.rows[i].email === email) { // re-RSVP: update the existing entry
      var rw = p.rows[i].row;
      p.sh.getRange(rw, p.c.name).setValue(name);
      p.sh.getRange(rw, p.c.email).setValue(email);
      p.sh.getRange(rw, p.c.mobile).setNumberFormat('@').setValue(mobile);
      p.sh.getRange(rw, p.c.status).setValue(status);
      return { ok: true, token: p.rows[i].token };
    }
  }
  if (now.getTime() > DEADLINE) throw new Error('RSVPs have closed.');
  var token = Utilities.getUuid().replace(/-/g, '');
  var line = [];
  for (var k = 0; k < p.sh.getLastColumn(); k++) line.push('');
  line[p.c.token - 1] = token; line[p.c.name - 1] = name; line[p.c.email - 1] = email;
  line[p.c.mobile - 1] = mobile; line[p.c.status - 1] = status; line[p.c.gifts - 1] = ''; line[p.c.mode - 1] = ''; line[p.c.gift_data - 1] = '';
  p.sh.appendRow(line);
  p.sh.getRange(p.sh.getLastRow(), p.c.mobile).setNumberFormat('@').setValue(mobile); // keep it as text
  return { ok: true, token: token };
}

function wishlist_(r) {
  var me = findByToken_(r.token);
  var mode = r.mode === 'dealer' ? 'dealer' : 'ideas';
  var p = people_(), sh = p.sh;
  if (mode === 'dealer') { // "Dealer's Choice": no ideas, the gift giver picks a surprise
    sh.getRange(me.row, p.c.gift_data).setValue('[]');
    sh.getRange(me.row, p.c.mode).setValue('dealer');
    showGifts_(sh, me.row, p.c.gifts, [], 'dealer');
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
  sh.getRange(me.row, p.c.gift_data).setValue(JSON.stringify(items));
  sh.getRange(me.row, p.c.mode).setValue('ideas');
  showGifts_(sh, me.row, p.c.gifts, items, 'ideas');
  return { ok: true };
}

/** Public list of names only (never email/mobile): "yes" and "maybe" RSVPs. */
function attendees_(r) {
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
