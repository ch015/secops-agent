const { exec } = require('child_process');

function vulnerable(req) {
  const host = req.query.host;            // taint source
  exec('ping -c1 ' + host);               // tainted sink -> SHOULD flag
}

function sanitized(req) {
  const host = shellEscape(req.query.host); // sanitized
  exec('ping -c1 ' + host);                 // SHOULD NOT flag
}

function constant() {
  exec('ping -c1 localhost');             // no taint -> SHOULD NOT flag
}

module.exports = { vulnerable, sanitized, constant };
