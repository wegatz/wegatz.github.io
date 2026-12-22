/**
 * Tablet Inventory 2027 — Google Sheet backend (Apps Script web app)  v2.28.0
 *
 * Role-based access:
 *   Users tab:  Name | PIN | Role | Active | Login Token
 *   Sign in:    personal PIN, or a login QR (one Team QR for everyone, or a member's own QR) plus their full name.
 *               The Team QR never signs in an Admin: Admins use their PIN or their own QR.
 *   Roles:      Admin   – everything (add/edit tablet details, import list, all tests)
 *               Tester  – count, functionality test, remarks, QR on tablet, print
 *               Counter – count, box no., print (cannot change test results)
 *   Every request is checked here, so hiding a button in the app is not the only protection.
 *
 * First time (and after pasting a new version): run  setup()  once from the editor,
 * then Deploy > Manage deployments > Edit > Version: New version > Deploy.
 */

const TABLETS_SHEET = 'Tablets';
const USERS_SHEET = 'Users';
const LOG_SHEET = 'Log';
const SUMMARY_SHEET = 'Summary';

// sheet header -> app field (must match the app's FIELDS list)
const FIELDS = [
  ['propertyNo', 'Property No'], ['assetTag', 'Asset Tag No'], ['serialNo', 'Serial No'], ['model', 'Brand / Model'],
  ['location', 'Location / Assigned To'], ['boxNo', 'Box No'], ['inMaster', 'In Master List'], ['counted', 'Counted'],
  ['countedBy', 'Counted By'], ['countedAt', 'Counted At'], ['status', 'Status'],
  ['t_power', 'Power On'], ['t_battery', 'Battery Holds Charge'], ['t_charging', 'Charging Port'], ['t_screen', 'Screen Display'],
  ['t_touch', 'Touchscreen'], ['t_camF', 'Front Camera'], ['t_camR', 'Rear Camera'], ['t_speaker', 'Speaker'],
  ['t_mic', 'Microphone'], ['t_wifi', 'WiFi'], ['t_bt', 'Bluetooth'], ['t_gps', 'GPS'],
  ['remarks', 'Remarks'], ['testedBy', 'Tested By'], ['testedAt', 'Tested At'], ['lockQr', 'Lock Screen QR'],
  ['updatedBy', 'Last Updated By'], ['updatedAt', 'Last Updated'],
  ['printedAt', 'Printed At'], ['printedBy', 'Printed By']
];
// columns added to the Tablets tab automatically when missing (added after the first release)
const AUTO_COLUMNS = ['Printed At', 'Printed By'];
const TEST_KEYS = ['t_power', 't_battery', 't_charging', 't_screen', 't_touch', 't_camF', 't_camR', 't_speaker', 't_mic', 't_wifi', 't_bt', 't_gps'];
// a Fail in any of these = UNSERVICEABLE
const CRITICAL = ['t_power', 't_battery', 't_charging', 't_screen', 't_camF', 't_camR', 't_wifi', 't_bt', 't_gps'];
const IDENTITY = ['propertyNo', 'assetTag', 'serialNo'];
const IMPORT_FIELDS = ['propertyNo', 'assetTag', 'serialNo', 'model', 'location', 'boxNo', 'inMaster', 'updatedBy'];

const COUNTER_FIELDS = ['counted', 'countedBy', 'countedAt', 'boxNo', 'printedAt', 'printedBy'];
const TESTER_FIELDS = COUNTER_FIELDS.concat(TEST_KEYS, ['status', 'remarks', 'testedBy', 'testedAt', 'lockQr', 'model', 'location']);
const ROLES = ['Admin', 'Tester', 'Counter'];

/* ------------------------------------------------------------------ web app */

function doGet(e) {
  return handle_(function () {
    const p = (e && e.parameter) || {};
    if (p.action === 'login') return login_(p.token, p.name);
    if (['users', 'newqr', 'teamqr', 'newteamqr'].indexOf(p.action) >= 0) {
      const admin = auth_(p.pin);
      if (admin.role !== 'Admin') throw new Error('Only the Admin can manage login QR codes');
      if (p.action === 'teamqr' || p.action === 'newteamqr') return {ok: true, token: teamToken_(p.action === 'newteamqr')};
      return {ok: true, users: loginUsers_(p.action === 'newqr' ? p.name : '')};
    }
    const user = auth_(p.pin);
    const data = readTablets_();
    const since = p.since || '';
    return {ok: true, user: user, full: !since, serverTime: nowIso_(), rows: rowsSince_(data, since)};
  });
}

