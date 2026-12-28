/* Aktien-App · Oberfläche
   Zeigt, was die Datenbank rechnet (Depot, Break-even, Alarme), und nimmt Orders, Alarme und Konditionen entgegen.
   Wer nur Lesezugriff hat, sieht alles, kann aber nichts ändern; das sichert die Datenbank ab, nicht diese Datei. */
(function () {
  'use strict';
  var VERSION = '14';
  var CFG = window.AKTIEN_CONFIG, sb = window.supabase.createClient(CFG.url, CFG.key);
  var nf = L.nf, eur = L.eur, pct = L.pct, cls = L.cls, esc = L.esc, num = L.num;
  var BOERSEN = { WIEN: 'Wien', XETRA: 'Xetra', NYSE: 'NYSE', NASDAQ: 'NASDAQ', SONST: 'Andere Börse' };
  var ARTEN = { unter: 'der Kurs unter einen Wert fällt', ueber: 'der Kurs über einen Wert steigt', breakeven: 'der Break-even erreicht ist', verlust: 'der Verlust seit Kauf zu groß wird', tagessturz: 'die Aktie an einem Tag stark fällt', wochenrutsch: 'die Aktie über 5 Handelstage stark fällt' };
  var S = {
    sitzung: null, me: null, geladen: false, laedt: false, fehler: '', view: 'depot',
    pos: [], alarme: [], kz: {}, einst: {}, meldungen: [], trades: [], genutzt: 0,
    rechner: { boerse: 'WIEN', betrag: 5000, wochen: 4, ziel: 5 }, offen: {}, order: null, push: 'unbekannt', dreht: false,
    markt: null, mk: { zeit: 'm126', gruppe: 'alle', offen: null, art: 'aktien' },
    lage: null, pr: { symbol: null, betrag: 5000, such: '', modus: null, zeit: null, zeitNeu: null }, div: {}, etf: null, kurve: {}, kpts: {}, dz: {}, spruenge: null, intra: {}, el: null, es: {}, gold: null, goldWp: null, gk: null
  };
  var app = document.getElementById('app'), blatt = null, tt = null;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var ro = new ResizeObserver(function (es) { es.forEach(function (e) { zeichnen(e.target); }); });
  var IC = {
    depot: '<path d="M3 20h18M6 16v-5M11 16V6M16 16v-8M20 16v-3"/>',
    rechner: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11.5h.01M12 11.5h.01M16 11.5h.01M8 15.5h.01M12 15.5h.01M16 15.5v2.5M8 18.5h.01M12 18.5h.01"/>',
    alarme: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    mehr: '<path d="M4 7h9M18 7h2M4 17h3M12 17h8"/><circle cx="15.5" cy="7" r="2.3"/><circle cx="9.5" cy="17" r="2.3"/>',
    markt: '<path d="M12 4v16M12 7.5h7M12 12h4M12 16.5H6M12 12H8"/>',
    pruefen: '<circle cx="10.5" cy="10.5" r="6.2"/><path d="M15.2 15.2 20 20M7.9 10.7l1.9 1.9 3.4-3.7"/>',
    neu: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
  };

  /* ---------- Hilfen ---------- */
  function q(p) { return p.then(function (r) { if (r.error) throw r.error; return r.data; }); }
  function inhaber() { return !!S.me && S.me.rolle === 'inhaber'; }
  function kond() { return S.einst.konditionen || {}; }
  /* Gold (Kürzel GOLD_G) liegt nicht im Bankdepot: Es steht nicht in S.pos, nur Warnungen und Zeichnungen finden es */
  var GOLD = 'GOLD_G', UNZE = 31.1034768;
  function wp(id) {
    if (id === 'gold') return goldPos();
    return mitGold().find(function (p) { return String(p.wertpapier_id) === String(id); }) || null;
  }
  function mitGold() { return S.goldWp ? S.pos.concat([S.goldWp]) : S.pos; }
  function bestand() { return S.pos.filter(function (p) { return num(p.stueck) > 0; }); }
  function runden(x) { return Math.round(x * 100) / 100; }
  function meldung(e) { return (e && (e.message || e.error_description)) || 'Das hat nicht geklappt.'; }
  function toast(msg, undo) {
    var el = $('#toast'); el.innerHTML = '';
    var sp = document.createElement('span'); sp.textContent = msg; el.appendChild(sp);
    if (undo) { var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Rückgängig'; b.onclick = function () { el.hidden = true; undo(); }; el.appendChild(b); }
    el.hidden = false; el.style.animation = 'none'; void el.offsetHeight; el.style.animation = '';
    clearTimeout(tt); tt = setTimeout(function () { el.hidden = true; }, undo ? 7000 : 5000);
  }
  function summen() {
    var s = { wert: 0, kosten: 0, gv: 0, heute: 0, vortag: 0 };
    bestand().forEach(function (p) {
      s.wert += num(p.wert_eur); s.kosten += num(p.kaufwert_eur) + num(p.kaufspesen_eur); s.gv += num(p.gv_eur);
      if (p.vortag_eur) { s.heute += num(p.stueck) * (num(p.kurs_eur) - num(p.vortag_eur)); s.vortag += num(p.stueck) * num(p.vortag_eur); }
    });
    return s;
  }
  /* Kommen noch Kurse? Montag bis Freitag zwischen 8 und 22 Uhr sollte der letzte gute Abruf jünger als 30 Minuten sein. */
  function veraltet() {
    var d = S.einst.dienst || {}, jetzt = new Date(), tag = jetzt.getDay(), h = jetzt.getHours();
    if (tag === 0 || tag === 6 || h < 8 || h >= 22) return null;
    if (!d.ok) return 'Es sind noch keine Kurse angekommen.';
    return Date.now() - new Date(d.ok).getTime() > 30 * 60000 ? 'Seit ' + L.zeit(d.ok) + ' kommen keine neuen Kurse. Die Alarme pausieren so lange.' : null;
  }

  /* ---------- Daten ---------- */
  async function laden(still) {
    if (S.laedt) return;
    S.laedt = true;
    try {
      var r = await Promise.all([
        q(sb.from('members').select('rolle,name').maybeSingle()),
        q(sb.rpc('positionen')),
        q(sb.from('alarme').select('*').order('created_at')),
        q(sb.from('einstellungen').select('key,value')),
        q(sb.from('kennzahlen').select('*')),
        q(sb.from('meldungen').select('*').order('zeit', { ascending: false }).limit(30)),
        q(sb.from('trades').select('*').order('datum', { ascending: false }).order('created_at', { ascending: false })),
        q(sb.rpc('genutzt', { p_jahr: new Date().getFullYear() })),
        /* Gold darf das Depot nie aufhalten: Fehlt etwas, bleibt nur die Goldkarte leer */
        q(sb.from('kurse').select('kurs,vortag,zeit,verlauf').eq('symbol', GOLD).maybeSingle()).catch(function () { return null; }),
        q(sb.from('gold_kaeufe').select('*').order('datum', { ascending: false }).order('created_at', { ascending: false })).catch(function () { return null; })
      ]);
      S.me = r[0] || null; S.alarme = r[2] || [];
      S.pos = (r[1] || []).filter(function (p) { return p.symbol !== GOLD; }); S.goldWp = (r[1] || []).find(function (p) { return p.symbol === GOLD; }) || null;
      S.gold = r[8] || null; S.goldKaeufe = r[9];
      S.einst = {}; (r[3] || []).forEach(function (e) { S.einst[e.key] = e.value; });
      S.kz = {}; (r[4] || []).forEach(function (k) { S.kz[k.symbol] = k; });
      S.meldungen = r[5] || []; S.trades = r[6] || []; S.genutzt = num(r[7]);
      S.geladen = true; S.fehler = '';
    } catch (e) {
      S.fehler = meldung(e);
      if (!still) toast('Laden fehlgeschlagen: ' + S.fehler);
    } finally { S.laedt = false; }
  }
  async function neu() { await laden(); render(); }
  function fn(name, query, body) {
    var tok = S.sitzung ? S.sitzung.access_token : CFG.key;
    return fetch(CFG.url + '/functions/v1/' + name + (query ? '?' + query : ''), {
      method: body ? 'POST' : 'GET', headers: { apikey: CFG.key, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
    }).then(function (res) { return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || 'Dienst antwortet nicht'); return j; }); });
  }

  /* ---------- Zeichnungen: Tagesverlauf und Kursleiste ---------- */
  function zeichnen(s) {
    var p = wp(s.dataset.id), W = s.clientWidth, H = s.clientHeight;
    if (!p || W < 60) return;
    if (s.dataset.zeichne === 'spark') {
      var v = (p.verlauf || []).map(num), vt = p.waehrung === 'USD' ? null : num(p.vortag_eur) || null;
      if (v.length < 2) { s.innerHTML = '<text x="0" y="' + (H / 2 + 4) + '">Für heute gibt es noch keinen Verlauf.</text>'; return; }
      var lo = Math.min.apply(null, v.concat(vt || v[0])), hi = Math.max.apply(null, v.concat(vt || v[0])), pad = (hi - lo) * 0.12 || 1;
      lo -= pad; hi += pad;
      var X = function (i) { return i / (v.length - 1) * W; }, Y = function (x) { return H - (x - lo) / (hi - lo) * H; };
      var pts = v.map(function (x, i) { return X(i).toFixed(1) + ',' + Y(x).toFixed(1); }).join(' ');
      s.innerHTML = '<polygon class="flaeche" points="0,' + H + ' ' + pts + ' ' + W + ',' + H + '"/>' +
        (vt ? '<line class="vortag" x1="0" x2="' + W + '" y1="' + Y(vt) + '" y2="' + Y(vt) + '"/><text x="' + W + '" y="' + (Y(vt) > 20 ? Y(vt) - 6 : Y(vt) + 16) + '" text-anchor="end">Vortag ' + nf(vt) + '</text>' : '') +
        '<polyline class="linie" points="' + pts + '"/>';
      return;
    }
    var jetzt = num(p.kurs_eur), ein = num(p.einstand), be = p.gold ? ein : num(p.breakeven_eur);
    var al = p.waehrung === 'USD' ? [] : S.alarme.filter(function (a) { return String(a.wertpapier_id) === String(p.gold ? p.alarmId : p.wertpapier_id) && a.aktiv && !a.ausgeloest_am && (a.art === 'unter' || a.art === 'ueber') && num(a.wert) > 0; });
    var vs = [jetzt, ein, be].concat(al.map(function (a) { return num(a.wert); })), mn = Math.min.apply(null, vs), mx = Math.max.apply(null, vs), pd = (mx - mn) * 0.08 || jetzt * 0.05;
    mn -= pd; mx += pd;
    var Lr = 12, Xp = function (x) { return Lr + (x - mn) / (mx - mn) * (W - 2 * Lr); }, Yl = 58, minus = be > jetzt;
    var o = '<line class="achse" x1="' + Lr + '" x2="' + (W - Lr) + '" y1="' + Yl + '" y2="' + Yl + '"/><rect class="' + (minus ? 'luecke-neg' : 'luecke-pos') + '" x="' + Math.min(Xp(jetzt), Xp(be)) + '" y="' + (Yl - 6) + '" width="' + Math.abs(Xp(be) - Xp(jetzt)) + '" height="12" rx="3"/>';
    var e = p.waehrung === 'USD' ? '€\u00a0' : '';
    var lab = (p.gold ? [{ v: ein, t: 'Dein Kaufpreis ' + nf(ein), u: 0 }] : [{ v: ein, t: 'Einstand ' + e + nf(ein), u: 0 }, { v: be, t: 'Break-even ' + e + nf(be), u: 1 }])
      .concat(al.map(function (a) { return { v: num(a.wert), t: 'Alarm ' + nf(a.wert), u: 0 }; })).concat([{ v: jetzt, t: 'Jetzt ' + e + nf(jetzt), u: 1, c: 'jetzt' }]);
    [0, 1].forEach(function (u) {
      var enden = [];
      lab.filter(function (l) { return l.u === u; }).map(function (l) { return { t: l.t, c: l.c, x: Xp(l.v), w: l.t.length * 7.4 + 8 }; })
        .sort(function (a, b) { return a.x - b.x; }).forEach(function (l) {
          var cx = Math.min(W - l.w / 2 - 2, Math.max(l.w / 2 + 2, l.x)), k = 0;
          while (enden[k] !== undefined && cx - l.w / 2 < enden[k] + 6) k++;
          enden[k] = cx + l.w / 2;
          var ty = u ? Yl - 16 - k * 17 : Yl + 27 + k * 17;
          o += '<line class="strich" x1="' + l.x + '" x2="' + l.x + '" y1="' + (u ? ty + 4 : Yl) + '" y2="' + (u ? Yl : ty - 12) + '"/><text x="' + cx + '" y="' + ty + '" text-anchor="middle" class="' + (l.c || '') + '">' + l.t + '</text>';
        });
    });
    s.innerHTML = o + '<circle class="' + (minus ? 'punkt-neg' : 'punkt-pos') + '" cx="' + Xp(jetzt) + '" cy="' + Yl + '" r="7"/>';
  }

  /* ---------- Handelszeiten ---------- */
  var PLATZ = { WIEN: 'WIEN', XETRA: 'XETRA', NYSE: 'NY', NASDAQ: 'NY' };
  /* "Wien offen bis 17:35" für die Börse, an der eine Aktie gehandelt wird */
  function platzStand(p) {
    var name = BOERSEN[p.boerse] || '', b = PLATZ[p.boerse] && L.boersen(new Date()).find(function (x) { return x.id === PLATZ[p.boerse]; });
    return b ? name + ' ' + b.text : name;
  }
  function zeitenKarte(bz) {
    return '<section class="card"><h3>Handelszeiten in Wiener Zeit</h3>' + bz.map(function (b) {
          var wann = b.wann ? b.wann.charAt(0).toUpperCase() + b.wann.slice(1) + ' ' : '';
          return '<div class="eintrag"><div><b>' + esc(b.name) + '</b>' + (b.zusatz ? ' <span class="mut">' + esc(b.zusatz) + '</span>' : '') +
            '<div class="mut">' + esc(wann + b.zeiten) + '</div></div>' +
            '<div class="rechts"><span class="status' + (b.offen ? ' an' : '') + '">' + (b.offen ? 'offen' : 'geschlossen') + '</span></div></div>';
        }).join('') +
        '<details class="mehr" data-offen="zeiten"' + (S.offen.zeiten ? ' open' : '') + '><summary>Genauer</summary><p class="mut" style="margin:8px 0 0">' +
          'Wien: Eröffnungsauktion ab 8:55, fortlaufender Handel bis 17:30, Schlussauktion bis 17:35. ' +
          'Xetra: Haupthandel 9:00 bis 17:30, danach Schlussauktion. Für Privatanleger gibt es dort zusätzlich Früh- und Späthandel von 8:00 bis 22:00, wenn die Bank ihn anbietet. ' +
          'New York: Haupthandel 9:30 bis 16:00 Ortszeit. George leitet Aufträge Montag bis Freitag von 7:30 bis 22:00 an die Börse weiter, spätere Aufträge am nächsten Handelstag.</p>' +
          '<p class="mut" style="margin:8px 0 0">Feiertage, verkürzte Tage und die Zeitumstellung in den USA sind eingerechnet. Für den 30. Dezember gilt der frühe Schluss des Vorjahres, bis die Börsen ihn bestätigen.</p></details></section>';
  }

  /* ---------- Dividenden und Vergleich mit dem Welt-ETF ---------- */
  var ETF = 'EUNL.DE', MONATE = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  function isoVor(tage) { return new Date(Date.now() - tage * 86400000).toISOString().slice(0, 10); }
  async function divLaden(syms) {
    syms = syms.filter(function (x, i) { return x && !S.div[x] && syms.indexOf(x) === i; });
    if (!syms.length) return;
    syms.forEach(function (x) { S.div[x] = { laedt: true, rows: [], da: false }; });
    try {
      var r = await Promise.all([q(sb.from('dividenden').select('symbol,tag,betrag').in('symbol', syms).gte('tag', isoVor(800)).order('tag')), q(sb.from('dividenden_stand').select('symbol').in('symbol', syms))]);
      syms.forEach(function (x) { S.div[x] = { rows: (r[0] || []).filter(function (d) { return d.symbol === x; }), da: (r[1] || []).some(function (d) { return d.symbol === x; }) }; });
    } catch (e) { syms.forEach(function (x) { S.div[x] = { rows: [], da: false }; }); }
    if (S.view === 'depot' || S.view === 'pruefen') render();
  }
  /* Dividende der letzten 12 Monate und die nächste erwartete Zahlung (gleicher Monat wie im Vorjahr, eine Schätzung) */
  function divInfo(sym) {
    var d = S.div[sym];
    if (!d || d.laedt) return { laedt: true };
    if (!d.da) return { fehlt: true };
    var heute = L.heute(), vor1 = isoVor(365), l12 = d.rows.filter(function (r) { return r.tag > vor1; });
    var kand = l12.map(function (r) { return { tag: (Number(r.tag.slice(0, 4)) + 1) + r.tag.slice(4), betrag: num(r.betrag) }; }).filter(function (r) { return r.tag > heute; }).sort(function (a, b) { return a.tag < b.tag ? -1 : 1; });
    return { summe: l12.reduce(function (a, r) { return a + num(r.betrag); }, 0), anzahl: l12.length, letzte: d.rows[d.rows.length - 1] || null, naechste: kand[0] || null };
  }
  function monatText(iso) { return MONATE[Number(iso.slice(5, 7)) - 1] + ' ' + iso.slice(0, 4); }
  /* Schlusskurse des Welt-ETF heute und an den Kauftagen der eigenen Positionen */
  async function etfLaden() {
    var tage = {}; bestand().forEach(function (p) { if (p.erster_kauf) tage[p.erster_kauf] = true; });
    var liste = Object.keys(tage);
    if (S.etf && liste.some(function (t) { return !(t in S.etf.am); })) S.etf = null;
    if (S.etf || S.etfLaedt || !liste.length) return;
    S.etfLaedt = true;
    try {
      var hol = function (t) { var x = sb.from('kurs_tage').select('tag,schluss').eq('symbol', ETF); if (t) x = x.lte('tag', t); return q(x.order('tag', { ascending: false }).limit(1)); };
      var r = await Promise.all([hol(null)].concat(liste.map(hol))), am = {};
      liste.forEach(function (t, i) { am[t] = (r[i + 1] || [])[0] || null; });
      S.etf = { jetzt: (r[0] || [])[0] || null, am: am };
    } catch (e) { var leer = {}; liste.forEach(function (t) { leer[t] = null; }); S.etf = { jetzt: null, am: leer }; }
    S.etfLaedt = false;
    if (S.view === 'depot' || S.view === 'pruefen') render();
  }
  function etfSeit(p) {
    var a = S.etf && S.etf.jetzt && p.erster_kauf && S.etf.am[p.erster_kauf];
    return a && num(a.schluss) > 0 ? num(S.etf.jetzt.schluss) / num(a.schluss) - 1 : null;
  }

  /* ---------- ETFs: Stammdaten, Schlusskurse und Rückschau aus der eigenen Kursgeschichte ----------
     Die Stammdaten (Kosten, Inhalt, Meldestatus) stehen von Hand gepflegt in public.etf_stamm, die Kurse in kurs_tage.
     ETFs stehen nicht in der Aktienliste `markt`, damit Punkte, Sprünge und Hinweise für Aktien unberührt bleiben. */
  var THEMEN = ['Breit', 'Rüstung', 'Gesundheit', 'Technik'], ETF_MONATE = 12;
  /* Feste Themen zuerst, jedes weitere Thema aus etf_stamm danach, damit ein neuer ETF nie unsichtbar bleibt */
  function etfThemen() { var t = THEMEN.slice(); (S.el || []).forEach(function (e) { if (e.thema && t.indexOf(e.thema) < 0) t.push(e.thema); }); return t; }
  function etfKurz(n) { return String(n || '').replace(/\s+UCITS ETF.*$/i, '').trim(); }
  function etfVon(sym) { return (S.el || []).find(function (e) { return e.symbol === sym; }) || null; }
  function etfKonz(t) { return t < 30 ? 'breit gestreut' : t < 55 ? 'mittel konzentriert' : 'stark konzentriert'; }
  function etfGroesse(m) { return m >= 1000 ? nf(m / 1000, 1) + ' Mrd. €' : nf(m, 0) + ' Mio. €'; }
  async function etfListeLaden() {
    if (S.el || S.elLaedt) return;
    S.elLaedt = true;
    try {
      var st = await q(sb.from('etf_stamm').select('*').eq('aktiv', true).order('ter'));
      var kurse = await Promise.all(st.map(function (e) { return q(sb.from('kurs_tage').select('tag,schluss').eq('symbol', e.symbol).gte('tag', isoVor(400)).order('tag', { ascending: false }).limit(300)); }));
      S.el = st.map(function (e, i) {
        var r = (kurse[i] || []).filter(function (x) { return num(x.schluss) > 0; }), k = r.length ? num(r[0].schluss) : null;
        var ber = function (n) { return k && r.length > n ? k / num(r[n].schluss) - 1 : null; };
        return Object.assign({}, e, { kurs: k, tag: r.length ? r[0].tag : null, m21: ber(21), m126: ber(126), m252: ber(252) });
      });
    } catch (e) { S.el = []; toast('Die ETF-Daten konnten nicht geladen werden: ' + meldung(e)); }
    S.elLaedt = false;
    if (S.view === 'markt' || S.view === 'pruefen') render();
  }
  /* Ergebnis über n Handelstage für jeden Starttag der Kursgeschichte: Anteil im Plus, Spanne, schlechtester Fall */
  function etfFenster(p, n) {
    var f = []; for (var i = 0; i + n < p.length; i++) f.push(p[i + n] / p[i] - 1);
    if (f.length < 60) return null;
    var so = f.slice().sort(function (a, b) { return a - b; }), pq = function (x) { return so[Math.min(so.length - 1, Math.floor(x * (so.length - 1) + 0.5))]; };
    return { n: f.length, plus: f.filter(function (x) { return x > 0; }).length / f.length, p10: pq(0.1), p50: pq(0.5), p90: pq(0.9), unter10: f.filter(function (x) { return x < -0.1; }).length / f.length, schlecht: so[0] };
  }
  async function etfStreuungLaden(sym) {
    if (S.es[sym]) return;
    S.es[sym] = { laedt: true };
    try {
      var rows = [], von = 0, teil;
      do {
        teil = await q(sb.from('kurs_tage').select('tag,schluss').eq('symbol', sym).order('tag').range(von, von + 999));
        rows = rows.concat(teil || []); von += 1000;
      } while (teil && teil.length === 1000 && von < 8000);
      rows = rows.filter(function (x) { return num(x.schluss) > 0; });
      var p = rows.map(function (x) { return num(x.schluss); });
      S.es[sym] = { n: p.length, von: rows.length ? rows[0].tag : null, h: { 20: etfFenster(p, 20), 126: etfFenster(p, 126), 252: etfFenster(p, 252) } };
    } catch (e) { S.es[sym] = { fehler: true }; }
    if (S.view === 'pruefen' && S.pr.symbol === sym) render();
  }
  function etfStreuungKarte(e) {
    etfStreuungLaden(e.symbol);
    var d = S.es[e.symbol], kopf = '<section class="card"><h3>Wie es früher bei diesem ETF lief</h3>';
    if (!d || d.laedt) return kopf + '<p class="mut" style="margin:0">Lade …</p></section>';
    var w = d.h && d.h[ETF_MONATE === 12 ? 252 : 126];
    if (d.fehler || !w) return kopf + '<p class="mut" style="margin:0">' + (d.fehler ? 'Die Kursgeschichte konnte nicht geladen werden.' : 'Für eine Rückschau über ' + ETF_MONATE + ' Monate ist die Kursgeschichte noch zu kurz.') + '</p></section>';
    var jahre = d.n / 252, w6 = d.h[126];
    return kopf + '<p class="mut" style="margin:0">Wer an einem beliebigen Tag seit ' + esc(L.datum(d.von)) + ' kaufte und ' + ETF_MONATE + ' Monate hielt:</p>' +
      '<div class="von100">' + v100(w.plus) + '<span>von 100</span></div><p style="margin:0">standen danach im Plus.</p>' +
      '<p style="margin:10px 0 0">In 8 von 10 Fällen lag das Ergebnis zwischen ' + pz(w.p10) + ' und ' + pz(w.p90) + ', in der Mitte bei ' + pz(w.p50, 1) + '. ' + v100(w.unter10) + ' von 100 lagen mehr als 10 % im Minus, der schlechteste Fall bei ' + pz(w.schlecht) + '.</p>' +
      (w6 ? '<p class="mut" style="margin:8px 0 0">Nach 6 Monaten: ' + v100(w6.plus) + ' von 100 im Plus, meist zwischen ' + pz(w6.p10) + ' und ' + pz(w6.p90) + '.</p>' : '') +
      '<p class="mut" style="margin:8px 0 0">Grundlage: ' + nf(w.n, 0) + ' sich überlappende Zeiträume aus einer einzigen Kursgeschichte von ' + nf(jahre, 1) + ' Jahren' + (jahre < 3 ? '. Das ist zu kurz, um viel daraus zu schließen' : '') + '. ' +
      (e.ertrag === 'thesaurierend' ? 'Der Kurs enthält die Erträge schon, weil der ETF nichts ausschüttet.' : 'Ausschüttungen sind im Kurs nicht enthalten.') + ' Die Zahlen sind in Euro, vor Spesen und Steuer, und keine Vorhersage.</p></section>';
  }
  function etfSteuerKarte(e) {
    var st = e.meldestatus, k = st === 'meldend' ? 'an' : st === 'nicht meldend' ? 'ab' : 'kippe', kest = nf(num(kond().kest) || 27.5, 1);
    return '<section class="card"><h3>Steuer in Österreich</h3><div class="eintrag"><div><b>Meldestatus</b><div class="mut">' + esc(e.status_quelle || 'ohne Quelle') + (e.status_geprueft ? ', Stand ' + esc(L.datum(e.status_geprueft)) : '') + '</div></div>' +
      '<div class="rechts"><span class="status ' + k + '">' + (st === 'meldend' ? 'Meldefonds' : st === 'nicht meldend' ? 'Kein Meldefonds' : 'Unbekannt') + '</span></div></div>' +
      '<p style="margin:0">' + (st === 'meldend' ? 'Ein Meldefonds meldet seine Steuerdaten an die Kontrollbank (OeKB). Die Bank rechnet die KESt von ' + kest + ' % dann nach diesen Daten ab.'
        : st === 'nicht meldend' ? 'Bei einem Fonds ohne Meldung wird pauschal besteuert, nach den Angaben von Vergleichsportalen mit ' + kest + ' % auf 90 % des jährlichen Kursgewinns, mindestens auf 10 % des Werts am Jahresende. Das ist meist deutlich ungünstiger.'
        : 'Ob dieser ETF an die OeKB meldet, ist nicht geprüft.') + '</p>' +
      (e.ertrag === 'thesaurierend' ? '<p style="margin:10px 0 0">Dieser ETF schüttet nichts aus. Auf die Erträge, die im Fonds bleiben, fällt trotzdem jedes Jahr KESt an, auch wenn du nichts verkaufst. Die Bank führt sie üblicherweise ab. ' +
        'Die App rechnet diese jährliche Steuer noch nicht mit. „Wenn du jetzt verkaufst“ ist bei diesem ETF deshalb nur eine Näherung.</p>' : '<p style="margin:10px 0 0">Ausschüttungen dieses ETF werden mit KESt besteuert. Ob die Bank sie richtig abrechnet, hängt auch von der Ausschüttungsmeldung an die OeKB ab.</p>') +
      '<p class="mut" style="margin:10px 0 0">Prüfe vor dem Kauf die ISIN <b class="nw">' + esc(e.isin) + '</b> auf <a class="quelle" href="https://my.oekb.at/" target="_blank" rel="noopener">my.oekb.at</a> unter „Steuerdaten zu Fonds“. Der Status kann sich ändern. Das ist keine Steuerberatung.</p></section>';
  }
  function etfInhaltKarte(e) {
    var t = hat(e.top10_prozent) ? num(e.top10_prozent) : null;
    return '<section class="card"><h3>Was drin ist</h3><dl class="kv">' +
      '<div class="ganz"><dt>Index</dt><dd>' + esc(e.index_name) + '</dd></div>' +
      (t !== null ? '<div class="ganz"><dt>Die 10 größten Positionen machen aus</dt><dd><b>' + nf(t, 0) + ' %</b> <span class="mut">(' + etfKonz(t) + ')</span><span class="balken" role="img" aria-label="' + nf(t, 0) + ' Prozent"><i style="width:' + Math.min(100, t).toFixed(0) + '%"></i></span></dd></div>' : '') +
      '<div><dt>Laufende Kosten</dt><dd>' + nf(e.ter, 2) + ' % im Jahr</dd></div>' +
      (hat(e.groesse_mio_eur) ? '<div><dt>Fondsgröße</dt><dd>ca. ' + etfGroesse(num(e.groesse_mio_eur)) + '</dd></div>' : '') +
      '<div><dt>Erträge</dt><dd>' + esc(e.ertrag) + '</dd></div><div><dt>Nachbildung</dt><dd>' + esc(e.replikation) + '</dd></div>' +
      '<div><dt>Sitz des Fonds</dt><dd>' + esc(e.domizil) + '</dd></div><div><dt>Kurs von</dt><dd>' + esc(e.platz) + '</dd></div></dl>' +
      (t !== null && t >= 55 ? '<p style="margin:10px 0 0">Bei so wenigen großen Positionen bestimmen einzelne Firmen den Kurs. Wer dieselben Firmen schon als Aktien im Depot oder in einem Welt-ETF hält, hat sie doppelt.</p>' : '') +
      '<p class="mut" style="margin:10px 0 0">Stand ' + esc(L.datum(e.stand)) + (e.quelle ? ', <a class="quelle" href="' + esc(e.quelle) + '" target="_blank" rel="noopener">Quelle</a>' : '') + '. Fondsgrößen unterscheiden sich je nach Quelle und Tag, hier sind es Richtwerte.</p></section>';
  }
  function vPruefenEtf(e) {
    var sym = e.symbol, p = S.pos.find(function (x) { return x.symbol === sym; }) || null, waehrung = e.waehrung || 'EUR', usd = waehrung === 'USD';
    var zurueck = '', jetzt = new Date();
    var live = !!p && hat(p.kurs), fx = S.lage && S.lage.ml && S.lage.ml.FX ? num(S.lage.ml.FX.stand) : 0;
    var kurs = live ? num(p.kurs) : num(e.kurs), kursEur = live ? num(p.kurs_eur) : usd ? (fx > 0 ? kurs / fx : 0) : kurs;
    var hatBestand = !!p && num(p.stueck) > 0, vk = hatBestand && S.pr.modus !== 'kauf', bekannt = !!p && (hatBestand || p.beobachten);
    var kauf = hatBestand && p.erster_kauf ? new Date(p.erster_kauf + 'T12:00:00') : null, monRest = ETF_MONATE;
    if (kauf) { var bis = new Date(kauf); bis.setMonth(bis.getMonth() + ETF_MONATE); monRest = (bis - jetzt) / (30.4375 * 86400000); }
    etfStreuungLaden(sym);
    var sd = S.es[sym], hh = sd && sd.h ? sd.h : {}, w = hh[ETF_MONATE === 12 ? 252 : 126];
    var h = hh[126] && hh[20] ? { p10_126: hh[126].p10, p50_126: hh[126].p50, p90_126: hh[126].p90, p10_20: hh[20].p10, p50_20: hh[20].p50, p90_20: hh[20].p90 } : null;
    var verk = new Date(jetzt); verk.setMonth(verk.getMonth() + ETF_MONATE);
    S.prc = kursEur > 0 ? { kursEur: kursEur, boerse: (p && PLATZ[p.boerse] ? p.boerse : boerseVon(sym, waehrung)), h: null, usd: usd, mon: ETF_MONATE, neuesJahr: verk.getFullYear() !== jetzt.getFullYear(),
      fremd: !(p && PLATZ[p.boerse]) && !usd && !/\.(VI|DE)$/.test(sym), wann: 'bei diesem ETF', ter: num(e.ter),
      zeilen: w ? [['Schwacher Verlauf', w.p10, 0], ['Mittlerer Verlauf', w.p50, 1], ['Guter Verlauf', w.p90, 0]] : [] } : null;
    var band = zurueck + '<h1>' + esc(etfKurz(e.name)) + '</h1><p>ETF, ' + esc(e.thema) + '. ' + (kurs ? (live ? 'Kurs ' : 'Schlusskurs ') + L.geld(kurs, waehrung) + (usd && kursEur ? ', in Euro ' + nf(kursEur) : '') + (live ? ', Stand ' + esc(L.zeit(p.kurs_zeit)) : e.tag ? ' vom ' + esc(L.datum(e.tag)) : '') : 'Noch kein Kurs') + '</p>';
    var pos = hatBestand ? '<section class="card"><h3>Deine Position</h3><dl class="kv"><div><dt>Stück</dt><dd>' + nf(p.stueck, num(p.stueck) % 1 ? 2 : 0) + '</dd></div><div><dt>Kurswert</dt><dd>' + eur(p.wert_eur) + '</dd></div>' +
      '<div><dt>Einstand</dt><dd>' + eur(p.einstand) + '</dd></div><div><dt>Break-even</dt><dd>' + eur(p.breakeven_eur) + '</dd></div>' +
      '<div class="ganz"><dt>Wenn du jetzt verkaufst, nach Spesen' + (kond().depot_einrechnen === false ? '' : ', Depotgebühr') + ' und KESt (Näherung, siehe Steuer)</dt><dd class="' + cls(p.netto_jetzt_eur) + '">' + eur(p.netto_jetzt_eur, 1) + '</dd></div>' +
      (kauf ? '<div class="ganz"><dt>Im Depot seit</dt><dd>' + esc(L.datum(p.erster_kauf)) + ', ' + Math.max(0, Math.round((jetzt - kauf) / 86400000)) + ' Tage</dd></div>' : '') + '</dl></section>' : '';
    return {
      band: band,
      main: (hatBestand ? '<div class="seg modus" role="group" aria-label="Was willst du prüfen?"><button type="button" data-pmodus="verkauf" aria-pressed="' + vk + '">Verkaufen</button><button type="button" data-pmodus="kauf" aria-pressed="' + !vk + '">Nachkaufen</button></div>' : '') +
        kurveKarte(sym, p, waehrung, kurs, live) + pos +
        (vk && kursEur > 0 ? verkaufKarte(p, kursEur, h, monRest, 'bei diesem ETF') : '') +
        etfStreuungKarte(e) +
        (S.prc && !vk ? kaufRechnenKarte(hatBestand) : '') +
        etfSteuerKarte(e) + etfInhaltKarte(e) +
        (inhaber() && !bekannt ? '<div class="reihe"><button type="button" data-act="etf-beob" data-symbol="' + esc(sym) + '">Auf die Beobachtungsliste</button></div><p class="mut" style="margin:8px 0 0">Dort bekommst du laufende Kurse und kannst Warnungen setzen.</p>' : '') +
        bankKarte(p, hatBestand, sym) +
        '<p class="note">Bei ETFs gibt es keine Punktezahl und keine Sprung-Hinweise, weil ein ETF viele Firmen bündelt. Die App zeigt Kosten, Inhalt, Steuerstatus und wie es bei diesem ETF früher lief. Sie ist keine Empfehlung und keine Anlageberatung.</p>',
      nach: pruefAus
    };
  }
  /* Markt, Reiter ETFs: die kleine Liste nach Themen */
  function artWahl() {
    var w = { aktien: 'Aktien', etf: 'ETFs' };
    return '<div class="seg" role="group" aria-label="Aktien oder ETFs">' + Object.keys(w).map(function (k) { return '<button type="button" data-marktart="' + k + '" aria-pressed="' + (S.mk.art === k) + '">' + w[k] + '</button>'; }).join('') + '</div>';
  }
  function vMarktEtf(kopf) {
    etfListeLaden();
    var o = S.mk, zeit = '<div class="seg" role="group" aria-label="Zeitraum">' + Object.keys(ZEITRAUM).map(function (k) { return '<button type="button" data-zeit="' + k + '" aria-pressed="' + (o.zeit === k) + '">' + ZEITRAUM[k] + '</button>'; }).join('') + '</div>';
    var wahlKarte = '<section class="card">' + artWahl() + '<p class="feld mt">Zeitraum</p>' + zeit + '</section>';
    if (!S.el) return { band: kopf, main: wahlKarte + '<p class="lade" style="padding-top:40px">Lade …</p>' };
    if (!S.el.length) return { band: kopf, main: wahlKarte + '<p class="mut">Es sind noch keine ETFs angelegt.</p>' };
    var imDepot = {}; S.pos.forEach(function (p) { if (num(p.stueck) > 0 || p.beobachten) { imDepot[p.symbol] = true; if (p.isin) imDepot[p.isin] = true; } });
    var stand = S.el.reduce(function (d, e) { return e.tag && e.tag > d ? e.tag : d; }, ''), stammStand = S.el.reduce(function (d, e) { return e.stand > d ? e.stand : d; }, '');
    return {
      band: kopf,
      main: wahlKarte + etfThemen().map(function (t) {
        var a = S.el.filter(function (e) { return e.thema === t; });
        return a.length ? '<section class="card"><h3>' + esc(t) + '</h3>' + a.map(function (e) {
          var v = e[o.zeit];
          return '<div class="aktie"><button type="button" class="nackt z1" data-act="pruefen" data-symbol="' + esc(e.symbol) + '"><b>' + esc(etfKurz(e.name)) + '</b><span class="nw ' + (hat(v) ? cls(v) : 'mut') + '"><b>' + (hat(v) ? pct(v * 100, true, 1) : 'zu neu') + '</b></span></button>' +
            '<div class="z2"><span class="mut">Kosten ' + nf(e.ter, 2) + ' % im Jahr, ' + esc(e.ertrag) + (hat(e.top10_prozent) ? ', Top 10: ' + nf(e.top10_prozent, 0) + ' %' : '') + (e.meldestatus !== 'meldend' ? ', Meldestatus prüfen' : '') + '</span>' +
            (inhaber() && !imDepot[e.symbol] && !imDepot[e.isin] ? '<button type="button" class="text" data-act="etf-beob" data-symbol="' + esc(e.symbol) + '" aria-label="' + esc(etfKurz(e.name)) + ' beobachten">Beobachten</button>' : imDepot[e.symbol] || imDepot[e.isin] ? '<span class="mut">im Depot oder beobachtet</span>' : '') + '</div></div>';
        }).join('') + '</section>' : '';
      }).join('') +
        '<p class="note">' + S.el.length + ' ETFs, Schlusskurse vom ' + esc(L.datum(stand)) + '. Die Zahl rechts ist die Veränderung über ' + ZEITRAUM[o.zeit] + '. Kosten, Inhalt und Meldestatus stammen von justETF, Stand ' + esc(L.datum(stammStand)) + '. Den Meldestatus für Österreich hat die App nicht selbst bei der OeKB geprüft, bitte vor dem Kauf nachsehen. ' +
        'Alles zeigt, was bisher gelaufen ist, und ist keine Vorhersage.</p>'
    };
  }
  /* Bausteine, die Aktien und ETFs im Prüfen teilen */
  function kaufRechnenKarte(hatBestand) {
    return '<section class="card"><h3>' + (hatBestand ? 'Nachkauf durchrechnen' : 'Kauf durchrechnen') + '</h3><label for="p-betrag">Betrag €<input id="p-betrag" type="number" min="0" step="100" inputmode="decimal" value="' + esc(S.pr.betrag) + '"></label>' +
      '<div class="betraege">' + [1000, 2000, 5000, 10000, 20000].map(function (x) { return '<button type="button" data-pbetrag="' + x + '">' + nf(x, 0) + '</button>'; }).join('') + '</div><div id="p-aus" aria-live="polite"></div></section>';
  }
  function bankKarte(p, hatBestand, sym) {
    return inhaber() ? '<section class="card"><h3>Schon bei der Bank gehandelt?</h3><p class="mut" style="margin:0">Die App kauft und verkauft nichts. Hast du in George gekauft oder verkauft, trag es hier ein, damit dein Depot stimmt.</p><div class="reihe">' +
      (hatBestand ? '<button type="button" data-act="order" data-art="verkauf" data-wid="' + esc(p.wertpapier_id) + '">Verkauf eintragen</button>' : '') +
      (p ? '<button type="button" data-act="order" data-art="kauf" data-wid="' + esc(p.wertpapier_id) + '">' + (hatBestand ? 'Nachkauf eintragen' : 'Kauf eintragen') + '</button>'
        : '<button type="button" data-act="order" data-art="kauf" data-symbol="' + esc(sym) + '">Kauf eintragen</button>') + '</div></section>' : '';
  }

  /* ---------- Termine „Aufpassen“: FDA-Entscheidungen und angekündigte Studiendaten ---------- */
  async function termineLaden() {
    if (S.termine || S.termineLaedt) return;
    S.termineLaedt = true;
    try { S.termine = await q(sb.from('termine').select('symbol,art,tag,von,bis,fenster,text,quelle,mitteilung_vom').gte('bis', isoVor(400)).order('von').limit(1000)); }
    catch (e) { S.termine = []; }
    S.termineLaedt = false;
    if (S.view === 'depot' || S.view === 'markt' || S.view === 'pruefen') render();
  }
  function tageBis(iso) { return Math.round((new Date(iso + 'T12:00:00') - new Date(L.heute() + 'T12:00:00')) / 86400000); }
  function inTagen(n) { return n === 0 ? 'heute' : n === 1 ? 'morgen' : 'in ' + n + ' Tagen'; }
  function tagKurz(iso) { return L.datum(iso).slice(0, 6); }
  function termineFuer(sym) { return (S.termine || []).filter(function (t) { return t.symbol === sym; }); }
  function naechsteFda(sym, bisTage) { return termineFuer(sym).filter(function (t) { var n = t.art === 'fda' ? tageBis(t.tag) : -1; return n >= 0 && n <= bisTage; })[0] || null; }
  function offeneDaten(sym, vorlauf) { var h = L.heute(), ab = isoVor(-vorlauf); return termineFuer(sym).filter(function (t) { return t.art === 'daten' && t.bis >= h && t.von <= ab; }); }
  function zitat(t) { var s = String(t.text || ''); return '<q class="zitat" lang="en">' + esc(s.length > 230 ? s.slice(0, 227).replace(/\s+\S*$/, '') + ' …' : s) + '</q>'; }
  function quelleLink(t) { return '<a class="quelle" href="' + esc(t.quelle) + '" target="_blank" rel="noopener">Mitteilung vom ' + esc(L.datum(t.mitteilung_vom)) + '</a>'; }
  /* Kursbewegung rund um einen vergangenen Termin: letzter Schluss davor gegen den zweiten Handelstag ab dem Termin */
  function reaktion(sym, tag) {
    var kd = S.kurve[sym]; if (!kd || !kd.rows || !kd.rows.length) return null;
    var r = kd.rows, i = -1;
    for (var j = 0; j < r.length; j++) { if (r[j].tag >= tag) { i = j; break; } }
    if (i <= 0) return null;
    return r[Math.min(i + 1, r.length - 1)].k / r[i - 1].k - 1;
  }
  /* Kurzer Hinweis in der Depotkarte */
  function aufpassenZeile(sym) {
    var f = naechsteFda(sym, 14), d = offeneDaten(sym, 30)[0], teile = [];
    if (f) teile.push('FDA-Entscheidung ' + inTagen(tageBis(f.tag)) + (tageBis(f.tag) > 1 ? ' (' + tagKurz(f.tag) + ')' : ''));
    if (d) teile.push('Studiendaten angekündigt für ' + esc(d.fenster));
    if (!teile.length) return '';
    return '<p class="aufpassen"><b>Aufpassen:</b> ' + teile.join('. ') + '. Der Kurs kann danach stark steigen oder fallen. <button type="button" class="nackt-link" data-act="pruefen" data-symbol="' + esc(sym) + '">Mehr im Lagebild</button></p>';
  }
  /* Karte im Lagebild */
  function terminKarte(sym, m) {
    if (!S.termine) return '';
    var alle = termineFuer(sym), h = L.heute();
    var fdaNeu = alle.filter(function (t) { return t.art === 'fda' && t.tag >= h; });
    var daten = alle.filter(function (t) { return t.art === 'daten' && t.bis >= h; });
    var fdaAlt = alle.filter(function (t) { return t.art === 'fda' && t.tag < h; }).reverse();
    if (!alle.length) return m && m.sektor === 'Gesundheit' ? '<section class="card"><h3>Termine</h3><p class="mut" style="margin:0">Keine FDA-Termine und keine angekündigten Studiendaten gefunden. Die Termine kommen aus den Pflichtmitteilungen an die US-Börsenaufsicht; Firmen, die dort nicht melden (etwa Bayer oder Merck KGaA), fehlen.</p></section>' : '';
    var zeile = function (kopf, t, extra) { return '<div class="termin"><p class="tkopf">' + kopf + '</p>' + zitat(t) + '<p class="tfuss">' + quelleLink(t) + (extra || '') + '</p></div>'; };
    return '<section class="card"><h3>Termine</h3>' +
      fdaNeu.map(function (t) { return zeile('<b>FDA-Entscheidung am ' + esc(L.datum(t.tag)) + '</b> <span class="mut nw">' + inTagen(tageBis(t.tag)) + '</span>', t); }).join('') +
      daten.map(function (t) { return zeile('<b>Studiendaten angekündigt: ' + esc(t.fenster) + '</b>' + (t.von <= h ? ' <span class="mut nw">läuft</span>' : ''), t); }).join('') +
      (fdaAlt.length ? '<h4>Frühere FDA-Termine</h4>' + fdaAlt.map(function (t) {
        var r = reaktion(sym, t.tag);
        return zeile('<b>' + esc(L.datum(t.tag)) + '</b>' + (r === null ? '' : ' <span class="mut">Kurs in den zwei Handelstagen danach</span> <b class="' + cls(r) + ' nw">' + pct(r * 100, true, 1) + '</b>'), t);
      }).join('') : '') +
      '<p class="mut" style="margin:12px 0 0">Aus den Pflichtmitteilungen der Firma an die US-Börsenaufsicht, im Original englisch. Die FDA entscheidet oft auch einen Tag früher oder später. Studiendaten kommen irgendwann im angekündigten Zeitraum, manchmal später. Wie sie ausfallen, weiß vorher niemand.</p></section>';
  }
  /* Karte im Markt: alle bekannten Termine der nächsten Monate */
  function termineMarktKarte() {
    if (!S.termine) { termineLaden(); return ''; }
    var h = L.heute(), mk = {}; (S.markt || []).forEach(function (m) { mk[m.symbol] = m; });
    var name = function (sym) { return (mk[sym] && mk[sym].name) || ((S.pos.find(function (p) { return p.symbol === sym; }) || {}).name) || sym; };
    var fda = S.termine.filter(function (t) { return t.art === 'fda' && t.tag >= h && tageBis(t.tag) <= 120; }).sort(function (a, b) { return a.tag < b.tag ? -1 : 1; });
    var daten = S.termine.filter(function (t) { return t.art === 'daten' && t.bis >= h && t.von <= isoVor(-183); }).sort(function (a, b) { return a.von < b.von ? -1 : a.von > b.von ? 1 : a.bis < b.bis ? -1 : 1; });
    var zeile = function (t, rechts, unter) {
      return '<div class="aktie"><button type="button" class="nackt z1" data-act="pruefen" data-symbol="' + esc(t.symbol) + '"><b>' + esc(name(t.symbol)) + '</b><span class="nw">' + rechts + '</span></button><div class="z2"><span class="mut">' + unter + '</span></div></div>';
    };
    var jeAktie = {}, reihe = [];
    daten.forEach(function (t) { if (!jeAktie[t.symbol]) { jeAktie[t.symbol] = []; reihe.push(t); } jeAktie[t.symbol].push(t); });
    var dz = reihe.map(function (t) {
      var f = jeAktie[t.symbol];
      return zeile(t, esc(t.fenster), 'Studiendaten angekündigt' + (t.von <= h ? ', Zeitraum läuft' : '') + (f.length > 1 ? '. Danach: ' + f.slice(1).map(function (x) { return esc(x.fenster); }).join(', ') : ''));
    });
    return '<section class="card"><h3>Termine</h3><p class="mut" style="margin:-4px 0 6px">FDA-Entscheidungen und angekündigte Studiendaten. Danach kann der Kurs stark steigen oder fallen.</p>' +
      (fda.length ? '<h4>FDA-Entscheidungen</h4>' + fda.map(function (t) { return zeile(t, '<b>' + tagKurz(t.tag) + '</b>', inTagen(tageBis(t.tag))); }).join('') : '<p class="mut" style="margin:8px 0">In den nächsten vier Monaten ist keine FDA-Entscheidung bekannt.</p>') +
      (dz.length ? '<h4>Studiendaten, nächste 6 Monate</h4>' + dz.slice(0, 5).join('') +
        (dz.length > 5 ? '<details class="mehr" data-offen="termine"' + (S.offen.termine ? ' open' : '') + '><summary>Weitere ' + (dz.length - 5) + ' anzeigen</summary>' + dz.slice(5).join('') + '</details>' : '') : '') +
      '<p class="mut" style="margin:10px 0 0">Aus den Pflichtmitteilungen an die US-Börsenaufsicht. Firmen, die dort nicht melden, fehlen. Für Aktien in deinem Depot und auf der Beobachtungsliste kommt am Vortag und am Tag einer FDA-Entscheidung eine Mitteilung.</p></section>';
  }

  /* ---------- Gold: Kurs in Euro je Gramm und eigene Käufe (Münzen, Barren) ----------
     Der Kurs steht unter GOLD_G in kurse und kurs_tage (private.gold_live, private.gold_tage), die Käufe in gold_kaeufe.
     Gold zählt nicht zum Depotwert, damit dieser weiter zu George passt. */
  var GOLDSTUECKE = [
    ['Wiener Philharmoniker, 1 Unze', UNZE], ['Wiener Philharmoniker, 1/2 Unze', UNZE / 2], ['Wiener Philharmoniker, 1/4 Unze', UNZE / 4], ['Wiener Philharmoniker, 1/10 Unze', UNZE / 10], ['Wiener Philharmoniker, 1/25 Unze', UNZE / 25],
    ['Goldmünze, 1 Unze (Krügerrand, Maple Leaf)', UNZE], ['Dukaten, vierfach', 13.7696], ['Dukaten, einfach', 3.4424],
    ['Goldbarren, 1 g', 1], ['Goldbarren, 2 g', 2], ['Goldbarren, 5 g', 5], ['Goldbarren, 10 g', 10], ['Goldbarren, 20 g', 20], ['Goldbarren, 1 Unze', UNZE], ['Goldbarren, 50 g', 50], ['Goldbarren, 100 g', 100], ['Goldbarren, 250 g', 250]
  ];
  function gramm(g) { return nf(g, Math.abs(g * 100 - Math.round(g * 100)) < 1e-6 && g % 1 === 0 ? 0 : 2) + ' g'; }
  /* Bestand nach Durchschnittspreis, wie public.depot() bei den Aktien */
  function goldPos() {
    if (!S.gold || !(num(S.gold.kurs) > 0)) return null;
    var g = 0, b = 0, ab = null, real = 0;
    (S.goldKaeufe || []).slice().sort(function (x, y) { return x.datum < y.datum ? -1 : x.datum > y.datum ? 1 : x.art === y.art ? 0 : x.art === 'kauf' ? -1 : 1; }).forEach(function (k) {
      var m = num(k.anzahl) * num(k.feingramm);
      if (k.art === 'kauf') { if (!(g > 0)) ab = k.datum; g += m; b += num(k.betrag_eur); return; }
      if (!(g > 0)) return;
      var t = Math.min(1, m / g); real += num(k.betrag_eur) - t * b; b -= t * b; g -= t * g;
      if (g < 1e-6) { g = 0; b = 0; ab = null; }
    });
    var k = num(S.gold.kurs);
    return { gold: true, wertpapier_id: 'gold', alarmId: S.goldWp && S.goldWp.wertpapier_id, symbol: GOLD, name: 'Gold', waehrung: 'EUR', kurs: k, kurs_eur: k, vortag_eur: num(S.gold.vortag), kurs_zeit: S.gold.zeit, verlauf: S.gold.verlauf,
      stueck: g, bezahlt: b, einstand: g > 0 ? b / g : null, erster_kauf: ab, wert_eur: g > 0 ? g * k : null, realisiert: real };
  }
  /* Goldkurs am Kauftag aus der Kurve (höchstens 5 Jahre zurück), für den Aufschlag beim Kauf */
  function goldAm(tag) {
    var kd = S.kurve[GOLD], rows = kd && kd.rows, best = null;
    if (tag === L.heute() && S.gold && num(S.gold.kurs) > 0) return num(S.gold.kurs);
    if (!rows || !rows.length || rows[0].tag > tag) return null;
    for (var i = 0; i < rows.length && rows[i].tag <= tag; i++) best = rows[i];
    return best ? best.k : null;
  }
  function goldFrist(k) {
    var d = new Date(k.datum + 'T12:00:00'); d.setFullYear(d.getFullYear() + 1);
    var iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return iso < L.heute() ? 'Seit mehr als einem Jahr in deinem Besitz' : 'Ein Jahr in deinem Besitz ab ' + L.datum(iso);
  }
  function goldKaufZeile(k, kurs) {
    var m = num(k.anzahl) * num(k.feingramm), b = num(k.betrag_eur), kauf = k.art === 'kauf', w = m * kurs, am = kauf ? goldAm(k.datum) : null, auf = am ? b / (m * am) - 1 : null;
    return '<div class="eintrag"><div><b>' + (kauf ? '' : 'Verkauf: ') + nf(k.anzahl, num(k.anzahl) % 1 ? 2 : 0) + ' × ' + esc(k.bezeichnung) + '</b>' +
      '<div>' + gramm(m) + ' Feingold, ' + (kauf ? 'bezahlt ' : 'erhalten ') + eur(b) + (kauf ? ', Goldwert jetzt ' + eur(w) + ' <span class="' + cls(w - b) + ' nw">(' + pct((w / b - 1) * 100, true, 1) + ')</span>' : '') + '</div>' +
      '<div class="mut">' + esc(L.datum(k.datum)) + (k.haendler ? ', ' + esc(k.haendler) : '') + (k.quelle === 'beleg' ? ', aus Rechnung' : '') +
      (auf !== null ? '. Beim Kauf ' + pct(Math.abs(auf) * 100, false, 1) + (auf >= 0 ? ' über' : ' unter') + ' dem Goldkurs' : '') + (kauf ? '. ' + esc(goldFrist(k)) : '') + '.</div></div>' +
      (inhaber() ? '<div class="rechts"><button type="button" class="klein" data-act="gold-weg" data-id="' + esc(k.id) + '" aria-label="' + esc(k.bezeichnung) + ' löschen">Löschen</button></div>' : '') + '</div>';
  }
  function goldKarte(p) {
    if (!p) return '';
    var k = p.kurs, tag = p.vortag_eur > 0 ? (k / p.vortag_eur - 1) * 100 : null, hatGold = p.stueck > 0, kz = S.kz[GOLD] || {}, sigma = num(kz.sigma_tag), s200 = num(kz.schnitt200), gv = hatGold ? p.wert_eur - p.bezahlt : 0, abst = hatGold ? (p.einstand / k - 1) * 100 : 0;
    if (hatGold) kurveLaden(GOLD);
    var z = S.dz[GOLD] || 'heute'; if (z === 'kauf' && !hatGold) z = 'heute';
    var wahl = [['heute', 'Heute', 'Heute']].concat(hatGold ? [['kauf', 'Kauf', 'Seit deinem ersten Kauf']] : [], [['m1', '1 M', '1 Monat'], ['m6', '6 M', '6 Monate'], ['j1', '1 J', '1 Jahr'], ['j5', '5 J', '5 Jahre']]);
    return '<article class="card" id="gold"><div class="hd"><div><h2>Gold</h2><div class="mut">' + (hatGold ? gramm(p.stueck) + ' Feingold (' + nf(p.stueck / UNZE, 2) + ' Unzen), nicht im Depotwert' : 'Goldkurs in Euro') + '</div></div>' +
      '<div class="px"><b>' + eur(k) + '</b><span class="mut">je Gramm, ' + (tag === null ? '' : '<span class="' + cls(tag) + '">' + pct(tag) + '</span> heute, ') + 'Stand ' + esc(L.zeit(p.kurs_zeit)) + '</span></div></div>' +
      '<p style="margin:8px 0 0">1 Unze: <b class="nw">' + eur(k * UNZE) + '</b></p>' +
      '<div class="seg zeitwahl klein" role="group" aria-label="Zeitraum der Kurve">' + wahl.map(function (w) { return '<button type="button" data-dzeit="' + w[0] + '" data-dsym="' + GOLD + '" aria-label="' + w[2] + '" aria-pressed="' + (w[0] === z) + '">' + w[1] + '</button>'; }).join('') + '</div>' +
      (z === 'heute' ? '<div class="spark"><svg data-zeichne="spark" data-id="gold" role="img" aria-label="Goldkurs heute"></svg></div>' : kurveTeil(GOLD, p, 'EUR', k, true, z, 'gold', true)) +
      (hatGold ? '<div class="lad"><svg data-zeichne="leiste" data-id="gold" role="img" aria-label="Goldkurs im Vergleich zu deinem Kaufpreis und Alarmen"></svg></div>' +
        '<p class="abstand">' + (abst > 0.004 ? 'Der Goldkurs muss noch <b class="neg nw">' + pct(abst, false) + '</b> steigen, bis der Goldwert deinem Kaufpreis entspricht' : 'Der Goldwert liegt <b class="pos nw">' + pct((k / p.einstand - 1) * 100, false) + '</b> über deinem Kaufpreis') + '</p>' +
        '<dl class="kv"><div><dt>Goldwert jetzt</dt><dd>' + eur(p.wert_eur) + '</dd></div><div><dt>Seit Kauf</dt><dd class="' + cls(gv) + '">' + eur(gv, 1) + ' (' + pct(gv / p.bezahlt * 100, true, 1) + ')</dd></div>' +
        '<div><dt>Bezahlt</dt><dd>' + eur(p.bezahlt) + '</dd></div><div><dt>Kaufpreis je Gramm</dt><dd>' + eur(p.einstand) + '</dd></div></dl>' : '') +
      ((S.goldKaeufe || []).length ? '<details class="mehr" data-offen="goldkauf"' + (S.offen.goldkauf ? ' open' : '') + '><summary>Deine Goldkäufe (' + S.goldKaeufe.length + ')</summary>' + S.goldKaeufe.map(function (x) { return goldKaufZeile(x, k); }).join('') +
        '<p class="mut" style="margin:8px 0 0">Münzen und Barren sind in Österreich nach einem Jahr Besitz in der Regel steuerfrei. Früher verkauft, zählt der Gewinn zum Einkommen, wenn deine Spekulationsgewinne im Jahr über 440 € liegen. Das ist keine Steuerberatung.</p></details>'
        : S.goldKaeufe ? '<p class="mut" style="margin:12px 0 0">Noch kein Goldkauf eingetragen. Danach siehst du hier, was dein Gold wert ist und wie es seit dem Kauf steht.</p>' : '') +
      '<details class="mehr" data-offen="goldzahlen"' + (S.offen.goldzahlen ? ' open' : '') + '><summary>Mehr Zahlen</summary><dl class="kv">' +
      (sigma ? '<div><dt>Übliche Schwankung am Tag</dt><dd>±' + nf(sigma * 100, 1) + ' %</dd></div>' : '') +
      (s200 ? '<div><dt>200-Tage-Schnitt</dt><dd>' + eur(s200) + (k >= s200 ? ', Kurs liegt darüber' : ', Kurs liegt darunter') + '</dd></div>' : '') +
      (kz.hoch52 ? '<div class="ganz"><dt>Spanne der letzten 12 Monate, je Gramm</dt><dd>' + eur(kz.tief52) + ' bis ' + eur(kz.hoch52) + '</dd></div>' : '') +
      (Math.abs(p.realisiert) > 0.004 ? '<div class="ganz"><dt>Ergebnis aus Verkäufen</dt><dd class="' + cls(p.realisiert) + '">' + eur(p.realisiert, 1) + '</dd></div>' : '') + '</dl>' +
      '<p class="mut" style="margin:8px 0 0">Der Kurs ist der Gold-Terminkurs aus New York, in Euro umgerechnet, etwa 10 Minuten verzögert. Er kann rund ein halbes Prozent vom Tageskurs der Händler abweichen. Beim Verkauf zahlen Händler oft etwas weniger als den reinen Goldwert.</p></details>' +
      (inhaber() && S.goldKaeufe ? '<div class="reihe"><button type="button" data-act="gold-neu">Goldkauf eintragen</button></div>' : '') + '</article>';
  }
  function goldBlatt() {
    var o = S.gk, eigen = o.stk === 'eigen';
    oeffne('<form id="goldform" novalidate><div class="kopf"><h2>' + (o.art === 'verkauf' ? 'Goldverkauf eintragen' : 'Goldkauf eintragen') + '</h2><button type="button" class="klein" data-act="blatt-zu">Schließen</button></div>' +
      '<div class="seg" role="group" aria-label="Kauf oder Verkauf"><button type="button" data-gart="kauf" aria-pressed="' + (o.art === 'kauf') + '">Kauf</button><button type="button" data-gart="verkauf" aria-pressed="' + (o.art === 'verkauf') + '">Verkauf</button></div>' +
      '<label class="mt" for="g-stk">Münze oder Barren<select id="g-stk" data-g="stk">' + GOLDSTUECKE.map(function (x, i) { return '<option value="' + i + '"' + (String(o.stk) === String(i) ? ' selected' : '') + '>' + esc(x[0]) + '</option>'; }).join('') +
      '<option value="eigen"' + (eigen ? ' selected' : '') + '>Etwas anderes …</option></select></label>' +
      '<div class="zwei mt">' + (eigen ? '<label for="g-bez">Bezeichnung<input id="g-bez" data-g="bez" maxlength="120" value="' + esc(o.bez) + '"></label><label for="g-fein">Feingold je Stück in Gramm<input id="g-fein" type="number" min="0" step="any" inputmode="decimal" data-g="fein" value="' + esc(o.fein) + '"></label>' : '') +
      '<label for="g-anz">Anzahl<input id="g-anz" type="number" min="0" step="any" inputmode="decimal" data-g="anz" value="' + esc(o.anz) + '"></label>' +
      '<label for="g-datum">Datum<input id="g-datum" type="date" max="' + L.heute() + '" data-g="datum" value="' + esc(o.datum) + '"></label>' +
      '<label for="g-betrag">' + (o.art === 'verkauf' ? 'Erhalten' : 'Bezahlt') + ' insgesamt €<input id="g-betrag" type="number" min="0" step="any" inputmode="decimal" data-g="betrag" value="' + esc(o.betrag) + '"></label>' +
      '<label for="g-haendler">Händler<input id="g-haendler" data-g="haendler" maxlength="80" value="' + esc(o.haendler) + '" placeholder="freiwillig"></label></div>' +
      '<p class="fehler mt" id="g-fehler" aria-live="polite">' + esc(o.fehler || '') + '</p>' +
      (o.warnung ? '<div class="frage" role="alert"><p><b>Stimmt der Betrag?</b></p><p>' + esc(o.warnung) + '</p></div>' : '') +
      '<div class="reihe"><button class="pri" type="submit" id="g-ok">' + (o.warnung ? 'Ja, so eintragen' : 'Eintragen') + '</button></div></form>');
  }
  async function goldSpeichern() {
    var o = S.gk, eigen = o.stk === 'eigen', st = eigen ? [String(o.bez || '').trim(), num(o.fein)] : GOLDSTUECKE[Number(o.stk)], anz = num(o.anz), b = num(o.betrag), p = goldPos();
    var err = function (t) { o.fehler = t; o.warnung = ''; goldBlatt(); };
    o.fehler = '';
    if (!st[0] || !(st[1] > 0)) return err('Bitte Bezeichnung und Feingold in Gramm angeben.');
    if (!(anz > 0) || !(b > 0) || !o.datum) return err('Bitte Anzahl, Datum und Betrag ausfüllen.');
    if (o.datum > L.heute()) return err('Das Datum liegt in der Zukunft.');
    var m = anz * st[1];
    if (o.art === 'verkauf' && m > (p ? p.stueck : 0) + 1e-6) return err('So viel Gold ist nicht eingetragen.');
    /* Tippfehler abfangen: Der Preis je Gramm sollte in der Nähe des Goldkurses von damals liegen */
    var am = goldAm(o.datum), v = am ? b / m / am : null;
    if (v && (v < 0.8 || v > 1.35) && !o.warnung) { o.warnung = 'Das sind ' + eur(b / m) + ' je Gramm Feingold. Der Goldkurs lag am ' + L.datum(o.datum) + ' bei ' + eur(am) + '.'; goldBlatt(); return; }
    $('#g-ok').disabled = true;
    try {
      await q(sb.from('gold_kaeufe').insert({ art: o.art, datum: o.datum, bezeichnung: st[0], anzahl: anz, feingramm: Math.round(st[1] * 1e6) / 1e6, betrag_eur: runden(b), haendler: String(o.haendler || '').trim() || null, quelle: 'hand' }));
      var art = o.art; schliesse(); await neu(); toast(art === 'kauf' ? 'Goldkauf eingetragen.' : 'Goldverkauf eingetragen.');
    } catch (e) { if (S.gk) err(meldung(e)); else toast(meldung(e)); }
  }

  /* ---------- Depot ---------- */
  function karte(p) {
    var id = esc(p.wertpapier_id), ke = num(p.kurs_eur), hatKurs = p.kurs !== null && p.kurs !== undefined, kz = S.kz[p.symbol] || {};
    var tag = hatKurs && num(p.vortag_eur) ? (ke / num(p.vortag_eur) - 1) * 100 : null, be = num(p.breakeven_eur), abst = be && ke ? (be / ke - 1) * 100 : null;
    var kopf = '<div class="hd"><div><h2>' + esc(p.name) + '</h2><div class="mut">' + [esc(p.isin), nf(p.stueck, num(p.stueck) % 1 ? 2 : 0) + ' Stück', esc(platzStand(p))].filter(Boolean).join(', ') + '</div></div>' +
      '<div class="px">' + (hatKurs ? '<b>' + L.geld(p.kurs, p.waehrung) + '</b><span class="mut">' + (p.waehrung === 'USD' ? 'in Euro ' + nf(ke) + ', ' : '') + (tag === null ? '' : '<span class="' + cls(tag) + '">' + pct(tag) + '</span> heute, ') + 'Stand ' + esc(L.zeit(p.kurs_zeit)) + '</span>' : '<span class="mut">Noch kein Kurs</span>') + '</div></div>';
    if (!hatKurs) return '<article class="card">' + kopf + aufpassenZeile(p.symbol) + '</article>';
    kopf += aufpassenZeile(p.symbol);
    var sigma = num(kz.sigma_tag), s200 = num(kz.schnitt200);
    return '<article class="card">' + kopf +
      (function () {
        var z = S.dz[p.symbol] || 'heute', wahl = [['heute', 'Heute', 'Heute']].concat(p.erster_kauf ? [['kauf', 'Kauf', 'Seit deinem Kauf']] : [], [['m1', '1 M', '1 Monat'], ['m6', '6 M', '6 Monate'], ['j1', '1 J', '1 Jahr'], ['j5', '5 J', '5 Jahre']]);
        if (z === 'kauf' && !p.erster_kauf) z = 'heute';
        return '<div class="seg zeitwahl klein" role="group" aria-label="Zeitraum der Kurve">' + wahl.map(function (w) { return '<button type="button" data-dzeit="' + w[0] + '" data-dsym="' + esc(p.symbol) + '" aria-label="' + w[2] + '" aria-pressed="' + (w[0] === z) + '">' + w[1] + '</button>'; }).join('') + '</div>' +
          (z === 'heute' ? '<div class="spark"><svg data-zeichne="spark" data-id="' + id + '" role="img" aria-label="Kursverlauf heute"></svg></div>'
            : kurveTeil(p.symbol, p, p.waehrung, num(p.kurs), true, z, 'd' + id, true));
      })() +
      '<div class="lad"><svg data-zeichne="leiste" data-id="' + id + '" role="img" aria-label="Kurs im Vergleich zu Einstand, Break-even und Alarmen"></svg></div>' +
      (abst === null ? '' : '<p class="abstand">' + (abst > 0.004 ? 'Noch <b class="neg nw">' + pct(abst, false) + '</b> bis zum Break-even nach Spesen und KESt' : '<b class="pos nw">' + pct(-abst, false) + '</b> über dem Break-even, ein Verkauf wäre im Plus') + '</p>') +
      '<dl class="kv"><div><dt>Kurswert</dt><dd>' + eur(p.wert_eur) + '</dd></div>' +
      '<div><dt>Seit Kauf inkl. Spesen</dt><dd class="' + cls(p.gv_eur) + '">' + eur(p.gv_eur, 1) + '</dd></div>' +
      '<div><dt>Einstand' + (p.waehrung === 'USD' ? ' in Euro' : '') + '</dt><dd>' + eur(p.einstand) + '</dd></div><div><dt>Break-even' + (p.waehrung === 'USD' ? ' in Euro' : '') + '</dt><dd>' + eur(be) + '</dd></div>' +
      '<div class="ganz"><dt>Wenn du jetzt verkaufst, nach Spesen' + (kond().depot_einrechnen === false ? '' : ', Depotgebühr') + ' und KESt</dt><dd class="' + cls(p.netto_jetzt_eur) + '">' + eur(p.netto_jetzt_eur, 1) + '</dd></div></dl>' +
      '<details class="mehr" data-offen="' + id + '"' + (S.offen[id] ? ' open' : '') + '><summary>Mehr Zahlen</summary><dl class="kv">' +
      '<div><dt>Kaufspesen</dt><dd>' + eur(p.kaufspesen_eur) + '</dd></div><div><dt>Verkaufsspesen jetzt</dt><dd>' + eur(p.verkaufsspesen_eur) + '</dd></div>' +
      '<div><dt>Depotgebühr seit Kauf, ca.</dt><dd>' + eur(p.depotgebuehr_eur) + '</dd></div><div><dt>Im Depot seit</dt><dd>' + esc(L.datum(p.erster_kauf)) + '</dd></div>' +
      (sigma ? '<div><dt>Übliche Schwankung am Tag</dt><dd>±' + nf(sigma * 100, 1) + ' %</dd></div>' : '') +
      (s200 ? '<div><dt>200-Tage-Schnitt</dt><dd>' + L.geld(s200, p.waehrung) + (num(p.kurs) >= s200 ? ', Kurs liegt darüber' : ', Kurs liegt darunter') + '</dd></div>' : '') +
      (kz.hoch52 ? '<div class="ganz"><dt>Spanne der letzten 12 Monate</dt><dd>' + L.geld(kz.tief52, p.waehrung) + ' bis ' + L.geld(kz.hoch52, p.waehrung) + '</dd></div>' : '') +
      (function () {
        var di = divInfo(p.symbol), es = etfSeit(p), ein = num(p.einstand);
        return (di.summe > 0 ? '<div class="ganz"><dt>Dividende</dt><dd>' + L.geld(di.summe, p.waehrung) + ' je Aktie in 12 Monaten' + (num(p.kurs) > 0 ? ' (' + pct(di.summe / num(p.kurs) * 100, false, 1) + ')' : '') + (di.naechste ? ', nächste voraussichtlich ' + monatText(di.naechste.tag) : '') + '</dd></div>' : '') +
          (es !== null && ein > 0 ? '<div class="ganz"><dt>Seit dem ersten Kauf, nur Kurs</dt><dd>Aktie <span class="' + cls(ke / ein - 1) + '">' + pct((ke / ein - 1) * 100, true, 1) + '</span>, Welt-ETF <span class="' + cls(es) + '">' + pct(es * 100, true, 1) + '</span></dd></div>' : '');
      })() +
      '</dl></details>' +
      '<div class="reihe"><button type="button" class="pri" data-act="pruefen" data-symbol="' + esc(p.symbol) + '">Prüfen: kaufen oder verkaufen?</button>' +
      (inhaber() ? '<button type="button" data-act="order" data-art="kauf" data-wid="' + id + '">Bei George gehandelt? Eintragen</button>' : '') + '</div>' +
      '</article>';
  }
  function vDepot() {
    var s = summen(), pos = bestand(), alt = veraltet(), tag = s.vortag ? s.heute / s.vortag * 100 : null;
    divLaden(pos.map(function (p) { return p.symbol; })); etfLaden(); termineLaden();
    var ev = pos.length && pos.every(function (p) { return etfSeit(p) !== null && num(p.kaufwert_eur) > 0; }) ? pos.reduce(function (a, p) { a.k += num(p.kaufwert_eur); a.w += num(p.wert_eur); a.e += num(p.kaufwert_eur) * (1 + etfSeit(p)); return a; }, { k: 0, w: 0, e: 0 }) : null;
    var beob = S.pos.filter(function (p) { return !(num(p.stueck) > 0) && p.beobachten; });
    var meine = {}; S.pos.forEach(function (p) { if ((num(p.stueck) > 0 || p.beobachten) && PLATZ[p.boerse]) meine[PLATZ[p.boerse]] = true; });
    var bzAlle = L.boersen(new Date()), bz = bzAlle.filter(function (b) { return meine[b.id]; });
    if (!bz.length) bz = bzAlle;
    var gp = goldPos();
    return {
      band: '<div class="oben"><h1>Depot</h1><button type="button" class="rund' + (S.dreht ? ' dreht' : '') + '" data-act="aktualisieren" aria-label="Kurse jetzt aktualisieren"><svg viewBox="0 0 24 24">' + IC.neu + '</svg></button></div>' +
        '<div class="gross">' + eur(s.wert) + '</div>' +
        (pos.length ? '<div class="zeile"><span class="chip">' + eur(s.gv, 1) + ' / ' + pct(s.kosten ? s.gv / s.kosten * 100 : 0) + '</span><span>seit Kauf inkl. Spesen</span></div>' +
          (tag === null ? '' : '<div class="zeile"><span>Heute ' + eur(s.heute, 1) + ' (' + pct(tag) + ')</span></div>') +
          (ev ? '<div class="zeile"><span>Seit Kauf, nur Kurse: Depot ' + pct((ev.w / ev.k - 1) * 100, true, 1) + ', Welt-ETF ' + pct((ev.e / ev.k - 1) * 100, true, 1) + '</span></div>' : '') : '') +
        (gp && num(gp.stueck) > 0 && gp.wert_eur ? '<div class="zeile"><span>Dazu Gold ' + eur(gp.wert_eur) + ', zusammen ' + eur(s.wert + gp.wert_eur) + '</span></div>' : '') +
        '<div class="zeile"><span>' + esc(L.boersenKurz(bz)) + '</span></div>',
      main: (alt ? '<p class="hinweis warn">' + esc(alt) + '</p>' : '') +
        (inhaber() ? '' : '<p class="hinweis">Du liest mit. Orders, Alarme und Konditionen ändert nur der Inhaber des Depots.</p>') +
        (pos.length ? pos.map(karte).join('') : '<div class="card"><h3>Noch keine Position</h3><p class="mut" style="margin:0">' + (inhaber() ? 'Lies unten eine Abrechnung aus George ein oder trag einen Kauf von Hand ein.' : 'Sobald ein Kauf eingetragen ist, erscheint er hier.') + '</p></div>') +
        goldKarte(gp) +
        (beob.length || inhaber() ? '<section class="card"><h3>Beobachtungsliste</h3>' +
          (beob.length ? beob.map(function (p) {
            var t = p.kurs !== null && p.kurs !== undefined && num(p.vortag_eur) ? (num(p.kurs_eur) / num(p.vortag_eur) - 1) * 100 : null;
            return '<div class="eintrag"><button type="button" class="nackt" data-act="pruefen" data-symbol="' + esc(p.symbol) + '" aria-label="' + esc(p.name) + ' prüfen"><span><b>' + esc(p.name) + '</b><span class="mut">' + esc(platzStand(p)) + '</span></span></button>' +
              '<div class="rechts"><span class="nw" style="text-align:right"><b>' + (p.kurs === null || p.kurs === undefined ? 'Kein Kurs' : L.geld(p.kurs, p.waehrung)) + '</b>' + (t === null ? '' : '<br><span class="' + cls(t) + '">' + pct(t) + '</span>') + '</span>' +
              (inhaber() ? '<button type="button" class="klein" data-act="beob-weg" data-id="' + esc(p.wertpapier_id) + '" aria-label="' + esc(p.name) + ' von der Beobachtungsliste nehmen">Entfernen</button>' : '') + '</div></div>';
          }).join('') : '<p class="mut" style="margin:0">Aktien, die du im Auge behalten willst, ohne sie zu besitzen. Für sie gelten dieselben Kurswarnungen.</p>') +
          (inhaber() ? '<div class="reihe"><button type="button" data-act="beob">Aktie beobachten</button></div>' : '') + '</section>' : '') +
        (inhaber() ? '<section class="card"><h3>Order eintragen</h3><p class="mut" style="margin-top:0">Nach jedem Kauf oder Verkauf in George: Abrechnung als PDF einlesen oder die Order von Hand eintragen.</p>' +
          '<label for="pdf-in">Abrechnung aus George (PDF)<input type="file" id="pdf-in" accept="application/pdf,.pdf"></label>' +
          '<div class="reihe"><button type="button" data-act="order" data-art="kauf">Von Hand eintragen</button></div></section>' : '') +
        '<p class="note">Kurse aus Wien und von Xetra kommen etwa 15 Minuten verzögert, US-Kurse fast in Echtzeit. Die App rechnet und warnt, sie ist keine Anlageberatung.</p>'
    };
  }

  /* ---------- Rechner ---------- */
  function rechne(boerse) {
    var r = S.rechner;
    return L.rechner({ betrag: r.betrag, boerse: boerse || r.boerse, wochen: r.wochen, ziel: r.ziel, depotwert: summen().wert, genutzt: S.genutzt, k: kond() });
  }
  function vRechner() {
    var r = S.rechner;
    return {
      breit: true,
      band: '<h1>Spesenrechner</h1><p>Was Kauf und späterer Verkauf kosten und wie weit der Kurs steigen muss.</p>',
      main: '<div class="rechner"><section class="card"><p class="feld">Börse</p><div class="seg" role="group" aria-label="Börse">' +
        ['WIEN', 'XETRA', 'NYSE', 'NASDAQ'].map(function (b) { return '<button type="button" data-boerse="' + b + '" aria-pressed="' + (r.boerse === b) + '">' + BOERSEN[b] + '</button>'; }).join('') + '</div>' +
        '<label for="r-betrag" class="mt">Betrag (Kurswert) €<input id="r-betrag" type="number" min="0" step="100" inputmode="decimal" value="' + esc(r.betrag) + '"></label>' +
        '<div class="betraege">' + [1000, 2000, 5000, 10000, 20000].map(function (a) { return '<button type="button" data-betrag="' + a + '">' + nf(a, 0) + '</button>'; }).join('') + '</div>' +
        '<label for="r-wochen" class="mt">Haltedauer: <b id="r-wochen-t"></b><input id="r-wochen" type="range" min="1" max="26" step="1" value="' + esc(r.wochen) + '"></label>' +
        '<label for="r-ziel" class="mt">Angenommener Kursanstieg: <b id="r-ziel-t"></b><input id="r-ziel" type="range" min="0.5" max="20" step="0.5" value="' + esc(r.ziel) + '"></label></section>' +
        '<section class="card" id="r-aus" aria-live="polite"></section></div>' +
        '<section class="card"><h3>Gleicher Betrag an anderen Börsen</h3><div class="rollen"><table id="r-tab"></table></div><p class="mut" style="margin-bottom:0">USA inklusive Devisenprovision für Hin- und Rücktausch. Die Spesen für Xetra und USA sind Schätzwerte, bis die erste Abrechnung von dort vorliegt.</p></section>',
      nach: rechnerAus
    };
  }
  function rechnerAus() {
    var r = S.rechner, k = kond(), x = rechne(), minus = x.netto < 0, wo = r.wochen + (num(r.wochen) === 1 ? ' Woche' : ' Wochen');
    if (!$('#r-aus')) return;
    $('#r-wochen-t').textContent = wo; $('#r-ziel-t').textContent = pct(r.ziel);
    var teile = [['Spesen Kauf und Verkauf', x.kauf + x.verkauf, 't1'], ['Depotgebühr anteilig', x.dep, 't2'], ['KESt ' + nf(k.kest, 1) + ' %', x.steuer, 't3'], [minus ? 'Ergebnis' : 'Bleibt dir', x.netto, 't4']];
    $('#r-aus').innerHTML = '<p class="mut" style="margin:0">Nötiger Kursanstieg, damit du nach Spesen' + (k.depot_einrechnen === false ? '' : ', Depotgebühr') + ' und KESt bei null bist</p><div class="ergebnis">' + pct(x.noetig) + '</div>' +
      '<p style="margin:0">Bei ' + pct(r.ziel) + ' in ' + wo + ' sind das ' + eur(x.gewinn) + ' Kursgewinn. ' + (minus ? 'Es bleibt ein <b class="neg">Verlust von ' + eur(-x.netto) + '</b>.' : 'Davon bleiben dir <b class="pos">' + eur(x.netto) + '</b>.') + '</p>' +
      '<div class="balken" role="img" aria-label="Aufteilung des Kursgewinns">' + (minus ? '<span class="t1" style="width:100%"></span>' : teile.map(function (t) { return '<span class="' + t[2] + '" style="width:' + (x.gewinn > 0 ? Math.max(0, t[1]) / x.gewinn * 100 : 0) + '%"></span>'; }).join('')) + '</div>' +
      '<div class="legende">' + teile.map(function (t) { return '<i class="' + t[2] + '"></i><span>' + t[0] + '</span><b class="' + (t[2] === 't4' ? cls(t[1]) : '') + '">' + eur(t[1]) + '</b>'; }).join('') + '</div>' +
      '<p class="mut mt" style="margin-bottom:0">Freikontingent ' + new Date().getFullYear() + ': ' + nf(S.genutzt, 0) + ' von ' + nf(k.frei, 0) + ' Orders genutzt. Der Kauf wäre Nr. ' + x.nb + ', der Verkauf Nr. ' + x.ns +
      (x.ns > k.frei ? '. Ab Nr. ' + (num(k.frei) + 1) + ' kostet jede Order ' + eur(k.eigen_fix) + ' plus ' + nf(k.eigen_pct) + ' %.' : ', beide ohne Bankentgelt, nur fremde Spesen.') + '</p>' +
      '<div class="kontingent"><i style="width:' + Math.min(100, k.frei ? S.genutzt / k.frei * 100 : 100) + '%"></i></div>';
    $('#r-tab').innerHTML = '<thead><tr><th>Börse</th><th>Kauf und Verkauf</th><th>Nötiger Anstieg</th></tr></thead><tbody>' +
      [['Wien', 'WIEN'], ['Xetra', 'XETRA'], ['USA', 'NYSE']].map(function (z) {
        var y = rechne(z[1]), da = z[1] === r.boerse || (z[1] === 'NYSE' && r.boerse === 'NASDAQ');
        return '<tr' + (da ? ' class="gewaehlt"' : '') + '><td>' + z[0] + '</td><td>' + eur(y.hinZurueck) + '</td><td>' + pct(y.noetig) + '</td></tr>';
      }).join('') + '</tbody>';
  }

  /* ---------- Alarme ---------- */
  function alarmText(a, p) {
    var kz = (p && S.kz[p.symbol]) || {}, w = p && p.waehrung;
    if (a.art === 'unter') return 'Kurs fällt unter ' + L.geld(a.wert, w);
    if (a.art === 'ueber') return 'Kurs steigt über ' + L.geld(a.wert, w);
    if (a.art === 'breakeven') return 'Break-even wird erreicht' + (p && p.breakeven_eur ? ', derzeit bei ' + eur(p.breakeven_eur) : '');
    if (a.art === 'verlust') return 'Verlust seit Kauf übersteigt ' + eur(a.wert);
    var auto = a.wert === null || a.wert === undefined, s = a.art === 'tagessturz' ? L.schwelleTag(num(kz.sigma_tag)) : L.schwelleWoche(num(kz.sigma_tag));
    return (a.art === 'tagessturz' ? 'Sturz an einem Tag um ' : 'Rutsch über 5 Handelstage um ') + nf(auto ? s : a.wert, 1) + '\u00a0% oder mehr' + (auto ? '<div class="mut">Schwelle folgt der Schwankung ' + (p && p.symbol === GOLD ? 'des Goldkurses' : 'der Aktie') + '</div>' : '');
  }
  function vAlarme() {
    var zeilen = mitGold().map(function (p) {
      var al = S.alarme.filter(function (a) { return String(a.wertpapier_id) === String(p.wertpapier_id); });
      if (!al.length) return '';
      return '<h4>' + esc(p.name) + '</h4>' + al.map(function (a) {
        var fest = a.art !== 'tagessturz' && a.art !== 'wochenrutsch';
        return '<div class="eintrag"><div>' + alarmText(a, p) +
          (a.ausgeloest_am ? '<div class="ausgeloest">' + (fest ? 'Ausgelöst ' : 'Zuletzt ausgelöst ') + esc(L.zeit(a.ausgeloest_am)) + (a.ausgeloest_kurs ? ' bei ' + L.geld(a.ausgeloest_kurs, p.waehrung) : '') + '</div>' : '') +
          (!inhaber() && !a.aktiv ? '<div class="mut">ausgeschaltet</div>' : '') + '</div>' +
          (inhaber() ? '<div class="rechts">' + (a.ausgeloest_am && fest ? '<button type="button" class="klein" data-act="scharf" data-id="' + esc(a.id) + '">Wieder scharf</button>' : '<label class="haken klein"><input type="checkbox" data-aktiv="' + esc(a.id) + '"' + (a.aktiv ? ' checked' : '') + '>an</label>') +
            '<button type="button" class="klein" data-act="alarm-weg" data-id="' + esc(a.id) + '" aria-label="Warnung löschen">Löschen</button></div>' : '') + '</div>';
      }).join('');
    }).join('');
    var alle = mitGold(), push = { an: 'Mitteilungen sind auf diesem Gerät eingeschaltet.', aus: 'Auf diesem Gerät kommen noch keine Mitteilungen an.', gesperrt: 'Mitteilungen sind für diese App in den Einstellungen des Geräts gesperrt.', fehlt: 'Dieses Gerät kann so keine Mitteilungen empfangen. Auf dem iPhone: die App über „Teilen“ zum Home-Bildschirm hinzufügen und von dort öffnen.', unbekannt: 'Prüfe Mitteilungen …' }[S.push];
    return {
      band: '<h1>Alarme</h1><p>Warnungen kommen als Mitteilung auf jedes Handy, das sich dafür anmeldet.</p>',
      main: '<section class="card"><h3>Mitteilungen</h3><p style="margin:0">' + push + '</p><div class="reihe">' +
        (S.push === 'aus' ? '<button type="button" class="pri" data-act="push-an">Mitteilungen einschalten</button>' : '') +
        (S.push === 'an' ? '<button type="button" data-act="push-probe">Probe schicken</button>' : '') + '</div></section>' +
        '<section class="card warnungen"><h3>Warnungen</h3>' + (zeilen || '<p class="mut" style="margin:0">Noch keine Warnung eingerichtet.</p>') + '</section>' +
        (inhaber() && alle.length ? '<section class="card"><h3>Neue Warnung</h3><form id="alarmform" class="zwei" novalidate>' +
          '<label class="ganz" for="a-wid">' + (S.goldWp ? 'Aktie oder Gold' : 'Aktie') + '<select id="a-wid">' + alle.map(function (p) { return '<option value="' + esc(p.wertpapier_id) + '">' + esc(p.name) + '</option>'; }).join('') + '</select></label>' +
          '<label class="ganz" for="a-art">Warnen, wenn<select id="a-art">' + Object.keys(ARTEN).map(function (k) { return '<option value="' + k + '">' + ARTEN[k] + '</option>'; }).join('') + '</select></label>' +
          '<label class="ganz" for="a-wert"><span id="a-wert-t">Kurs</span><input id="a-wert" type="number" min="0" step="0.01" inputmode="decimal"></label>' +
          '<p class="ganz fehler" id="a-fehler" aria-live="polite"></p><div class="ganz"><button class="pri" type="submit">Warnung anlegen</button></div></form></section>' : '') +
        '<section class="card" id="meldungen"><h3>Letzte Meldungen</h3>' + (S.meldungen.length ? S.meldungen.map(function (m) {
          return '<div class="eintrag"><div><b>' + esc(m.titel) + '</b><div>' + esc(m.text) + '</div><div class="mut">' + esc(L.zeit(m.zeit)) + '</div></div></div>';
        }).join('') : '<p class="mut" style="margin:0">Bisher hat keine Warnung ausgelöst.</p>') + '</section>',
      nach: function () {
        var neuste = S.meldungen[0] ? S.meldungen[0].id : 0;
        try { localStorage.setItem('aktien:gesehen', String(neuste)); } catch (e) { /* egal */ }
        if (S.push === 'unbekannt') pushStand().then(function (st) { S.push = st; if (S.view === 'alarme') render(); });
      }
    };
  }
  function ungelesen() {
    var g = 0; try { g = Number(localStorage.getItem('aktien:gesehen')) || 0; } catch (e) { /* egal */ }
    return !!S.meldungen[0] && S.meldungen[0].id > g;
  }

  /* ---------- Mehr: Konditionen, Buchungen, Konto ---------- */
  var FELDER = [
    ['Freikontingent', [['frei', 'Orders ohne Bankentgelt pro Jahr'], ['_genutzt', 'Davon heuer schon genutzt']], 'Bis zu dieser Zahl fallen nur fremde Spesen an. Die App zählt jede eingetragene Order mit; stimmt der Stand nicht, hier richtigstellen.'],
    ['Bankentgelt über dem Freikontingent', [['eigen_fix', 'Fix €'], ['eigen_pct', '% vom Kurswert']], ''],
    ['Fremde Spesen Wien', [['wien_fix', 'Fix €'], ['wien_pct', '% vom Kurswert']], 'Bestätigt durch die Abrechnung vom 18.09.2026.'],
    ['Fremde Spesen Xetra', [['xetra_fix', 'Fix €'], ['xetra_pct', '% vom Kurswert'], ['xetra_min', 'Mindestens €']], 'Schätzwert, bis die erste Abrechnung von Xetra vorliegt.'],
    ['USA (NYSE, NASDAQ)', [['us_fix', 'Fremde Spesen fix €'], ['us_pct', '% vom Kurswert'], ['devisen', 'Devisenprovision je Umtausch €']], 'Schätzwerte, bis die erste US-Abrechnung vorliegt.'],
    ['Depotführung', [['depot_pct', '% pro Monat vom Depotwert'], ['depot_min', 'Mindestens € pro Monat'], ['ust', 'Umsatzsteuer %']], ''],
    ['Steuer', [['kest', 'KESt %']], 'Spesen und Depotgebühr senken die KESt nicht: Im Privatvermögen zählt nur die Differenz zwischen Kauf- und Verkaufskurs.']
  ];

  /* ---------- Logbuch: Wie oft lag die App richtig? (public.logbuch_bericht) ---------- */
  async function logbuchLaden() {
    if (S.logbuchLaedt || (S.logbuch && Date.now() - S.logbuch.geholt < 600000)) return;
    S.logbuchLaedt = true;
    try { var r = await sb.rpc('logbuch_bericht'); if (r.error) throw r.error; S.logbuch = { d: r.data || {}, geholt: Date.now() }; }
    catch (e) { S.logbuch = { d: null, fehler: true, geholt: Date.now() }; }
    S.logbuchLaedt = false;
    if (S.view === 'mehr') render();
  }
  function logbuchKarte() {
    logbuchLaden();
    var kopf = '<section class="card"><h2>Logbuch: Wie oft lag die App richtig?</h2>';
    if (!S.logbuch) return kopf + '<p class="mut" style="margin:8px 0 0">Lade …</p></section>';
    var d = S.logbuch.d;
    if (!d) return kopf + '<p class="mut" style="margin:8px 0 0">Das Logbuch konnte nicht geladen werden.</p></section>';
    var p100 = function (x) { return hat(x) ? String(Math.round(num(x) * 100)) : '–'; };
    var ab = function (tage, monat) { var t = d.lagebild_seit ? new Date(d.lagebild_seit + 'T12:00:00') : new Date(); t.setDate(t.getDate() + tage); return monat ? monatText(t.toISOString().slice(0, 10)) : tagText(t); };
    var REIHE = ['bis 53', '54 bis 56', 'ab 57'], lb = (d.lagebild20 || []).filter(function (z) { return z.n > 0; }).sort(function (x, y) { return REIHE.indexOf(x.stufe) - REIHE.indexOf(y.stufe); });
    var lbHtml = lb.length
      ? '<table class="probe"><thead><tr><th>Lagebild sagte</th><th>Fälle</th><th>Wirklich höher</th></tr></thead><tbody>' +
        lb.map(function (z) { return '<tr><td>' + esc(z.stufe) + '</td><td>' + nf(z.n, 0) + '</td><td><b>' + p100(z.hoeher) + '</b></td></tr>'; }).join('') + '</tbody></table>'
      : '<p class="mut" style="margin:4px 0 0">Noch keine Ergebnisse. Die ersten kommen 20 Handelstage nach dem Start, also ab etwa ' + esc(ab(29)) + '. Für 6 Monate ab ' + esc(ab(183, true)) + '.</p>';
    var sp = (d.spruenge || []).filter(function (z) { return z.n5 > 0; });
    var spHtml = sp.length
      ? '<table class="probe"><thead><tr><th>Grund</th><th>Fälle</th><th>Höher</th><th>Alle</th><th>Mitte</th></tr></thead><tbody>' +
        sp.map(function (z) { return '<tr><td>' + esc(z.grund) + '</td><td>' + nf(z.n5, 0) + '</td><td><b>' + p100(z.hoeher5) + '</b></td><td>' + p100(z.alle5) + '</td><td class="' + cls(z.mitte5) + '">' + (hat(z.mitte5) ? pct(z.mitte5 * 100, true, 1) : '–') + '</td></tr>'; }).join('') + '</tbody></table>' +
        '<p class="mut" style="margin:6px 0 0">5 Handelstage nach dem Sprung, Zahlen je 100 Fälle. „Alle“ sind alle Aktien der Liste an denselben Tagen, „Mitte“ ist der mittlere Kursverlauf.</p>'
      : '<p class="mut" style="margin:4px 0 0">' + ((d.spruenge || []).length ? 'Gesammelt: ' + (d.spruenge || []).reduce(function (a, z) { return a + z.n; }, 0) + ' Sprünge. Ergebnisse kommen 5 Handelstage danach.' : 'Die App sammelt Sprünge ab dem ersten Handelstag. Ergebnisse kommen 5 Handelstage danach.') + '</p>';
    var hw = d.hinweise || {};
    var hwHtml = hw.n20 > 0
      ? '<p style="margin:4px 0 0">' + nf(hw.n20, 0) + ' Hinweise mit Ergebnis: 20 Handelstage später standen <b>' + p100(hw.hoeher20) + ' von 100</b> höher, in der Mitte ' + (hat(hw.mitte20) ? '<b class="' + cls(hw.mitte20) + '">' + pct(hw.mitte20 * 100, true, 1) + '</b>' : '–') + '.</p>'
      : '<p class="mut" style="margin:4px 0 0">Noch keine Ergebnisse.</p>';
    return kopf + '<p style="margin:8px 0 0">Die App schreibt jede Einschätzung mit und trägt nach, was danach wirklich geschah: das Lagebild jeder Aktie an jedem Tag, jeden Sprung und jeden Hinweis „Stark gestiegen“.' +
      (d.seit ? ' Gesammelt seit ' + esc(L.datum(d.seit)) + ': ' + nf(d.anzahl, 0) + ' Einschätzungen.' : '') + '</p>' +
      '<h3 class="mt">Lagebild nach 20 Handelstagen</h3><div class="rollen">' + lbHtml + '</div>' + (lb.length ? '<p class="mut" style="margin:6px 0 0">Zahlen je 100 Fälle. Liegt „wirklich höher“ nahe bei dem, was das Lagebild sagte, stimmen die Zahlen der App.</p>' : '') +
      '<h3 class="mt">Sprünge</h3><div class="rollen">' + spHtml + '</div>' +
      '<h3 class="mt">Stark gestiegen</h3>' + hwHtml +
      '<p class="mut" style="margin:12px 0 0">Kleine Zahlen schwanken stark: Bei 60 Fällen kann die wahre Zahl um etwa 13 Punkte daneben liegen, bei 500 Fällen um etwa 4. Die Regeln ändern wir nur, wenn eine Verbesserung auch in einem neuen Zeitraum hält.</p></section>';
  }

  function vMehr() {
    var k = kond(), ro2 = inhaber() ? '' : ' disabled', dv = summen().wert, m = L.depotMonat(dv, k);
    var kondHtml = FELDER.map(function (f) {
      return '<h3 class="mt">' + f[0] + '</h3><div class="zwei">' + f[1].map(function (x) {
        var v = x[0] === '_genutzt' ? S.genutzt : k[x[0]];
        return '<label for="k-' + x[0] + '">' + x[1] + '<input id="k-' + x[0] + '" type="number" step="any" min="0" inputmode="decimal" data-k="' + x[0] + '" value="' + esc(v) + '"' + ro2 + '></label>';
      }).join('') + '</div>' + (f[0] === 'Depotführung' && dv > 0 ? '<p class="mut" style="margin-bottom:0">Beim heutigen Depotwert sind das ca. ' + eur(m) + ' im Monat und ' + eur(m * 12) + ' im Jahr.</p>' : '') + (f[2] ? '<p class="mut" style="margin-bottom:0">' + f[2] + '</p>' : '');
    }).join('');
    var buch = S.trades.map(function (t) {
      var p = wp(t.wertpapier_id);
      return '<div class="eintrag"><div><b>' + (t.art === 'kauf' ? 'Kauf' : 'Verkauf') + ' ' + esc(p ? p.name : '') + '</b><div>' + nf(t.stueck, num(t.stueck) % 1 ? 2 : 0) + ' Stück zu ' + L.geld(t.kurs, t.waehrung) + ', Spesen ' + eur(t.spesen_eur) + (num(t.kest_eur) ? ', KESt ' + eur(t.kest_eur) : '') + '</div>' +
        '<div class="mut">' + esc(L.datum(t.datum)) + (t.quelle === 'pdf' ? ', aus Abrechnung' : ', von Hand') + (t.auftragsnr ? ', Auftrag ' + esc(t.auftragsnr) : '') + '</div></div>' +
        (inhaber() ? '<div class="rechts"><button type="button" class="klein" data-act="trade-weg" data-id="' + esc(t.id) + '">Löschen</button></div>' : '') + '</div>';
    }).join('');
    return {
      band: '<h1>Mehr</h1><p>Konditionen, Handelszeiten, Buchungen und dein Zugang.</p>',
      main: '<section class="card"><h2>Konditionen</h2><p class="mut" style="margin:4px 0 10px">' + esc(k.fassung || '') + '</p>' +
        '<p style="margin:0">Freikontingent ' + new Date().getFullYear() + ': ' + nf(S.genutzt, 0) + ' von ' + nf(k.frei, 0) + ' Orders genutzt, ' + nf(Math.max(0, num(k.frei) - S.genutzt), 0) + ' frei.</p>' +
        '<div class="kontingent"><i style="width:' + Math.min(100, k.frei ? S.genutzt / k.frei * 100 : 100) + '%"></i></div>' +
        '<details class="mehr" data-offen="kond"' + (S.offen.kond ? ' open' : '') + '><summary>' + (inhaber() ? 'Alle Sätze ansehen und ändern' : 'Alle Sätze ansehen') + '</summary><form id="kondform" novalidate>' + kondHtml +
        '<label class="haken mt" for="k-dep"><input type="checkbox" id="k-dep"' + (k.depot_einrechnen === false ? '' : ' checked') + ro2 + '>Depotgebühr in Break-even und Rechner einrechnen</label>' +
        (inhaber() ? '<div class="reihe"><button class="pri" type="submit">Konditionen speichern</button></div>' : '') + '</form></details></section>' +
        zeitenKarte(L.boersen(new Date())) + logbuchKarte() +
        '<nav class="card liste" aria-label="Werkzeuge"><a class="zeile" href="#rechner">Spesenrechner<span aria-hidden="true">›</span></a></nav>' +
        '<section class="card"><h2>Buchungen</h2>' + (buch || '<p class="mut" style="margin:8px 0 0">Noch keine Order eingetragen.</p>') + '</section>' +
        '<section class="card"><h2>Zugang</h2><p style="margin:8px 0 0">Angemeldet als ' + esc(S.sitzung.user.email || '') + (inhaber() ? '' : ', nur lesen') + '.</p>' +
        '<div class="reihe"><button type="button" data-act="passwort">Passwort ändern</button><button type="button" data-act="abmelden">Abmelden</button></div>' +
        '<p class="mut" style="margin-bottom:0">Version ' + VERSION + '</p></section>'
    };
  }

  /* ---------- Markt: wie sich die Bereiche entwickelt haben ---------- */
  var ZEITRAUM = { m21: '1 Monat', m126: '6 Monate', m252: '12 Monate' };
  function mitte(a) { if (!a.length) return null; a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
  var hat = function (v) { return v !== null && v !== undefined; };
  async function marktLaden() {
    if (S.marktLaedt) return;
    S.marktLaedt = true;
    try {
      var r = await Promise.all([q(sb.from('markt').select('symbol,name,region,sektor,waehrung,herkunft,aufgenommen').neq('region', 'Index').limit(1000)), q(sb.from('markt_stand').select('*').limit(1000)),
        q(sb.from('hinweise').select('*').order('tag', { ascending: false }).limit(300)).catch(function () { return []; })]);
      var st = {}; r[1].forEach(function (x) { st[x.symbol] = x; });
      S.markt = r[0].map(function (m) { return Object.assign({}, m, st[m.symbol] || {}); }).filter(function (m) { return m.tag; });
      S.hinweise = r[2] || [];
    } catch (e) { S.markt = []; toast('Die Marktdaten konnten nicht geladen werden: ' + meldung(e)); }
    S.marktLaedt = false;
    if (S.view === 'markt' || S.view === 'pruefen') render();
  }
  /* Kopfzeile einer Aktie in den Marktlisten: Antippen führt zum Lagebild */
  function aktieKopf(m, v, zeit) {
    return '<button type="button" class="nackt z1" data-act="pruefen" data-symbol="' + esc(m.symbol) + '"' + (zeit ? ' data-zeit="' + zeit + '"' : '') + '><b>' + esc(m.name || m.symbol) + '</b><span class="nw ' + (hat(v) ? cls(v) : 'mut') + '"><b>' + (hat(v) ? pct(v * 100, true, 1) : 'zu neu') + '</b></span></button>';
  }
  /* Hinweise "stark gestiegen" und was danach daraus wurde (Probelauf ohne Geld).
     Vergleichswerte aus der Rückrechnung über 20 Jahre (3.868 Fälle, Stand 30.11.2026). */
  var LANG20 = { hoeher: 53, ab15: 14, minus15: 8 };
  function hinweisKarte() {
    var mk = {}; (S.markt || []).forEach(function (m) { mk[m.symbol] = m; });
    var alle = (S.hinweise || []).filter(function (h) { return mk[h.symbol]; });
    if (!alle.length) return '';
    var zeile = function (h) {
      var m = mk[h.symbol], seit = h.start_kurs && m.kurs ? (num(m.kurs) / num(h.start_kurs) - 1) * 100 : null;
      return '<div class="aktie">' + aktieKopf(m, h.m21, 'm1') + '<div class="z2"><span class="mut">' + (h.start_tag ? 'Meldung am ' + esc(L.datum(h.start_tag).slice(0, 6)) + ' bei ' + L.geld(h.start_kurs, m.waehrung) + (seit === null ? '' : ', seither <b class="' + cls(seit) + ' nw">' + pct(seit, true, 1) + '</b>') : 'Neu nach dem Schlusskurs vom ' + esc(L.datum(h.tag).slice(0, 6)) + ' bei ' + L.geld(h.kurs, m.waehrung)) + '</span></div></div>';
    };
    var stat = function (feld, vgl) {
      var a = alle.filter(function (h) { return hat(h[feld]); }); if (!a.length) return null;
      var sum = function (f) { return a.reduce(function (x, h) { return x + num(h[f]); }, 0) / a.length * 100; };
      return { n: a.length, hoeher: a.filter(function (h) { return h[feld] > 0; }).length, mittel: sum(feld), alle: sum(vgl) };
    };
    var s5 = stat('nach5', 'alle5'), s20 = stat('nach20', 'alle20'), erste = alle[alle.length - 1].tag;
    var tz = function (t, x) { return x ? '<tr><td>' + t + '</td><td>' + x.hoeher + ' von ' + x.n + '</td><td class="' + cls(x.mittel) + '"><b>' + pct(x.mittel, true, 1) + '</b></td><td>' + pct(x.alle, true, 1) + '</td></tr>' : ''; };
    return '<section class="card"><h3>Stark gestiegen</h3><p class="mut" style="margin:-4px 0 6px">25 % oder mehr in einem Monat. Ein Hinweis zum Ansehen, kein Kaufsignal.</p>' +
      alle.slice(0, 5).map(zeile).join('') +
      (alle.length > 5 ? '<details class="mehr" data-offen="hinw"' + (S.offen.hinw ? ' open' : '') + '><summary>Alle ' + alle.length + ' seit ' + esc(L.datum(erste)) + '</summary>' + alle.slice(5).map(zeile).join('') + '</details>' : '') +
      (s5 ? '<h4>Probelauf: Was wurde daraus?</h4><div class="rollen"><table class="probe"><thead><tr><th>Danach</th><th>Höher</th><th>Im Schnitt</th><th>Alle Aktien</th></tr></thead><tbody>' + tz('5 Tage', s5) + tz('20 Tage', s20) + '</tbody></table></div>' +
        '<p class="mut" style="margin:8px 0 0">Gemessen in Handelstagen ab dem Schlusskurs des Tages, an dem die Meldung kommt. „Alle Aktien“ ist der Durchschnitt der Liste im selben Zeitraum. ' +
        'Zum Vergleich aus 20 Jahren: Nach 20 Tagen standen ' + LANG20.hoeher + ' von 100 höher, ' + LANG20.ab15 + ' von 100 schafften 15 % oder mehr, ' + LANG20.minus15 + ' von 100 verloren 15 % oder mehr.</p>' : '') + '</section>';
  }
  function vMarkt() {
    var o = S.mk, kopf = '<h1>Markt</h1><p>' + (o.art === 'etf' ? 'Die ETFs der App nach Themen.' : 'Wie sich die Bereiche entwickelt haben.') + '</p>';
    if (o.art === 'etf') return vMarktEtf(kopf);
    if (!S.markt) { marktLaden(); return { band: kopf, main: '<p class="lade" style="padding-top:60px">Lade …</p>' }; }
    var liste = S.markt.filter(function (m) { return o.gruppe === 'alle' || (o.gruppe === 'us') === (m.region === 'USA' || m.region === 'Welt'); });
    var sek = {}; liste.forEach(function (m) { (sek[m.sektor] = sek[m.sektor] || []).push(m); });
    var zeilen = Object.keys(sek).map(function (name) {
      var a = sek[name], t = a.filter(function (m) { return hat(m.trend200); });
      return { name: name, n: a.length, mitte: mitte(a.map(function (m) { return m[o.zeit]; }).filter(hat)), ueber: t.filter(function (m) { return m.trend200 > 0; }).length, mitTrend: t.length,
        vorn: a.filter(function (m) { return m.punkte >= 18; }).length, hinten: a.filter(function (m) { return hat(m.punkte) && m.punkte <= 6; }).length, aktien: a };
    }).filter(function (z) { return z.mitte !== null; }).sort(function (x, y) { return y.mitte - x.mitte; });
    var max = Math.max.apply(null, zeilen.map(function (z) { return Math.abs(z.mitte); }).concat(0.01));
    var stand = liste.reduce(function (d, m) { return m.tag > d ? m.tag : d; }, '');
    var seg = function (attr, werte, aktiv, label) { return '<div class="seg" role="group" aria-label="' + label + '">' + Object.keys(werte).map(function (k) { return '<button type="button" data-' + attr + '="' + k + '" aria-pressed="' + (aktiv === k) + '">' + werte[k] + '</button>'; }).join('') + '</div>'; };
    var imDepot = {}; S.pos.forEach(function (p) { if (num(p.stueck) > 0 || p.beobachten) { imDepot[p.symbol] = true; if (p.isin) imDepot[p.isin] = true; } });
    var vor30 = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    var neuDa = function (m) { return m.herkunft && m.herkunft !== 'liste' && m.aufgenommen >= vor30; };
    var neue = liste.filter(neuDa).sort(function (x, y) { return x.aufgenommen < y.aufgenommen ? 1 : -1; }).slice(0, 12);
    return {
      band: kopf,
      main: '<section class="card">' + artWahl() + '</section><section class="card"><p class="feld">Zeitraum</p>' + seg('zeit', ZEITRAUM, o.zeit, 'Zeitraum') +
        '<p class="feld mt">Börsen</p>' + seg('gruppe', { alle: 'Alle', eu: 'Europa', us: 'USA' }, o.gruppe, 'Börsen') + '</section>' +
        sprungMarktKarte() +
        termineMarktKarte() +
        hinweisKarte() +
        (neue.length ? '<section class="card"><details data-offen="neu"' + (S.offen.neu ? ' open' : '') + '><summary><h3>Neu in der Liste</h3> <span class="mut">' + neue.length + ' Aktien</span></summary><div style="margin-top:10px">' + neue.map(function (m) {
          return '<div class="aktie">' + aktieKopf(m, m[o.zeit]) +
            '<div class="z2"><span class="mut">' + esc(m.sektor) + ', ' + (m.herkunft === 'neu' ? 'neu an der Börse' : 'fiel mit hohem Umsatz oder starkem Tagesgewinn auf') + '</span></div></div>';
        }).join('') + '<p class="mut" style="margin:6px 0 0">Die Zahl rechts ist die Veränderung über ' + ZEITRAUM[o.zeit] + '. Tipp eine Aktie an, um ihr Lagebild zu sehen. Aufgenommen heißt nur: Die Aktie wird ab jetzt mitverfolgt.</p></div></details></section>' : '') +
        '<section class="card"><h3>Bereiche, ' + ZEITRAUM[o.zeit] + '</h3>' + (zeilen.length ? zeilen.map(function (z) {
          var offen = o.offen === z.name, w = Math.abs(z.mitte) / max * 50;
          return '<button type="button" class="bereich" data-sektor="' + esc(z.name) + '" aria-expanded="' + offen + '">' +
            '<span class="kopf"><b>' + esc(z.name) + '</b><span class="wert ' + cls(z.mitte) + '">' + pct(z.mitte * 100, true, 1) + '</span></span>' +
            '<span class="zweig"><i class="' + (z.mitte < 0 ? 'minus' : 'plus') + '" style="width:' + w.toFixed(1) + '%"></i></span>' +
            '<span class="mut">' + z.ueber + ' von ' + z.mitTrend + ' im Aufwärtstrend, ' + z.vorn + ' vorne, ' + z.hinten + ' hinten</span></button>' +
            (offen ? '<div class="aktienliste">' + z.aktien.slice().sort(function (x, y) { return (hat(y[o.zeit]) ? y[o.zeit] : -9) - (hat(x[o.zeit]) ? x[o.zeit] : -9); }).map(function (m) {
              var v = m[o.zeit];
              return '<div class="aktie">' + aktieKopf(m, v) +
                '<div class="z2"><span class="mut">' + esc(m.region) + (hat(m.trend200) ? (m.trend200 > 0 ? ', im Aufwärtstrend' : ', im Abwärtstrend') : '') + (m.punkte >= 18 ? ', vorne' : hat(m.punkte) && m.punkte <= 6 ? ', hinten' : '') + (neuDa(m) ? ', neu in der Liste' : '') + '</span>' +
                (inhaber() && !imDepot[m.symbol] ? '<button type="button" class="text" data-act="markt-beob" data-symbol="' + esc(m.symbol) + '" aria-label="' + esc(m.name || m.symbol) + ' beobachten">Beobachten</button>' : imDepot[m.symbol] ? '<span class="mut">im Depot oder beobachtet</span>' : '') + '</div></div>';
            }).join('') + '</div>' : '');
        }).join('') : '<p class="mut" style="margin:0">Für diese Auswahl gibt es noch keine Daten.</p>') + '</section>' +
        '<p class="note">' + liste.length + ' Aktien, Schlusskurse vom ' + esc(L.datum(stand)) + '. Die Zahl je Bereich ist der mittlere Wert seiner Aktien: Die Hälfte lag darüber, die Hälfte darunter. ' +
        'Aufwärtstrend heißt: Der Kurs liegt über seinem Schnitt der letzten 200 Tage. „Vorne“ und „hinten“ heißt: besonders starker oder schwacher Trend und Schwung im Vergleich zu den anderen Aktien. ' +
        'Unter „USA“ stehen auch Firmen aus Asien und anderen Ländern, die dort gehandelt werden. Alles zeigt, was bisher gelaufen ist, und ist keine Vorhersage.</p>'
    };
  }

  /* ---------- Prüfen: Lagebild zu einer Aktie ----------
     Zeigt Tatsachen und Häufigkeiten aus der Rückrechnung über 20 Jahre und rechnet die Kosten. Es gibt keine Empfehlung. */
  var STUFEN = ['hinten', 'schwach', 'gut', 'vorn'];
  var STUFE_TEXT = { vorn: 'vorne', gut: 'oberes Mittelfeld', schwach: 'unteres Mittelfeld', hinten: 'hinten' };
  function stufeVon(pk) { return !hat(pk) ? null : pk >= 18 ? 'vorn' : pk >= 14 ? 'gut' : pk >= 7 ? 'schwach' : 'hinten'; }
  function gruppeVon(m) { return m.region === 'USA' || m.region === 'Welt' ? 'US' : 'EU'; }
  function boerseVon(sym, waehrung) { return /\.VI$/.test(sym) ? 'WIEN' : /\.DE$/.test(sym) ? 'XETRA' : waehrung === 'USD' || sym.indexOf('.') < 0 ? 'NYSE' : 'XETRA'; }
  /* Marktlage: Aufwärtstrend, Abwärtstrend oder knapp an der Grenze (weniger als 2 % Abstand zum 200-Tage-Schnitt) */
  function marktStand(ml) { return !ml || !hat(ml.abstand) ? null : ml.abstand >= 0.02 ? 'auf' : ml.abstand <= -0.02 ? 'ab' : 'kippe'; }
  function pz(x, d) { return pct(x * 100, true, d === undefined ? 0 : d); }
  function v100(x) { return Math.round(x * 100); }
  function tagText(d) { return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + d.getFullYear(); }
  async function lageLaden() {
    if (S.lageLaedt) return;
    S.lageLaedt = true;
    try {
      var r = await Promise.all([q(sb.from('marktlage').select('*')), q(sb.from('haeufigkeit').select('*'))]), ml = {}, hk = {};
      (r[0] || []).forEach(function (x) { ml[x.gruppe] = x; });
      (r[1] || []).forEach(function (x) { hk[x.gruppe + (x.oben ? '+' : '-') + x.stufe] = x; });
      S.lage = { ml: ml, hk: hk };
    } catch (e) { S.lage = { ml: {}, hk: {} }; toast('Die Marktlage konnte nicht geladen werden: ' + meldung(e)); }
    S.lageLaedt = false;
    if (S.view === 'pruefen') render();
  }
  function wahl(sym, name, unter) {
    return '<button type="button" class="nackt wahl" data-act="pruefen" data-symbol="' + esc(sym) + '"><span><b>' + esc(name) + '</b><span class="mut">' + esc(unter) + '</span></span><span class="pfeil" aria-hidden="true">›</span></button>';
  }
  function pruefTreffer() {
    var el = $('#p-treffer'); if (!el) return;
    var s = (S.pr.such || '').trim().toLowerCase();
    if (s.length < 2) { el.innerHTML = ''; return; }
    if (!S.markt) { el.innerHTML = '<p class="mut" style="margin:10px 0 0">Lade …</p>'; return; }
    var te = (S.el || []).filter(function (e) { return e.name.toLowerCase().indexOf(s) >= 0 || e.symbol.toLowerCase().indexOf(s) === 0 || e.isin.toLowerCase().indexOf(s) === 0; });
    var t = S.markt.filter(function (m) { return (m.name || '').toLowerCase().indexOf(s) >= 0 || m.symbol.toLowerCase().indexOf(s) === 0; })
      .sort(function (a, b) { return ((a.name || '').toLowerCase().indexOf(s) === 0 ? 0 : 1) - ((b.name || '').toLowerCase().indexOf(s) === 0 ? 0 : 1); }).slice(0, 8);
    el.innerHTML = t.length || te.length ? te.map(function (e) { return wahl(e.symbol, etfKurz(e.name), 'ETF ' + e.thema + ', ' + nf(e.ter, 2) + ' % im Jahr'); }).join('') + t.map(function (m) { return wahl(m.symbol, m.name || m.symbol, m.sektor + ', ' + m.region); }).join('')
      : '<p class="mut" style="margin:10px 0 0">Nicht in der Marktliste. Ein Lagebild gibt es vorerst nur für die ' + S.markt.length + ' Aktien dieser Liste. Beobachten kannst du jede Aktie: im Depot unter „Aktie beobachten“.</p>';
  }
  function pruefStart() {
    var dep = bestand(), beob = S.pos.filter(function (p) { return !(num(p.stueck) > 0) && p.beobachten; });
    return {
      band: '<h1>Prüfen</h1><p>Das Lagebild zu einer Aktie oder einem ETF, bevor du kaufst oder verkaufst.</p>',
      main: '<section class="card"><label for="p-such">Aktie oder ETF suchen<input id="p-such" type="search" autocomplete="off" placeholder="Name, Kürzel oder ISIN" value="' + esc(S.pr.such) + '"></label><div id="p-treffer" class="wahlliste"></div></section>' +
        (dep.length ? '<section class="card"><h3>Im Depot</h3><div class="wahlliste">' + dep.map(function (p) { return wahl(p.symbol, p.name, nf(p.stueck, num(p.stueck) % 1 ? 2 : 0) + ' Stück'); }).join('') + '</div></section>' : '') +
        (beob.length ? '<section class="card"><h3>Beobachtungsliste</h3><div class="wahlliste">' + beob.map(function (p) { return wahl(p.symbol, p.name, platzStand(p)); }).join('') + '</div></section>' : '') +
        (S.el && S.el.length ? '<section class="card"><h3>ETFs</h3><div class="wahlliste">' + S.el.map(function (e) { return wahl(e.symbol, etfKurz(e.name), 'ETF ' + e.thema + ', ' + nf(e.ter, 2) + ' % im Jahr'); }).join('') + '</div></section>' : '') +
        '<nav class="card liste" aria-label="Weitere Wege"><a class="zeile" href="#markt">Im Markt nach Bereichen stöbern<span aria-hidden="true">›</span></a><a class="zeile" href="#rechner">Nur Spesen rechnen<span aria-hidden="true">›</span></a></nav>' +
        '<p class="note">Du bekommst die Lage der Aktie, die Marktlage, was in 20 Jahren in ähnlicher Lage geschah, und was Kauf und Verkauf kosten. Die App rechnet und zeigt, sie gibt keine Empfehlung.</p>',
      nach: pruefTreffer
    };
  }

  /* ---------- Sprünge während der Handelszeit ---------- */
  /* Der Server prüft werktags alle 5 Minuten alle Aktien der Liste (private.markt_live) und schreibt Sprünge nach public.spruenge. */
  async function spruengeLaden() {
    if (S.spruengeLaedt || (S.spruenge && Date.now() - (S.spruengeZeit || 0) < 300000)) return;
    S.spruengeLaedt = true;
    try {
      S.spruenge = await q(sb.from('spruenge').select('id,symbol,tag,zeit,richtung,regel,kurs,vortag,prozent15,prozent_tag,faktor,grund').gte('tag', isoVor(10)).order('zeit', { ascending: false }).limit(300));
    } catch (e) { if (!S.spruenge) S.spruenge = []; }
    S.spruengeZeit = Date.now(); S.spruengeLaedt = false;
    if (S.view === 'markt' || S.view === 'pruefen') render();
  }
  async function intraLaden(sym) {
    var d = S.intra[sym];
    if (d && (d.laedt || Date.now() - (d.geholt || 0) < 300000)) return;
    S.intra[sym] = Object.assign({}, d || {}, { laedt: true });
    try { S.intra[sym] = Object.assign((await q(sb.from('kurse').select('symbol,kurs,vortag,zeit,verlauf,zeiten').eq('symbol', sym).maybeSingle())) || {}, { geholt: Date.now() }); }
    catch (e) { S.intra[sym] = { fehler: true, geholt: Date.now() }; }
    if (S.view === 'pruefen' && S.pr.symbol === sym) render();
  }
  function uhr(t) { return new Date(typeof t === 'number' ? t * 1000 : t).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna' }); }
  function kurzname(n) { return String(n || '').replace(/,?\s+(Inc\.?|Incorporated|Corporation|Corp\.?|Company|Co\.|Holdings?|Group|AG|SE|N\.V\.|NV|S\.A\.|SA|plc|PLC|Ltd\.?|Limited|Aktiengesellschaft)\.?$/i, '').trim(); }
  function letzterSprungTag() { return (S.spruenge || []).reduce(function (d, s) { return s.tag > d ? s.tag : d; }, ''); }
  function sprungVon(sym) {
    var t = letzterSprungTag();
    return (S.spruenge || []).filter(function (s) { return s.symbol === sym && s.tag === t; }).sort(function (a, b) { return a.zeit < b.zeit ? -1 : 1; })[0] || null;
  }
  function sprungWas(s) { return s.regel === '15min' ? pct(s.prozent15 * 100, true, 1) + ' in 15 Minuten' : pct(s.prozent_tag * 100, true, 1) + ' zum Vortag'; }
  function sprungGrundKurz(s) {
    var g = s.grund || {};
    if (g.meldung) return esc(g.meldung.art);
    if (g.markt) return 'ganzer Markt';
    if (g.branche && g.branche.length) return 'Branche: ' + esc(g.branche.slice(0, 2).map(kurzname).join(', '));
    return s.grund ? 'kein Grund gefunden' : 'Grund wird gesucht';
  }
  /* Prüfliste zu einem Sprung: Grund, Handel, Monat davor, Trend */
  function sprungListe(s) {
    var g = s.grund || {}, z = [];
    var grund = g.meldung ? esc(g.meldung.art) + ', Mitteilung an die US-Börsenaufsicht vom ' + esc(tagKurz(g.meldung.datum)) + (g.meldung.link ? ' <a class="quelle" href="' + esc(g.meldung.link) + '" target="_blank" rel="noopener">ansehen</a>' : '')
      : g.markt ? 'Der ganze Markt bewegt sich mit (' + esc(g.am_tag) + ' Aktien mit Sprung)'
      : g.branche && g.branche.length ? 'Die Branche bewegt sich mit: ' + esc(g.branche.map(kurzname).join(', '))
      : s.grund ? 'Kein Grund gefunden' + (g.news ? ', siehe Schlagzeilen' : '') : 'Wird gerade gesucht';
    z.push(['Grund', grund]);
    if (g.meldung && g.branche && g.branche.length) z.push(['Branche', 'Ebenfalls: ' + esc(g.branche.map(kurzname).join(', '))]);
    if (hat(g.volumen)) z.push(['Handel', 'bisher ' + nf(g.volumen, 1) + '-mal so viel wie üblich']);
    if (hat(g.lauf20)) z.push(['Monat davor', '<span class="' + cls(g.lauf20) + '">' + pct(g.lauf20 * 100, true, 0) + '</span>' + (g.lauf20 > 0.2 ? ', schon stark gestiegen' : '')]);
    if (hat(g.trend)) z.push(['Trend', g.trend ? 'über dem Schnitt der letzten 200 Tage' : 'unter dem Schnitt der letzten 200 Tage']);
    return '<dl class="kv pruef">' + z.map(function (x) { return '<div class="ganz"><dt>' + x[0] + '</dt><dd>' + x[1] + '</dd></div>'; }).join('') + '</dl>';
  }
  function schlagzeilen(s, max) {
    var n = ((s.grund || {}).news || []).slice(0, max || 3);
    return n.length ? '<ul class="news">' + n.map(function (x) { return '<li><a href="' + esc(x.l) + '" target="_blank" rel="noopener" lang="en">' + esc(x.t) + '</a> <span class="mut nw">' + esc(x.q || '') + (x.z ? ', ' + esc(tagKurz(new Date(x.z * 1000).toISOString().slice(0, 10))) + ' ' + uhr(x.z) : '') + '</span></li>'; }).join('') + '</ul>' : '';
  }
  var SPRUNG_EINORDNUNG = 'Aus 20 Jahren: 5 Handelstage nach großen Tagessprüngen stand der Kurs in 49 bis 52 von 100 Fällen höher, an irgendeinem Tag in 53 bis 54. ' +
    'Mit viel Handel waren es 52 bis 55, wenn die Aktie vorher schon 20 % gestiegen war, 45 bis 48. Information, kein Kaufsignal.';
  function sprungMarktKarte() {
    spruengeLaden();
    if (!S.spruenge) return '';
    var t = letzterSprungTag();
    if (!t) return '<section class="card"><h3>Sprünge</h3><p class="mut" style="margin:0">Noch keine. Werktags während der Handelszeit prüft die App alle 5 Minuten alle Aktien der Liste.</p></section>';
    var mk = {}; (S.markt || []).forEach(function (m) { mk[m.symbol] = m; });
    var a = S.spruenge.filter(function (s) { return s.tag === t; }).sort(function (x, y) { return x.zeit < y.zeit ? -1 : 1; });
    var auf = a.filter(function (s) { return s.richtung === 'auf'; });
    var zeile = function (s) {
      var m = mk[s.symbol] || { symbol: s.symbol, name: s.symbol };
      var erste = ((s.grund || {}).news || [])[0];
      return '<div class="aktie">' + aktieKopf(m, s.prozent_tag, 'h') +
        '<div class="z2"><span class="mut">' + uhr(s.zeit) + ' Uhr, ' + sprungWas(s) + '. ' + sprungGrundKurz(s) + (hat((s.grund || {}).volumen) ? ', Handel ' + nf(s.grund.volumen, 1) + '-fach' : '') + '</span></div>' +
        (erste ? '<p class="z3"><a href="' + esc(erste.l) + '" target="_blank" rel="noopener" lang="en">' + esc(erste.t) + '</a></p>' : '') + '</div>';
    };
    return '<section class="card"><h3>' + (t === L.heute() ? 'Sprünge heute' : 'Sprünge am ' + esc(tagKurz(t))) + '</h3>' +
      (auf.length >= 15 ? '<p class="hinweis" style="margin:4px 0 8px">Heute sind ungewöhnlich viele Aktien gleichzeitig gesprungen. Das ist eine Bewegung des ganzen Markts, einzelne Mitteilungen kamen dazu nicht.</p>' : '') +
      a.slice(0, 6).map(zeile).join('') +
      (a.length > 6 ? '<details class="mehr" data-offen="spr"' + (S.offen.spr ? ' open' : '') + '><summary>Weitere ' + (a.length - 6) + ' anzeigen</summary>' + a.slice(6).map(zeile).join('') + '</details>' : '') +
      '<p class="mut" style="margin:10px 0 0">Sprung heißt: für diese Aktie ungewöhnlich stark, 8-mal so viel wie sonst in 15 Minuten oder 3-mal so viel wie an einem üblichen Tag. ' +
      'Aufs Handy kommen deine eigenen Aktien immer, auch wenn sie fallen, von den anderen höchstens 3 am Tag. Information, kein Kaufsignal.</p></section>';
  }
  function sprungLageKarte(sym) {
    var s = sprungVon(sym);
    if (!s) return '';
    return '<section class="card sprung"><h3>' + (s.richtung === 'auf' ? 'Sprung nach oben ' : 'Starker Fall ') + (s.tag === L.heute() ? 'heute' : 'am ' + esc(tagKurz(s.tag))) + ' um ' + uhr(s.zeit) + '</h3>' +
      '<p style="margin:0"><b class="' + cls(s.richtung === 'auf' ? 1 : -1) + '">' + sprungWas(s) + '</b>' + (s.regel === '15min' ? ', ' + pct(s.prozent_tag * 100, true, 1) + ' zum Vortag' : '') + '</p>' +
      sprungListe(s) + schlagzeilen(s, 3) + '<p class="mut" style="margin:10px 0 0">' + SPRUNG_EINORDNUNG + '</p></section>';
  }
  /* Tagesverlauf im 5-Minuten-Takt aus public.kurse */
  function intraTeil(sym, waehrung, kid) {
    intraLaden(sym);
    var d = S.intra[sym];
    delete S.kpts[kid];
    if (!d || (d.laedt && !d.verlauf)) return '<div class="kurve leer"><span class="mut">Lade …</span></div>';
    var v = d.verlauf || [], zt = d.zeiten || [], pts = [];
    for (var i = 0; i < v.length && i < zt.length; i++) if (v[i] !== null && zt[i]) pts.push({ k: num(v[i]), uhr: uhr(num(zt[i])), sec: num(zt[i]) });
    if (pts.length < 2 || !(num(d.vortag) > 0)) return '<p class="mut" style="margin:12px 0 0">' + (d.fehler ? 'Der Tagesverlauf konnte nicht geladen werden.' : etfVon(sym) ? 'Für diesen ETF gibt es noch keinen Tagesverlauf. Auf der Beobachtungsliste kommen während der Handelszeit laufend Kurse.' : 'Für diese Aktie gibt es noch keinen Tagesverlauf. Während der Handelszeit kommt alle 5 Minuten ein neuer Kurs.') + '</p>';
    var vt = num(d.vortag), werte = pts.map(function (x) { return x.k; }), lo = Math.min.apply(null, werte.concat(vt)), hi = Math.max.apply(null, werte.concat(vt));
    var rand = (hi - lo) * 0.08 || hi * 0.01; lo -= rand; hi += rand;
    var n = pts.length, X = function (j) { return j / (n - 1) * 600; }, Y = function (w) { return 200 - (w - lo) / (hi - lo) * 200; };
    var linie = 'M' + pts.map(function (x, j) { return X(j).toFixed(1) + ' ' + Y(x.k).toFixed(1); }).join('L');
    var tag = new Date(pts[0].sec * 1000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' }), heute = tag === L.heute();
    var s = sprungVon(sym), iS = -1;
    if (s && s.tag === tag) { var ts = new Date(s.zeit).getTime() / 1000; pts.some(function (x, j) { if (x.sec >= ts) { iS = j; return true; } return false; }); }
    var letzt = pts[n - 1], ver = letzt.k / vt - 1;
    var info = '<b class="' + cls(ver) + '">' + pct(ver * 100, true, 1) + '</b> ' + (heute ? 'heute' : 'am ' + esc(tagKurz(tag))) + ' <span class="mut nw">Vortag ' + L.geld(vt, waehrung) + ', ' + (heute ? 'zuletzt ' : 'Schluss ') + L.geld(letzt.k, waehrung) + ' um ' + letzt.uhr + '</span>';
    S.kpts[kid] = { pts: pts.map(function (x) { return { k: x.k, uhr: x.uhr }; }), lo: lo, hi: hi, w: waehrung, kk: null, ref: vt, info: info };
    return '<p class="kinfo" id="ki-' + kid + '" aria-live="polite">' + info + '</p>' +
      '<div class="kurve" data-kid="' + kid + '" role="img" aria-label="Tagesverlauf: Vortag ' + L.geld(vt, waehrung) + ', ' + (heute ? 'zuletzt ' : 'Schluss ') + L.geld(letzt.k, waehrung) + '">' +
      '<svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true"><path class="flaeche" d="' + linie + 'L600 200L0 200Z"/>' +
      '<path class="vortag" d="M0 ' + Y(vt).toFixed(1) + 'H600"/>' + (iS >= 0 ? '<path class="sprungzeit" d="M' + X(iS).toFixed(1) + ' 0V200"/>' : '') +
      '<path class="linie" d="' + linie + '"/></svg><i class="kstrich" hidden></i><i class="kpunkt" hidden></i></div>' +
      '<div class="kurve-t"><span>' + pts[0].uhr + '</span><span>' + letzt.uhr + '</span></div>' +
      '<p class="mut kleg"><svg class="leg-kauf" viewBox="0 0 24 4" aria-hidden="true"><path d="M0 2H24"/></svg><span>Schlusskurs vom Vortag.' + (iS >= 0 ? ' Die senkrechte Linie zeigt, wann der Sprung erkannt wurde.' : '') +
      ' Kurse im 5-Minuten-Takt, Wiener Zeit' + (/\.(VI|DE)$/.test(sym) ? ', etwa 15 Minuten verzögert' : '') + '.</span></p>';
  }
  /* Wann ist es passiert: die größten Tagesbewegungen im gewählten Zeitraum */
  function groessteBewegungen(pts, z) {
    if (z !== 'm1' && z !== 'm6') return '';
    var tb = [];
    for (var i = 1; i < pts.length; i++) if (!pts[i].live && pts[i - 1].k > 0) tb.push({ tag: pts[i].tag, r: pts[i].k / pts[i - 1].k - 1 });
    if (tb.length < 3) return '';
    tb.sort(function (a, b) { return Math.abs(b.r) - Math.abs(a.r); });
    tb = tb.slice(0, 3).sort(function (a, b) { return a.tag < b.tag ? -1 : 1; });
    return '<p style="margin:10px 0 0">Größte Tagesbewegungen: ' + tb.map(function (x) { return esc(tagKurz(x.tag)) + ' <b class="' + cls(x.r) + ' nw">' + pct(x.r * 100, true, 1) + '</b>'; }).join(', ') + '.</p>';
  }

  /* ---------- Kursverlauf im Lagebild: 1 Monat bis 5 Jahre, mit Kaufkurs ---------- */
  var KZEIT = { kauf: ['Seit Kauf', null, 'seit deinem Kauf'], m1: ['1 Monat', 31, 'im letzten Monat'], m6: ['6 Monate', 183, 'in 6 Monaten'], j1: ['1 Jahr', 366, 'in 12 Monaten'], j5: ['5 Jahre', 1830, 'in 5 Jahren'] };
  /* Euro/Dollar-Kurse, um einen Kaufkurs in die Währung der Kurve umzurechnen */
  async function fxLaden() {
    if (S.fx) return;
    S.fx = { laedt: true };
    try {
      var r = await q(sb.from('kurs_tage').select('tag,schluss').eq('symbol', 'EURUSD=X').gte('tag', isoVor(KZEIT.j5[1] + 7)).order('tag', { ascending: false }).limit(1000));
      var m = {}; (r || []).forEach(function (x) { if (num(x.schluss) > 0) m[x.tag] = num(x.schluss); });
      S.fx = { tage: Object.keys(m).sort(), m: m };
    } catch (e) { S.fx = { tage: [], m: {}, fehler: true }; }
    if (S.view === 'depot' || S.view === 'pruefen') render();
  }
  function fxAm(tag) {
    if (!S.fx || !S.fx.tage) return null;
    var t = S.fx.tage, best = null;
    for (var i = 0; i < t.length && t[i] <= tag; i++) best = t[i];
    return best ? S.fx.m[best] : t.length ? S.fx.m[t[0]] : null;
  }
  async function kurveLaden(sym) {
    if (S.kurve[sym]) return;
    S.kurve[sym] = { laedt: true, rows: [] };
    try {
      /* Der Server gibt höchstens 1.000 Zeilen auf einmal; 5 Jahre sind rund 1.260 Handelstage */
      var basis = function () { return sb.from('kurs_tage').select('tag,schluss').eq('symbol', sym).gte('tag', isoVor(KZEIT.j5[1] + 7)).order('tag', { ascending: false }); };
      var r = await Promise.all([q(basis().range(0, 999)), q(basis().range(1000, 1999))]);
      S.kurve[sym] = { rows: (r[0] || []).concat(r[1] || []).filter(function (x) { return num(x.schluss) > 0; }).reverse().map(function (x) { return { tag: x.tag, k: num(x.schluss) }; }) };
    } catch (e) { S.kurve[sym] = { rows: [], fehler: true }; }
    if (S.view === 'depot' || (S.view === 'pruefen' && S.pr.symbol === sym)) render();
  }
  /* Durchschnittlicher Kaufkurs in der Währung der Aktie (aus den eigenen Käufen) */
  /* Ein Kurs ist in Euro, wenn Stück mal Kurs den Kurswert in Euro ergibt (die Abrechnung kann eine andere Währung nennen) */
  function kursWaehrung(t) {
    var kw = num(t.kurswert_eur), roh = num(t.stueck) * num(t.kurs);
    return kw > 0 && roh > 0 && Math.abs(roh / kw - 1) < 0.01 ? 'EUR' : (t.waehrung || 'EUR');
  }
  function kaufkurs(p) {
    if (!p || !(num(p.stueck) > 0)) return null;
    if (p.gold) return num(p.einstand);
    var st = 0, w = 0, ziel = p.waehrung || 'EUR', fehlt = false;
    (S.trades || []).forEach(function (t) {
      if (String(t.wertpapier_id) !== String(p.wertpapier_id) || t.art !== 'kauf') return;
      var k = num(t.kurs), von = kursWaehrung(t);
      if (von !== ziel) {
        fxLaden(); var fx = fxAm(t.datum);
        if (!fx) { fehlt = true; return; }
        k = von === 'EUR' && ziel === 'USD' ? k * fx : von === 'USD' && ziel === 'EUR' ? k / fx : NaN;
        if (!(k > 0)) { fehlt = true; return; }
      }
      st += num(t.stueck); w += num(t.stueck) * k;
    });
    return st > 0 && !fehlt ? w / st : null;
  }
  /* Kursverlauf als Baustein: kid unterscheidet mehrere Kurven auf einer Seite, kompakt für die Depotkarte */
  function kurveTeil(sym, p, waehrung, kurs, live, z, kid, kompakt) {
    kurveLaden(sym);
    var kd = S.kurve[sym], hoehe = kompakt ? ' style="height:130px"' : '';
    delete S.kpts[kid];
    if (!kd || kd.laedt) return '<div class="kurve leer"' + hoehe + '><span class="mut">Lade …</span></div>';
    var seitKauf = z === 'kauf' && p && p.erster_kauf, kk0 = seitKauf ? kaufkurs(p) : null;
    if (seitKauf && !kk0) return '<p class="mut" style="margin:12px 0 0">' + (S.fx && S.fx.laedt ? 'Lade …' : 'Für diese Position fehlt ein Kaufkurs aus einer Abrechnung.') + '</p>';
    var ab = seitKauf ? p.erster_kauf : isoVor(KZEIT[z][1]), heute = L.heute();
    /* Gold wird oft in mehreren Teilen gekauft: Dort beginnt „Seit Kauf“ beim Goldkurs vom ersten Kauftag, der eigene Schnitt ist nur die Linie */
    var vomKaufkurs = seitKauf && !p.gold;
    if (seitKauf && p.gold) ab = kd.rows.reduce(function (t, r) { return r.tag <= p.erster_kauf ? r.tag : t; }, ab);
    var pts = kd.rows.filter(function (r) { return vomKaufkurs ? r.tag > ab : r.tag >= ab; });
    /* Seit Kauf beginnt die Kurve beim eigenen Kaufkurs; danach folgen die Schlusskurse */
    if (vomKaufkurs) pts = [{ tag: ab, k: kk0, kauf: true }].concat(pts);
    if (live && kurs > 0) {
      if (pts.length && pts[pts.length - 1].tag === heute && !pts[pts.length - 1].kauf) pts[pts.length - 1] = { tag: heute, k: kurs, live: true };
      else if (pts.length) pts = pts.concat([{ tag: heute, k: kurs, live: true }]);
    }
    if (pts.length < 2) return '<p class="mut" style="margin:12px 0 0">' + (kd.fehler ? 'Der Kursverlauf konnte nicht geladen werden.' : 'Für diesen Zeitraum gibt es noch keine Kurse.') + '</p>';
    var kk = kaufkurs(p), werte = pts.map(function (x) { return x.k; }), lo = Math.min.apply(null, werte), hi = Math.max.apply(null, werte);
    /* Höchster und tiefster Kurs nur aus Börsenkursen, nicht aus dem eigenen Kaufkurs am Anfang */
    var iHoch = -1, iTief = -1;
    pts.forEach(function (x, i) { if (x.kauf && pts.length > 2) return; if (iHoch < 0 || x.k > pts[iHoch].k) iHoch = i; if (iTief < 0 || x.k < pts[iTief].k) iTief = i; });
    if (kk) { lo = Math.min(lo, kk); hi = Math.max(hi, kk); }
    var rand = (hi - lo) * 0.08 || hi * 0.02; lo -= rand; hi += rand;
    var n = pts.length, X = function (i) { return i / (n - 1) * 600; }, Y = function (v) { return 200 - (v - lo) / (hi - lo) * 200; };
    var linie = 'M' + pts.map(function (x, i) { return X(i).toFixed(1) + ' ' + Y(x.k).toFixed(1); }).join('L');
    var iKauf = -1;
    if (p && p.erster_kauf && p.erster_kauf >= pts[0].tag) pts.some(function (x, i) { if (x.tag >= p.erster_kauf) { iKauf = i; return true; } return false; });
    var v = pts[n - 1].k / pts[0].k - 1, dat = function (t) { return L.datum(t); };
    var info = '<b class="' + cls(v) + '">' + pct(v * 100, true, 1) + '</b> ' + (seitKauf ? (p.gold ? 'Goldkurs seit deinem ersten Kauf am ' + esc(dat(p.erster_kauf)) : 'seit deinem Kauf am ' + esc(dat(ab))) : KZEIT[z][2]) + ' <span class="mut nw">von ' + (vomKaufkurs ? 'Kaufkurs ' : '') + L.geld(pts[0].k, waehrung) + ' auf ' + L.geld(pts[n - 1].k, waehrung) + '</span>';
    var tageSeit = vomKaufkurs ? pts.filter(function (x) { return !x.kauf && !x.live; }).length : 0;
    var kurzHinweis = vomKaufkurs && tageSeit < 5 ? '<p class="mut" style="margin:6px 0 0">' + (tageSeit === 0 ? 'Der Kauf ist ganz frisch, die Kurve zeigt nur deinen Kaufkurs und den Kurs jetzt.' : 'Erst ' + (tageSeit === 1 ? 'ein Handelstag' : tageSeit + ' Handelstage') + ' seit dem Kauf, die Kurve ist noch kurz.') + '</p>' : '';
    var waehrHinweis = seitKauf && waehrung === 'USD' ? '<p class="mut" style="margin:6px 0 0">Kurve in Dollar; dein Kaufkurs in Euro ist zum Kurs vom Kauftag umgerechnet. In Euro kann das Ergebnis wegen des Wechselkurses anders aussehen.</p>' : '';
    S.kpts[kid] = { pts: pts, lo: lo, hi: hi, w: waehrung, kk: kk, info: info };
    return '<p class="kinfo" id="ki-' + kid + '" aria-live="polite">' + info + '</p>' +
      '<div class="kurve" data-kid="' + kid + '"' + hoehe + ' role="img" aria-label="Kursverlauf ' + KZEIT[z][0] + ': von ' + L.geld(pts[0].k, waehrung) + ' auf ' + L.geld(pts[n - 1].k, waehrung) + '">' +
      '<svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true"><path class="flaeche" d="' + linie + 'L600 200L0 200Z"/>' +
      (kk ? '<path class="kauf" d="M0 ' + Y(kk).toFixed(1) + 'H600"/>' : '') + (iKauf > 0 ? '<path class="kaufdatum" d="M' + X(iKauf).toFixed(1) + ' 0V200"/>' : '') +
      '<path class="linie" d="' + linie + '"/></svg>' +
      '<span class="kmarke" style="left:' + (iHoch / (n - 1) * 100).toFixed(1) + '%;top:' + (Y(pts[iHoch].k) / 2).toFixed(1) + '%"></span>' +
      '<span class="kmarke" style="left:' + (iTief / (n - 1) * 100).toFixed(1) + '%;top:' + (Y(pts[iTief].k) / 2).toFixed(1) + '%"></span>' +
      '<i class="kstrich" hidden></i><i class="kpunkt" hidden></i></div>' +
      '<div class="kurve-t"><span>' + dat(pts[0].tag) + '</span><span>' + (pts[n - 1].live ? 'jetzt' : dat(pts[n - 1].tag)) + '</span></div>' +
      (kompakt
        ? '<p class="mut kleg">' + (kk ? '<svg class="leg-kauf" viewBox="0 0 24 4" aria-hidden="true"><path d="M0 2H24"/></svg>' : '') + '<span>' + (kk ? 'Dein Kaufkurs ' + L.geld(kk, waehrung) + '. ' : '') + 'Höchster Kurs ' + L.geld(pts[iHoch].k, waehrung) + ', tiefster ' + L.geld(pts[iTief].k, waehrung) + '.</span></p>' + kurzHinweis + waehrHinweis
        : '<dl class="kv" style="margin-top:10px"><div><dt>Höchster Kurs</dt><dd>' + L.geld(pts[iHoch].k, waehrung) + ' <span class="mut nw">am ' + dat(pts[iHoch].tag) + '</span></dd></div>' +
          '<div><dt>Tiefster Kurs</dt><dd>' + L.geld(pts[iTief].k, waehrung) + ' <span class="mut nw">am ' + dat(pts[iTief].tag) + '</span></dd></div></dl>' +
          groessteBewegungen(pts, z) +
          (kk ? '<p class="mut kleg"><svg class="leg-kauf" viewBox="0 0 24 4" aria-hidden="true"><path d="M0 2H24"/></svg>Dein Kaufkurs ' + L.geld(kk, waehrung) + (iKauf > 0 ? '. Die senkrechte Linie ist dein Kaufdatum.' : '') + '</p>' : '') + kurzHinweis + waehrHinweis +
          '<p class="mut" style="margin:6px 0 0">Mit dem Finger über die Kurve fahren, um den Kurs an einem Tag zu sehen. Schlusskurse der Börse' + (live ? ', der letzte Punkt ist der aktuelle Kurs' : '') + '.</p>');
  }
  function kurveKarte(sym, p, waehrung, kurs, live) {
    var mitKauf = !!(p && num(p.stueck) > 0 && p.erster_kauf);
    var sp = sprungVon(sym), z = S.pr.zeit === 'h' || (KZEIT[S.pr.zeit] && (S.pr.zeit !== 'kauf' || mitKauf)) ? S.pr.zeit : sp && sp.tag === L.heute() ? 'h' : 'm6';
    var wahl = [['h', 'Heute', 'Heute']].concat(mitKauf ? [['kauf', 'Kauf', 'Seit deinem Kauf']] : [], [['m1', '1 M', '1 Monat'], ['m6', '6 M', '6 Monate'], ['j1', '1 J', '1 Jahr'], ['j5', '5 J', '5 Jahre']]);
    return '<section class="card"><h3>Kursverlauf</h3><div class="seg zeitwahl" role="group" aria-label="Zeitraum">' +
      wahl.map(function (w) { return '<button type="button" data-kzeit="' + w[0] + '" aria-pressed="' + (w[0] === z) + '" aria-label="' + w[2] + '">' + w[1] + '</button>'; }).join('') + '</div>' +
      (z === 'h' ? intraTeil(sym, waehrung, 'lagebild') : kurveTeil(sym, p, waehrung, kurs, live, z, 'lagebild', false)) + '</section>';
  }
  /* Mit Finger oder Maus den Kurs an einem Tag zeigen; gilt für alle Kurven der Seite */
  function kurvenFinger() {
    app.querySelectorAll('.kurve[data-kid]').forEach(function (el) {
      var c = S.kpts[el.dataset.kid], info = document.getElementById('ki-' + el.dataset.kid); if (!c || !info) return;
      var pkt = el.querySelector('.kpunkt'), str = el.querySelector('.kstrich');
      var zeige = function (e) {
        var r = el.getBoundingClientRect(), f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), i = Math.round(f * (c.pts.length - 1)), x = c.pts[i];
        var xp = i / (c.pts.length - 1) * 100, yp = (1 - (x.k - c.lo) / (c.hi - c.lo)) * 100;
        pkt.hidden = false; str.hidden = false; pkt.style.left = xp + '%'; str.style.left = xp + '%'; pkt.style.top = yp + '%';
        var gg = c.kk ? x.k / c.kk - 1 : null;
        info.innerHTML = x.uhr ? '<b>' + L.geld(x.k, c.w) + '</b> um ' + x.uhr + (c.ref ? ' <span class="mut nw">' + pct((x.k / c.ref - 1) * 100, true, 1) + ' zum Vortag</span>' : '')
          : '<b>' + L.geld(x.k, c.w) + '</b> ' + (x.live ? 'jetzt' : 'am ' + L.datum(x.tag)) + (gg !== null ? ' <span class="mut nw">' + pct(gg * 100, true, 1) + ' zu deinem Kaufkurs</span>' : '');
      };
      var weg = function () { pkt.hidden = true; str.hidden = true; info.innerHTML = c.info; };
      el.addEventListener('pointerdown', zeige);
      el.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse' || e.buttons) zeige(e); });
      el.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') weg(); });
      el.addEventListener('pointercancel', weg);
    });
  }

  /* ---------- Verkauf durchrechnen: jetzt verkaufen gegen weiter halten ---------- */
  /* Ergebnis seit dem Kauf, wenn alle Stück zum Kurs pe (Euro) verkauft werden; wie public.netto_bei in der Datenbank */
  function ergebnisBei(p, pe, nr, extraDep) {
    var k = kond(), v = num(p.stueck) * pe, sp = L.order(v, p.boerse, nr, k), st = Math.max(0, v - num(p.kaufwert_eur)) * k.kest / 100;
    var dep = (k.depot_einrechnen === false ? 0 : num(p.depotgebuehr_eur) + (extraDep || 0));
    return { kurswert: v, spesen: sp, kest: st, erloes: v - sp - st, ergebnis: v - sp - num(p.kaufwert_eur) - num(p.kaufspesen_eur) - dep - st };
  }
  function verkaufKarte(p, kursEur, h, monRest, wann) {
    var k = kond(), jetzt = new Date(), nr = S.genutzt + 1, e0 = ergebnisBei(p, kursEur, nr, 0);
    var kurz = monRest < 2, hm = kurz ? 1 : 6, spaet = new Date(jetzt); spaet.setMonth(spaet.getMonth() + hm);
    var nrS = spaet.getFullYear() !== jetzt.getFullYear() ? 1 : nr, ges = summen().wert;
    var depMehr = (L.depotMonat(ges, k) - L.depotMonat(ges - num(p.wert_eur), k)) * hm;
    var zeilen = h ? (kurz ? [['Schwacher Verlauf', h.p10_20, 0], ['Mittlerer Verlauf', h.p50_20, 1], ['Guter Verlauf', h.p90_20, 0]] : [['Schwacher Verlauf', h.p10_126, 0], ['Mittlerer Verlauf', h.p50_126, 1], ['Guter Verlauf', h.p90_126, 0]]) : [];
    var be = num(p.breakeven_eur), fehlt = be > 0 && kursEur > 0 ? (be / kursEur - 1) * 100 : null;
    return '<section class="card"><h3>Verkauf durchrechnen</h3>' +
      '<h4 style="margin-top:4px">Jetzt alle ' + nf(p.stueck, num(p.stueck) % 1 ? 2 : 0) + ' Stück verkaufen</h4><dl class="kv">' +
      '<div><dt>Kurswert</dt><dd>' + eur(e0.kurswert) + '</dd></div><div><dt>Spesen</dt><dd>' + eur(e0.spesen) + '</dd></div>' +
      '<div><dt>KESt</dt><dd>' + eur(e0.kest) + '</dd></div><div><dt>Aufs Konto</dt><dd>' + eur(e0.erloes) + '</dd></div>' +
      '<div class="ganz"><dt>Ergebnis seit dem Kauf, nach allen Kosten</dt><dd class="' + cls(e0.ergebnis) + '"><b>' + eur(e0.ergebnis, 1) + '</b></dd></div></dl>' +
      (fehlt !== null && fehlt > 0.05 ? '<p class="mut" style="margin:8px 0 0">Damit nach allen Kosten nichts verloren ist, müsste der Kurs um ' + pct(fehlt, false, 1) + ' steigen, auf ' + eur(be) + '.</p>' : '') +
      (zeilen.length ? '<h4>Weiter halten, ' + (kurz ? 'noch 1 Monat' : 'noch 6 Monate') + '</h4><p class="mut" style="margin:0 0 2px">Ergebnis seit dem Kauf nach allen Kosten, wenn es so läuft wie früher ' + (wann || 'in dieser Lage') + ':</p><table><tbody>' +
        zeilen.map(function (zz) { var r = ergebnisBei(p, kursEur * (1 + zz[1]), nrS, depMehr).ergebnis; return '<tr><td>' + zz[0] + ' <span class="mut nw">(' + pz(zz[1], zz[2]) + ')</span></td><td class="' + cls(r) + '"><b>' + eur(r, 1) + '</b></td></tr>'; }).join('') + '</tbody></table>' : '') +
      '<p class="mut" style="margin:12px 0 0">Der Verkauf jetzt wäre Order Nr. ' + nr + ' im Jahr ' + jetzt.getFullYear() + ', frei sind ' + nf(k.frei, 0) + '.' + (nr > k.frei ? ' Das Bankentgelt ist eingerechnet.' : '') +
      (zeilen.length && nrS === 1 ? ' Ein späterer Verkauf fiele ins nächste Jahr und damit ins neue Freikontingent.' : '') + (L.us(p.boerse) ? ' Inklusive Devisenprovision.' : '') + '</p></section>';
  }

  /* Was an der Lage auffällt: günstige Zeichen und Warnzeichen, jedes eine nachprüfbare Tatsache */
  function zeichen(m, sym, g, ml, ms, stufe, h, vk) {
    /* vk: Blick auf einen Verkauf. Dann heißt plus „spricht fürs Behalten“ und minus „spricht fürs Verkaufen“ */
    var plus = [], minus = [];
    if (stufe === 'vorn') {
      plus.push('Liegt vorne bei Trend und Schwung.' + (g === 'EU' && ms === 'auf' && h && h.vorsprung126 >= 0.01 ? ' Bei steigendem Markt war diese Gruppe in Europa nach 6 Monaten im Schnitt um ' + pct(h.vorsprung126 * 100, false, 1) + ' besser als der Durchschnitt.' : ''));
      if (g === 'US' && !vk) minus.push('Bei US-Aktien war der Vorsprung von „vorne“ in 20 Jahren klein und unzuverlässig.');
    } else if (stufe === 'gut') plus.push('Trend und Schwung im oberen Mittelfeld.');
    else if (stufe === 'schwach') minus.push('Trend und Schwung im unteren Mittelfeld.');
    else if (stufe === 'hinten') minus.push('Liegt hinten bei Trend und Schwung.' + (h && h.vorsprung126 <= -0.01 ? ' Diese Gruppe war nach 6 Monaten im Schnitt um ' + pct(-h.vorsprung126 * 100, false, 1) + ' schlechter als der Durchschnitt.' : ''));
    else if (!vk) minus.push('Zu neu an der Börse: Für Trend und Schwung fehlt die Vorgeschichte.');
    if (hat(m.trend200)) (m.trend200 >= 0 ? plus : minus).push('Kurs ' + (m.trend200 >= 0 ? 'über' : 'unter') + ' seinem 200-Tage-Schnitt.' +
      (vk && m.trend200 < 0 ? ' In der Rückrechnung über 20 Jahre kostete ein Ausstieg bei Schluss unter diesem Schnitt im Schnitt Ertrag, begrenzte aber den schlimmsten Fall.' : ''));
    if (ms === 'auf') plus.push('Markt im Aufwärtstrend: ' + esc(ml.name) + ' ' + pct(ml.abstand * 100, false, 1) + ' über seinem 200-Tage-Schnitt.');
    else if (ms === 'kippe') minus.push('Markt auf der Kippe: ' + esc(ml.name) + ' nur ' + pct(Math.abs(ml.abstand) * 100, false, 1) + (ml.abstand >= 0 ? ' über' : ' unter') + ' seinem 200-Tage-Schnitt.');
    else if (ms === 'ab') minus.push('Markt im Abwärtstrend. In dieser Lage waren die Verluste in 20 Jahren größer, und „vorne“ brachte keinen Vorsprung.');
    var sek = S.markt.filter(function (x) { return x.sektor === m.sektor && gruppeVon(x) === g && hat(x.trend200); }), ueber = sek.filter(function (x) { return x.trend200 > 0; }).length;
    if (sek.length >= 5) {
      var wo = 'Bereich ' + esc(m.sektor) + (g === 'EU' ? ' in Europa' : ' in den USA') + ': ';
      if (ueber / sek.length >= 0.6) plus.push(wo + ueber + ' von ' + sek.length + ' Aktien im Aufwärtstrend.');
      else if (ueber / sek.length <= 0.4) minus.push(wo + 'nur ' + ueber + ' von ' + sek.length + ' Aktien im Aufwärtstrend.');
    }
    if (!vk && hat(m.abst_hoch) && m.abst_hoch <= -0.25) minus.push('Kurs ' + pct(-m.abst_hoch * 100, false, 0) + ' unter dem höchsten Stand der letzten 12 Monate.');
    var gleich = bestand().filter(function (p) { if (p.symbol === sym) return false; var x = S.markt.find(function (y) { return y.symbol === p.symbol; }); return x && x.sektor === m.sektor; }).length;
    if (gleich) minus.push(vk ? 'Zusammen mit dieser liegen ' + (gleich + 1) + ' Aktien aus dem Bereich ' + esc(m.sektor) + ' im Depot.' : 'Im Depot ' + (gleich === 1 ? 'liegt schon eine Aktie' : 'liegen schon ' + gleich + ' Aktien') + ' aus dem Bereich ' + esc(m.sektor) + '.');
    return { plus: plus, minus: minus };
  }
  function zwKarte(titel, teile) {
    return '<section class="card"><h3>' + titel + '</h3>' + teile.map(function (t) {
      return '<h4>' + t[0] + '</h4>' + (t[2].length ? '<ul class="zeichen">' + t[2].map(function (x) { return '<li class="' + t[1] + '">' + x + '</li>'; }).join('') + '</ul>' : '<p class="mut" style="margin:0">Nichts Auffälliges.</p>');
    }).join('') + '<p class="mut" style="margin:12px 0 0">Jeder Punkt ist eine Tatsache von heute, keiner eine Vorhersage. Wie du sie gewichtest, entscheidest du.</p></section>';
  }
  function vPruefen() {
    if (!S.markt) marktLaden();
    if (!S.lage) lageLaden();
    var sym = S.pr.symbol;
    etfListeLaden();
    if (!sym) return pruefStart();
    if (!S.el) return { band: '<h1>' + esc(sym) + '</h1>', main: '<p class="lade" style="padding-top:60px">Lade …</p>' };
    if (etfVon(sym)) return vPruefenEtf(etfVon(sym));
    divLaden([sym]); etfLaden(); termineLaden(); spruengeLaden();
    var zurueck = '', p = S.pos.find(function (x) { return x.symbol === sym; }) || null;
    if (!S.markt || !S.lage) return { band: zurueck + '<h1>' + esc(p ? p.name : sym) + '</h1>', main: '<p class="lade" style="padding-top:60px">Lade …</p>' };
    var m = S.markt.find(function (x) { return x.symbol === sym; }) || null;
    if (!m && !p) return { band: zurueck + '<h1>Prüfen</h1>', main: '<div class="card"><h3>Keine Daten</h3><p class="mut" style="margin:0">Zu „' + esc(sym) + '“ gibt es in der App keine Daten.</p></div>' };
    var name = (p && p.name) || m.name || sym, waehrung = (p && p.waehrung) || m.waehrung || 'EUR', usd = waehrung === 'USD';
    var live = !!p && hat(p.kurs), fx = num((S.lage.ml.FX || {}).stand);
    var kurs = live ? num(p.kurs) : m ? num(m.kurs) : 0, kursEur = live ? num(p.kurs_eur) : usd ? (fx > 0 ? kurs / fx : 0) : kurs;
    var hatBestand = !!p && num(p.stueck) > 0, mon = num((S.einst.plan || {}).haltedauer_monate) || 6, jetzt = new Date(), vk = hatBestand && S.pr.modus !== 'kauf';
    var g = m ? gruppeVon(m) : null, ml = g ? S.lage.ml[g] || null : null, ms = marktStand(ml), oben = ms ? ml.abstand > 0 : null, stufe = m ? stufeVon(m.punkte) : null;
    var hk = function (ob, st) { return S.lage.hk[g + (ob ? '+' : '-') + st] || null; };
    var h = ms ? hk(oben, stufe || 'alle') : null, ha = ms ? hk(oben, 'alle') : null, hg = ms === 'kippe' ? hk(!oben, stufe || 'alle') : null, he = S.lage.hk['ETF+alle'] || null;

    var band = zurueck + '<h1>' + esc(name) + '</h1><p>' + (m ? esc(m.sektor) + ', ' + esc(m.region) + '. ' : '') +
      (kurs ? (live ? 'Kurs ' : 'Schlusskurs ') + L.geld(kurs, waehrung) + (usd && kursEur ? ', in Euro ' + nf(kursEur) : '') + (live ? ', Stand ' + esc(L.zeit(p.kurs_zeit)) : ' vom ' + esc(L.datum(m.tag))) : 'Noch kein Kurs') + '</p>';

    var posHtml = '', monRest = mon, bis = null;
    if (hatBestand) {
      var kauf = p.erster_kauf ? new Date(p.erster_kauf + 'T12:00:00') : null;
      bis = kauf ? new Date(kauf) : null;
      if (bis) { bis.setMonth(bis.getMonth() + mon); monRest = (bis - jetzt) / (30.4375 * 86400000); }
      posHtml = '<section class="card"><h3>Deine Position</h3><dl class="kv">' +
        '<div><dt>Stück</dt><dd>' + nf(p.stueck, num(p.stueck) % 1 ? 2 : 0) + '</dd></div><div><dt>Kurswert</dt><dd>' + eur(p.wert_eur) + '</dd></div>' +
        '<div><dt>Einstand' + (usd ? ' in Euro' : '') + '</dt><dd>' + eur(p.einstand) + '</dd></div><div><dt>Break-even' + (usd ? ' in Euro' : '') + '</dt><dd>' + eur(p.breakeven_eur) + '</dd></div>' +
        '<div class="ganz"><dt>Wenn du jetzt verkaufst, nach Spesen' + (kond().depot_einrechnen === false ? '' : ', Depotgebühr') + ' und KESt</dt><dd class="' + cls(p.netto_jetzt_eur) + '">' + eur(p.netto_jetzt_eur, 1) + '</dd></div>' +
        (kauf ? '<div><dt>Im Depot seit</dt><dd>' + esc(L.datum(p.erster_kauf)) + ', ' + Math.max(0, Math.round((jetzt - kauf) / 86400000)) + ' Tage</dd></div>' +
          '<div><dt>Geplante Haltedauer ' + mon + ' Monate</dt><dd>' + (bis <= jetzt ? 'erreicht am ' : 'bis ') + tagText(bis) + '</dd></div>' : '') +
        (etfSeit(p) !== null && num(p.einstand) > 0 ? '<div class="ganz"><dt>Seit dem ersten Kauf, nur Kurs</dt><dd>Aktie <span class="' + cls(kursEur / num(p.einstand) - 1) + '">' + pct((kursEur / num(p.einstand) - 1) * 100, true, 1) + '</span>, Welt-ETF <span class="' + cls(etfSeit(p)) + '">' + pct(etfSeit(p) * 100, true, 1) + '</span></dd></div>' : '') + '</dl></section>';
    }

    var lageHtml = '', mlHtml = '', hHtml = '', zHtml = '';
    if (m) {
      var zahl = function (t, v) { return '<div><dt>' + t + '</dt><dd class="' + (hat(v) ? cls(v) : '') + '">' + (hat(v) ? pct(v * 100, true, 1) : 'zu neu') + '</dd></div>'; };
      lageHtml = '<section class="card"><h3>Lage der Aktie</h3><dl class="kv drei">' + zahl('1 Monat', m.m21) + zahl('6 Monate', m.m126) + zahl('12 Monate', m.m252) + '</dl>' +
        '<p style="margin:12px 0 0">' + (hat(m.trend200) ? 'Der Kurs liegt <b class="nw">' + pct(Math.abs(m.trend200) * 100, false, 1) + (m.trend200 >= 0 ? ' über' : ' unter') + '</b> seinem Schnitt der letzten 200 Tage, also im ' + (m.trend200 >= 0 ? 'Aufwärtstrend' : 'Abwärtstrend') + '.' : 'Für einen 200-Tage-Schnitt ist die Aktie noch zu kurz an der Börse.') +
        (hat(m.abst_hoch) ? (m.abst_hoch > -0.005 ? ' Er steht am höchsten Stand der letzten 12 Monate.' : ' Er liegt ' + pct(-m.abst_hoch * 100, false, 1) + ' unter dem höchsten Stand der letzten 12 Monate.') : '') + '</p>' +
        (stufe ? '<div class="skala" role="img" aria-label="Einordnung: ' + STUFE_TEXT[stufe] + '">' + STUFEN.map(function (s2) { return '<i' + (s2 === stufe ? ' class="an"' : '') + '></i>'; }).join('') + '</div><div class="skala-t"><span>hinten</span><span>vorne</span></div>' +
          '<p style="margin:8px 0 0">Trend und Schwung im Vergleich mit den anderen ' + (g === 'EU' ? 'europäischen Aktien' : 'US-Aktien') + ' der Liste: <b>' + STUFE_TEXT[stufe] + '</b> <span class="mut nw">(' + esc(m.punkte) + ' von 20 Punkten)</span></p>'
          : '<p class="mut" style="margin:8px 0 0">Für eine Einordnung nach Trend und Schwung fehlt noch die Vorgeschichte.</p>') + '</section>';
      if (ms) mlHtml = '<section class="card"><h3>Marktlage</h3><div class="eintrag"><div><b>' + esc(ml.name) + '</b><div class="mut">' + pct(Math.abs(ml.abstand) * 100, false, 1) + (ml.abstand >= 0 ? ' über' : ' unter') + ' seinem 200-Tage-Schnitt, Schlusskurs vom ' + esc(L.datum(ml.tag)) + '</div></div>' +
        '<div class="rechts"><span class="status ' + (ms === 'auf' ? 'an' : ms) + '">' + { auf: 'Aufwärtstrend', kippe: 'Auf der Kippe', ab: 'Abwärtstrend' }[ms] + '</span></div></div>' +
        '<p class="mut" style="margin:0">In 20 Jahren brachte „vorne“ nur dann einen Vorsprung, wenn der Markt selbst im Aufwärtstrend war.' + (g === 'EU' ? ' Für europäische Aktien gilt hier der DAX.' : '') + '</p></section>';
      if (h) {
        var lo = Math.min(h.p10_126, -0.05), hi = Math.max(h.p90_126, 0.05), rand = (hi - lo) * 0.1, a = lo - rand, b = hi + rand, X = function (x) { return (x - a) / (b - a) * 100; };
        hHtml = '<section class="card"><h3>' + (vk ? 'Wenn du hältst: was früher in dieser Lage geschah' : 'Was früher in dieser Lage geschah') + '</h3><p class="mut" style="margin:0">Aktien in derselben Lage wie diese heute, 6 Monate später, aus 20 Jahren</p>' +
          '<div class="von100">' + v100(h.plus126) + '<span>von 100</span></div>' +
          '<p style="margin:0">standen danach höher.' + (ha && stufe ? (Math.abs(v100(h.plus126) - v100(ha.plus126)) <= 1 ? ' Über alle Aktien waren es ebenfalls ' + v100(ha.plus126) + ' von 100. Die Lage dieser Aktie macht also keinen Unterschied.' : ' Über alle Aktien waren es ' + v100(ha.plus126) + ' von 100.') : '') + '</p>' +
          '<div class="korridor" role="img" aria-label="Spanne der Ergebnisse nach 6 Monaten"><i class="minus" style="left:' + X(h.p10_126).toFixed(1) + '%;width:' + (X(0) - X(h.p10_126)).toFixed(1) + '%"></i>' +
          '<i class="plus" style="left:' + X(0).toFixed(1) + '%;width:' + (X(h.p90_126) - X(0)).toFixed(1) + '%"></i><i class="null" style="left:' + X(0).toFixed(1) + '%"></i><i class="mitte" style="left:' + X(h.p50_126).toFixed(1) + '%"></i></div>' +
          '<div class="korridor-t"><span class="neg">' + pz(h.p10_126) + '</span><span>Mitte ' + pz(h.p50_126, 1) + '</span><span class="pos">' + pz(h.p90_126) + '</span></div>' +
          '<p style="margin:10px 0 0">In 8 von 10 Fällen lag das Ergebnis zwischen ' + pz(h.p10_126) + ' und ' + pz(h.p90_126) + '. ' + v100(h.unter10_126) + ' von 100 lagen mehr als 10 % im Minus.</p>' +
          '<p class="mut" style="margin:8px 0 0">Nach einem Monat: ' + v100(h.plus20) + ' von 100 höher, meist zwischen ' + pz(h.p10_20) + ' und ' + pz(h.p90_20) + '.</p>' +
          (he ? '<p style="margin:10px 0 0">Zum Vergleich der Welt-ETF seit 2009: ' + v100(he.plus126) + ' von 100 standen höher, meist zwischen ' + pz(he.p10_126) + ' und ' + pz(he.p90_126) + '. ' + v100(he.unter10_126) + ' von 100 lagen mehr als 10 % im Minus.</p>' : '') +
          (hg ? '<p class="mut" style="margin:8px 0 0">Der Markt steht knapp an der Grenze. Läge der ' + esc(ml.name) + (oben ? ' unter' : ' über') + ' seinem Schnitt, wären es ' + v100(hg.plus126) + ' von 100, meist zwischen ' + pz(hg.p10_126) + ' und ' + pz(hg.p90_126) + '.</p>' : '') +
          '<p class="mut" style="margin:8px 0 0">Grundlage: ' + nf(h.n, 0) + ' Fälle seit 2006 (' + (g === 'EU' ? 'europäische Aktien' : 'US-Aktien') + (stufe ? ', ' + STUFE_TEXT[stufe] : '') + ', ' + esc(ml.name) + (oben ? ' über' : ' unter') + ' seinem 200-Tage-Schnitt). In der Liste stehen nur Firmen, die es heute noch gibt, deshalb sind die Zahlen eher zu günstig. Sie sind keine Vorhersage.</p></section>';
      }
      var z = zeichen(m, sym, g, ml, ms, stufe, h, vk);
      if (vk) {
        var ggk = num(p.einstand) > 0 ? kursEur / num(p.einstand) - 1 : 0;
        if (ggk <= -0.2) z.minus.unshift('Kurs ' + pct(-ggk * 100, false, 1) + ' unter deinem Kaufkurs. In der Rückrechnung über 20 Jahre kostete ein Ausstieg bei −20 % im Schnitt wenig Ertrag und halbierte den schlimmsten Fall.');
        if (bis && bis <= jetzt) z.minus.push('Deine geplante Haltedauer von ' + mon + ' Monaten ist erreicht.');
        else if (bis) z.plus.push('Geplant sind ' + mon + ' Monate, davon sind noch ' + (monRest >= 1.5 ? 'rund ' + Math.round(monRest) + ' Monate' : 'rund ' + Math.max(1, Math.round(monRest * 4.345)) + ' Wochen') + ' übrig. In der Rückrechnung lag „einfach halten“ im Schnitt vor jeder getesteten Ausstiegsregel.');
      }
      zHtml = zwKarte(vk ? 'Verkaufen: was dafür und was dagegen spricht' : (hatBestand ? 'Nachkaufen: was dafür und was dagegen spricht' : 'Kaufen: was dafür und was dagegen spricht'),
        vk ? [['Spricht fürs Verkaufen', 'minus', z.minus], ['Spricht fürs Behalten', 'plus', z.plus]] : [['Spricht dafür', 'plus', z.plus], ['Spricht dagegen', 'minus', z.minus]]);
    }

    var di = divInfo(sym), kest = num(kond().kest) || 27.5, dHtml;
    if (di.laedt) dHtml = '';
    else if (di.fehlt) dHtml = '<section class="card"><h3>Dividende</h3><p class="mut" style="margin:0">Die Dividenden zu dieser Aktie werden noch geladen. Schau in ein paar Minuten wieder her.</p></section>';
    else if (!di.letzte) dHtml = '<section class="card"><h3>Dividende</h3><p style="margin:0">In den letzten zwei Jahren hat diese Aktie keine Dividende gezahlt.</p></section>';
    else {
      var land = /\.VI$/.test(sym) ? '' : usd && sym.indexOf('.') < 0 && (!m || m.region === 'USA') ? 'Bei US-Aktien bleiben 15 % in den USA und 12,5 % in Österreich, zusammen wieder ' + nf(kest, 1) + ' %.'
        : /\.DE$/.test(sym) ? 'Deutschland zieht zuerst rund 26,4 % ab, dazu kommen 12,5 % in Österreich. Den Teil über 15 % kannst du dir in Deutschland zurückholen, dann bleiben es ' + nf(kest, 1) + ' %.'
        : 'Bei ausländischen Aktien zieht das Land der Firma zuerst seine Quellensteuer ab. Bis 15 % rechnet die Bank an, was darüber liegt, musst du dir dort zurückholen.';
      var jahrEur = hatBestand && di.summe > 0 ? num(p.stueck) * di.summe / (usd ? (fx > 0 ? fx : NaN) : 1) : NaN;
      dHtml = '<section class="card"><h3>Dividende</h3><dl class="kv">' +
        (di.summe > 0 ? '<div><dt>Letzte 12 Monate je Aktie</dt><dd>' + L.geld(di.summe, waehrung) + (di.anzahl > 1 ? ' <span class="mut">in ' + di.anzahl + ' Zahlungen</span>' : '') + '</dd></div><div><dt>Auf den heutigen Kurs</dt><dd>' + (kurs > 0 ? pct(di.summe / kurs * 100, false, 1) : '') + '</dd></div>' : '<div class="ganz"><dt>Letzte 12 Monate</dt><dd>keine Dividende</dd></div>') +
        '<div><dt>Zuletzt gezahlt</dt><dd>' + esc(L.datum(di.letzte.tag)) + ', ' + L.geld(di.letzte.betrag, waehrung) + '</dd></div>' +
        (di.naechste ? '<div><dt>Nächste voraussichtlich</dt><dd>' + monatText(di.naechste.tag) + ', ca. ' + L.geld(di.naechste.betrag, waehrung) + '</dd></div>' : '') +
        (isFinite(jahrEur) ? '<div class="ganz"><dt>Bei deinen ' + nf(p.stueck, num(p.stueck) % 1 ? 2 : 0) + ' Stück in 12 Monaten, wenn sie gleich bleibt</dt><dd>' + eur(jahrEur) + ' brutto, nach ' + nf(kest, 1) + ' % Steuer rund ' + eur(jahrEur * (1 - kest / 100)) + '</dd></div>' : '') + '</dl>' +
        '<p class="mut" style="margin:10px 0 0">' + (di.naechste ? 'Die nächste Dividende ist eine Schätzung aus dem Vorjahr. Betrag und Termin stehen erst fest, wenn die Firma sie beschließt. ' : '') + land + '</p></section>';
    }
    var bekannt = !!p && (hatBestand || p.beobachten), verk = new Date(jetzt); verk.setMonth(verk.getMonth() + mon);
    S.prc = kursEur > 0 ? { kursEur: kursEur, boerse: (p && PLATZ[p.boerse] ? p.boerse : boerseVon(sym, waehrung)), h: h, usd: usd, mon: mon, neuesJahr: verk.getFullYear() !== jetzt.getFullYear(),
      fremd: !(p && PLATZ[p.boerse]) && !usd && !/\.(VI|DE)$/.test(sym) } : null;
    var kaufRechnen = S.prc && !vk ? kaufRechnenKarte(hatBestand) : '';
    var bank = bankKarte(p, hatBestand, sym);
    return {
      band: band,
      main: (hatBestand ? '<div class="seg modus" role="group" aria-label="Was willst du prüfen?"><button type="button" data-pmodus="verkauf" aria-pressed="' + vk + '">Verkaufen</button><button type="button" data-pmodus="kauf" aria-pressed="' + !vk + '">Nachkaufen</button></div>' : '') +
        (!m ? '<p class="hinweis">Für diese Aktie gibt es noch kein Lagebild, weil sie nicht in der Marktliste steht. Position und Kosten siehst du trotzdem.</p>' : '') +
        kurveKarte(sym, p, waehrung, kurs, live) + sprungLageKarte(sym, waehrung) + posHtml + zHtml + terminKarte(sym, m) +
        (vk && kursEur > 0 ? verkaufKarte(p, kursEur, h, monRest) + hHtml : hHtml + kaufRechnen) +
        dHtml + lageHtml + mlHtml +
        (m && inhaber() && !bekannt ? '<div class="reihe"><button type="button" data-act="markt-beob" data-symbol="' + esc(sym) + '">Auf die Beobachtungsliste</button></div><p class="mut" style="margin:8px 0 0">Dort bekommst du laufende Kurse und kannst Warnungen setzen.</p>' : '') +
        bank +
        '<p class="note">Das Lagebild zeigt, was in ähnlicher Lage früher geschah, und rechnet die Kosten. Es ist keine Empfehlung und keine Anlageberatung. Die Entscheidung liegt bei dir.</p>',
      nach: pruefAus
    };
  }
  function pruefAus() {
    var aus = $('#p-aus'), c = S.prc; if (!aus || !c) return;
    var k = kond(), st = Math.floor(Math.max(0, num(S.pr.betrag)) / c.kursEur + 1e-9);
    if (!(st > 0)) { aus.innerHTML = '<p class="mut" style="margin:12px 0 0">Der Betrag reicht für kein ganzes Stück. Ein Stück kostet ' + eur(c.kursEur) + '.</p>'; return; }
    var kw = st * c.kursEur, R = function (z) { return L.rechner({ betrag: kw, boerse: c.boerse, wochen: Math.round(c.mon * 4.345), ziel: z * 100, depotwert: summen().wert, genutzt: S.genutzt, ns: c.neuesJahr ? 1 : 0, k: k }); }, r0 = R(0);
    var zeilen = c.zeilen || (c.h ? [['Schwacher Verlauf', c.h.p10_126, 0], ['Mittlerer Verlauf', c.h.p50_126, 1], ['Guter Verlauf', c.h.p90_126, 0]] : []);
    aus.innerHTML = '<dl class="kv" style="margin-top:14px"><div><dt>Stück</dt><dd>' + nf(st, 0) + ' zu ' + eur(c.kursEur) + '</dd></div><div><dt>Kurswert</dt><dd>' + eur(kw) + '</dd></div>' +
      '<div><dt>Spesen für Kauf und Verkauf</dt><dd>' + eur(r0.hinZurueck) + '</dd></div><div><dt>Nötiger Anstieg bis null</dt><dd>' + pct(r0.noetig) + '</dd></div></dl>' +
      (c.ter ? '<p class="mut" style="margin:10px 0 0">Dazu kommen die laufenden Kosten des ETF von ' + nf(c.ter, 2) + ' % im Jahr, in ' + c.mon + ' Monaten rund ' + eur(kw * c.ter / 100 * c.mon / 12) + '. Sie stecken schon im Kurs.</p>' : '') +
      (zeilen.length ? '<p class="mut" style="margin:14px 0 2px">Was dir nach ' + c.mon + ' Monaten bliebe, nach Spesen' + (k.depot_einrechnen === false ? '' : ', Depotgebühr') + ' und KESt, wenn es so läuft wie früher ' + (c.wann || 'in dieser Lage') + ':</p><table><tbody>' +
        zeilen.map(function (z) { var n = R(z[1]).netto; return '<tr><td>' + z[0] + ' <span class="mut nw">(' + pz(z[1], z[2]) + ')</span></td><td class="' + cls(n) + '"><b>' + eur(n, 1) + '</b></td></tr>'; }).join('') + '</tbody></table>' : '') +
      '<p class="mut" style="margin:12px 0 0">Der Kauf wäre Order Nr. ' + r0.nb + ' im Jahr ' + new Date().getFullYear() + ', frei sind ' + nf(k.frei, 0) + '.' +
      (r0.nb > k.frei ? ' Das Freikontingent ist aufgebraucht, das Bankentgelt ist eingerechnet.' : '') +
      (c.neuesJahr ? ' Der Verkauf fiele ins nächste Jahr und damit ins neue Freikontingent.' : r0.ns > k.frei ? ' Der Verkauf läge über dem Freikontingent, das Bankentgelt ist eingerechnet.' : '') +
      (c.usd ? ' Inklusive Devisenprovision für Hin- und Rücktausch.' : '') + (c.fremd ? ' Die Spesen sind wie für Xetra geschätzt.' : '') + '</p>';
  }

  /* ---------- Rahmen ---------- */
  var VIEWS = { depot: vDepot, markt: vMarkt, pruefen: vPruefen, rechner: vRechner, alarme: vAlarme, mehr: vMehr };
  var MARKE = '<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="9" fill="#0b5d63"/><path d="M8 20h24" stroke="#fff" stroke-opacity=".55" stroke-width="2.4" stroke-linecap="round"/><path d="M14 20v6M28 20v-7" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="21" cy="20" r="4.2" fill="#fff"/></svg>';
  function tabs() {
    var t = [['depot', 'Depot'], ['markt', 'Markt'], ['pruefen', 'Prüfen'], ['alarme', 'Alarme'], ['mehr', 'Mehr']], da = S.view === 'rechner' ? 'pruefen' : S.view;
    return '<nav class="tabs" aria-label="Bereiche"><div class="wrap innen">' + t.map(function (x) {
      return '<a href="#' + x[0] + '"' + (da === x[0] ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24">' + IC[x[0]] + '</svg>' + x[1] + (x[0] === 'alarme' && S.view !== 'alarme' && ungelesen() ? '<span class="neu" aria-label="Neue Meldung"></span>' : '') + '</a>';
    }).join('') + '</div></nav>';
  }
  /* ---------- Zurück: eigener Verlauf der besuchten Seiten (auch für die Zurück-Taste des Handys) ----------
     Jede Seite merkt sich, wie weit sie hinuntergescrollt war; beim Zurückgehen steht man wieder an derselben Stelle. */
  var VERLAUF = [], NAMEN = { depot: 'Depot', markt: 'Markt', pruefen: 'Prüfen', rechner: 'Rechner', alarme: 'Alarme', mehr: 'Mehr', meldungen: 'Alarme' };
  function seiteName(h) {
    if (h.indexOf('pruefen/') === 0) { var sym = ''; try { sym = decodeURIComponent(h.slice(8).split('/')[0]); } catch (e) { sym = ''; } var e = etfVon(sym), p = S.pos.find(function (x) { return x.symbol === sym; }); return e ? etfKurz(e.name) : p ? p.name : sym || 'Prüfen'; }
    return NAMEN[h] || 'Depot';
  }
  function zurueckKnopf() {
    var ziel = VERLAUF.length > 1 ? VERLAUF[VERLAUF.length - 2].h : S.view === 'pruefen' && S.pr.symbol ? 'pruefen' : S.view === 'rechner' ? 'pruefen' : null;
    if (!ziel) return '';
    var n = seiteName(ziel); if (n.length > 28) n = n.slice(0, 27) + '…';
    return '<button type="button" class="zurueck" data-act="zurueck" aria-label="Zurück zu ' + esc(n) + '">‹ ' + esc(n) + '</button>';
  }
  function zurueck() {
    if (VERLAUF.length > 1) { history.back(); return; }
    location.hash = '#' + (S.view === 'pruefen' || S.view === 'rechner' ? 'pruefen' : 'depot');
  }
  function verlaufMerken(h) {
    var y = 0, vor = VERLAUF[VERLAUF.length - 2];
    if (VERLAUF.length) VERLAUF[VERLAUF.length - 1].y = window.scrollY;
    if (vor && vor.h === h) { VERLAUF.pop(); y = vor.y || 0; }
    else if (!VERLAUF.length || VERLAUF[VERLAUF.length - 1].h !== h) { VERLAUF.push({ h: h, y: 0 }); if (VERLAUF.length > 50) VERLAUF.shift(); }
    else y = VERLAUF[VERLAUF.length - 1].y || 0;
    return y;
  }
  function render() {
    ro.disconnect();
    if (!S.sitzung) {
      app.innerHTML = '<header class="band"><div class="wrap"><div class="marke">' + MARKE + '<h1>Aktien</h1></div><p>Depot, Break-even und Warnungen an einem Ort.</p></div></header>' +
        '<main class="anmelden"><form id="loginform" class="card" novalidate><h2>Anmelden</h2>' +
        '<label class="mt" for="l-mail">E-Mail<input id="l-mail" type="email" autocomplete="username" required></label>' +
        '<label class="mt" for="l-pw">Passwort<input id="l-pw" type="password" autocomplete="current-password" required></label>' +
        '<p class="fehler mt" id="l-fehler" aria-live="polite"></p><div class="reihe"><button class="pri" type="submit">Anmelden</button></div></form></main>';
      return;
    }
    if (!S.geladen) { app.innerHTML = '<p class="lade">' + (S.fehler ? esc(S.fehler) + '<br><button type="button" class="mt" data-act="neu-laden">Noch einmal versuchen</button>' : 'Lade …') + '</p>'; return; }
    if (!S.me) {
      app.innerHTML = '<header class="band"><div class="wrap"><h1>Kein Zugang</h1><p>Dieses Konto ist für die Aktien-App nicht freigeschaltet.</p></div></header><main class="wrap"><div class="reihe"><button type="button" data-act="abmelden">Abmelden</button></div></main>';
      return;
    }
    var v = (VIEWS[S.view] || vDepot)(), breit = v.breit ? ' breit' : '', y = window.scrollY;
    app.innerHTML = '<header class="band"><div class="wrap' + breit + '">' + zurueckKnopf() + v.band + '</div></header><main class="wrap' + breit + '">' + v.main + '</main>' + tabs();
    app.querySelectorAll('svg[data-zeichne]').forEach(function (s) { ro.observe(s); });
    if (v.nach) v.nach();
    kurvenFinger();
    window.scrollTo(0, y);
  }
  function route() {
    var h = (location.hash || '#depot').slice(1);
    if (h !== 'geteilt' && h !== 'meldungen') { var yZiel = verlaufMerken(h); setTimeout(function () { window.scrollTo(0, yZiel); }, 0); }
    if (h === 'meldungen') { verlaufMerken(h); S.view = 'alarme'; render(); var m = $('#meldungen'); if (m) m.scrollIntoView(); return; }
    if (h === 'geteilt') { history.replaceState(null, '', '#depot'); S.view = 'depot'; render(); geteilt(); return; }
    if (h === 'pruefen' || h.indexOf('pruefen/') === 0) {
      var teile = h.slice(8).split('/'), sym = ''; try { sym = decodeURIComponent(teile[0] || ''); } catch (e) { sym = ''; }
      var zw = teile[1] === 'heute' ? 'h' : teile[1] === 'monat' ? 'm1' : null;
      if ((sym || null) !== S.pr.symbol) { S.pr.modus = null; S.pr.zeit = S.pr.zeitNeu || zw; }
      else if (zw) S.pr.zeit = zw;
      S.pr.zeitNeu = null;
      S.pr.symbol = sym || null; S.view = 'pruefen'; window.scrollTo(0, 0); render(); return;
    }
    S.view = VIEWS[h] ? h : 'depot'; window.scrollTo(0, 0); render();
  }

  /* ---------- Order eintragen (Blatt) ---------- */
  function oeffne(html) {
    if (!blatt) { blatt = document.createElement('dialog'); blatt.className = 'blatt'; document.body.appendChild(blatt); blatt.addEventListener('close', function () { S.order = null; S.beob = null; S.gk = null; }); }
    blatt.innerHTML = '<div class="innen">' + html + '</div>';
    if (!blatt.open) blatt.showModal();
  }
  function schliesse() { if (blatt && blatt.open) blatt.close(); }
  function orderBlatt() {
    var o = S.order, p = o.wid && o.wid !== 'neu' ? wp(o.wid) : null, usd = (p && p.waehrung === 'USD') || o.waehrung === 'USD', z = usd ? '$' : '€';
    var hinw = o.quelle === 'pdf' ? (o.hinweise.length ? '<p class="neg" style="margin:0 0 10px">Bitte prüfen: ' + esc(o.hinweise.join(' ')) + '</p>' : '<p class="pos" style="margin:0 0 10px">Aus der Abrechnung gelesen und geprüft: Stück mal Kurs plus Spesen ergibt den Endbetrag.</p>') : '';
    if (o.quelle === 'hand') hinw = '<p class="mut" style="margin:0 0 10px">Hier trägst du ein, was du in George schon gekauft oder verkauft hast. Die App selbst kauft und verkauft nichts.</p>';
    var nm = p ? p.name : ((o.treffer || []).find(function (t) { return t.symbol === o.symbol; }) || {}).name || o.symbol;
    var frage = o.frage ? '<div class="frage" role="alert"><p><b>Wirklich eintragen?</b></p><p>Das bucht ' + nf(num(o.stueck), num(o.stueck) % 1 ? 2 : 0) + ' Stück ' + esc(nm) + ' zu ' + z + ' ' + nf(num(o.kurs)) + (o.art === 'verkauf' ? ' aus deinem Depot aus' : ' in dein Depot ein') + '. Bei der Bank wird dadurch nichts ' + (o.art === 'verkauf' ? 'verkauft' : 'gekauft') + '.' +
      (o.art === 'verkauf' && p && Math.abs(num(o.stueck) - num(p.stueck)) < 1e-9 ? ' Danach ist die Aktie nicht mehr in deinem Depot.' : '') + '</p>' +
      '<div class="reihe"><button class="pri" type="submit" id="o-ok">Ja, eintragen</button><button type="button" data-act="order-zurueck">Zurück</button></div></div>' : '';
    oeffne('<form id="orderform" novalidate><div class="kopf"><h2>' + (o.art === 'verkauf' ? 'Verkauf eintragen' : 'Kauf eintragen') + '</h2><button type="button" class="klein" data-act="blatt-zu">Schließen</button></div>' + hinw +
      '<fieldset class="felder"' + (o.frage ? ' disabled' : '') + '><div class="seg" role="group" aria-label="Art der Order"><button type="button" data-oart="kauf" aria-pressed="' + (o.art === 'kauf') + '">Kauf</button><button type="button" data-oart="verkauf" aria-pressed="' + (o.art === 'verkauf') + '">Verkauf</button></div>' +
      '<label class="mt" for="o-wid">Wertpapier<select id="o-wid" data-o="wid">' + S.pos.map(function (x) { return '<option value="' + esc(x.wertpapier_id) + '"' + (String(o.wid) === String(x.wertpapier_id) ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') +
      '<option value="neu"' + (o.wid === 'neu' ? ' selected' : '') + '>Anderes Wertpapier suchen …</option></select></label>' +
      (o.wid === 'neu' ? '<div class="reihe"><label class="wachs" for="o-such">Name, ISIN oder Kürzel<input id="o-such" data-o="such" value="' + esc(o.such) + '"></label><button type="button" data-act="suchen">Suchen</button></div>' +
        '<div id="o-treffer">' + (o.treffer ? (o.treffer.length ? '<p class="mut mt" style="margin-bottom:6px">Wähle den Handelsplatz, an dem du gehandelt hast: Kürzel mit .VI ist Wien, mit .DE Xetra, ohne Endung USA.</p>' + o.treffer.map(function (t, i) {
          return '<label class="treffer"><input type="radio" name="o-symbol" value="' + i + '"' + (o.symbol === t.symbol ? ' checked' : '') + '><span><b>' + esc(t.name || t.symbol) + '</b><br><span class="mut">' + esc(t.symbol) + ', ' + esc(t.boerse || '') + '</span></span></label>';
        }).join('') : '<p class="mut">Nichts gefunden. Versuch es mit der ISIN.</p>') : '') + '</div>' : '') +
      '<div class="zwei mt"><label for="o-datum">Datum<input id="o-datum" type="date" data-o="datum" value="' + esc(o.datum) + '"></label>' +
      '<label for="o-stueck">Stück<input id="o-stueck" type="number" min="0" step="any" inputmode="decimal" data-o="stueck" value="' + esc(o.stueck) + '"></label>' +
      '<label for="o-kurs">Kurs ' + z + '<input id="o-kurs" type="number" min="0" step="any" inputmode="decimal" data-o="kurs" value="' + esc(o.kurs) + '"></label>' +
      '<label for="o-spesen">Spesen €<input id="o-spesen" type="number" min="0" step="any" inputmode="decimal" data-o="spesen" value="' + esc(o.spesen) + '" placeholder="leer = schätzen"></label>' +
      (usd ? '<label class="ganz" for="o-kwe">Kurswert in Euro laut Abrechnung<input id="o-kwe" type="number" min="0" step="any" inputmode="decimal" data-o="kurswert" value="' + esc(o.kurswert) + '" placeholder="leer = heutiger Wechselkurs"></label>' : '') +
      (o.art === 'verkauf' ? '<label class="ganz" for="o-kest">Einbehaltene KESt € laut Abrechnung<input id="o-kest" type="number" min="0" step="any" inputmode="decimal" data-o="kest" value="' + esc(o.kest) + '" placeholder="leer = 0"></label>' : '') + '</div></fieldset>' +
      '<p class="fehler mt" id="o-fehler" aria-live="polite"></p>' + (frage || '<div class="reihe"><button class="pri" type="submit" id="o-ok">' + (o.quelle === 'hand' ? 'Weiter' : 'Speichern') + '</button></div>') + '</form>');
    if (o.frage) { var fr = blatt && blatt.querySelector('.frage'), ok = $('#o-ok'); if (fr) fr.scrollIntoView({ block: 'end' }); if (ok) ok.focus({ preventScroll: true }); }
  }
  function orderNeu(vor) {
    var erste = bestand()[0] || S.pos[0];
    S.order = Object.assign({ art: 'kauf', wid: erste ? erste.wertpapier_id : 'neu', datum: L.heute(), stueck: '', kurs: '', spesen: '', kest: '', kurswert: '', such: '', treffer: null, symbol: '', isin: '', branche: '', waehrung: '', auftragsnr: null, ausfuehrung_nr: null, uhrzeit: null, endbetrag: null, quelle: 'hand', hinweise: [] }, vor || {});
    orderBlatt();
  }
  function beobBlatt() {
    var b = S.beob;
    oeffne('<form id="beobform" novalidate><div class="kopf"><h2>Aktie beobachten</h2><button type="button" class="klein" data-act="blatt-zu">Schließen</button></div>' +
      '<div class="reihe" style="margin-top:0"><label class="wachs" for="b-such">Name, ISIN oder Kürzel<input id="b-such" value="' + esc(b.such) + '"></label><button type="submit">Suchen</button></div>' +
      (b.treffer ? (b.treffer.length ? '<p class="mut mt" style="margin-bottom:0">Wähle den Handelsplatz, an dem du kaufen würdest: Kürzel mit .VI ist Wien, mit .DE Xetra, ohne Endung USA.</p>' + b.treffer.map(function (t, i) {
        return '<div class="treffer"><span><b>' + esc(t.name || t.symbol) + '</b><br><span class="mut">' + esc(t.symbol) + ', ' + esc(t.boerse || '') + '</span></span><button type="button" class="klein" data-act="beob-neu" data-i="' + i + '">Beobachten</button></div>';
      }).join('') : '<p class="mut mt">Nichts gefunden. Versuch es mit der ISIN.</p>') : '') + '</form>');
    var f = $('#b-such'); if (f && !b.treffer) f.focus();
  }
  /* Bei einer neuen Aktie den Handelsplatz vorschlagen, der zur ISIN passt */
  function bester(treffer, isin) {
    var land = (isin || '').slice(0, 2), ende = land === 'AT' ? '.VI' : land === 'DE' ? '.DE' : null;
    var t = treffer.find(function (x) { return ende ? x.symbol.endsWith(ende) : land === 'US' ? x.symbol.indexOf('.') < 0 : false; }) || treffer[0];
    return t || null;
  }
  async function pdfEinlesen(file) {
    toast('Lese Abrechnung …');
    try {
      var a = await Abrechnung.lesen(file);
      if (a.auftragsnr && S.trades.some(function (t) { return t.auftragsnr === a.auftragsnr; })) { toast('Diese Abrechnung ist schon eingetragen.'); return; }
      var da = S.pos.find(function (p) { return p.isin === a.isin; });
      var vor = { art: a.art, datum: a.datum, stueck: a.stueck, kurs: runden(a.kurs * 10000) / 10000, spesen: a.spesen_eur, kest: a.kest_eur || '', kurswert: isFinite(a.kurswert_eur) ? a.kurswert_eur : '', isin: a.isin, waehrung: a.waehrung,
        auftragsnr: a.auftragsnr, ausfuehrung_nr: a.ausfuehrung_nr, uhrzeit: a.uhrzeit, endbetrag: a.endbetrag_eur, quelle: 'pdf', hinweise: a.hinweise };
      if (da) vor.wid = da.wertpapier_id;
      else {
        vor.wid = 'neu'; vor.such = a.isin; vor.treffer = await q(sb.rpc('suche', { q: a.isin }));
        var b = bester(vor.treffer, a.isin); if (b) { vor.symbol = b.symbol; vor.branche = b.branche || ''; }
      }
      $('#toast').hidden = true;
      orderNeu(vor);
    } catch (e) {
      var k = e && e.message;
      toast(k === 'keinpdf' ? 'Das ist keine PDF-Datei.' : k === 'format' ? 'Die Datei sieht nicht wie eine Wertpapierabrechnung aus George aus.' : k === 'gross' ? 'Die Datei ist zu groß.' : 'Die Abrechnung konnte nicht gelesen werden. Trag die Order bitte von Hand ein.');
    }
  }
  async function orderSpeichern() {
    var o = S.order, err = function (t) { $('#o-fehler').textContent = t; $('#o-ok').disabled = false; };
    var st = num(o.stueck), ku = num(o.kurs), wid = o.wid;
    if (!(st > 0) || !(ku > 0) || !o.datum) return err('Bitte Datum, Stück und Kurs ausfüllen.');
    if (wid === 'neu' && !o.symbol) return err('Bitte ein Wertpapier suchen und aus den Treffern wählen.');
    var pv = wid !== 'neu' ? wp(wid) : null;
    if (o.art === 'verkauf' && wid === 'neu') return err('Verkaufen kannst du nur Aktien, die im Depot liegen.');
    if (o.art === 'verkauf' && pv && st > num(pv.stueck) + 1e-9) return err('Im Depot liegen nur ' + nf(pv.stueck, 0) + ' Stück.');
    /* Von Hand Eingetragenes erst nach einer Rückfrage buchen */
    if (o.quelle === 'hand' && !o.frage) { o.frage = true; orderBlatt(); return; }
    $('#o-ok').disabled = true;
    try {
      if (wid === 'neu') { wid = await q(sb.rpc('wertpapier_anlegen', { p_symbol: o.symbol, p_isin: o.isin || null, p_branche: o.branche || null })); await laden(true); o.wid = wid; o.treffer = null; }
      var p = wp(wid);
      if (!p) return err('Das Wertpapier wurde nicht gefunden. Bitte noch einmal versuchen.');
      if (o.art === 'verkauf' && st > num(p.stueck) + 1e-9) return err('Im Depot liegen nur ' + nf(p.stueck, 0) + ' Stück.');
      var fx = p.waehrung === 'USD' && num(p.kurs_eur) > 0 ? num(p.kurs) / num(p.kurs_eur) : 0;
      var kwe = p.waehrung === 'USD' ? (num(o.kurswert) || (fx ? st * ku / fx : 0)) : st * ku;
      if (!(kwe > 0)) { orderBlatt(); return err('Bitte den Kurswert in Euro laut Abrechnung eintragen.'); }
      var sp = o.spesen === '' || o.spesen === null ? runden(L.order(kwe, p.boerse, S.genutzt + 1, kond())) : num(o.spesen), ke = o.art === 'verkauf' ? num(o.kest) : 0;
      await q(sb.from('trades').insert({
        wertpapier_id: wid, art: o.art, datum: o.datum, uhrzeit: o.uhrzeit || null, stueck: st, kurs: ku, waehrung: p.waehrung, kurswert_eur: runden(kwe), spesen_eur: sp, kest_eur: ke,
        endbetrag_eur: o.endbetrag || runden(o.art === 'kauf' ? kwe + sp : kwe - sp - ke), auftragsnr: o.auftragsnr || null, ausfuehrung_nr: o.ausfuehrung_nr || null, quelle: o.quelle
      }));
      schliesse(); await laden();
      if ((location.hash || '#depot') !== '#depot') location.hash = '#depot'; else { S.view = 'depot'; render(); }
      toast((o.art === 'kauf' ? 'Kauf' : 'Verkauf') + ' eingetragen. ' + nf(S.genutzt, 0) + ' von ' + nf(kond().frei, 0) + ' freien Orders genutzt.');
    } catch (e) { err(/duplicate|unique/i.test(meldung(e)) ? 'Diese Abrechnung ist schon eingetragen.' : meldung(e)); }
  }

  /* ---------- Mitteilungen aufs Handy ---------- */
  async function pushStand() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'fehlt';
    if (Notification.permission === 'denied') return 'gesperrt';
    try {
      var reg = await Promise.race([navigator.serviceWorker.ready, new Promise(function (ok) { setTimeout(ok, 4000); })]);
      if (!reg) return 'fehlt';
      return (await reg.pushManager.getSubscription()) ? 'an' : 'aus';
    } catch (e) { return 'fehlt'; }
  }
  function b64(s) { var p = (s + '==='.slice((s.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/'), r = atob(p), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; }
  async function pushAn() {
    try {
      if ((await Notification.requestPermission()) !== 'granted') { S.push = 'gesperrt'; render(); return; }
      var key = (await fn('melden', 'key=1')).publicKey, reg = await navigator.serviceWorker.ready;
      var sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
      await q(sb.from('push_subs').upsert({ endpoint: sub.endpoint, sub: sub.toJSON() }));
      S.push = 'an'; render(); toast('Mitteilungen sind eingeschaltet.');
    } catch (e) { toast('Einschalten hat nicht geklappt: ' + meldung(e)); }
  }

  /* ---------- Geteilte Datei vom Handy ("Teilen" → Aktien) ---------- */
  async function geteilt() {
    try {
      var c = await caches.open('aktien-geteilt'), keys = await c.keys();
      if (!keys.length) return;
      var res = await c.match(keys[0]), blob = await res.blob();
      await Promise.all(keys.map(function (k) { return c.delete(k); }));
      if (inhaber()) pdfEinlesen(new File([blob], 'abrechnung.pdf', { type: 'application/pdf' }));
    } catch (e) { /* kein Cache: nichts zu tun */ }
  }

  /* ---------- Bedienung ---------- */
  var AKT = {
    'neu-laden': function () { start(); },
    aktualisieren: async function () {
      S.dreht = true; render();
      try { await q(sb.rpc('kurse_aktualisieren')); } catch (e) { toast('Kurse konnten nicht geholt werden: ' + meldung(e)); }
      S.dreht = false; await neu();
    },
    order: function (d) {
      var vor = { art: d.art || 'kauf' };
      if (d.wid) vor.wid = d.wid;
      else if (d.symbol) {
        var es = etfVon(d.symbol), mm = (S.markt || []).find(function (x) { return x.symbol === d.symbol; }) || (es ? { symbol: es.symbol, name: etfKurz(es.name), sektor: es.thema, isin: es.isin, platz: es.platz } : null) || { symbol: d.symbol, name: d.symbol };
        vor.wid = 'neu'; vor.such = mm.name || d.symbol; vor.symbol = d.symbol; vor.branche = mm.sektor || ''; if (mm.isin) vor.isin = mm.isin;
        vor.treffer = [{ symbol: d.symbol, name: mm.name || d.symbol, boerse: mm.platz || (/\.VI$/.test(d.symbol) ? 'Wien' : /\.DE$/.test(d.symbol) ? 'Xetra' : d.symbol.indexOf('.') < 0 ? 'USA' : ''), branche: mm.sektor || '' }];
      }
      orderNeu(vor);
    },
    zurueck: function () { zurueck(); },
    'order-zurueck': function () { if (S.order) { S.order.frage = false; orderBlatt(); } },
    'blatt-zu': schliesse,
    pruefen: function (d) {
      if (!d.symbol) return;
      if (S.view === 'pruefen' && S.pr.symbol === d.symbol) { if (d.zeit) S.pr.zeit = d.zeit; render(); return; }
      S.pr.zeitNeu = d.zeit || null; location.hash = '#pruefen/' + encodeURIComponent(d.symbol);
    },
    'markt-beob': async function (d) {
      var m = (S.markt || []).find(function (x) { return x.symbol === d.symbol; }); if (!m) return;
      try {
        await q(sb.rpc('wertpapier_anlegen', { p_symbol: m.symbol, p_isin: null, p_branche: m.sektor || null, p_beobachten: true }));
        await laden(true); render(); toast((m.name || m.symbol) + ' steht auf der Beobachtungsliste.');
      } catch (e) { toast(meldung(e)); }
    },
    'etf-beob': async function (d) {
      var e = etfVon(d.symbol); if (!e) return;
      try {
        await q(sb.rpc('wertpapier_anlegen', { p_symbol: e.symbol, p_isin: e.isin, p_branche: e.thema, p_beobachten: true }));
        await laden(true); render(); toast(etfKurz(e.name) + ' steht auf der Beobachtungsliste.');
      } catch (er) { toast(meldung(er)); }
    },
    beob: function () { S.beob = { such: '', treffer: null }; beobBlatt(); },
    'beob-neu': async function (d) {
      var t = S.beob && S.beob.treffer && S.beob.treffer[Number(d.i)]; if (!t) return;
      try {
        await q(sb.rpc('wertpapier_anlegen', { p_symbol: t.symbol, p_isin: null, p_branche: t.branche || null, p_beobachten: true }));
        schliesse(); await neu(); toast((t.name || t.symbol) + ' steht auf der Beobachtungsliste.');
      } catch (e) { toast(meldung(e)); }
    },
    'beob-weg': async function (d) {
      var setze = function (an) { return q(sb.from('wertpapiere').update({ beobachten: an }).eq('id', d.id)).then(neu); };
      try { await setze(false); toast('Von der Beobachtungsliste genommen.', function () { setze(true).catch(function (e) { toast(meldung(e)); }); }); } catch (e) { toast(meldung(e)); }
    },
    suchen: async function () {
      var o = S.order; if (!o || (o.such || '').trim().length < 2) return;
      try { o.treffer = await q(sb.rpc('suche', { q: o.such.trim() })); o.symbol = ''; } catch (e) { o.treffer = []; toast(meldung(e)); }
      orderBlatt();
    },
    scharf: async function (d) { try { await q(sb.from('alarme').update({ ausgeloest_am: null, ausgeloest_kurs: null }).eq('id', d.id)); await neu(); } catch (e) { toast(meldung(e)); } },
    'alarm-weg': async function (d) {
      var a = S.alarme.find(function (x) { return x.id === d.id; }); if (!a) return;
      try { await q(sb.from('alarme').delete().eq('id', d.id)); await neu(); toast('Warnung gelöscht.', async function () { try { await q(sb.from('alarme').insert(a)); await neu(); } catch (e) { toast(meldung(e)); } }); } catch (e) { toast(meldung(e)); }
    },
    'trade-weg': async function (d) {
      var t = S.trades.find(function (x) { return x.id === d.id; }); if (!t) return;
      try { await q(sb.from('trades').delete().eq('id', d.id)); await neu(); toast('Buchung gelöscht.', async function () { try { await q(sb.from('trades').insert(t)); await neu(); } catch (e) { toast(meldung(e)); } }); } catch (e) { toast(meldung(e)); }
    },
    'gold-neu': function () { kurveLaden(GOLD); S.gk = { art: 'kauf', stk: 0, bez: '', fein: '', anz: 1, datum: L.heute(), betrag: '', haendler: '', fehler: '', warnung: '' }; goldBlatt(); },
    'gold-weg': async function (d) {
      var k = (S.goldKaeufe || []).find(function (x) { return x.id === d.id; }); if (!k) return;
      try { await q(sb.from('gold_kaeufe').delete().eq('id', d.id)); await neu(); toast('Eintrag gelöscht.', async function () { try { await q(sb.from('gold_kaeufe').insert(k)); await neu(); } catch (e) { toast(meldung(e)); } }); } catch (e) { toast(meldung(e)); }
    },
    'push-an': pushAn,
    'push-probe': async function () { try { var r = await fn('melden', 'test=1', { test: true }); toast(r.gesendet ? 'Probe ist unterwegs.' : 'Für dieses Gerät ist keine Anmeldung gespeichert. Bitte Mitteilungen neu einschalten.'); } catch (e) { toast(meldung(e)); } },
    passwort: function () {
      oeffne('<form id="pwform" novalidate><div class="kopf"><h2>Passwort ändern</h2><button type="button" class="klein" data-act="blatt-zu">Schließen</button></div>' +
        '<label for="pw1">Neues Passwort (mindestens 10 Zeichen)<input id="pw1" type="password" autocomplete="new-password"></label>' +
        '<label class="mt" for="pw2">Wiederholen<input id="pw2" type="password" autocomplete="new-password"></label>' +
        '<p class="fehler mt" id="pw-fehler" aria-live="polite"></p><div class="reihe"><button class="pri" type="submit">Passwort ändern</button></div></form>');
    },
    abmelden: function () { sb.auth.signOut(); }
  };
  document.addEventListener('click', function (e) {
    var t = e.target.closest('button'); if (!t) return;
    var d = t.dataset;
    if (d.act && AKT[d.act]) { AKT[d.act](d); return; }
    if (d.boerse) { S.rechner.boerse = d.boerse; app.querySelectorAll('[data-boerse]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === t)); }); rechnerAus(); return; }
    if (d.betrag) { S.rechner.betrag = Number(d.betrag); $('#r-betrag').value = d.betrag; rechnerAus(); return; }
    if (d.pbetrag) { S.pr.betrag = Number(d.pbetrag); $('#p-betrag').value = d.pbetrag; pruefAus(); return; }
    if (d.pmodus) { S.pr.modus = d.pmodus; render(); return; }
    if (d.kzeit) { S.pr.zeit = d.kzeit; render(); return; }
    if (d.dzeit && d.dsym) { S.dz[d.dsym] = d.dzeit; render(); return; }
    if (d.oart && S.order) { S.order.art = d.oart; orderBlatt(); return; }
    if (d.gart && S.gk) { S.gk.art = d.gart; S.gk.fehler = S.gk.warnung = ''; goldBlatt(); return; }
    if (d.marktart) { S.mk.art = d.marktart; S.mk.offen = null; render(); return; }
    if (d.zeit) { S.mk.zeit = d.zeit; render(); return; }
    if (d.gruppe) { S.mk.gruppe = d.gruppe; S.mk.offen = null; render(); return; }
    if (d.sektor) { S.mk.offen = S.mk.offen === d.sektor ? null : d.sektor; render(); }
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'r-betrag') { S.rechner.betrag = parseFloat(t.value) || 0; rechnerAus(); }
    else if (t.id === 'r-wochen') { S.rechner.wochen = Number(t.value); rechnerAus(); }
    else if (t.id === 'r-ziel') { S.rechner.ziel = Number(t.value); rechnerAus(); }
    else if (t.id === 'p-betrag') { S.pr.betrag = parseFloat(t.value) || 0; pruefAus(); }
    else if (t.id === 'p-such') { S.pr.such = t.value; pruefTreffer(); }
    else if (t.dataset.o && S.order && t.tagName !== 'SELECT') S.order[t.dataset.o] = t.value;
    else if (t.dataset.g && S.gk && t.tagName !== 'SELECT') { S.gk[t.dataset.g] = t.value; if (S.gk.warnung) { S.gk.warnung = ''; var fr = blatt && blatt.querySelector('.frage'); if (fr) fr.remove(); $('#g-ok').textContent = 'Eintragen'; } }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'pdf-in') { var f = t.files && t.files[0]; t.value = ''; if (f) pdfEinlesen(f); }
    else if (t.id === 'g-stk' && S.gk) { S.gk.stk = t.value; S.gk.fehler = S.gk.warnung = ''; goldBlatt(); }
    else if (t.id === 'o-wid' && S.order) { S.order.wid = t.value; orderBlatt(); }
    else if (t.name === 'o-symbol' && S.order && S.order.treffer) { var x = S.order.treffer[Number(t.value)]; S.order.symbol = x.symbol; S.order.branche = x.branche || ''; }
    else if (t.dataset.aktiv) { q(sb.from('alarme').update({ aktiv: t.checked }).eq('id', t.dataset.aktiv)).then(function () { return laden(true); }).catch(function (er) { toast(meldung(er)); }); }
    else if (t.id === 'a-art') { var w = $('#a-wert'), art = t.value; w.disabled = art === 'breakeven'; w.placeholder = art === 'tagessturz' || art === 'wochenrutsch' ? 'leer = automatisch' : ''; $('#a-wert-t').textContent = art === 'verlust' ? 'Betrag €' : art === 'tagessturz' || art === 'wochenrutsch' ? 'Ab wie viel Prozent' : art === 'breakeven' ? 'Kein Wert nötig' : 'Kurs'; }
  });
  document.addEventListener('toggle', function (e) { if (e.target.dataset && e.target.dataset.offen) S.offen[e.target.dataset.offen] = e.target.open; }, true);
  document.addEventListener('submit', async function (e) {
    e.preventDefault();
    var id = e.target.id;
    try {
      if (id === 'loginform') {
        $('#l-fehler').textContent = '';
        var r = await sb.auth.signInWithPassword({ email: $('#l-mail').value.trim(), password: $('#l-pw').value });
        if (r.error) $('#l-fehler').textContent = /invalid/i.test(r.error.message) ? 'E-Mail oder Passwort stimmt nicht.' : r.error.message;
      } else if (id === 'orderform') { await orderSpeichern(); }
      else if (id === 'goldform') { if (S.gk) await goldSpeichern(); }
      else if (id === 'beobform') {
        var bs = $('#b-such').value.trim(); if (bs.length < 2 || !S.beob) return;
        S.beob.such = bs;
        try { S.beob.treffer = await q(sb.rpc('suche', { q: bs })); } catch (er2) { S.beob.treffer = []; toast(meldung(er2)); }
        if (S.beob) beobBlatt();
      } else if (id === 'alarmform') {
        var art = $('#a-art').value, wert = parseFloat($('#a-wert').value), auto = art === 'tagessturz' || art === 'wochenrutsch', ap = wp($('#a-wid').value);
        if ((art === 'breakeven' || art === 'verlust') && !(ap && num(ap.stueck) > 0)) { $('#a-fehler').textContent = ap && ap.symbol === GOLD ? 'Für Gold gibt es nur Warnungen zum Kurs.' : 'Diese Warnung gibt es nur für Aktien, die im Depot liegen.'; return; }
        if (art !== 'breakeven' && !auto && !(wert > 0)) { $('#a-fehler').textContent = 'Bitte einen Wert eingeben.'; return; }
        await q(sb.from('alarme').insert({ wertpapier_id: Number($('#a-wid').value), art: art, wert: art === 'breakeven' || !(wert > 0) ? null : wert }));
        await neu(); toast('Warnung angelegt.');
      } else if (id === 'kondform') {
        var k = Object.assign({}, kond()), gen = S.genutzt;
        e.target.querySelectorAll('[data-k]').forEach(function (i) { var v = parseFloat(i.value); if (!(v >= 0)) return; if (i.dataset.k === '_genutzt') gen = Math.round(v); else k[i.dataset.k] = v; });
        k.depot_einrechnen = $('#k-dep').checked;
        await q(sb.from('einstellungen').update({ value: k, updated_at: new Date().toISOString() }).eq('key', 'konditionen'));
        if (gen !== S.genutzt) await q(sb.from('einstellungen').upsert({ key: 'freikontingent', value: { jahr: new Date().getFullYear(), stand: gen, am: new Date().toISOString() }, updated_at: new Date().toISOString() }));
        await neu(); toast('Konditionen gespeichert.');
      } else if (id === 'pwform') {
        var a = $('#pw1').value, b = $('#pw2').value;
        if (a.length < 10) { $('#pw-fehler').textContent = 'Mindestens 10 Zeichen.'; return; }
        if (a !== b) { $('#pw-fehler').textContent = 'Die beiden Eingaben sind verschieden.'; return; }
        var u = await sb.auth.updateUser({ password: a });
        if (u.error) { $('#pw-fehler').textContent = u.error.message; return; }
        schliesse(); toast('Passwort geändert.');
      }
    } catch (er) { toast(meldung(er)); }
  });
  window.addEventListener('hashchange', route);

  /* ---------- Start ---------- */
  async function start() { S.geladen = false; S.fehler = ''; render(); await laden(true); route(); }
  sb.auth.onAuthStateChange(function (ev, sitzung) {
    var war = S.sitzung && S.sitzung.user.id, ist = sitzung && sitzung.user.id;
    S.sitzung = sitzung;
    if (ist && ist !== war) setTimeout(start, 0);
    else if (!ist) { S.geladen = false; S.me = null; schliesse(); render(); }
  });
  sb.auth.getSession().then(function (r) { if (!r.data || !r.data.session) render(); });
  /* Im Hintergrund jede Minute frische Zahlen, solange niemand gerade etwas eintippt */
  setInterval(async function () {
    if (!S.sitzung || !S.geladen || document.hidden || (blatt && blatt.open)) return;
    var f = document.activeElement; if (f && /INPUT|SELECT|TEXTAREA/.test(f.tagName)) return;
    await laden(true);
    if (S.view === 'depot' || S.view === 'alarme') render();
  }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && S.sitzung && S.geladen && !(blatt && blatt.open)) laden(true).then(function () { if (S.view === 'depot') render(); }); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { /* ohne Hintergrunddienst läuft die App trotzdem */ });
})();
