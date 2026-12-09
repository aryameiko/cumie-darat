/* Cumie Darat moved into CUMIE (https://aryameiko.github.io/Meiko/darat/): remove this site's old service worker, then go there. */
(function () {
  var NEW = 'https://aryameiko.github.io/Meiko/darat/';
  function go() { location.replace(NEW); }
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then(function (regs) {
        return Promise.all(regs.filter(function (r) { return r.scope.indexOf('/cumie-darat/') !== -1; }).map(function (r) { return r.unregister(); }));
      }).then(go, go);
      setTimeout(go, 1500);
    } else go();
  } catch (e) { go(); }
})();
