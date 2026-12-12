const { stripVTControlCharacters } = require('node:util');

function describeProgress(event) {
  switch (event.stage) {
    case 'locking': return 'Preparing workspace';
    case 'planning': return 'Checking configuration and projects';
    case 'projects': {
      const current = event.project ? `; ${event.action === 'recover' ? 'Recovering' : 'Cloning'} ${event.project}` : '';
      return `Projects: ${event.completed}/${event.total} ready, ${event.reused} reused${current}`;
    }
    case 'replanning': return 'Checking acquired projects';
    case 'applying': return `Applying ${event.total} file changes`;
    case 'verifying': return 'Verifying files and Agent integrations';
    case 'saving': return 'Saving installation state';
    case 'rollback': return 'Rolling back workspace files';
    default: return 'Installing workspace';
  }
}

// Keep project names on one terminal line, including on narrow terminals.
function terminalLine(value, columns) {
  const clean = stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ');
  let line = '', width = 0;
  for (const character of clean) {
    const size = character.codePointAt(0) > 0xff ? 2 : 1;
    if (width + size > columns - 4) return `${line}...`;
    line += character;
    width += size;
  }
  return line;
}

function createInstallProgress(options = {}) {
  if (options.json) return { update() {}, finish() {} };
  const stream = options.stream || process.stderr;
  const env = options.env || process.env;
  const interactive = stream.isTTY === true && env.TERM !== 'dumb' && !env.CI;
  const started = performance.now();
  const frames = ['|', '/', '-', '\\'];
  let message = '', frame = 0, timer, finished = false;
  const elapsed = () => `${((performance.now() - started) / 1000).toFixed(1)}s`;
  const render = () => {
    if (interactive) {
      stream.write(`\r\x1b[2K${terminalLine(`${frames[frame++ % frames.length]} ${message} (${elapsed()})`, stream.columns || 80)}`);
    } else {
      stream.write(`codew: ${message} (${elapsed()})\n`);
    }
  };
  return {
    update(event) {
      if (finished) return;
      message = stripVTControlCharacters(describeProgress(event)).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ');
      render();
      clearInterval(timer);
      timer = setInterval(render, interactive ? 100 : 10000);
      timer.unref();
    },
    finish(status) {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      const summary = status === 'failed' ? `Install failed after ${elapsed()}`
        : status === 'plan' ? `Dry run complete in ${elapsed()}` : `Done in ${elapsed()}`;
      stream.write(interactive ? `\r\x1b[2K${terminalLine(summary, stream.columns || 80)}\n` : `codew: ${summary}\n`);
    },
  };
}

module.exports = { createInstallProgress };
