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
console.log(n + ' tests passed');
