import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBrowser } from './browser/chrome.mjs';

test('reports the child diagnostic when a browser executable fails at startup', async () => {
  const previous = process.env.CHROME_BIN;
  try {
    // A real non-browser process refuses the Chrome flags and writes a diagnostic.
    process.env.CHROME_BIN = process.execPath;
    await assert.rejects(openBrowser(), error => /bad option|unknown option/i.test(error.message));
  } finally {
    if (previous === undefined) delete process.env.CHROME_BIN;
    else process.env.CHROME_BIN = previous;
  }
});
