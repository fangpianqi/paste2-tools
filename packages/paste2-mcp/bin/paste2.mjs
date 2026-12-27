#!/usr/bin/env node
import { runCli } from '../src/cli.mjs';

runCli({
  argv: process.argv.slice(2),
  commandName: 'paste2',
  preferMcpWhenAuto: false
})
  .then((res) => {
    if (res && typeof res.exitCode === 'number' && res.exitCode !== 0) {
      process.exitCode = res.exitCode;
    }
  })
  .catch((error) => {
    process.stderr.write(`paste2 error: ${error?.message || error}\n`);
    process.exitCode = 1;
  });
