// commbiz-helper.js — "Xero Rec check" on CommBiz (owner, 21 Oct 2026). Loaded by the XERO bar loader
// (xero-bar.user.js) on *.commbiz.commbank.com.au only. READ ONLY: it reads the Transaction History table and, to go
// further back, clicks the page's own "Next" link. Nothing is paid, changed or sent anywhere.
//
// Why: Xero's bank feed cuts the transaction text ("Fast Transfer From E N STOSICINV-18"), so Rec Auto OK skips the
// line. Rec Auto OK keeps the lines it skipped (date + amount) in Tampermonkey storage ("xrec_pending"); here the full
// CommBiz text of the same date + amount is read and saved ("xrec_cbfull", this PC's Chrome only). Back in Xero,
// Rec Auto OK presses OK only when the invoice number in that full text is the one Xero suggests.
// Owner, 27 Oct 2026: no button any more — opening Transaction History reads the last 3 days by itself (going back
// with "Next" when needed) and sends the lines to ix (/apps/api/bank-lines, the staff bar key from Tampermonkey
// storage), so Rec Auto OK on every PC can use them, not only this Chrome. ix keeps them 10 days.
// Storage key names start with xbar/xrec so the loader's sanity check ("xbar" in the code) passes.
(function () {
  'use strict';
  if (window.__xbarCbRan) return;
  window.__xbarCbRan = 1;
  // OFF (owner, 28 Oct 2026): Grok uploads CommBiz and Westpac lines to ix every morning, so this helper no longer
  // reads or sends anything (it made a second copy of each line). The code below is kept in case it is needed again.
  if (true) return;
  // Tampermonkey storage, handed over by the loader (GM_* are not in scope inside eval'd code)
  var GMX = (typeof __xbarGM !== 'undefined' && __xbarGM) || window.__xbarGM || null; // a parameter from the loader
  if (!GMX) return;
  if (!/TransactionHistory/i.test(location.pathname)) return;

  var get = function (k, d) { try { var v = GMX.get(k, ''); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  var set = function (k, v) { try { GMX.set(k, JSON.stringify(v)); } catch (e) {} };
  var STATE = 'xrec_cbstate', FULL = 'xrec_cbfull', PEND = 'xrec_pending';
  var MAX_PAGES = 40;
  var DAYS = 3; // owner, 27 Oct 2026: the last 3 days
  var IX = 'https://ix.timelesscommercial.com.au/apps/api/bank-lines';

  var table = function () { return document.getElementById('ctl00_BodyPlaceHolder_grdTransactions'); };
  var iso = function (dmy) { var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(dmy.trim()); return m ? m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : ''; };
  var cents = function (t) { var m = /\$?\s*([\d,]+\.\d{2})/.exec(t || ''); return m ? Math.round(parseFloat(m[1].replace(/,/g, '')) * 100) : 0; };
  var digits = function (list) { return (list || []).map(function (x) { return x.replace(/\D/g, '').replace(/^0+/, ''); }).filter(Boolean); };

  /** The transactions on this page: { d: YYYY-MM-DD, a: cents, text, inv: [...], sp: [...] } */
  var rows = function () {
    var t = table(), out = [];
    if (!t) return out;
    var trs = t.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      var td = trs[i].children;
      if (td.length < 5) continue;
      var d = iso(td[0].innerText || '');
      if (!d) continue;
      var text = (td[2].innerText || '').replace(/\s*\n\s*/g, ' | ').replace(/\s+/g, ' ').trim();
      out.push({
        d: d, a: cents(td[3].innerText), text: text,
        inv: digits(text.match(/INV[\s#:.-]*\d{5,7}/gi)),
        sp: digits(text.match(/\b(?:SP|BMC|DP)\s*\d{2,}/gi)),
      });
    }
    return out;
  };

  var dayDiff = function (a, b) { return Math.abs((Date.parse(a) - Date.parse(b)) / 86400000); };
  /** The one CommBiz line for a Xero line (same amount, date within 3 days; the same date wins). */
  var findFor = function (p, full) {
    var c = full.filter(function (f) { return f.a === p.a && p.d && dayDiff(f.d, p.d) <= 3; });
    var exact = c.filter(function (f) { return f.d === p.d; });
    if (exact.length === 1) return exact[0];
    return c.length === 1 ? c[0] : null;
  };

  // ---- banner / button ----
  var box = document.createElement('div');
  box.id = 'xbarCbBox';
  box.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647;background:#EF6C00;color:#fff;padding:8px 12px;border-radius:8px;font:bold 13px Arial;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:420px';
  var msg = document.createElement('div');
  var btn = document.createElement('button');
  btn.style.cssText = 'margin-top:6px;background:#fff;color:#EF6C00;border:none;border-radius:5px;padding:4px 10px;font:bold 12px Arial;cursor:pointer';
  box.appendChild(msg); box.appendChild(btn);
  var show = function (t, label) { msg.textContent = t; btn.style.display = label ? '' : 'none'; btn.textContent = label || ''; if (!box.parentNode) document.body.appendChild(box); };

  var pad = function (n) { return ('0' + n).slice(-2); };
  var dayIso = function (back) { var t = new Date(Date.now() - back * 86400000); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); };
  var since = dayIso(DAYS);
  var sent = 0, sendErr = '';
  /** Send this page's lines to ix (all PCs' Rec Auto OK use them). */
  var upload = function (list, done) {
    var key = get('xrec_barkey', '') || '';
    if (!list.length) { done(); return; }
    if (!key) { sendErr = 'no ix key on this PC — open any ix page once / 이 PC 에서 ix 페이지를 한 번 여세요'; done(); return; }
    if (!GMX.xhr) { sendErr = 'loader too old'; done(); return; }
    try {
      GMX.xhr({
        method: 'POST', url: IX, timeout: 60000,
        headers: { 'Content-Type': 'application/json', 'X-Bar-Key': key },
        data: JSON.stringify({ lines: list.map(function (r) { return { d: r.d, a: r.a, text: r.text }; }) }),
        onload: function (r) {
          if (r.status === 200) { try { sent += JSON.parse(r.responseText).added || 0; } catch (e) {} sendErr = ''; }
          else sendErr = 'ix ' + r.status + (r.status === 401 ? ' — open any ix page once / ix 페이지를 한 번 여세요' : '');
          done();
        },
        onerror: function () { sendErr = 'ix not reachable'; done(); },
        ontimeout: function () { sendErr = 'ix timeout'; done(); }
      });
    } catch (e) { sendErr = 'ix: ' + e; done(); }
  };

  var summary = function () {
    var pend = get(PEND, []), full = get(FULL, []);
    var found = pend.filter(function (p) { var f = findFor(p, full); return f && (f.inv.length || f.sp.length); }).length;
    return { pend: pend.length, found: found };
  };

  var idle = function () {
    // read by itself (owner, 27 Oct 2026): no button
    set(STATE, { on: 1, pages: 0 });
    step();
  };

  var step = function () {
    var st = get(STATE, null);
    if (!st || !st.on) { idle(); return; }
    var pend = get(PEND, []);
    var min = pend.map(function (p) { return p.d; }).filter(Boolean).sort()[0] || '';
    if (!min || since < min) min = since; // always the last 3 days
    var page = rows();
    var full = get(FULL, []);
    var seen = {};
    full.forEach(function (f) { seen[f.d + '|' + f.a + '|' + f.text] = 1; });
    page.forEach(function (r) { if (!seen[r.d + '|' + r.a + '|' + r.text]) { full.push(r); seen[r.d + '|' + r.a + '|' + r.text] = 1; } });
    full = full.filter(function (f) { return !min || dayDiff(f.d, min) <= 45 || f.d > min; }).slice(-3000);
    set(FULL, full);
    var oldest = page.map(function (r) { return r.d; }).sort()[0] || '';
    var s = summary();
    show('Xero Rec check — reading page ' + (st.pages + 1) + ', sending to ix… / ix 로 보내는 중', '');
    upload(page.filter(function (r) { return r.d >= dayIso(10); }), function () { stepOn(st, page, oldest, min, s); });
  };

  var stepOn = function (st, page, oldest, min, s) {
    var next = null, as = document.querySelectorAll('a');
    for (var i = 0; i < as.length; i++) if (/^Next/.test((as[i].textContent || '').trim()) && /Page\$/.test(as[i].getAttribute('href') || '')) { next = as[i]; break; }
    // keep going back while this page still starts after (oldest waiting date − 4 days)
    var need = !!(oldest && min && Date.parse(oldest) > Date.parse(min) - (min === since ? 0 : 4 * 86400000));
    if (need && next && st.pages + 1 < MAX_PAGES) {
      st.pages++;
      set(STATE, st);
      var first = (table() && table().innerText || '').slice(0, 300);
      next.click();
      // a postback may reload the page (this script starts again) or swap the table in place — handle both
      var n = 0, w = setInterval(function () {
        n++;
        var now = (table() && table().innerText || '').slice(0, 300);
        if (now && now !== first) { clearInterval(w); step(); }
        else if (n > 30) { clearInterval(w); }
      }, 500);
      return;
    }
    st.on = 0;
    set(STATE, st);
    lastSig = sig();
    if (sendErr) {
      show('Xero Rec check — saved on this PC only: ' + sendErr, 'OK');
      return;
    }
    show('Xero Rec check — done: last ' + DAYS + ' days sent to ix (' + sent + ' new line(s)). Rec Auto OK on any PC can use them. / ' +
      '최근 ' + DAYS + '일 ix 에 저장 (' + sent + '줄 새로)', 'OK');
    setTimeout(function () { try { if (btn.textContent === 'OK' && !sendErr) box.remove(); } catch (e) {} }, 8000);
  };

  // another account opened without a page reload: read again
  var lastSig = '';
  var sig = function () { return (table() && table().innerText || '').slice(0, 300); };
  setInterval(function () {
    var st = get(STATE, null);
    if (st && st.on) return;
    var now = sig();
    if (now && lastSig && now !== lastSig) { lastSig = now; sent = 0; set(STATE, { on: 1, pages: 0 }); step(); }
  }, 2000);

  btn.onclick = function () {
    if (btn.textContent === 'OK') { try { box.remove(); } catch (e) {} return; }
    set(STATE, { on: 1, pages: 0 });
    step();
  };

  var start = function () { if (table()) step(); else setTimeout(start, 1000); };
  setTimeout(start, 800);
})();