function doPost(e) {
  return handle_(function () {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const user = auth_(body.pin);
    const updates = Array.isArray(body.updates) ? body.updates : [];
    const since = body.since || '';
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const data = readTablets_();
      const result = applyUpdates_(data, updates, user, since);
      writeRows_(data, result.changed);
      writeLog_(result.log);
      // rows changed by others since the last sync, plus every row in this batch, so the app always shows what the Sheet holds
      const out = {};
      rowsSince_(data, since).forEach(function (r) { out[keyOf_(r)] = r; });
      result.touched.forEach(function (i) { const r = data.rows[i]; out[keyOf_(r)] = r; });
      return {ok: true, user: user, full: !since, serverTime: nowIso_(), skipped: result.skipped,
        rows: since ? Object.keys(out).map(function (k) { return out[k]; }) : data.rows};
    } finally {
      lock.releaseLock();
    }
  });
}

function handle_(fn) {
  let res;
  try { res = fn(); } catch (err) { res = {ok: false, error: String(err && err.message || err)}; }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ users */

// a credential is a member's PIN or their login-QR token
function auth_(pin) {
  pin = String(pin == null ? '' : pin).trim();
  if (!pin) throw new Error('Wrong PIN');
  const v = usersSheet_().getDataRange().getDisplayValues();
  for (let i = 1; i < v.length; i++) {
    const name = String(v[i][0]).trim(), p = String(v[i][1]).trim(), token = String(v[i][4] || '').trim();
    if (!name || (p !== pin && !(token && token === pin))) continue;
    if (!isActive_(v[i][3])) throw new Error('PIN disabled. Ask the Admin.');
    return {name: name, role: normRole_(v[i][2])};
  }
  throw new Error('Wrong PIN');
}

function usersSheet_() {
  const sh = ss_().getSheetByName(USERS_SHEET);
  if (!sh) throw new Error('No Users tab yet. Run setup() in Apps Script.');
  return sh;
}
function isActive_(a) { a = String(a || '').trim().toLowerCase(); return a !== 'no' && a !== 'false'; }
// names are compared without case, accents, dots or extra spaces (Niño = nino)
function normName_(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

function newToken_() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8); }

// one QR for the whole team; renewing it stops the old printed QR (members already signed in stay signed in)
function teamToken_(renew) {
  const props = PropertiesService.getScriptProperties();
  let t = props.getProperty('TEAM_TOKEN');
  if (!t || renew) { t = newToken_(); props.setProperty('TEAM_TOKEN', t); }
  return t;
}

// member scanned a login QR and typed their name
function login_(token, name) {
  token = String(token || '').trim();
  if (token.length < 16) throw new Error('This login QR is not valid. Ask the Admin for a new one.');
  const sh = usersSheet_(), v = sh.getDataRange().getDisplayValues();
  const team = PropertiesService.getScriptProperties().getProperty('TEAM_TOKEN');
  if (team && token === team) {
    // Team QR: the typed full name picks the member
    const want = normName_(name);
    for (let i = 1; i < v.length; i++) {
      if (!want || normName_(v[i][0]) !== want) continue;
      if (!isActive_(v[i][3])) throw new Error('This account is disabled. Ask the Admin.');
      const role = normRole_(v[i][2]);
      if (role === 'Admin') throw new Error('Admins sign in with their PIN. Tap Use PIN instead.');
      let own = String(v[i][4] || '').trim();
      if (!own) {   // the member's own sign-in key, so the Team QR can be renewed without signing everyone out
        const lock = LockService.getScriptLock(); lock.waitLock(30000);
        try { own = newToken_(); sh.getRange(i + 1, 5).setNumberFormat('@').setValue(own); } finally { lock.releaseLock(); }
      }
      return {ok: true, cred: own, user: {name: String(v[i][0]).trim(), role: role}};
    }
    throw new Error('Name not found. Check that you typed your full name correctly.');
  }
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][4] || '').trim() !== token) continue;
    if (!isActive_(v[i][3])) throw new Error('This account is disabled. Ask the Admin.');
    if (!normName_(name) || normName_(name) !== normName_(v[i][0])) throw new Error('The name does not match this QR code. Type your full name as the Admin saved it.');
    return {ok: true, cred: token, user: {name: String(v[i][0]).trim(), role: normRole_(v[i][2])}};
  }
  throw new Error('This login QR is no longer valid. Ask the Admin for a new one.');
}

