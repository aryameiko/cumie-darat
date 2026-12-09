/* Cumie Darat moved into CUMIE (https://aryameiko.github.io/Meiko/darat/). This worker replaces the old one on installed
 * copies: it deletes only this site's old cache ('cd-v0.4.1' and older 'cd-v0.*'), unregisters itself, and reloads open pages
 * so they load the redirect page from the network. It never touches the caches of CUMIE itself. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return /^cd-v0\./.test(k); }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.registration.unregister(); }).then(function () { return self.clients.matchAll({ type: 'window' }); })
    .then(function (cs) { cs.forEach(function (c) { try { c.navigate(c.url); } catch (x) {} }); }));
});
