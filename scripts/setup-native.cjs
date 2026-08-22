#!/usr/bin/env node
/*
 * node-pty ships prebuilt, ABI-stable binaries for both Mac architectures, so
 * nothing here has to be compiled — but the helper it execs to start a shell
 * arrives without its executable bit, and node-pty's own post-install script is
 * what normally sets it. npm 11 blocks dependency install scripts by default,
 * so that never runs and every local terminal fails with "posix_spawnp failed".
 *
 * Run once after `npm install`. Safe to run again.
 */
const { chmodSync, existsSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds')
const helpers = ['darwin-arm64', 'darwin-x64'].map((arch) => join(root, arch, 'spawn-helper'))

let fixed = 0
for (const helper of helpers) {
  if (!existsSync(helper)) continue
  chmodSync(helper, 0o755)
  fixed += 1
}

console.log(
  fixed > 0
    ? `[setup] made ${fixed} node-pty spawn-helper binaries executable`
    : '[setup] no node-pty prebuilds found — is node-pty installed?'
)
