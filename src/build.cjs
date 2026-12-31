'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createPackage, verifyPackage, developmentVersion } = require('@wusing-ktv/song-source-sdk');
const { config, taggedVersion } = require('@wusing-ktv/song-source-sdk/market.cjs');
const release = config(path.join(__dirname, '..'));

function bundleScript(script, vocalLayouts = require('./vocal-layouts.json'), variant = 'combined') {
  return script + '\ndirectoryVariant = ' + JSON.stringify(variant) + ';\nconfirmedVocalLayouts = ' + JSON.stringify(vocalLayouts) + ';\n';
}

function buildVariant(key, variant, version) {
  if (!Object.values(release.assets).includes(variant)) throw new Error('Choose local, online or combined');
  const manifest = { ...require('./manifest.json'), ...version, catalogVariant: variant };
  if (variant === 'online') delete manifest.catalogAsset;
  const entries = {
    'manifest.json': JSON.stringify(manifest),
    'index.js': bundleScript(fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8'), undefined, variant)
  };
  if (manifest.catalogAsset) entries[manifest.catalogAsset] = fs.readFileSync(path.join(__dirname, manifest.catalogAsset));
  return createPackage(entries, key);
}

function run(args) {
  const mode = args[0]?.startsWith('--') ? args.shift() : '--single';
  const [keyFile, output, option, ...extra] = args;
  if (!keyFile || !output || extra.length || !['--single', '--all', '--release'].includes(mode) || mode === '--all' && option) {
    throw new Error('Usage: build <QA.pem> <output.ktvsp> [variant] | build:all <QA.pem> <directory> | build:release <publisher.pem> <directory> <vX.Y.Z>');
  }
  const official = mode === '--release';
  const version = official ? taggedVersion(option) : developmentVersion(path.join(__dirname, '..'));
  const key = fs.readFileSync(keyFile);
  const files = mode === '--single' ? [[output, option || 'combined']] :
    Object.entries(release.assets).map(([name, variant]) => [path.join(output, name), variant]);
  if (files.some(([file]) => fs.existsSync(file))) throw new Error('Output already exists; use a new output directory or name');
  for (const [file, variant] of files) {
    const bytes = buildVariant(key, variant, version);
    const verified = verifyPackage(bytes, official ? release.fingerprint : undefined);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    console.log(`${file}: ${version.versionName || 'development'} ${version.buildCommit || 'release'} · ${verified.fingerprint}`);
  }
}

if (require.main === module) {
  try { run(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { bundleScript, buildVariant };
