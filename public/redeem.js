// Fills in the code from a QR link like /redeem#code=K7M2QX9P4TDW.
// The part after "#" never reaches the server, so the code stays out of server logs.
// If the customer must log in first, the code waits in sessionStorage.
(function () {
  var KEY = 'pendingCode';

  var match = window.location.hash.match(/code=([A-Za-z0-9-]{1,40})/);
  if (match) {
    try {
      sessionStorage.setItem(KEY, match[1]);
    } catch (e) {
      // storage blocked: the customer can still type the code
    }
    // remove the code from the address bar
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  var input = document.getElementById('code');
  if (input) {
    try {
      var saved = sessionStorage.getItem(KEY);
      if (saved) {
        input.value = saved;
        sessionStorage.removeItem(KEY);
      }
    } catch (e) {
      // ignore
    }
  }
})();