// Admin: every active member with a login token (made when missing); renew = give that member a new QR
function loginUsers_(renew) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = usersSheet_();
    if (String(sh.getRange(1, 5).getDisplayValue()).trim() !== 'Login Token') sh.getRange(1, 5).setValue('Login Token').setFontWeight('bold');
    const v = sh.getDataRange().getDisplayValues(), out = [];
    for (let i = 1; i < v.length; i++) {
      const name = String(v[i][0]).trim(); if (!name) continue;
      let token = String(v[i][4] || '').trim();
      if (!token || (renew && normName_(renew) === normName_(name))) {
        token = newToken_();
        sh.getRange(i + 1, 5).setNumberFormat('@').setValue(token);
      }
      out.push({name: name, role: normRole_(v[i][2]), active: isActive_(v[i][3]), token: token});
    }
    return out;
  } finally {
    lock.releaseLock();
  }
}

function normRole_(r) {
  r = String(r || '').trim().toLowerCase();
  for (let i = 0; i < ROLES.length; i++) if (ROLES[i].toLowerCase() === r) return ROLES[i];
  return 'Counter';   // unknown role gets the least access
}

function allowedFields_(role) {
  if (role === 'Admin') return null;   // null = everything
  return role === 'Tester' ? TESTER_FIELDS : COUNTER_FIELDS;
}

/* ------------------------------------------------------------------ data */

function ss_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('Script is not attached to the Sheet');
  return SpreadsheetApp.openById(id);
}

function readTablets_() {
  const sh = ss_().getSheetByName(TABLETS_SHEET);
  if (!sh) throw new Error('No "' + TABLETS_SHEET + '" tab');
  let lastCol = sh.getLastColumn();
  const lastRow = sh.getLastRow();
  let head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  const add = AUTO_COLUMNS.filter(function (h) { return head.indexOf(h) < 0; });
  if (add.length) {   // e.g. Printed At / Printed By: sticker printing is shared by every device
    sh.getRange(1, lastCol + 1, 1, add.length).setValues([add]).setFontWeight('bold');
    head = head.concat(add); lastCol += add.length;
  }
  const col = {};
  FIELDS.forEach(function (f) { const i = head.indexOf(f[1]); if (i >= 0) col[f[0]] = i; });
  ['serialNo', 'assetTag', 'propertyNo'].forEach(function (k) { if (col[k] === undefined) throw new Error('Missing column ' + k); });
  const vals = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues() : [];
  const rows = [], index = {};
  vals.forEach(function (v, i) {
    const r = {};
    Object.keys(col).forEach(function (k) { const x = v[col[k]]; if (x !== '') r[k] = x; });
    if (r.assetTag && /^\d{6}$/.test(r.assetTag)) r.assetTag = '000000' + r.assetTag;
    rows.push(r);
    IDENTITY.forEach(function (k) { const x = up_(r[k]); if (x && index[x] === undefined) index[x] = i; });
  });
  return {sh: sh, head: head, col: col, rows: rows, index: index, width: lastCol};
}

function up_(x) { return String(x == null ? '' : x).trim().toUpperCase(); }
function keyOf_(r) { return up_(r.serialNo || r.assetTag || r.propertyNo); }
function nowIso_() { return new Date().toISOString(); }
function nowHuman_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Manila', 'yyyy-MM-dd HH:mm'); }

function rowsSince_(data, since) {
  if (!since) return data.rows;
  return data.rows.filter(function (r) { return r.updatedAt && String(r.updatedAt) > since; });
}

function findRow_(data, u) {
  const keys = [u.serialNo, u.assetTag, u.propertyNo].map(up_).filter(String);
  for (let i = 0; i < keys.length; i++) if (data.index[keys[i]] !== undefined) return data.index[keys[i]];
  return -1;
}

function computeStatus_(r) {
  const v = TEST_KEYS.map(function (k) { return r[k] || ''; });
  if (CRITICAL.some(function (k) { return r[k] === 'Fail'; })) return 'Unserviceable';
  if (v.indexOf('Fail') >= 0 && v.every(function (x) { return x; })) return 'Serviceable';
  if (v.every(function (x) { return !x; }) || v.every(function (x) { return x === 'N/A'; })) return 'Not Tested';
  if (v.every(function (x) { return x; }) && v.indexOf('Pass') >= 0) return 'Serviceable';
  return 'Incomplete';
}

