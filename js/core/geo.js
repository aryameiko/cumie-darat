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
    if (step && step.text) return step.text;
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
  /* ---------- Valhalla (valhalla1.openstreetmap.de, FOSSGIS) ---------- */
  var COSTING = { car: 'auto', moto: 'motorcycle', bike: 'bicycle', foot: 'pedestrian' };
  /** Valhalla request. Ferries are strongly avoided for every mode; motorcycles avoid tolls and motorways (in Indonesia these are toll roads). */
  function valhallaUrl(base, mode, a, b, opts) {
    var c = COSTING[mode] || 'auto', co = { use_ferry: 0 };
    if (c === 'auto') co.use_tolls = opts && opts.noToll ? 0 : 1;
    if (c === 'motorcycle') { co.use_tolls = 0; co.use_highways = 0; }
    if (c === 'bicycle') co.bicycle_type = 'Hybrid';
    var req = { locations: [{ lat: +a.lat.toFixed(6), lon: +a.lon.toFixed(6) }, { lat: +b.lat.toFixed(6), lon: +b.lon.toFixed(6) }],
      costing: c, costing_options: {}, directions_options: { units: 'kilometers', language: 'en-US' } };
    req.costing_options[c] = co;
    return base + '/route?json=' + encodeURIComponent(JSON.stringify(req));
  }
  /** Decode an encoded polyline (precision 6) to [[lon, lat], ...]. */
  function decodePolyline6(str) {
    var i = 0, lat = 0, lon = 0, out = [];
    while (i < str.length) {
      var r = 0, sh = 0, b;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32);
      lat += (r & 1) ? ~(r >> 1) : (r >> 1);
      r = 0; sh = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32);
      lon += (r & 1) ? ~(r >> 1) : (r >> 1);
      out.push([lon / 1e6, lat / 1e6]);
    }
    return out;
  }
  /** Indonesian text for one Valhalla maneuver (type numbers from the Valhalla API reference). */
  function valhallaText(m) {
    var road = (m.street_names && m.street_names[0]) || (m.begin_street_names && m.begin_street_names[0]) || '';
    var on = road ? ' ke ' + road : '', t = m.type;
    switch (t) {
      case 1: case 2: case 3: return 'Mulai' + (road ? ' dari ' + road : '');
      case 4: return 'Tiba di tujuan';
      case 5: return 'Tujuan ada di sebelah kanan';
      case 6: return 'Tujuan ada di sebelah kiri';
      case 7: case 8: case 22: return 'Lurus terus' + (road ? ' di ' + road : '');
      case 9: return 'Serong kanan' + on;
      case 10: return 'Belok kanan' + on;
      case 11: return 'Belok tajam ke kanan' + on;
      case 12: case 13: return 'Putar balik' + on;
      case 14: return 'Belok tajam ke kiri' + on;
      case 15: return 'Belok kiri' + on;
      case 16: return 'Serong kiri' + on;
      case 17: return 'Masuk jalur' + on;
      case 18: return 'Ambil jalur kanan' + on;
      case 19: return 'Ambil jalur kiri' + on;
      case 20: return 'Keluar di kanan' + on;
      case 21: return 'Keluar di kiri' + on;
      case 23: return 'Tetap di kanan' + on;
      case 24: return 'Tetap di kiri' + on;
      case 25: case 37: case 38: return 'Bergabung' + on;
      case 26: var ex = m.roundabout_exit_count; return 'Masuk bundaran' + (ex ? ' dan ambil keluar ' + (ORD[ex - 1] || 'ke-' + ex) : '') + on;
      case 27: return 'Keluar bundaran' + on;
      case 28: return '⛴️ Naik kapal ferry' + (road ? ' (' + road + ')' : '');
      case 29: return 'Turun dari kapal ferry' + on;
      case 40: return 'Naik/turun tangga' + on;
      default: return m.instruction || ('Lanjutkan' + on);
    }
  }
  /** Convert a Valhalla response to the route shape the app uses. */
  function fromValhalla(j) {
    var trip = j && j.trip; if (!trip || trip.status !== 0 || !trip.legs || !trip.legs[0]) return null;
    var leg = trip.legs[0], coords = decodePolyline6(leg.shape), toll = 0, stretches = 0, prev = false, ferry = false;
    var steps = (leg.maneuvers || []).map(function (m) {
      var isFerry = m.type === 28 || m.travel_type === 'ferry' || !!m.ferry; if (isFerry) ferry = true;
      if (m.toll) { toll += m.length * 1000; if (!prev) stretches++; } prev = !!m.toll;
      var loc = coords[Math.min(m.begin_shape_index || 0, coords.length - 1)];
      return { distance: m.length * 1000, duration: m.time, name: (m.street_names || [])[0] || '', toll: !!m.toll, ferry: isFerry,
        maneuver: { location: loc, vtype: m.type }, text: valhallaText(m) };
    });
    return { geometry: { type: 'LineString', coordinates: coords }, distance: trip.summary.length * 1000, duration: trip.summary.time, steps: steps,
      toll: { m: toll, stretches: stretches }, hasToll: !!trip.summary.has_toll, hasFerry: !!trip.summary.has_ferry || ferry, engine: 'valhalla' };
  }

  return { valhallaUrl: valhallaUrl, decodePolyline6: decodePolyline6, valhallaText: valhallaText, fromValhalla: fromValhalla, tollMetres: tollMetres, tollCost: tollCost, rupiah: rupiah, TOLL: TOLL, dist: dist, bearing: bearing, fmtDist: fmtDist, fmtDur: fmtDur, ago: ago, stepText: stepText, MODES: MODES, routeUrl: routeUrl, distToLine: distToLine };
});
