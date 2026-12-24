import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { definePlugin, createCorePluginRegistry, comparePluginVersions } from '@mokuyoaxis/dsh-iris/plugins';
import contactSheetPlugin from '@mokuyoaxis/dsh-iris/contact-sheet';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const pluginStarterPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'templates/plugin-starter/package.json'), 'utf8'));
const providerStarterPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'templates/provider-starter/package.json'), 'utf8'));
const coreFixturePkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/fixtures/core-plugin-package/package.json'), 'utf8'));

const legacyPlugin = definePlugin({
  manifest: {
    contractVersion: 0,
    id: 'example.legacy-window',
    version: '1.0.0',
    compatibility: { min: '0.3.0-alpha.1', maxExclusive: '0.4.0' },
    contributions: {
      operations: [{
        id: 'ping',
        version: '1.0.0',
        title: 'Legacy ping',
        mode: 'reader',
        commands: ['artifact.list'],
        inputSchema: { type: 'object', properties: {}, additionalProperties: false }
      }]
    }
  },
  activate() {
    return { operations: { ping: async () => ({ ok: true }) } };
  }
});

// 1. Runtime SemVer comparison table (lib/plugin-contract.js): min <= coreVersion < maxExclusive.
assert.equal(comparePluginVersions('0.4.0-alpha.1', '0.4.0'), -1);
assert.equal(comparePluginVersions('0.4.0', '0.4.0'), 0);
assert.equal(comparePluginVersions('0.5.0-alpha.1', '0.5.0'), -1);
assert.equal(comparePluginVersions('0.5.0', '0.5.0'), 0);

async function expectAllowed(plugin, coreVersion, label) {
  const registry = await createCorePluginRegistry({ plugins: [plugin], coreVersion });
  try {
    assert.equal(registry.snapshot().plugins.length, 1, `${label} should load on ${coreVersion}`);
  } finally {
    await registry.dispose();
  }
}

async function expectRejected(plugin, coreVersion, label) {
  await assert.rejects(
    createCorePluginRegistry({ plugins: [plugin], coreVersion }),
    (err) => err.code === 'IRIS_PLUGIN_INCOMPATIBLE' && err.message.includes(plugin.manifest.id),
    `${label} should be rejected on ${coreVersion}`
  );
}

