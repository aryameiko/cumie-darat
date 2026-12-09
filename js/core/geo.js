/*
 * Cumie Darat core — distances, formatting and turn-by-turn text (Bahasa Indonesia) from OSRM steps.
 * Works in the browser (window.CD.geo) and in Node (tests).
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else { root.CD = root.CD || {}; root.CD.geo = mod; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var R = 6371008.8;
  function rad(d) { return d * Math.PI / 180; }
  /** Great-circle distance in metres between {lat, lon} points. */
  function dist(a, b) {
    var dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  /** Initial bearing a → b in degrees 0–360. */
  function bearing(a, b) {
    var y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
    var x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function fmtDist(m) {
    if (m == null || !isFinite(m)) return '–';
    if (m < 1000) return Math.max(0, Math.round(m / 10) * 10) + ' m';
    if (m < 10000) return (m / 1000).toFixed(1).replace('.', ',') + ' km';
    return Math.round(m / 1000) + ' km';
  }
  function fmtDur(s) {
    if (s == null || !isFinite(s)) return '–';
    var min = Math.max(1, Math.round(s / 60));
    if (min < 60) return min + ' mnt';
    var h = Math.floor(min / 60), m = min % 60;
    return h + ' j' + (m ? ' ' + m + ' mnt' : '');
  }
  /** "baru saja", "3 mnt lalu", ... */
  function ago(ms, now) {
    var s = Math.max(0, Math.round(((now || Date.now()) - ms) / 1000));
    if (s < 45) return 'baru saja';
    if (s < 3600) return Math.round(s / 60) + ' mnt lalu';
    if (s < 86400) return Math.round(s / 3600) + ' jam lalu';
    return Math.round(s / 86400) + ' hari lalu';
  }
  var MOD = { 'uturn': 'putar balik', 'sharp right': 'belok tajam ke kanan', 'right': 'belok kanan', 'slight right': 'serong kanan',
    'straight': 'lurus', 'slight left': 'serong kiri', 'left': 'belok kiri', 'sharp left': 'belok tajam ke kiri' };
  var ORD = ['pertama', 'kedua', 'ketiga', 'keempat', 'kelima', 'keenam'];
  /** Indonesian instruction for one OSRM step. */
  function stepText(step) {
    var m = (step && step.maneuver) || {}, type = m.type, mod = m.modifier, road = step && (step.name || step.ref) || '';
    var on = road ? ' ke ' + road : '', along = road ? ' di ' + road : '';
    var turn = MOD[mod] || 'lanjutkan';
    switch (type) {
      case 'depart': return 'Mulai' + (road ? ' dari ' + road : '');
      case 'arrive': return mod === 'left' ? 'Tujuan ada di sebelah kiri' : mod === 'right' ? 'Tujuan ada di sebelah kanan' : 'Tiba di tujuan';
      case 'roundabout': case 'rotary': case 'roundabout turn':
        var ex = m.exit ? ' dan ambil keluar ' + (ORD[m.exit - 1] || 'ke-' + m.exit) : '';
        return 'Masuk bundaran' + ex + on;
      case 'exit roundabout': case 'exit rotary': return 'Keluar bundaran' + on;
      case 'merge': return 'Bergabung' + on;
      case 'on ramp': return 'Masuk jalan layang/tol' + on;
      case 'off ramp': return 'Keluar' + on;
      case 'fork': return (mod && mod.indexOf('left') >= 0 ? 'Ambil kiri di persimpangan' : mod && mod.indexOf('right') >= 0 ? 'Ambil kanan di persimpangan' : 'Ikuti persimpangan') + on;
      case 'end of road': return turn.charAt(0).toUpperCase() + turn.slice(1) + ' di ujung jalan' + on;
      case 'continue': case 'new name': case 'notification':
        return mod === 'straight' || !mod ? 'Lurus terus' + along : turn.charAt(0).toUpperCase() + turn.slice(1) + on;
      default:
        if (mod === 'straight') return 'Lurus terus' + along;
        return turn.charAt(0).toUpperCase() + turn.slice(1) + on;
    }
  }
  /** OSRM public profiles on routing.openstreetmap.de. Motorcycles use the car network. */
  var MODES = {
    car: { label: 'Mobil', icon: '🚗', path: 'routed-car' },
    moto: { label: 'Motor', icon: '🏍️', path: 'routed-car', factor: 0.85 },
    bike: { label: 'Sepeda', icon: '🚲', path: 'routed-bike' },
    foot: { label: 'Jalan', icon: '🚶', path: 'routed-foot' }
  };
  /** opts.noToll → exclude=toll (OSRM car profile class). */
  function routeUrl(base, mode, a, b, opts) {
    var md = MODES[mode] || MODES.car;
    return base + '/' + md.path + '/route/v1/driving/' + a.lon.toFixed(6) + ',' + a.lat.toFixed(6) + ';' + b.lon.toFixed(6) + ',' + b.lat.toFixed(6) +
      '?overview=full&geometries=geojson&steps=true&alternatives=false' + (opts && opts.noToll ? '&exclude=toll' : '');
  }
  /** Metres of the route on toll roads, from OSRM intersection classes (each step counted by the class of its first intersection, split evenly). */
  function tollMetres(steps) {
    var m = 0, stretches = 0, inToll = false;
    (steps || []).forEach(function (s) {
      var xs = s.intersections || [], n = xs.length || 1, tolled = 0;
      xs.forEach(function (x) { if (x.classes && x.classes.indexOf('toll') >= 0) tolled++; });
      var t = tolled > 0;
      if (t) { m += s.distance * (xs.length ? tolled / n : 1); if (!inToll) stretches++; }
      inToll = t;
    });
    return { m: m, stretches: stretches };
  }
  /**
   * Rough toll estimate (Rupiah). Indonesian tolls charge per section, not per km; this uses an average
   * of about Rp 1.000/km for Golongan I with at least Rp 10.000 per toll stretch, rounded to Rp 500.
   * Golongan II–III ×1,5, IV–V ×2 (approximate BPJT ratios). Always shown as an estimate.
   */
  var TOLL = { perKm: 1000, minStretch: 10000, gol: { 1: 1, 2: 1.5, 3: 1.5, 4: 2, 5: 2 } };
  function tollCost(t, gol) {
    if (!t || t.m < 200) return 0;
    var base = Math.max(t.m / 1000 * TOLL.perKm, t.stretches * TOLL.minStretch) * (TOLL.gol[gol || 1] || 1);
    return Math.round(base / 500) * 500;
  }
  function rupiah(n) { return 'Rp ' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  /** Distance in metres from point p to the polyline coords ([[lon,lat],...]); flat approximation, fine for < 50 km. */
  function distToLine(p, coords) {
    var best = Infinity, k = Math.cos(rad(p.lat)) * 111320, ky = 110540;
    for (var i = 0; i < coords.length - 1; i++) {
      var ax = (coords[i][0] - p.lon) * k, ay = (coords[i][1] - p.lat) * ky, bx = (coords[i + 1][0] - p.lon) * k, by = (coords[i + 1][1] - p.lat) * ky;
      var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
      var x = ax + t * dx, y = ay + t * dy, d = Math.sqrt(x * x + y * y);
      if (d < best) best = d;
    }
    return best;
  }
  return { tollMetres: tollMetres, tollCost: tollCost, rupiah: rupiah, TOLL: TOLL, dist: dist, bearing: bearing, fmtDist: fmtDist, fmtDur: fmtDur, ago: ago, stepText: stepText, MODES: MODES, routeUrl: routeUrl, distToLine: distToLine };
});
