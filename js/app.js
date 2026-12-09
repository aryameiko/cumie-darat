/*
 * Cumie Darat — map, search, routes, and live positions + chat of everyone online.
 * Map: MapLibre GL + OpenFreeMap (OpenStreetMap data). Search: Photon. Routes: OSRM on routing.openstreetmap.de.
 * Positions and chat: encrypted events on public Nostr relays (js/core/live.js), no server of our own.
 * Storage keys (localStorage, prefix 'cd:'): profile, sk, view, mode, dm, blocked, pub.
 */
(function () {
  'use strict';
  var G = CD.geo, L = CD.live, nc = window.MeikoNostrCrypto;
  var CFG = Object.assign({
    style: 'https://tiles.openfreemap.org/styles/liberty',
    photon: 'https://photon.komoot.io',
    osrm: 'https://routing.openstreetmap.de',
    valhalla: 'https://valhalla1.openstreetmap.de',
    publicCode: 'CUMIE-DARAT-PUBLIC-V1',
    relays: L.DEFAULT_RELAYS,
    liveEveryMs: 15000
  }, window.CD_CONFIG || {});
  var PEER_TTL = 3 * 60 * 1000, PEER_STALE = 75 * 1000;
  var EMOJIS = ['🦑', '🐙', '🦈', '🐟', '🐠', '🐡', '🐬', '🐳', '🐋', '🦀', '🦞', '🦐', '🦪', '🐢', '🦭', '🪼', '🐚', '🐧'];
  var SEA_NAMES = { '🦑': 'Cumi', '🐙': 'Gurita', '🦈': 'Hiu', '🐟': 'Ikan', '🐠': 'Ikan tropis', '🐡': 'Buntal', '🐬': 'Lumba-lumba', '🐳': 'Paus', '🐋': 'Paus biru',
    '🦀': 'Kepiting', '🦞': 'Lobster', '🦐': 'Udang', '🦪': 'Tiram', '🐢': 'Penyu', '🦭': 'Anjing laut', '🪼': 'Ubur-ubur', '🐚': 'Kerang', '🐧': 'Penguin' };
  var VEHICLES = [['moto', '🏍️ Motor'], ['g1', '🚗 Mobil · Gol. I: sedan, jip, pikap kecil, bus kecil'], ['g2', '🚚 Truk · Gol. II: 2 gandar'], ['g3', '🚚 Truk · Gol. III: 3 gandar'],
    ['g4', '🚛 Truk · Gol. IV: 4 gandar'], ['g5', '🚛 Truk · Gol. V: 5 gandar atau lebih'], ['bike', '🚲 Sepeda'], ['foot', '🚶 Jalan kaki']];
  var VEH_MODE = { moto: 'moto', bike: 'bike', foot: 'foot', g1: 'car', g2: 'car', g3: 'car', g4: 'car', g5: 'car' };
  function vehOf(pr) { return pr.veh || (pr.gol ? 'g' + pr.gol : 'moto'); }
  function seaEmoji(e) { return EMOJIS.indexOf(e) >= 0 ? e : '🐟'; }
  var COLORS = ['#0e7c86', '#1a73e8', '#8e44ad', '#e84393', '#d63031', '#e67e22', '#f1c40f', '#27ae60', '#2d3436', '#6d4c41'];

  /* ---------------- helpers ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  function get(k, d) { try { var v = localStorage.getItem('cd:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function set(k, v) { try { localStorage.setItem('cd:' + k, JSON.stringify(v)); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clean(s, max) { return String(s || '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ').trim().slice(0, max); }
  var toastT;
  function toast(msg, ms) { var t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, ms || 2600); }
  function avHTML(av, cls) { av = av || {}; return '<span class="av ' + (cls || '') + '" style="background:' + esc(av.c || '#0e7c86') + '"><span class="sw"><span class="em">' + esc(seaEmoji(av.e)) + '</span></span></span>'; }
  function hhmm(ms) { var d = new Date(ms); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function debounce(fn, ms) { var t; return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); }; }
  function fetchJSON(url, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, t = ctl && setTimeout(function () { ctl.abort(); }, ms || 15000);
    return fetch(url, ctl ? { signal: ctl.signal } : {}).then(function (r) { clearTimeout(t); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  /* ---------------- state ---------------- */
  var profile = get('profile', null);
  if (profile && EMOJIS.indexOf(profile.e) < 0) { profile.e = '🦑'; set('profile', profile); }
  var me = { pos: null, follow: false };
  var peers = {};        // pub -> { name, av, pos, at, st }
  var pubMsgs = [];      // public chat
  var dms = get('dm', {}); // pub -> { name, av, msgs: [{id, me, text, at}], unread }
  var blocked = get('blocked', {});
  var unreadPub = 0, chatOpen = null; // null | 'pub' | 'list' | pub-hex
  var client = null, myPub = null;
  var place = null, placeMarker = null, route = null, nav = null;

  /* ---------------- map ---------------- */
  maplibregl.setWorkerUrl('vendor/maplibre/maplibre-gl-csp-worker.js');
  var view = get('view', null);
  var map = new maplibregl.Map({
    container: 'map', style: CFG.style,
    center: view ? [view.lon, view.lat] : [106.8272, -6.1754], zoom: view ? view.z : 11,
    attributionControl: { compact: true }, maxPitch: 60
  });
  window.CD.map = map;
  map.on('moveend', function () { var c = map.getCenter(); set('view', { lat: +c.lat.toFixed(5), lon: +c.lng.toFixed(5), z: +map.getZoom().toFixed(2) }); });
  map.on('dragstart', function () { if (me.follow && !nav) setFollow(false); });
  map.on('error', function (e) { if (e && e.error && /style|Failed to fetch|NetworkError/i.test(String(e.error.message))) netNote('Peta belum termuat. Periksa koneksi internet.'); });
  function addRouteLayers() {
    if (map.getSource('route')) return;
    map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#0b4f9c', 'line-width': 9 } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#1a73e8', 'line-width': 6 } });
  }
  map.on('load', function () { addRouteLayers(); if (route) drawRoute(route); });
  function drawRoute(r) {
    var src = map.getSource('route'); if (!src) return;
    src.setData(r ? { type: 'Feature', geometry: r.geometry, properties: {} } : { type: 'FeatureCollection', features: [] });
  }
  var netT;
  function netNote(t) { var n = $('netState'); n.textContent = t; n.hidden = false; clearTimeout(netT); netT = setTimeout(function () { n.hidden = true; }, 6000); }

  // Long press (touch) or right click: pick a point on the map.
  var lpT = null, lpAt = null;
  map.on('contextmenu', function (e) { pickPoint(e.lngLat); });
  map.on('touchstart', function (e) {
    if (e.originalEvent.touches.length !== 1) { clearTimeout(lpT); return; }
    lpAt = e.point; var ll = e.lngLat;
    clearTimeout(lpT); lpT = setTimeout(function () { pickPoint(ll); }, 650);
  });
  map.on('touchmove', function (e) { if (lpAt && (Math.abs(e.point.x - lpAt.x) > 8 || Math.abs(e.point.y - lpAt.y) > 8)) clearTimeout(lpT); });
  map.on('touchend', function () { clearTimeout(lpT); });
  map.on('movestart', function (e) { if (e.originalEvent) clearTimeout(lpT); });
  function pickPoint(ll) {
    var p = { lat: ll.lat, lon: ll.lng, name: 'Titik yang dipilih', addr: ll.lat.toFixed(5) + ', ' + ll.lng.toFixed(5) };
    showPlace(p, false);
    fetchJSON(CFG.photon + '/reverse?lat=' + ll.lat.toFixed(6) + '&lon=' + ll.lng.toFixed(6) + '&limit=1', 8000).then(function (j) {
      var f = j && j.features && j.features[0]; if (!f || place !== p) return;
      var t = photonText(f); p.name = t.title || p.name; p.addr = t.sub || p.addr; showPlace(p, false);
    }).catch(function () {});
  }

  /* ---------------- my location ---------------- */
  var meEl = document.createElement('div'); meEl.className = 'me-mk';
  function renderMeMarker() {
    meEl.innerHTML = '<span class="hd" hidden></span>' + avHTML(profile ? { e: profile.e, c: profile.c } : null) + '<span class="lb">Saya</span>';
    if (me && me.pos) pose(meEl, me.pos.hdg, me.pos.spd != null && me.pos.spd > 2);
  }
  renderMeMarker();
  var meMarker = new maplibregl.Marker({ element: meEl, anchor: 'top', offset: [0, -22] });
  var watchId = null, firstFix = true;
  function startGPS() {
    if (!('geolocation' in navigator)) { toast('Perangkat ini tidak punya GPS/lokasi.'); return; }
    if (watchId != null) return;
    watchId = navigator.geolocation.watchPosition(onPos, function (err) {
      if (err.code === 1) { toast('Izin lokasi ditolak. Aktifkan lokasi untuk Cumie Darat di pengaturan browser.', 5000); watchId = null; }
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }
  function onPos(p) {
    var c = p.coords, prev = me.pos;
    me.pos = { lat: c.latitude, lon: c.longitude, acc: c.accuracy != null ? Math.round(c.accuracy) : null,
      spd: c.speed != null && c.speed >= 0 ? +(c.speed * 3.6).toFixed(1) : null,
      hdg: c.heading != null && !isNaN(c.heading) && c.speed > 0.7 ? Math.round(c.heading) : (me.pos && me.pos.hdg), t: p.timestamp || Date.now() };
    if (me.pos.spd == null && prev) { var sp = CD.drive.speedFrom(prev, me.pos, G.dist(prev, me.pos)); if (sp != null) me.pos.spd = sp; }
    driveTick();
    if (!meMarker._map) meMarker.setLngLat([me.pos.lon, me.pos.lat]).addTo(map); else glide(meMarker, [me.pos.lon, me.pos.lat], 900);
    pose(meEl, me.pos.hdg, me.pos.spd != null && me.pos.spd > 2);
    $('btnLocate').classList.add('on');
    if (firstFix) { firstFix = false; if (!view) map.jumpTo({ center: [me.pos.lon, me.pos.lat], zoom: 15 }); sendLive(); }
    if (nav) navTick(); else if (me.follow) map.easeTo({ center: [me.pos.lon, me.pos.lat], duration: 500 });
  }
  /* ---------------- speed + driving time ---------------- */
  var drive = CD.drive.create({ speedLimit: profile && profile.spdLim != null ? profile.spdLim : 100, restAfterMin: profile && profile.restMin != null ? profile.restMin : 240 }, get('drive', null));
  function driveTick() {
    var v = me.pos.spd, b = $('speedo');
    if (v != null && (v >= 3 || nav)) {
      b.hidden = false; $('spdV').textContent = Math.round(v);
      var lim = profile && profile.spdLim != null ? profile.spdLim : 100;
      b.classList.toggle('over', lim > 0 && v > lim);
      var dm = drive.drivingMin(me.pos.t); $('spdT').textContent = dm >= 1 ? '⏱ ' + CD.drive.fmtHM(dm) : '';
    } else b.hidden = true;
    drive.update({ spd: v, t: me.pos.t }).forEach(function (e) {
      if (e.type === 'speed') alertCard('⚠️ Kecepatan Anda <b>' + e.spd + ' km/j</b>, di atas ' + e.limit + ' km/j. Kurangi kecepatan dan jaga jarak aman.' +
        '<div class="note"><b>Aturan batas kecepatan</b> (PP 79/2013 Pasal 23): jalan tol paling tinggi 100 km/j, jalan antarkota 80 km/j, kawasan perkotaan 50 km/j, kawasan permukiman 30 km/j. Ikuti juga rambu di jalan.</div>', 'speed');
      if (e.type === 'rest') alertCard('😴 Anda sudah berkendara <b>' + CD.drive.fmtHM(e.min) + '</b> tanpa istirahat. Berhentilah di tempat aman (rest area, SPBU) dan istirahat minimal <b>30 menit</b>.' +
        '<div class="note"><b>Aturan istirahat</b> (UU No. 22/2009 tentang LLAJ, Pasal 90 ayat 3): pengemudi kendaraan bermotor umum setelah mengemudi 4 jam berturut-turut <b>wajib beristirahat paling singkat 30 menit</b>. Waktu kerja pengemudi paling lama 8 jam sehari (ayat 2). Aturan ini juga baik diikuti pengendara pribadi karena kantuk dan lelah adalah penyebab umum kecelakaan.</div>', 'rest');
      if (e.type === 'rested') { var a = $('alertCard'); if (a.dataset.kind === 'rest') a.hidden = true; }
    });
    set('drive', drive.state());
  }
  /** A message card (no sound, no vibration) that stays until closed or replaced. */
  function alertCard(html, kind) {
    var a = $('alertCard'); a.dataset.kind = kind; $('alertText').innerHTML = html; a.hidden = false;
    a.classList.toggle('rest', kind === 'rest');
  }
  $('alertOk').onclick = function () { $('alertCard').hidden = true; };
  function setFollow(on) {
    me.follow = on; $('btnLocate').classList.toggle('follow', on);
  }
  $('btnLocate').onclick = function () {
    startGPS();
    if (!me.pos) { toast('Mencari lokasi Anda…'); setFollow(true); return; }
    if (me.follow) { map.easeTo({ bearing: 0, pitch: 0 }); setFollow(false); return; }
    setFollow(true); map.flyTo({ center: [me.pos.lon, me.pos.lat], zoom: Math.max(map.getZoom(), 16) });
  };

  /* ---------------- search ---------------- */
  var q = $('q'), qFrom = $('qFrom'), results = $('results'), lastQ = '', found = [], field = 'to';
  function photonText(f) {
    var p = f.properties || {};
    var title = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || p.county || '';
    var sub = [p.name && p.street ? p.street + (p.housenumber ? ' ' + p.housenumber : '') : '', p.district || p.locality, p.city !== title ? p.city : '', p.state, p.country]
      .filter(function (x, i, a) { return x && a.indexOf(x) === i && x !== title; }).join(', ');
    return { title: title, sub: sub };
  }
  function inputOf(w) { return w === 'from' ? qFrom : q; }
  /** Quick choices shown under the focused field, before and above search results. */
  function quickHTML(w) {
    var people = Object.keys(peers).filter(function (k) { return peers[k].pos; }).slice(0, 5);
    return '<li data-a="me"><div class="t">📍 Posisi saat ini</div></li><li data-a="map"><div class="t">🗺️ Pilih di peta</div></li>' +
      people.map(function (k) { return '<li data-a="peer" data-k="' + k + '"><div class="t">' + esc(seaEmoji(peers[k].av && peers[k].av.e)) + ' ' + esc(peers[k].name) + '</div><div class="s">Posisi orang ini sekarang</div></li>'; }).join('');
  }
  function showList(extra) { results.innerHTML = (extra != null ? extra : '') ; results.hidden = false; }
  function openField(w) { field = w; var v = inputOf(w).value.trim(); if (v.length < 3 || isName(w, v)) { found = []; showList(quickHTML(w)); } else showResults(); }
  function isName(w, v) { var x = rt[w]; return x && !x.me && x.name === v; }
  function showResults() {
    showList(quickHTML(field) + (found.length ? found.map(function (r, i) {
      var d = me.pos ? '<span class="s"> · ' + G.fmtDist(G.dist(me.pos, r)) + '</span>' : '';
      return '<li role="option" data-i="' + i + '"><div class="t">🔎 ' + esc(r.name) + d + '</div><div class="s">' + esc(r.addr) + '</div></li>';
    }).join('') : ''));
  }
  var doSearch = debounce(function () {
    var inp = inputOf(field), s = inp.value.trim(); if (s.length < 3 || s === lastQ) return; lastQ = s;
    var c = map.getCenter(), w = field;
    fetchJSON(CFG.photon + '/api/?q=' + encodeURIComponent(s) + '&limit=8&lat=' + c.lat.toFixed(4) + '&lon=' + c.lng.toFixed(4), 10000).then(function (j) {
      if (inputOf(w).value.trim() !== s || field !== w) return;
      found = (j.features || []).map(function (f) { var t = photonText(f); return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], name: t.title, addr: t.sub }; })
        .filter(function (x) { return x.name; });
      if (found.length) showResults(); else showList(quickHTML(w) + '<li class="s">Tidak ditemukan. Coba kata lain.</li>');
    }).catch(function () { showList(quickHTML(w) + '<li class="s">Pencarian gagal. Periksa koneksi internet.</li>'); lastQ = ''; });
  }, 350);
  [['to', q, 'qClear'], ['from', qFrom, 'qFromClear']].forEach(function (x) {
    var w = x[0], inp = x[1];
    inp.addEventListener('input', function () { field = w; $(x[2]).hidden = !inp.value; found = []; if (inp.value.trim().length < 3) { lastQ = ''; showList(quickHTML(w)); } doSearch(); });
    inp.addEventListener('focus', function () { openField(w); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); if (found[0] && field === w) choose(0); else { lastQ = ''; doSearch(); } } });
  });
  results.addEventListener('click', function (e) {
    var li = e.target.closest('li[data-i],li[data-a]'); if (!li) return;
    if (li.dataset.i != null) return choose(+li.dataset.i);
    var a = li.dataset.a;
    if (a === 'me') setEnd(field, ME);
    else if (a === 'peer') { var pp = peers[li.dataset.k]; if (pp && pp.pos) setEnd(field, { lat: pp.pos.lat, lon: pp.pos.lon, name: pp.name, peer: li.dataset.k }); }
    else { results.hidden = true; inputOf(field).blur(); $('sheet').hidden = true; document.body.classList.remove('sheet-open'); mapPick = field; toast('Ketuk peta untuk memilih ' + (field === 'from' ? 'lokasi awal' : 'tujuan'), 6000); }
  });
  $('qClear').onclick = function () { q.value = ''; $('qClear').hidden = true; results.hidden = true; found = []; lastQ = ''; rt.to = null; stopNav(); clearRoute(); clearPlace(); closeSheet(); syncOD(); };
  $('qFromClear').onclick = function () { setEnd('from', ME); };
  $('qSwap').onclick = function () { var t = rt.from; rt.from = rt.to || ME; rt.to = t && !t.me ? t : (rt.to ? ME : null); if (!rt.to) { syncOD(); return; } planRoute(); };
  document.addEventListener('click', function (e) { if (!e.target.closest('.top')) results.hidden = true; });
  function choose(i) { var r = found[i]; if (!r) return; setEnd(field, r); }
  /** Set start or destination from the top bar, then show the route (or the place when only one end is known). */
  function setEnd(w, pt) {
    results.hidden = true; inputOf(w).blur(); found = []; lastQ = '';
    if (w === 'to' && pt.me && rt.from.me) { toast('Tujuan sama dengan lokasi awal.'); syncOD(); return; }
    rt[w] = pt; syncOD();
    if (rt.to) { stopNav(); planRoute(); if (!pt.me) map.flyTo({ center: [pt.lon, pt.lat], zoom: Math.max(map.getZoom(), 14) }); }
    else { endpointMarkers(); if (!pt.me) map.flyTo({ center: [pt.lon, pt.lat], zoom: Math.max(map.getZoom(), 15) }); plannerSheet('Lokasi awal: ' + esc(ptName(pt)) + '. Sekarang isi kolom "Ke" di atas.'); }
  }
  function syncOD() {
    qFrom.value = rt.from && !rt.from.me ? rt.from.name : ''; $('qFromClear').hidden = !qFrom.value;
    q.value = rt.to ? (rt.to.me ? 'Posisi saat ini' : rt.to.name) : ''; $('qClear').hidden = !q.value;
  }

  /* ---------------- place ---------------- */
  function clearPlace() { if (placeMarker) placeMarker.remove(); placeMarker = null; place = null; }
  function showPlace(p, fly) {
    stopNav(); clearRoute(); if (fromMarker) fromMarker.remove();
    place = p;
    if (!placeMarker) { var el = document.createElement('div'); el.className = 'pin'; el.textContent = '📍'; placeMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' }); }
    placeMarker.setLngLat([p.lon, p.lat]).addTo(map);
    if (fly) map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 15) });
    var d = me.pos ? G.fmtDist(G.dist(me.pos, p)) + ' dari Anda' : '';
    openSheet('<h2>' + esc(p.name) + '</h2><div class="sub">' + esc(p.addr) + (d ? '<br>' + esc(d) : '') + '</div>' +
      '<div class="row"><button class="btn primary" id="pRoute">🧭 Rute ke sini</button><button class="btn" id="pFrom">🟢 Dari sini</button><button class="btn" id="pShare">📤 Bagikan</button></div>', 'place');
    $('pRoute').onclick = function () { routeTo(p); };
    $('pFrom').onclick = function () { setEnd('from', p); };
    $('pShare').onclick = function () { pickChatTarget(function (to) { sendText(to, locText(p.name, p)); }); };
  }
  function locText(name, p) { return '📍 ' + clean(name, 80) + '\nhttps://www.openstreetmap.org/?mlat=' + p.lat.toFixed(5) + '&mlon=' + p.lon.toFixed(5) + '#map=17/' + p.lat.toFixed(5) + '/' + p.lon.toFixed(5); }
  var LOC_RE = /https:\/\/www\.openstreetmap\.org\/\?mlat=(-?\d+(?:\.\d+)?)&mlon=(-?\d+(?:\.\d+)?)/;

  /* ---------------- routing ---------------- */
  var mode = get('mode', 'moto');
  function clearRoute() { route = null; drawRoute(null); }
  /* Start and destination: { me: true } = current position, else { lat, lon, name, peer? }. */
  var ME = { me: true, name: 'Posisi saat ini' };
  var rt = { from: ME, to: null }, fromMarker = null, mapPick = null;
  function ptName(x) { return x ? (x.me ? '📍 Posisi saat ini' : x.name) : ''; }
  function ptPos(x) { return x.me ? (me.pos ? { lat: me.pos.lat, lon: me.pos.lon } : null) : { lat: x.lat, lon: x.lon }; }
  function routeTo(dest) { rt.to = dest; return planRoute(); }
  function odHTML() {
    return '';
    return '<div class="od"><div class="odcol"><button class="odf" id="odFrom"><span>Dari</span><b>' + esc(ptName(rt.from)) + '</b></button>' +
      '<button class="odf" id="odTo"><span>Ke</span><b>' + (rt.to ? esc(ptName(rt.to)) : '<i>Pilih tujuan…</i>') + '</b></button></div>' +
      '<button class="icon odsw" id="odSwap" aria-label="Tukar titik awal dan tujuan" title="Tukar">⇅</button></div>';
  }
  function wireOD() {
    if (!$('odFrom')) return;
    $('odFrom').onclick = function () { pickEndpoint('from'); };
    $('odTo').onclick = function () { pickEndpoint('to'); };
    $('odSwap').onclick = function () { if (!rt.to) return; var t = rt.from; rt.from = rt.to; rt.to = t; planRoute(); };
  }
  function endpointMarkers() {
    if (rt.to && !rt.to.me) {
      if (!placeMarker) { var el = document.createElement('div'); el.className = 'pin'; el.textContent = '📍'; placeMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' }); }
      placeMarker.setLngLat([rt.to.lon, rt.to.lat]).addTo(map);
    } else if (placeMarker) placeMarker.remove();
    if (rt.from && !rt.from.me) {
      if (!fromMarker) { var e2 = document.createElement('div'); e2.className = 'start-pin'; fromMarker = new maplibregl.Marker({ element: e2 }); }
      fromMarker.setLngLat([rt.from.lon, rt.from.lat]).addTo(map);
    } else if (fromMarker) fromMarker.remove();
  }
  function plannerSheet(msg) {
    openSheet('<h2>' + (rt.to ? 'Rute ke ' + esc(ptName(rt.to)) : 'Rute') + '</h2>' + (msg ? '<div class="sub">' + msg + '</div>' : ''), 'route');
  }
  /** Choose a start or destination: current position, an online person, search, or a tap on the map. */
  function pickEndpoint(which) {
    var people = Object.keys(peers).filter(function (k) { return peers[k].pos; }).slice(0, 6);
    openModal('<h1>' + (which === 'from' ? '🟢 Titik awal' : '📍 Tujuan') + '</h1>' +
      '<label class="field"><input type="text" id="pkQ" placeholder="Cari tempat atau alamat" autocomplete="off" enterkeyhint="search"></label>' +
      '<ul class="people pk" id="pkL"><li data-a="me"><span class="av">📍</span><div class="nm">Posisi saat ini</div></li>' +
      '<li data-a="map"><span class="av">🗺️</span><div class="nm">Pilih di peta</div></li>' +
      people.map(function (k) { return '<li data-a="peer" data-k="' + k + '">' + avHTML(peers[k].av) + '<div><div class="nm">' + esc(peers[k].name) + '</div><div class="meta">Posisi orang ini sekarang</div></div></li>'; }).join('') +
      '</ul><ul class="people pk" id="pkR"></ul><div class="row"><button class="btn" id="pkCancel">Batal</button></div>');
    var res = [];
    function done(pt) { closeModal(); rt[which] = pt; planRoute(); }
    $('pkCancel').onclick = closeModal;
    $('pkL').onclick = function (e) {
      var li = e.target.closest('li[data-a]'); if (!li) return;
      if (li.dataset.a === 'me') { startGPS(); done(ME); }
      else if (li.dataset.a === 'peer') { var pp = peers[li.dataset.k]; if (pp && pp.pos) done({ lat: pp.pos.lat, lon: pp.pos.lon, name: pp.name, peer: li.dataset.k }); }
      else { closeModal(); $('sheet').hidden = true; document.body.classList.remove('sheet-open'); mapPick = which; toast('Ketuk peta untuk memilih ' + (which === 'from' ? 'titik awal' : 'tujuan'), 6000); }
    };
    $('pkR').onclick = function (e) { var li = e.target.closest('li[data-i]'); if (li) done(res[+li.dataset.i]); };
    var last = '';
    var search = debounce(function () {
      var v = $('pkQ') && $('pkQ').value.trim(); if (!v || v.length < 3 || v === last) return; last = v;
      var c = map.getCenter();
      fetchJSON(CFG.photon + '/api/?q=' + encodeURIComponent(v) + '&limit=8&lat=' + c.lat.toFixed(4) + '&lon=' + c.lng.toFixed(4), 10000).then(function (j) {
        if (!$('pkR') || $('pkQ').value.trim() !== v) return;
        res = (j.features || []).map(function (f) { var t = photonText(f); return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], name: t.title, addr: t.sub }; }).filter(function (x) { return x.name; });
        $('pkR').innerHTML = res.length ? res.map(function (r, i) { return '<li data-i="' + i + '"><span class="av">🔎</span><div style="min-width:0"><div class="nm">' + esc(r.name) + '</div><div class="meta">' + esc(r.addr) + '</div></div></li>'; }).join('') : '<li class="meta">Tidak ditemukan.</li>';
      }).catch(function () { if ($('pkR')) $('pkR').innerHTML = '<li class="meta">Pencarian gagal. Periksa koneksi.</li>'; last = ''; });
    }, 350);
    $('pkQ').addEventListener('input', search);
    $('pkQ').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); if (res[0]) done(res[0]); else { last = ''; search(); } } });
  }
  map.on('click', function (e) {
    if (!mapPick) return;
    var which = mapPick, ll = e.lngLat; mapPick = null;
    var pt = { lat: ll.lat, lon: ll.lng, name: ll.lat.toFixed(5) + ', ' + ll.lng.toFixed(5) };
    rt[which] = pt; planRoute();
    fetchJSON(CFG.photon + '/reverse?lat=' + ll.lat.toFixed(6) + '&lon=' + ll.lng.toFixed(6) + '&limit=1', 8000).then(function (j) {
      var f = j && j.features && j.features[0]; if (!f || rt[which] !== pt) return;
      pt.name = photonText(f).title || pt.name; syncOD();
    }).catch(function () {});
  });
  function planRoute(keepChoice) {
    endpointMarkers(); syncOD(); wireModes();
    if (!rt.to) { if (!nav) plannerSheet('Isi kolom "Ke" di atas untuk melihat rute.'); return Promise.resolve(null); }
    if ((rt.from.me || rt.to.me) && !me.pos) {
      startGPS(); if (!nav) plannerSheet('Menunggu lokasi Anda…');
      var tries = 0, iv = setInterval(function () { if (me.pos) { clearInterval(iv); planRoute(keepChoice); } else if (++tries > 30) { clearInterval(iv); plannerSheet('Lokasi Anda belum ditemukan. Pilih titik awal lain atau aktifkan GPS.'); } }, 500);
      return Promise.resolve(null);
    }
    var from = ptPos(rt.from), dest = ptPos(rt.to); dest.name = rt.to.me ? 'Posisi saat ini' : rt.to.name;
    if (G.dist(from, dest) < 15) { if (!nav) plannerSheet('Titik awal dan tujuan sama. Pilih titik lain.'); return Promise.resolve(null); }
    if (!nav) plannerSheet('Menghitung rute ' + G.MODES[mode].label.toLowerCase() + '…');
    var md = G.MODES[mode], gol = (profile && profile.gol) || 1;
    function osrm(noToll) {
      return fetchJSON(G.routeUrl(CFG.osrm, mode, from, dest, { noToll: noToll }), 20000).then(function (j) {
        if (!j || j.code !== 'Ok' || !j.routes || !j.routes[0]) throw new Error(j && j.code || 'noroute');
        var r = j.routes[0], steps = r.legs[0].steps, ferry = false;
        steps.forEach(function (st) {
          st.toll = (st.intersections || []).some(function (x) { return x.classes && x.classes.indexOf('toll') >= 0; });
          if (st.mode === 'ferry') { st.ferry = true; ferry = true; }
          st.text = G.stepText(st);
        });
        return { geometry: r.geometry, distance: r.distance, duration: r.duration * (md.factor || 1), steps: steps, toll: G.tollMetres(steps), hasFerry: ferry, engine: 'osrm' };
      });
    }
    function one(noToll) {
      return fetchJSON(G.valhallaUrl(CFG.valhalla, mode, from, dest, { noToll: noToll }), 25000).then(function (j) {
        var r = G.fromValhalla(j); if (!r) throw new Error('noroute'); return r;
      }).catch(function () { return osrm(noToll); }).then(function (r) {
        r.dest = dest; r.to = rt.to; r.from = rt.from; r.noToll = !!noToll; r.tollCost = G.tollCost(r.toll, gol);
        if (mode === 'moto' && r.toll.m > 200) r.warnToll = true;
        return r;
      });
    }
    var want = mode === 'car' ? [false, true] : mode === 'moto' ? [true] : [false];
    var seq = mode === 'car' && route && keepChoice ? (route.noToll ? [true] : [false]) : want;
    return Promise.all(seq.map(function (nt) { return one(nt).catch(function () { return null; }); })).then(function (rs) {
      var opts = rs.filter(Boolean);
      return opts;
    }).then(function (opts) {
      if (!opts.length) throw new Error('noroute');
      // drop the "no toll" option when it is the same road as the toll one
      if (opts.length === 2 && (!opts[0].toll.m || Math.abs(opts[0].distance - opts[1].distance) < 50)) opts = [opts[0]];
      opts.forEach(function (o) { o.options = opts; });
      route = opts[0]; route.at = Date.now();
      drawRoute(route);
      if (!nav) {
        var b = new maplibregl.LngLatBounds(); route.geometry.coordinates.forEach(function (c) { b.extend(c); });
        map.fitBounds(b, { padding: { top: 90, bottom: Math.round(window.innerHeight * 0.45), left: 40, right: 40 }, maxZoom: 16 });
        renderRoute();
      }
      return route;
    }).catch(function () {
      if (nav) return null;
      plannerSheet('Rute tidak ditemukan atau server rute sedang sibuk. Coba lagi sebentar lagi.<div class="row"><button class="btn" id="rAgain">Coba lagi</button></div>');
      $('rAgain').onclick = function () { planRoute(); };
      return null;
    });
  }
  function modesHTML() {
    return '<div class="modes">' + Object.keys(G.MODES).map(function (k) { var m = G.MODES[k]; return '<button data-m="' + k + '" class="' + (k === mode ? 'on' : '') + '">' + m.icon + ' ' + m.label + '</button>'; }).join('') + '</div>';
  }
  function wireModes() {
    $('topModes').innerHTML = modesHTML().replace(/^<div class="modes">|<\/div>$/g, '');
    Array.prototype.forEach.call(document.querySelectorAll('#topModes button'), function (b) { b.onclick = function () { mode = b.dataset.m; set('mode', mode); wireModes(); if (rt.to) planRoute(); }; });
  }
  function optLabel(o) { return o.toll.m > 200 ? 'Lewat tol' : (o.noToll ? 'Tanpa tol' : 'Rute tercepat'); }
  function tollLine(o) {
    var ferry = o.hasFerry ? '<div class="toll">⛴️ Rute ini menyeberang dengan kapal ferry. Cek jadwal dan tiket kapal.</div>' : '';
    if (o.toll.m <= 200) return (mode === 'moto' ? '<div class="toll ok">🏍️ Rute motor tidak lewat jalan tol</div>' : '') + ferry;
    if (mode === 'moto') return '<div class="toll">⚠️ Tidak ditemukan rute motor tanpa tol. Motor dilarang masuk tol: ikuti rambu dan cari jalan lain.</div>' + ferry;
    return '<div class="toll">🛣️ Lewat tol ±' + G.fmtDist(o.toll.m) + ' · perkiraan biaya <b>' + G.rupiah(o.tollCost) + '</b> (Gol. ' + ((profile && profile.gol) || 1) + ')</div>' + ferry;
  }
  function renderRoute() {
    var r = route, opts = r.options || [r];
    var alt = opts.length > 1 ? '<div class="opts">' + opts.map(function (o, i) {
      return '<button data-o="' + i + '" class="' + (o === r ? 'on' : '') + '"><b>' + optLabel(o) + '</b><span>' + G.fmtDur(o.duration) + ' · ' + G.fmtDist(o.distance) + '</span><span>' + (o.toll.m > 200 ? G.rupiah(o.tollCost) : 'Gratis') + '</span></button>';
    }).join('') + '</div>' : '';
    var steps = r.steps.map(function (s) { var tl = s.toll && !s.ferry; return '<li><span>' + (tl ? '🛣️ ' : '') + esc(G.stepText(s)) + '</span><span class="d">' + (s.distance ? G.fmtDist(s.distance) : '') + '</span></li>'; }).join('');
    var canNav = r.from && r.from.me && !(r.to && r.to.me);
    openSheet('<h2>Rute ke ' + esc(ptName(r.to)) + '</h2>' + (r.from && !r.from.me ? '<div class="sub" style="margin:0 0 4px">dari ' + esc(r.from.name) + '</div>' : '') + alt +
      '<div class="big">' + G.fmtDur(r.duration) + ' <small>(' + G.fmtDist(r.distance) + ')</small></div>' + tollLine(r) +

      '<div class="row">' + (canNav ? '<button class="btn primary" id="rGo">▶ Mulai</button>' : '') + '<button class="btn" id="rBack">Kembali</button></div>' +
      (canNav ? '' : '<p class="note">Navigasi belokan langsung hanya tersedia jika titik awal = posisi saat ini.</p>') +
      '<ol class="steps">' + steps + '</ol><p class="note">Rute dari ' + (r.engine === 'osrm' ? 'OSRM' : 'Valhalla') + ' (FOSSGIS) / OpenStreetMap. Waktu tempuh perkiraan tanpa data kemacetan. Biaya tol hanya perkiraan (rata-rata ±Rp 1.000/km, tarif resmi per ruas bisa berbeda; ubah golongan di profil). Selalu patuhi rambu lalu lintas.</p>', 'route');

    Array.prototype.forEach.call(document.querySelectorAll('#sheetBody .opts button'), function (b) { b.onclick = function () { route = opts[+b.dataset.o]; drawRoute(route); renderRoute(); }; });
    if (canNav) $('rGo').onclick = startNav;
    $('rBack').onclick = function () { closeSheet(); };
  }

  /* ---------------- turn-by-turn ---------------- */
  function startNav() {
    if (!route) return;
    nav = { i: 0, off: 0, lastReroute: 0 };
    closeSheet(); document.body.classList.add('navigating'); $('navBanner').hidden = false;
    setFollow(true); navTick();
  }
  function stopNav() {
    if (!nav) return; nav = null;
    document.body.classList.remove('navigating'); $('navBanner').hidden = true;
    map.easeTo({ pitch: 0, bearing: 0 });
  }
  $('nbStop').onclick = function () { stopNav(); clearRoute(); clearPlace(); if (fromMarker) fromMarker.remove(); setFollow(false); rt = { from: ME, to: null }; syncOD(); };
  function navTick() {
    if (!nav || !route || !me.pos) return;
    var st = route.steps, p = me.pos;
    // advance past maneuvers we have reached
    while (nav.i < st.length - 1) {
      var loc = st[nav.i + 1].maneuver.location;
      if (G.dist(p, { lat: loc[1], lon: loc[0] }) < 25) nav.i++; else break;
    }
    var dest = route.dest;
    if (G.dist(p, dest) < 30) { toast('🏁 Anda sudah tiba di tujuan'); stopNav(); clearRoute(); return; }
    var next = st[Math.min(nav.i + 1, st.length - 1)], nl = next.maneuver.location;
    var dNext = G.dist(p, { lat: nl[1], lon: nl[0] });
    var left = dNext; for (var k = nav.i + 1; k < st.length; k++) left += st[k].distance;
    $('nbDist').textContent = G.fmtDist(dNext); $('nbText').textContent = G.stepText(next);
    $('nbLeft').textContent = 'Sisa ' + G.fmtDist(left) + ' · ± ' + G.fmtDur(route.duration * Math.min(1, left / Math.max(1, route.distance)));
    map.easeTo({ center: [p.lon, p.lat], zoom: 17, pitch: 50, bearing: p.hdg != null ? p.hdg : map.getBearing(), duration: 600 });
    // off route → recalculate (at most every 20 s)
    if (G.distToLine(p, route.geometry.coordinates) > 60) nav.off++; else nav.off = 0;
    if (nav.off >= 2 && Date.now() - nav.lastReroute > 20000) { nav.lastReroute = Date.now(); nav.off = 0; toast('Menghitung ulang rute…'); planRoute(true).then(function () { if (nav) nav.i = 0; }); }
  }

  /* ---------------- sheet & modal ---------------- */
  var sheetKind = null;
  function openSheet(html, kind) {
    var s = $('sheet'); $('sheetBody').innerHTML = html; s.hidden = false; s.classList.toggle('tall', kind === 'chat');
    sheetKind = kind; document.body.classList.add('sheet-open');
    requestAnimationFrame(function () { document.documentElement.style.setProperty('--sheet-h', s.offsetHeight + 'px'); });
  }
  function closeSheet() {
    $('sheet').hidden = true; document.body.classList.remove('sheet-open');
    if (sheetKind === 'place') clearPlace();
    if (sheetKind === 'route' && !nav) { clearRoute(); clearPlace(); if (fromMarker) fromMarker.remove(); mapPick = null; rt = { from: ME, to: null }; syncOD(); }
    sheetKind = null; chatOpen = null;
  }
  $('sheetClose').onclick = closeSheet;
  function openModal(html) { $('modalBody').innerHTML = html; $('modal').hidden = false; }
  function closeModal() { $('modal').hidden = true; }

  /* ---------------- profile ---------------- */
  function renderMeBtn() { if (typeof renderMeMarker === 'function') renderMeMarker(); var b = $('btnMe'); b.textContent = profile ? profile.e : '🙂'; b.style.background = profile ? profile.c : '#ccc'; }
  function profileForm(first) {
    var pr = profile || { name: '', e: EMOJIS[0], c: COLORS[0], share: true, offline: false, gol: 1 };
    var sel = { e: pr.e, c: pr.c };
    openModal((first ? '<h1>Selamat datang di Cumie Darat 🦑</h1><p class="sub">Peta, rute, dan obrolan bersama semua pengguna yang sedang online.</p>' : '<h1>Profil saya</h1>') +
      '<label class="field"><span>Nama panggilan</span><input type="text" id="fName" maxlength="30" value="' + esc(pr.name) + '" placeholder="mis. Arya"></label>' +
      '<div class="field"><span>Pilih hewan laut Anda</span><div class="emojis" id="fEm">' + EMOJIS.map(function (e) { return '<button type="button" data-e="' + e + '" title="' + SEA_NAMES[e] + '" aria-label="' + SEA_NAMES[e] + '" class="' + (e === sel.e ? 'on' : '') + '">' + e + '</button>'; }).join('') + '</div></div>' +
      '<div class="field"><span>Warna</span><div class="colors" id="fCo">' + COLORS.map(function (c) { return '<button type="button" data-c="' + c + '" style="background:' + c + '" class="' + (c === sel.c ? 'on' : '') + '" aria-label="Warna ' + c + '"></button>'; }).join('') + '</div></div>' +
      '<label class="field"><span>Kendaraan utama (jadi pilihan awal rute & golongan tol)</span><select id="fVeh">' + VEHICLES.map(function (v) { return '<option value="' + v[0] + '"' + (vehOf(pr) === v[0] ? ' selected' : '') + '>' + v[1] + '</option>'; }).join('') + '</select></label>' +
      '<div class="row" style="gap:10px"><label class="field" style="flex:1;margin:0"><span>Peringatan kecepatan di atas</span><select id="fSpd">' + [[80, '80 km/j'], [100, '100 km/j'], [120, '120 km/j'], [0, 'Mati']].map(function (o) { return '<option value="' + o[0] + '"' + ((pr.spdLim != null ? pr.spdLim : 100) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
      '<label class="field" style="flex:1;margin:0"><span>Ingatkan istirahat setelah</span><select id="fRest">' + [[120, '2 jam'], [180, '3 jam'], [240, '4 jam (sesuai UU, bawaan)'], [0, 'Mati']].map(function (o) { return '<option value="' + o[0] + '"' + ((pr.restMin != null ? pr.restMin : 240) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label></div>' +
      '<label class="check"><input type="checkbox" id="fShare"' + (pr.share ? ' checked' : '') + '><span><b>Tampilkan posisi saya di peta</b><br>Posisi Anda terlihat oleh <b>semua pengguna Cumie Darat yang online</b>. Matikan kapan saja.</span></label>' +
      (first ? '<div class="warn">Jangan bagikan posisi saat di rumah jika tidak ingin alamat Anda diketahui orang lain. Obrolan umum bisa dibaca semua pengguna; obrolan pribadi terenkripsi antar dua perangkat.</div>' :
        '<label class="check"><input type="checkbox" id="fOff"' + (pr.offline ? ' checked' : '') + '><span><b>Mode tidak terlihat</b><br>Putus dari jaringan: Anda tidak terlihat dan tidak menerima pesan.</span></label>') +
      '<label class="check"><input type="checkbox" id="fAge"' + (first ? '' : ' checked') + '><span>Saya berusia 13 tahun ke atas dan akan sopan di obrolan.</span></label>' +
      '<div class="row"><button class="btn primary" id="fSave">' + (first ? 'Mulai' : 'Simpan') + '</button>' + (first ? '' : '<button class="btn" id="fCancel">Batal</button>') + '</div>' +
      (first ? '' : '<hr><div class="row"><button class="btn danger" id="fWipe">Hapus data di perangkat ini</button></div>' +
        '<p class="note">ID perangkat: ' + esc(myPub ? L.shortId(myPub) : '–') + '<br>Peta © <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">kontributor OpenStreetMap</a>. Pencarian: Photon (komoot). Rute: Valhalla (FOSSGIS), cadangan OSRM. Obrolan: relay Nostr publik.</p>'));
    $('fEm').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; sel.e = b.dataset.e; Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); }); };
    $('fCo').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; sel.c = b.dataset.c; Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); }); };
    $('fSave').onclick = function () {
      var name = clean($('fName').value, 30);
      if (name.length < 2) { toast('Isi nama panggilan (minimal 2 huruf).'); $('fName').focus(); return; }
      if (!$('fAge').checked) { toast('Centang pernyataan usia dulu.'); return; }
      var wasOff = profile && profile.offline;
      profile = { name: name, e: sel.e, c: sel.c, spdLim: +$('fSpd').value, restMin: +$('fRest').value, veh: $('fVeh').value, gol: /^g\d$/.test($('fVeh').value) ? +$('fVeh').value.slice(1) : (pr.gol || 1), share: $('fShare').checked, offline: first ? false : $('fOff').checked };
      set('profile', profile); renderMeBtn(); closeModal();
      mode = VEH_MODE[profile.veh] || 'car'; set('mode', mode); drive.set('speedLimit', profile.spdLim); drive.set('restAfterMin', profile.restMin);
      if (first) { boot(); return; }
      if (profile.offline && client) { sendBye(); client.stop(); client = null; updateNet(); }
      else if (!profile.offline && (wasOff || !client)) startLive();
      else sendLive();
    };
    if (!first) {
      $('fCancel').onclick = closeModal;
      $('fWipe').onclick = function () {
        if (!confirm('Hapus profil, obrolan pribadi, dan kunci perangkat dari HP ini?')) return;
        sendBye(); Object.keys(localStorage).filter(function (k) { return k.indexOf('cd:') === 0; }).forEach(function (k) { localStorage.removeItem(k); });
        location.reload();
      };
    }
  }
  $('btnMe').onclick = function () { profileForm(false); };

  /* ---------------- live (positions + chat) ---------------- */
  function deviceKey() {
    var h = get('sk', null);
    if (!h || !/^[0-9a-f]{64}$/.test(h)) { h = nc.bytesToHex(nc.randomBytes(32)); set('sk', h); }
    return nc.hexToBytes(h);
  }
  function startLive() {
    if (client || !profile || profile.offline) return;
    if (!window.crypto || !crypto.subtle) { toast('Browser ini tidak mendukung enkripsi (butuh HTTPS).'); return; }
    client = L.createClient({
      relays: CFG.relays, code: CFG.publicCode, sk: deviceKey(), WebSocket: window.WebSocket, nc: nc, subtle: crypto.subtle,
      onLive: onLive, onChat: onChat, onDM: onDM, onStatus: updateNet
    });
    myPub = client.pubkey;
    client.start().then(function () { setTimeout(sendLive, 1500); });
  }
  function meInfo() { return { name: profile.name, av: { e: profile.e, c: profile.c } }; }
  function sendLive() {
    if (!client || !profile) return;
    var p = meInfo();
    if (profile.share && me.pos && Date.now() - me.pos.t < 120000) p.pos = { lat: +me.pos.lat.toFixed(6), lon: +me.pos.lon.toFixed(6), acc: me.pos.acc, hdg: me.pos.hdg, spd: me.pos.spd, t: me.pos.t };
    client.sendLive(p).catch(function () {});
  }
  function sendBye() { if (client) client.sendLive({ k: 'bye', name: profile && profile.name }).catch(function () {}); }
  setInterval(sendLive, CFG.liveEveryMs);
  var netWas = null;
  function updateNet() {
    var s = client ? client.status() : { connected: 0 }, ok = s.connected > 0;
    if (profile && profile.offline) netNote('Mode tidak terlihat');
    else if (netWas === true && !ok) netNote('Koneksi obrolan terputus, menyambung ulang…');
    netWas = ok;
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && client) { client.reconnect(); sendLive(); } });
  window.addEventListener('pagehide', sendBye);
  window.addEventListener('online', function () { if (client) { client.reconnect(); sendLive(); } });

  function onLive(p) {
    if (p.me || blocked[p.from]) return;
    if (p.k === 'bye') { delete peers[p.from]; renderPeers(); return; }
    var old = peers[p.from];
    if (old && old.at > p.at) return;
    var pos = p.pos || null;
    if (pos && pos.hdg == null && old && old.pos) {
      var mv = G.dist(old.pos, pos);
      pos.hdg = mv > 5 ? Math.round(G.bearing(old.pos, pos)) : old.pos.hdg;
      if (pos.spd == null && mv > 5 && p.at > old.at) pos.spd = +(mv / ((p.at - old.at) / 1000) * 3.6).toFixed(1);
    }
    peers[p.from] = { name: p.name, av: p.av, pos: pos, at: p.at, st: p.st };
    if (dms[p.from]) { dms[p.from].name = p.name; dms[p.from].av = p.av; }
    renderPeers();
  }
  var markers = {};
  /** Glide a marker from where it is to ll over ms (fish swim instead of jumping). */
  function glide(m, ll, ms) {
    var a = m._map ? m.getLngLat() : null; if (!a) { m.setLngLat(ll); return; }
    var b = { lng: ll[0], lat: ll[1] }, t0 = performance.now(); cancelAnimationFrame(m._raf);
    if (Math.abs(a.lng - b.lng) > 0.5 || Math.abs(a.lat - b.lat) > 0.5) { m.setLngLat(ll); return; }
    (function step(t) { var k = Math.min(1, (t - t0) / ms), e = k * (2 - k); m.setLngLat([a.lng + (b.lng - a.lng) * e, a.lat + (b.lat - a.lat) * e]); if (k < 1) m._raf = requestAnimationFrame(step); })(t0);
  }
  /** Face the fish left/right by heading, wiggle while moving, point the small arrow at the heading. */
  function pose(el, hdg, moving) {
    var av = el.querySelector('.av'), hd = el.querySelector('.hd');
    if (av) { if (hdg != null) av.classList.toggle('right', hdg > 0 && hdg < 180); av.classList.toggle('moving', !!moving); }
    if (hd) { hd.hidden = hdg == null || !moving; if (hdg != null) hd.style.transform = 'rotate(' + hdg + 'deg)'; }
  }
  function renderPeers() {
    var now = Date.now(), n = 0;
    Object.keys(peers).forEach(function (k) { if (now - peers[k].at > PEER_TTL) delete peers[k]; });
    Object.keys(markers).forEach(function (k) { if (!peers[k] || !peers[k].pos) { markers[k].remove(); delete markers[k]; } });
    Object.keys(peers).forEach(function (k) {
      var p = peers[k]; n++;
      if (!p.pos) return;
      var m = markers[k];
      if (!m) {
        var el = document.createElement('div'); el.className = 'pm';
        el.addEventListener('click', function (e) { e.stopPropagation(); openPerson(k); });
        m = markers[k] = new maplibregl.Marker({ element: el, anchor: 'top', offset: [0, -19] });
      }
      var el2 = m.getElement();
      var sig = (p.av && p.av.e) + (p.av && p.av.c) + p.name;
      if (el2._sig !== sig) { el2._sig = sig; el2.innerHTML = '<span class="hd" hidden></span>' + avHTML(p.av) + '<span class="lb">' + esc(p.name) + '</span>'; }
      el2.classList.toggle('stale', now - p.at > PEER_STALE);
      pose(el2, p.pos.hdg, p.pos.spd != null && p.pos.spd > 2 && now - p.at < PEER_STALE);
      if (!m._map) { m.setLngLat([p.pos.lon, p.pos.lat]).addTo(map); } else glide(m, [p.pos.lon, p.pos.lat], 1200);
    });
    $('peopleN').textContent = n;
    if (sheetKind === 'people') renderPeopleList();
    if (sheetKind === 'person' && personOpen && peers[personOpen]) openPerson(personOpen, true);
  }
  setInterval(renderPeers, 10000);

  /* ---------------- people ---------------- */
  $('btnPeople').onclick = renderPeopleList;
  function renderPeopleList() {
    var ks = Object.keys(peers).sort(function (a, b) {
      var pa = peers[a], pb = peers[b];
      if (me.pos && pa.pos && pb.pos) return G.dist(me.pos, pa.pos) - G.dist(me.pos, pb.pos);
      return (pb.pos ? 1 : 0) - (pa.pos ? 1 : 0) || pb.at - pa.at;
    });
    var html = ks.map(function (k) {
      var p = peers[k], d = me.pos && p.pos ? G.fmtDist(G.dist(me.pos, p.pos)) : (p.pos ? '' : 'posisi disembunyikan');
      return '<li data-k="' + k + '">' + avHTML(p.av) + '<div><div class="nm">' + esc(p.name) + '</div><div class="meta"><span class="dot"></span>' + G.ago(p.at) + '</div></div><div class="r">' + esc(d) + '</div></li>';
    }).join('');
    openSheet('<h2>Orang online (' + ks.length + ')</h2><div class="sub">Semua pengguna Cumie Darat yang sedang membuka aplikasi.</div>' +
      (ks.length ? '<ul class="people" id="pl">' + html + '</ul>' : '<div class="empty">Belum ada orang lain yang online. Ajak teman memasang Cumie Darat!</div>'), 'people');
    if ($('pl')) $('pl').onclick = function (e) { var li = e.target.closest('li[data-k]'); if (li) openPerson(li.dataset.k); };
  }
  var personOpen = null;
  function openPerson(k, refresh) {
    var p = peers[k] || (dms[k] && { name: dms[k].name, av: dms[k].av, pos: null, at: 0 });
    if (!p) { toast('Orang ini sudah offline.'); return; }
    personOpen = k;
    var online = peers[k] && Date.now() - p.at < PEER_TTL;
    var d = me.pos && p.pos ? G.fmtDist(G.dist(me.pos, p.pos)) + ' dari Anda' : p.pos ? '' : 'Posisi disembunyikan';
    openSheet('<div class="row" style="align-items:center">' + avHTML(p.av, 'lg') + '<div><h2>' + esc(p.name) + '</h2><div class="sub" style="margin:0"><span class="dot' + (online ? '' : ' off') + '"></span>' + (online ? 'Online · ' + G.ago(p.at) : 'Offline') + ' · ID ' + esc(L.shortId(k)) + '</div></div></div>' +
      '<div class="sub">' + esc(d) + (p.pos && p.pos.spd ? ' · ' + Math.round(p.pos.spd) + ' km/j' : '') + '</div>' +
      '<div class="row"><button class="btn primary" id="psChat">💬 Chat</button>' + (p.pos ? '<button class="btn" id="psShow">📍 Lihat</button><button class="btn" id="psRoute">🧭 Rute ke sini</button>' : '') + '</div>' +
      '<div class="row"><button class="btn danger" id="psBlock">🚫 Blokir</button></div>', 'person');
    $('psChat').onclick = function () { openChat(k); };
    if (p.pos) {
      $('psShow').onclick = function () { map.flyTo({ center: [p.pos.lon, p.pos.lat], zoom: Math.max(map.getZoom(), 16) }); };
      $('psRoute').onclick = function () { routeTo({ lat: p.pos.lat, lon: p.pos.lon, name: p.name, peer: k }); };
      if (!refresh) map.easeTo({ center: [p.pos.lon, p.pos.lat] });
    }
    $('psBlock').onclick = function () {
      if (!confirm('Blokir ' + p.name + '? Posisi dan pesannya tidak akan tampil lagi di HP ini.')) return;
      blocked[k] = 1; set('blocked', blocked); delete peers[k]; delete dms[k]; set('dm', dms);
      pubMsgs = pubMsgs.filter(function (m) { return m.from !== k; }); closeSheet(); renderPeers(); toast('Diblokir');
    };
  }

  /* ---------------- chat ---------------- */
  function onChat(m) {
    if (blocked[m.from] || pubMsgs.some(function (x) { return x.id === m.id; })) return;
    pubMsgs.push({ id: m.id, from: m.from, me: m.me, name: m.name, av: m.av, text: m.text, at: m.at });
    pubMsgs.sort(function (a, b) { return a.at - b.at; }); if (pubMsgs.length > 300) pubMsgs.shift();
    if (chatOpen === 'pub') renderConv(); else if (!m.me && Date.now() - m.at < 10 * 60000) { unreadPub++; badge(); }
  }
  function onDM(m) {
    var k = m.me ? m.to : m.from; if (blocked[k] || !k) return;
    var t = dms[k] || (dms[k] = { name: m.name || (peers[k] && peers[k].name) || 'Tanpa nama', av: m.av || (peers[k] && peers[k].av), msgs: [], unread: 0 });
    if (t.msgs.some(function (x) { return x.id === m.id; })) return;
    if (!m.me) { t.name = m.name || t.name; t.av = m.av || t.av; }
    t.msgs.push({ id: m.id, me: !!m.me, text: m.text || '', at: m.at });
    t.msgs.sort(function (a, b) { return a.at - b.at; }); if (t.msgs.length > 200) t.msgs.shift();
    if (chatOpen === k) renderConv(); else if (!m.me) { t.unread++; if (chatOpen === 'list') renderList(); }
    set('dm', dms); badge();
  }
  function dmUnread() { return Object.keys(dms).reduce(function (s, k) { return s + (dms[k].unread || 0); }, 0); }
  function badge() {
    var n = unreadPub + dmUnread(), b = $('chatBadge'); b.hidden = !n; b.textContent = n > 99 ? '99+' : n;
    var tb = document.getElementById('tabDmN'); if (tb) { var d = dmUnread(); tb.hidden = !d; tb.textContent = d; }
    var tp = document.getElementById('tabPubN'); if (tp) { tp.hidden = !unreadPub; tp.textContent = unreadPub; }
  }
  $('btnChat').onclick = function () { openChat(dmUnread() && !unreadPub ? 'list' : 'pub'); };
  function chatShell(inner, active) {
    return '<div class="tabs"><button id="tabPub" class="' + (active === 'pub' ? 'on' : '') + '">Umum<span class="badge" id="tabPubN" hidden></span></button>' +
      '<button id="tabDm" class="' + (active !== 'pub' ? 'on' : '') + '">Pribadi<span class="badge" id="tabDmN" hidden></span></button></div>' + inner;
  }
  function wireTabs() { $('tabPub').onclick = function () { openChat('pub'); }; $('tabDm').onclick = function () { openChat('list'); }; badge(); }
  function openChat(target) {
    if (!client) { if (profile && profile.offline) { toast('Matikan mode tidak terlihat di profil untuk mengobrol.'); return; } startLive(); }
    chatOpen = target;
    if (target === 'list') return renderList();
    var head = target === 'pub' ? '' : '<div class="row" style="align-items:center;margin:0 0 4px"><button class="link" id="cBack">‹ Kembali</button>' + avHTML(dms[target] && dms[target].av || (peers[target] && peers[target].av)) +
      '<b id="cWho" style="cursor:pointer">' + esc((dms[target] && dms[target].name) || (peers[target] && peers[target].name) || '') + '</b></div><div class="note">🔒 Pesan pribadi terenkripsi, hanya bisa dibaca kalian berdua.</div>';
    openSheet(chatShell(head + '<div class="msgs" id="msgs"></div><div class="compose"><button class="loc" id="cLoc" title="Kirim lokasi saya" aria-label="Kirim lokasi saya">📍</button><textarea id="cText" maxlength="500" placeholder="Tulis pesan…"></textarea><button id="cSend" aria-label="Kirim">➤</button></div>', target), 'chat');
    wireTabs();
    if (target !== 'pub') { $('cBack').onclick = function () { openChat('list'); }; $('cWho').onclick = function () { openPerson(target); }; }
    var ta = $('cText');
    $('cSend').onclick = function () { var t = clean(ta.value, 500); if (!t) return; ta.value = ''; sendText(target, t); };
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('cSend').onclick(); } });
    $('cLoc').onclick = function () { if (!me.pos) { startGPS(); toast('Lokasi Anda belum ditemukan.'); return; } sendText(target, locText('Lokasi ' + profile.name, me.pos)); };
    $('msgs').onclick = function (e) {
      var w = e.target.closest('[data-who]'); if (w) { openPerson(w.dataset.who); return; }
      var lb = e.target.closest('[data-lat]'); if (lb) { var p = { lat: +lb.dataset.lat, lon: +lb.dataset.lon, name: lb.dataset.name || 'Lokasi dibagikan', addr: (+lb.dataset.lat).toFixed(5) + ', ' + (+lb.dataset.lon).toFixed(5) }; showPlace(p, true); }
    };
    renderConv();
  }
  function msgHTML(m, showWho) {
    var body = esc(m.text), loc = LOC_RE.exec(m.text || '');
    if (loc) {
      var title = m.text.slice(0, m.text.indexOf('https://')).replace(/^📍\s*/, '').trim();
      body = '📍 ' + esc(title) + '<button class="locbtn" data-lat="' + esc(loc[1]) + '" data-lon="' + esc(loc[2]) + '" data-name="' + esc(title) + '">Lihat di peta</button>';
    }
    return '<div class="msg' + (m.me ? ' me' : '') + '">' + (showWho && !m.me ? '<div class="who" data-who="' + esc(m.from) + '">' + esc(m.av && m.av.e || '') + ' ' + esc(m.name) + '</div>' : '') + body + '<div class="tm">' + hhmm(m.at) + '</div></div>';
  }
  function renderConv() {
    var box = $('msgs'); if (!box) return;
    var list = chatOpen === 'pub' ? pubMsgs : (dms[chatOpen] ? dms[chatOpen].msgs : []);
    var atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    box.innerHTML = list.length ? list.map(function (m) { return msgHTML(m, chatOpen === 'pub'); }).join('') :
      '<div class="empty">' + (chatOpen === 'pub' ? 'Obrolan umum: semua pengguna online bisa membaca. Sapa yang lain! 👋' : 'Belum ada pesan. Mulai obrolan pribadi.') + '</div>';
    if (atBottom || !box.dataset.init) { box.scrollTop = box.scrollHeight; box.dataset.init = 1; }
    if (chatOpen === 'pub') unreadPub = 0; else if (dms[chatOpen]) { dms[chatOpen].unread = 0; set('dm', dms); }
    badge();
  }
  function renderList() {
    var ks = Object.keys(dms).sort(function (a, b) { var x = dms[a].msgs, y = dms[b].msgs; return (y.length ? y[y.length - 1].at : 0) - (x.length ? x[x.length - 1].at : 0); });
    var html = ks.map(function (k) {
      var t = dms[k], last = t.msgs[t.msgs.length - 1], on = peers[k] ? '<span class="dot"></span>' : '<span class="dot off"></span>';
      return '<li data-k="' + k + '">' + avHTML(t.av) + '<div style="min-width:0"><div class="nm">' + on + esc(t.name) + '</div><div class="meta" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
        esc(last ? (last.me ? 'Anda: ' : '') + (LOC_RE.test(last.text) ? '📍 Lokasi' : last.text) : '') + '</div></div><div class="r">' + (last ? hhmm(last.at) : '') + (t.unread ? '<br><span class="badge" style="position:static">' + t.unread + '</span>' : '') + '</div></li>';
    }).join('');
    openSheet(chatShell(ks.length ? '<ul class="people" id="dl">' + html + '</ul>' : '<div class="empty">Belum ada obrolan pribadi. Ketuk orang di peta atau di daftar online, lalu pilih 💬 Chat.</div>', 'list'), 'chat');
    wireTabs(); chatOpen = 'list';
    if ($('dl')) $('dl').onclick = function (e) { var li = e.target.closest('li[data-k]'); if (li) openChat(li.dataset.k); };
  }
  var lastSend = 0;
  function sendText(to, text) {
    if (!client) { toast('Belum tersambung.'); return; }
    if (Date.now() - lastSend < 1000) { toast('Pelan-pelan ya 🙂'); return; }
    lastSend = Date.now();
    var pr = to === 'pub' ? client.sendChat(text, meInfo()) : client.sendDM(to, text, meInfo());
    pr.then(function (r) {
      if (!r || !r.sent) toast('Pesan belum terkirim: tidak ada koneksi ke relay.');
      else if (to !== chatOpen) toast(to === 'pub' ? 'Terkirim ke obrolan umum' : 'Terkirim');
    }).catch(function () { toast('Gagal mengirim.'); });
  }
  function pickChatTarget(cb) {
    var ks = Object.keys(dms).concat(Object.keys(peers).filter(function (k) { return !dms[k]; })).slice(0, 20);
    openModal('<h1>Bagikan ke…</h1><ul class="people" id="ptl"><li data-k="pub"><span class="av">💬</span><div class="nm">Obrolan umum</div></li>' +
      ks.map(function (k) { var p = dms[k] || peers[k]; return '<li data-k="' + k + '">' + avHTML(p.av) + '<div class="nm">' + esc(p.name) + '</div></li>'; }).join('') +
      '</ul><div class="row"><button class="btn" id="ptCancel">Batal</button></div>');
    $('ptCancel').onclick = closeModal;
    $('ptl').onclick = function (e) { var li = e.target.closest('li[data-k]'); if (!li) return; closeModal(); cb(li.dataset.k); };
  }

  wireModes();
  function topH() { document.documentElement.style.setProperty('--top-h', $('topCard').offsetHeight + 'px'); }
  topH(); window.addEventListener('resize', topH);
  /* ---------------- boot ---------------- */
  function boot() { renderMeBtn(); startGPS(); startLive(); }
  renderMeBtn();
  if (!profile) profileForm(true); else boot();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('service-worker.js').catch(function () {});
    var reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (reloaded || nav) return; reloaded = true; location.reload(); });
  }
  window.CD.debug = { peers: peers, dms: dms, pubMsgs: function () { return pubMsgs; }, me: me, route: function () { return route; }, client: function () { return client; } };
})();