const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-compat-window-'));
try {
  // Mount templates & package fixtures in an isolated consumer so `@mokuyoaxis/dsh-iris/plugins` resolves like a real consumer.
  const runtimeConsumer = path.join(work, 'runtime-consumer');
  fs.mkdirSync(path.join(runtimeConsumer, 'node_modules', '@mokuyoaxis'), { recursive: true });
  fs.symlinkSync(repoRoot, path.join(runtimeConsumer, 'node_modules', '@mokuyoaxis', 'dsh-iris'), dirLinkType);
  fs.writeFileSync(path.join(runtimeConsumer, 'package.json'), JSON.stringify({ type: 'module' }));
  const loadPackagedPlugin = async (relDir, name) => {
    const target = path.join(runtimeConsumer, name);
    fs.cpSync(path.join(repoRoot, relDir), target, { recursive: true });
    return (await import(pathToFileURL(path.join(target, 'index.mjs')).href)).default;
  };
  const [pluginStarter, providerStarter, coreFixture, panelFixture] = await Promise.all([
    loadPackagedPlugin('templates/plugin-starter', 'plugin-starter'),
    loadPackagedPlugin('templates/provider-starter', 'provider-starter'),
    loadPackagedPlugin('tests/fixtures/core-plugin-package', 'core-fixture'),
    loadPackagedPlugin('tests/fixtures/panel-plugin-package', 'panel-fixture')
  ]);

  // Legacy plugin (maxExclusive: '0.4.0'): allowed on 0.3.10 and 0.4.0-alpha.1; rejected on 0.4.0+.
  await expectAllowed(legacyPlugin, '0.3.10', 'legacy 0.4.0-bound plugin');
  await expectAllowed(legacyPlugin, '0.4.0-alpha.1', 'legacy 0.4.0-bound plugin');
  await expectRejected(legacyPlugin, '0.4.0', 'legacy 0.4.0-bound plugin');
  await expectRejected(legacyPlugin, '0.5.0-alpha.1', 'legacy 0.4.0-bound plugin');
  await expectRejected(legacyPlugin, '0.5.0', 'legacy 0.4.0-bound plugin');

  // Built-in contact-sheet, plugin-starter, provider-starter, core fixture, panel fixture (maxExclusive: '0.5.0'):
  // allowed on 0.3.10, 0.4.0-alpha.1, 0.4.0, 0.5.0-alpha.1; rejected on 0.5.0.
  for (const [label, plugin] of [
    ['plugins/contact-sheet', contactSheetPlugin],
    ['templates/plugin-starter', pluginStarter],
    ['templates/provider-starter', providerStarter],
    ['tests/fixtures/core-plugin-package', coreFixture],
    ['tests/fixtures/panel-plugin-package', panelFixture]
  ]) {
    assert.equal(plugin.manifest.compatibility.maxExclusive, '0.5.0', `${label} maxExclusive`);
    for (const version of ['0.3.10', '0.4.0-alpha.1', '0.4.0', '0.5.0-alpha.1']) {
      await expectAllowed(plugin, version, label);
    }
    await expectRejected(plugin, '0.5.0', label);
  }

  // 2. Real offline npm peerDependencies resolution with .tgz tarballs (directory file: links skip Arborist peer checks).
  const packTgz = (name, pkg) => {
    const src = path.join(work, 'tgz-src-' + name);
    fs.mkdirSync(path.join(src, 'package'), { recursive: true });
    fs.writeFileSync(path.join(src, 'package', 'package.json'), JSON.stringify(pkg, null, 2));
    const tgz = path.join(work, name + '.tgz');
    const tar = spawnSync('tar', ['-czf', tgz, '-C', src, 'package'], { encoding: 'utf8' });
    assert.equal(tar.status, 0, tar.stderr);
    return tgz;
  };

  const expectedRange = '>=0.3.0-alpha.1 <0.4.0 || >=0.4.0-alpha.1 <0.5.0';
  assert.equal(pluginStarterPkg.peerDependencies['@mokuyoaxis/dsh-iris'], expectedRange);
  assert.equal(providerStarterPkg.peerDependencies['@mokuyoaxis/dsh-iris'], expectedRange);
  assert.equal(coreFixturePkg.peerDependencies['@mokuyoaxis/dsh-iris'], expectedRange);

  const irisVersions = ['0.3.10', '0.4.0-alpha.1', '0.4.0', '0.5.0'];
  const irisTgz = {};
  for (const version of irisVersions) {
    irisTgz[version] = packTgz('iris-' + version, { name: '@mokuyoaxis/dsh-iris', version, type: 'module' });
  }

  const peerMatrix = [
    {
      id: 'legacy-peer',
      range: '>=0.3.0-alpha.1 <0.4.0',
      versions: ['0.3.10', '0.4.0-alpha.1', '0.4.0'],
      expect: { '0.3.10': true, '0.4.0-alpha.1': false, '0.4.0': false }
    },
    {
      id: 'updated-starters-peer',
      range: pluginStarterPkg.peerDependencies['@mokuyoaxis/dsh-iris'],
      versions: irisVersions,
      expect: { '0.3.10': true, '0.4.0-alpha.1': true, '0.4.0': true, '0.5.0': false }
    }
  ];

  const runNpmPeerCheck = (cwd, cacheDir) => new Promise((resolve, reject) => {
    const npmArgs = [
      'install', '--package-lock-only', '--offline',
      '--no-audit', '--no-fund', '--ignore-scripts',
      '--cache', cacheDir
    ];
    const [cmd, args, opts] = process.env.npm_execpath
      ? [process.execPath, [process.env.npm_execpath, ...npmArgs], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }]
      : [process.platform === 'win32' ? 'npm.cmd' : 'npm', npmArgs, { cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' }];
    const child = spawn(cmd, args, opts);
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('npm peer check timed out')); }, 60000);
    child.once('error', err => { clearTimeout(timer); reject(err); });
    child.once('exit', status => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
  });

  const npmTasks = [];
  for (const spec of peerMatrix) {
    const pluginTgz = packTgz('plugin-' + spec.id, {
      name: 'fixture-' + spec.id,
      version: '1.0.0',
      peerDependencies: { '@mokuyoaxis/dsh-iris': spec.range }
    });
    for (const version of spec.versions) {
      const appDir = path.join(work, `app-${spec.id}-${version}`);
      const cacheDir = path.join(work, `npm-cache-${spec.id}-${version}`);
      fs.mkdirSync(appDir, { recursive: true });
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
        name: 'peer-check-app',
        version: '1.0.0',
        private: true,
        dependencies: {
          '@mokuyoaxis/dsh-iris': 'file:' + irisTgz[version].replaceAll('\\', '/'),
          ['fixture-' + spec.id]: 'file:' + pluginTgz.replaceAll('\\', '/')
        }
      }, null, 2));
      npmTasks.push({ spec, version, appDir, cacheDir });
    }
  }
  const concurrency = 3;
  for (let i = 0; i < npmTasks.length; i += concurrency) {
    const batch = npmTasks.slice(i, i + concurrency);
    const results = await Promise.all(batch.map(task => runNpmPeerCheck(task.appDir, task.cacheDir)));
    for (let j = 0; j < batch.length; j++) {
      const { spec, version } = batch[j];
      const res = results[j];
      if (spec.expect[version]) {
        assert.equal(res.status, 0, `npm peer resolve should PASS for ${spec.id} (${spec.range}) on Iris ${version}: ${res.stderr}`);
      } else {
        assert.notEqual(res.status, 0, `npm peer resolve should FAIL (ERESOLVE) for ${spec.id} (${spec.range}) on Iris ${version}`);
        assert.match(res.stderr + res.stdout, /ERESOLVE|Could not resolve dependency/,
          `expected ERESOLVE for ${spec.id} on Iris ${version}, got: ${res.stderr}`);
      }
    }
  }

  // 3. Simulated Iris 0.4.0 GA isolated package copy: verify default coreVersion (from package.json)
  //    accepts all updated starters/fixtures and rejects legacy maxExclusive: '0.4.0' plugins!
  const simIrisDir = path.join(work, 'sim-iris-0.4.0');
  const simConsumerDir = path.join(work, 'sim-consumer');
  fs.mkdirSync(simIrisDir, { recursive: true });
  fs.mkdirSync(path.join(simConsumerDir, 'node_modules', '@mokuyoaxis'), { recursive: true });
  const simPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  simPkg.version = '0.4.0';
  fs.writeFileSync(path.join(simIrisDir, 'package.json'), JSON.stringify(simPkg, null, 2) + '\n');
  for (const dirName of ['lib', 'plugins', 'templates']) {
    fs.cpSync(path.join(repoRoot, dirName), path.join(simIrisDir, dirName), { recursive: true });
  }
  fs.symlinkSync(path.join(repoRoot, 'node_modules'), path.join(simIrisDir, 'node_modules'), dirLinkType);
  fs.symlinkSync(simIrisDir, path.join(simConsumerDir, 'node_modules', '@mokuyoaxis', 'dsh-iris'), dirLinkType);
  fs.writeFileSync(path.join(simConsumerDir, 'package.json'), JSON.stringify({ type: 'module' }));

  const simEntries = [];
  for (const [relDir, name] of [
    ['templates/plugin-starter', 'sim-plugin-starter'],
    ['templates/provider-starter', 'sim-provider-starter'],
    ['tests/fixtures/core-plugin-package', 'sim-core-fixture'],
    ['tests/fixtures/panel-plugin-package', 'sim-panel-fixture']
  ]) {
    const dest = path.join(simConsumerDir, name);
    fs.cpSync(path.join(repoRoot, relDir), dest, { recursive: true });
    simEntries.push(path.join(dest, 'index.mjs'));
  }

  const legacyFile = path.join(simConsumerDir, 'legacy-040.mjs');
  fs.writeFileSync(legacyFile, [
    "import { definePlugin } from '@mokuyoaxis/dsh-iris/plugins';",
    "export default definePlugin({ manifest: { contractVersion: 0, id: 'example.legacy', version: '1.0.0',",
    "  compatibility: { min: '0.3.0-alpha.1', maxExclusive: '0.4.0' },",
    "  contributions: { operations: [{ id: 'ping', version: '1.0.0', title: 'Ping', mode: 'reader', commands: ['artifact.list'],",
    "    inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] } },",
    "  activate: () => ({ operations: { ping: async () => ({ ok: true }) } }) });"
  ].join('\n'));

  const simProbe = path.join(simConsumerDir, 'probe-040.mjs');
  fs.writeFileSync(simProbe, [
    "import assert from 'node:assert/strict';",
    "import { createCorePluginRegistry, loadCorePluginRegistry } from '@mokuyoaxis/dsh-iris/plugins';",
    "import contactSheet from '@mokuyoaxis/dsh-iris/contact-sheet';",
    "const csReg = await createCorePluginRegistry({ plugins: [contactSheet] });",
    "assert.equal(csReg.snapshot().coreVersion, '0.4.0');",
    "await csReg.dispose();",
    `const entries = ${JSON.stringify(simEntries)};`,
    "for (const entry of entries) {",
    "  const reg = await loadCorePluginRegistry({ entries: [entry] });",
    "  assert.equal(reg.snapshot().coreVersion, '0.4.0', entry);",
    "  assert.equal(reg.snapshot().plugins.length, 1, entry);",
    "  await reg.dispose();",
    "}",
    `await assert.rejects(loadCorePluginRegistry({ entries: [${JSON.stringify(legacyFile)}] }), { code: 'IRIS_PLUGIN_INCOMPATIBLE' });`,
    "console.log('SIM-0.4.0-OK');"
  ].join('\n'));

  const simRun = spawnSync(process.execPath, [simProbe], { cwd: simConsumerDir, encoding: 'utf8', timeout: 30000 });
  assert.equal(simRun.status, 0, simRun.stderr || simRun.stdout);
  assert.match(simRun.stdout, /SIM-0\.4\.0-OK/);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

console.log('ALL OK —— 插件兼容窗口（运行时 SemVer、npm peerDependencies 与模拟 Iris 0.4.0 正式版）验证通过');
