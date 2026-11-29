const { exec } = require('child_process');

function runUserCode(userInput) {
  return eval(userInput);              // code-injection sink
}

function ping(host) {
  exec('ping -c1 ' + host);            // command-injection sink
}

module.exports = { runUserCode, ping };