// a tablet is physically counted only when its functionality check is confirmed, whatever an older app sends
function syncCounted_(r) {
  if (r.testedAt && (r.status === 'Serviceable' || r.status === 'Unserviceable')) {
    if (r.counted !== 'Yes') { r.counted = 'Yes'; r.countedAt = r.testedAt; }
    r.countedBy = r.testedBy || r.countedBy || '';   // the count belongs to whoever did the check, also when the Admin fixed it
    return;
  }
  delete r.counted; delete r.countedBy; delete r.countedAt;
}

function applyUpdates_(data, updates, user, since) {
  const allowed = allowedFields_(user.role), now = nowIso_();
  const changed = {}, touched = [], skipped = [], log = [];
  updates.forEach(function (u) {
    if (!u || typeof u !== 'object') return;
    if (u.assetTag && /^\d{6}$/.test(String(u.assetTag).trim())) u.assetTag = '000000' + String(u.assetTag).trim();
    const k = keyOf_(u); if (!k) return;
    let i = findRow_(data, u);
    const importOnly = Object.keys(u).every(function (f) { return IMPORT_FIELDS.indexOf(f) >= 0; });
    const fresh = i < 0;
    if (fresh) {
      // a tablet found but not in the list: anyone may add it; only the Admin can add master-list rows
      const r = {};
      IDENTITY.concat(['model', 'location', 'boxNo']).forEach(function (f) { if (u[f]) r[f] = String(u[f]).trim(); });
      r.inMaster = user.role === 'Admin' && u.inMaster === 'Yes' ? 'Yes' : 'No';
      data.rows.push(r); i = data.rows.length - 1;
      IDENTITY.forEach(function (f) { const x = up_(r[f]); if (x && data.index[x] === undefined) data.index[x] = i; });
    }
    const row = data.rows[i];
    touched.push(i);
    // someone else changed this tablet after this device last synced: keep theirs, the app shows it
    if (!fresh && !importOnly && since && row.updatedAt && String(row.updatedAt) > since && row.updatedBy !== user.name) { skipped.push(k); return; }
    const diffs = [];
    Object.keys(u).forEach(function (f) {
      if (f === 'status' || f === 'updatedBy' || f === 'updatedAt' || data.col[f] === undefined) return;
      if (allowed && allowed.indexOf(f) < 0) return;                                   // not allowed for this role
      if (!fresh && IDENTITY.indexOf(f) >= 0 && user.role !== 'Admin') return;          // tablet identity: Admin only
      if (importOnly && !fresh && row[f]) return;                                       // list import only fills blanks
      let v = u[f] == null ? '' : String(u[f]).trim();
      // a new count or test is recorded under the signed-in name, never a name typed on the device
      if ((f === 'countedBy' || f === 'testedBy' || f === 'printedBy') && v && v !== (row[f] || '')) v = user.name;
      if ((row[f] || '') !== v) { if (v) row[f] = v; else delete row[f]; diffs.push(f); }
    });
    if (!diffs.length && !fresh) return;
    if (diffs.some(function (f) { return TEST_KEYS.indexOf(f) >= 0; }) || TEST_KEYS.some(function (t) { return row[t]; })) {
      const st = computeStatus_(row);
      if (st === 'Not Tested') delete row.status; else row.status = st;
    }
    // only when this change is about the check or the count: rows recorded earlier stay as they are
    if (diffs.some(function (f) { return f === 'counted' || f === 'testedAt' || TEST_KEYS.indexOf(f) >= 0; })) syncCounted_(row);
    row.updatedBy = user.name; row.updatedAt = now;
    changed[i] = true;
    log.push([nowHuman_(), user.name + ' (' + user.role + ')', k, fresh ? 'add' : 'update',
      diffs.slice(0, 8).map(function (f) { return f + '=' + (row[f] || ''); }).join('; ') + (row.status ? '; status=' + row.status : '')]);
  });
  return {changed: Object.keys(changed).map(Number), touched: touched, skipped: skipped, log: log};
}

