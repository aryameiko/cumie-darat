/* Cumie Darat core tests: node tests/run-tests.js */
'use strict';
const assert = require('assert');
const G = require('../js/core/geo.js'), L = require('../js/core/live.js');
let n = 0; function t(name, fn) { fn(); n++; console.log('ok ' + n + ' ' + name); }
t('distance Monas → Bundaran HI ≈ 2.3 km', () => { const d = G.dist({ lat: -6.1754, lon: 106.8272 }, { lat: -6.1950, lon: 106.8230 }); assert(d > 2100 && d < 2400, d); });
t('bearing north = 0', () => assert(Math.abs(G.bearing({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })) < 1e-9));
t('fmtDist', () => { assert.equal(G.fmtDist(234), '230 m'); assert.equal(G.fmtDist(1850), '1,9 km'); assert.equal(G.fmtDist(25400), '25 km'); });
t('fmtDur', () => { assert.equal(G.fmtDur(420), '7 mnt'); assert.equal(G.fmtDur(3900), '1 j 5 mnt'); });
t('stepText', () => {
  assert.equal(G.stepText({ name: 'Jalan Sudirman', maneuver: { type: 'turn', modifier: 'left' } }), 'Belok kiri ke Jalan Sudirman');
  assert.equal(G.stepText({ name: '', maneuver: { type: 'roundabout', exit: 2 } }), 'Masuk bundaran dan ambil keluar kedua');
  assert.equal(G.stepText({ maneuver: { type: 'arrive' } }), 'Tiba di tujuan');
});
t('routeUrl uses car network for motor', () => assert(/routed-car\/route\/v1\/driving\/106\.800000,-6\.200000;106\.900000,-6\.100000\?/.test(G.routeUrl('https://x', 'moto', { lat: -6.2, lon: 106.8 }, { lat: -6.1, lon: 106.9 }))));
t('distToLine', () => { const d = G.distToLine({ lat: 0.001, lon: 0.5 }, [[0, 0], [1, 0]]); assert(Math.abs(d - 110.5) < 2, d); });
t('sanitize live keeps avatar + position, drops junk', () => {
  const p = L.sanitize({ k: 'live', name: 'A\u0000b', av: { e: '🦑', c: '#112233' }, pos: { lat: -6.2, lon: 106.8, spd: 30, hdg: 90 }, evil: 1 });
  assert.equal(p.name, 'A b'); assert.deepEqual(p.av, { e: '🦑', c: '#112233' }); assert.equal(p.pos.spd, 30); assert(!('evil' in p));
  assert.equal(L.sanitize({ k: 'live', pos: { lat: 999, lon: 0 } }).pos, undefined);
  assert.equal(L.sanitize({ k: 'live', av: { c: 'red;background:url(x)' } }).av.c, null);
});
t('room tag differs from MEIKO', () => assert.equal(L.KIND_LIVE, 20779));
t('toll metres + estimate', () => {
  const tm = G.tollMetres([{ distance: 5000, intersections: [{ classes: ['toll'] }, { classes: ['toll'] }] }, { distance: 2000, intersections: [{}] }, { distance: 3000, intersections: [{ classes: ['toll'] }] }]);
  assert.deepEqual(tm, { m: 8000, stretches: 2 }); assert.equal(G.tollCost(tm), 20000); assert.equal(G.tollCost(tm, 4), 40000);
  assert.equal(G.tollCost({ m: 0, stretches: 0 }), 0); assert.equal(G.rupiah(1234500), 'Rp 1.234.500');
});
t('motor/car exclude toll url', () => assert(/&exclude=toll$/.test(G.routeUrl('https://x', 'moto', { lat: 0, lon: 0 }, { lat: 1, lon: 1 }, { noToll: true }))));
t('Valhalla motorcycle request avoids tolls, motorways and ferries', () => {
  const u = decodeURIComponent(G.valhallaUrl('https://v', 'moto', { lat: -6.1, lon: 106.8 }, { lat: -6.2, lon: 106.9 }));
  assert(/"costing":"motorcycle"/.test(u) && /"use_tolls":0/.test(u) && /"use_highways":0/.test(u) && /"use_ferry":0/.test(u));
  assert(/"costing":"bicycle".*"use_ferry":0/.test(decodeURIComponent(G.valhallaUrl('https://v', 'bike', { lat: 0, lon: 0 }, { lat: 1, lon: 1 }))));
});
t('fromValhalla: shape, toll, ferry, Indonesian text', () => {
  const r = G.fromValhalla({ trip: { status: 0, summary: { length: 3, time: 600, has_toll: true, has_ferry: false }, legs: [{ shape: '_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI', maneuvers: [
    { type: 1, street_names: ['Jl. A'], length: 1, time: 100, begin_shape_index: 0 }, { type: 10, street_names: ['Tol B'], length: 1.5, time: 300, begin_shape_index: 1, toll: true },
    { type: 28, street_names: ['Merak–Bakauheni'], length: 0.5, time: 200, begin_shape_index: 2, travel_type: 'ferry' }, { type: 4, length: 0, time: 0, begin_shape_index: 2 }] }] } });
  assert.deepEqual(r.geometry.coordinates[0], [-120.2, 38.5]); assert.equal(r.distance, 3000); assert.deepEqual(r.toll, { m: 1500, stretches: 1 }); assert(r.hasFerry);
  assert.equal(r.steps[1].text, 'Belok kanan ke Tol B'); assert.deepEqual(r.steps[1].maneuver.location, [-120.95, 40.7]); assert.equal(r.steps[3].text, 'Tiba di tujuan');
  assert.equal(G.stepText(r.steps[2]), '⛴️ Naik kapal ferry (Merak–Bakauheni)');
  assert.equal(G.fromValhalla({ trip: { status: 442 } }), null);
});
const D = require('../js/core/drive.js');
t('speed message above 100 km/h, once per minute, re-armed below 95', () => {
  const m = D.create({ speedLimit: 100 }); let t0 = 0;
  assert.equal(m.update({ spd: 90, t: t0 }).length, 0);
  assert.equal(m.update({ spd: 105, t: t0 += 1000 })[0].type, 'speed');
  assert.equal(m.update({ spd: 108, t: t0 += 1000 }).length, 0);
  assert.equal(m.update({ spd: 108, t: t0 += 61000 })[0].spd, 108);
  m.update({ spd: 90, t: t0 += 1000 }); assert.equal(m.update({ spd: 101, t: t0 += 1000 })[0].type, 'speed');
  assert.equal(D.create({ speedLimit: 0 }).update({ spd: 150, t: 0 }).length, 0);
});
t('rest message after 3 h of driving; short stops do not reset, 15 min stop does', () => {
  const m = D.create({ restAfterMin: 180 }); const min = 60000; let ev = [];
  for (let i = 0; i <= 179; i++) ev = ev.concat(m.update({ spd: i === 90 ? 0 : 60, t: i * min }));
  assert.equal(ev.filter(e => e.type === 'rest').length, 0);
  const r = m.update({ spd: 60, t: 181 * min }); assert.equal(r[0].type, 'rest'); assert(r[0].min >= 180);
  assert.equal(m.update({ spd: 60, t: 190 * min }).length, 0);
  assert.equal(m.update({ spd: 60, t: 212 * min })[0].type, 'rest');
  m.update({ spd: 0, t: 213 * min }); assert.equal(m.update({ spd: 0, t: 229 * min })[0].type, 'rested');
  assert.equal(m.drivingMin(230 * min), 0);
});
t('speedFrom + fmtHM', () => { assert.equal(D.speedFrom({ t: 0 }, { t: 2000 }, 50), 90); assert.equal(D.speedFrom({ t: 0 }, { t: 500 }, 50), null); assert.equal(D.fmtHM(185), '3 jam 5 menit'); assert.equal(D.fmtHM(40), '40 menit'); });
console.log(n + ' tests passed');
