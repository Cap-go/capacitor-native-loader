#!/usr/bin/env node
// Adds Native Surface to the app build when capacitor.config sets plugins.NativeLoader.nativeSurface to true.
const fs = require('node:fs');
const path = require('node:path');

const SURFACE = '@capgo/capacitor-native-surface';
const options = {
  pluginRoot: path.resolve(__dirname, '..'),
  pluginName: 'NativeLoader',
  configKey: 'NativeLoader',
};

function atLeast(version, minimum) {
  const a = version.split('.').map((part) => parseInt(part, 10) || 0);
  const b = minimum.split('.').map(Number);
  for (let i = 0; i < b.length; i++) {
    if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i];
  }
  return true;
}

/**
 * The Capacitor CLI wires an app's direct Native Surface install into the native build even when the option is
 * off, and versions before 9.1.0 lack what this plugin calls. Stop the sync with a clear message instead.
 */
function checkDirectInstall() {
  const rootDir = process.env.CAPACITOR_ROOT_DIR || process.cwd();
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  } catch {
    return;
  }
  if (!pkg.dependencies?.[SURFACE] && !pkg.devDependencies?.[SURFACE]) return;
  let version;
  try {
    version = JSON.parse(
      fs.readFileSync(require.resolve(`${SURFACE}/package.json`, { paths: [rootDir] }), 'utf8'),
    ).version;
  } catch {
    return;
  }
  if (!atLeast(version, '9.1.0')) {
    throw new Error(
      `The app installs ${SURFACE} ${version}. Remove it (this plugin brings the version it needs), or upgrade it to 9.1.0 or later if your own code imports it.`,
    );
  }
}

try {
  checkDirectInstall();
  require(`${SURFACE}/scripts/capacitor-hook.cjs`).runCli(options);
} catch (error) {
  console.error(`[${options.pluginName}] ${error.message}`);
  process.exitCode = 1;
}