function toValues_(data, r) {
  const v = new Array(data.width).fill('');
  Object.keys(data.col).forEach(function (k) { if (r[k] !== undefined) v[data.col[k]] = r[k]; });
  return v;
}

function writeRows_(data, idxs) {
  if (!idxs.length) return;
  const sh = data.sh;
  if (idxs.length > 25) {   // many rows: one write is faster than many
    const all = data.rows.map(function (r) { return toValues_(data, r); });
    const rg = sh.getRange(2, 1, all.length, data.width);
    rg.setNumberFormat('@'); rg.setValues(all);
    return;
  }
  idxs.forEach(function (i) {
    const rg = sh.getRange(i + 2, 1, 1, data.width);
    rg.setNumberFormat('@'); rg.setValues([toValues_(data, data.rows[i])]);
  });
}

function writeLog_(rows) {
  if (!rows.length) return;
  let sh = ss_().getSheetByName(LOG_SHEET);
  if (!sh) { sh = ss_().insertSheet(LOG_SHEET); sh.appendRow(['Server Time', 'User', 'Serial / Key', 'Action', 'Details']); sh.setFrozenRows(1); }
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 5).setValues(rows);
}

/* ------------------------------------------------------------------ one-time setup */

/** Run once from the Apps Script editor after pasting this file. Safe to run again. */
function setup() {
  const ss = ss_();
  // 1. Users tab
  let us = ss.getSheetByName(USERS_SHEET);
  if (!us) {
    us = ss.insertSheet(USERS_SHEET);
    us.getRange('A1:E1').setValues([['Name', 'PIN', 'Role', 'Active', 'Login Token']]).setFontWeight('bold');
    us.setFrozenRows(1);
    us.getRange('B:B').setNumberFormat('@');
    const pin = String(Math.floor(100000 + Math.random() * 900000));
    us.getRange('A2:D2').setValues([['Admin', pin, 'Admin', 'Yes']]);
    us.getRange('C2:C500').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ROLES, true).build());
    us.getRange('D2:D500').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).build());
    Logger.log('Users tab created. First Admin PIN: ' + pin + '  (change the name and PIN in the Users tab)');
  }
  if (String(us.getRange(1, 5).getDisplayValue()).trim() !== 'Login Token') us.getRange(1, 5).setValue('Login Token').setFontWeight('bold');
  // 2. keep IDs and dates as text, so asset tags keep their leading zeros
  const data = readTablets_();
  ['propertyNo', 'assetTag', 'serialNo', 'countedAt', 'testedAt', 'lockQr', 'updatedAt'].forEach(function (k) {
    if (data.col[k] !== undefined) data.sh.getRange(2, data.col[k] + 1, Math.max(data.sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
  });
  // 3. old status words and the new Unserviceable rule
  const legacy = {Working: 'Serviceable', Defective: 'Unserviceable'};
  const fix = [];
  data.rows.forEach(function (r, i) {
    const st = TEST_KEYS.some(function (t) { return r[t]; }) ? computeStatus_(r) : (legacy[r.status] || r.status || '');
    const want = st === 'Not Tested' ? '' : st;
    if ((r.status || '') !== want) { if (want) r.status = want; else delete r.status; fix.push(i); }
  });
  writeRows_(data, fix);
  Logger.log('Status updated on ' + fix.length + ' row(s).');
  // 4. colours in the Status column (replaces the old Working / Defective colours)
  if (data.col.status !== undefined) {
    const rng = data.sh.getRange(2, data.col.status + 1, Math.max(data.sh.getMaxRows() - 1, 1), 1);
    const rule = function (text, bg, fg) { return SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(text).setBackground(bg).setFontColor(fg).setRanges([rng]).build(); };
    data.sh.setConditionalFormatRules([rule('Serviceable', '#c8f0d2', '#0b6b2b'), rule('Unserviceable', '#ffd6d6', '#aa1111'), rule('Incomplete', '#fff1c2', '#7a5a00')]);
  }
  // 5. Summary tab
  const sm = ss.getSheetByName(SUMMARY_SHEET);
  if (sm) {
    sm.getRange('A5:B6').setValues([['Serviceable', '=COUNTIF(Tablets!K2:K,"Serviceable")'], ['Unserviceable', '=COUNTIF(Tablets!K2:K,"Unserviceable")']]);
  }
  Logger.log('Setup done.');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Tablet Inventory').addItem('Run setup (users, status words, summary)', 'setup').addToUi();
}
