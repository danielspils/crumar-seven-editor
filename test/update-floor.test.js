'use strict';

// THE GATE THAT STOPS MONTEREY BEING OFFERED A BUILD IT CANNOT RUN.
//
// Everything here drives the REAL electron-updater code rather than a
// restatement of it. The whole defence rests on two claims about somebody
// else's library — that a hand-added key survives its YAML parse, and that
// its comparison does what the number implies — and a test that asserted our
// own reimplementation of either would pass forever while the shipped thing
// did something different.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');

const floor = require('../scripts/update-floor.js');
const { parseUpdateInfo } = require('electron-updater/out/providers/Provider.js');
const { AppUpdater } = require('electron-updater/out/AppUpdater.js');

const REPO = path.join(__dirname, '..');

// A real feed, as published for 1.5.7, with no floor in it — which is the
// state this whole change exists to fix.
const FEED_1_5_7 = [
  'version: 1.5.7',
  'files:',
  '  - url: This-Seven-Goes-to-Eleven-1.5.7-universal-mac.zip',
  '    sha512: 1pjqoVTBD/27HrKuXkows4JUI2yZUL9VwRWMjQ81lMkuNIMWFE6R+WuPHeozTf47zrX8UGi6enzQsbX7DuWWgQ==',
  '    size: 230719978',
  '  - url: This-Seven-Goes-to-Eleven-1.5.7.dmg',
  '    sha512: Hk/1/TwqLcA4gcFQb/yhtYyTJLYMsBYCLjGmZBRIygQTGtSKRl5ki3TbtQ5SiHC8PKttJTZgVLtzzQgtDcEGCA==',
  '    size: 232378918',
  'path: This-Seven-Goes-to-Eleven-1.5.7-universal-mac.zip',
  'sha512: 1pjqoVTBD/27HrKuXkows4JUI2yZUL9VwRWMjQ81lMkuNIMWFE6R+WuPHeozTf47zrX8UGi6enzQsbX7DuWWgQ==',
  "releaseDate: '2026-12-05T19:31:40.117Z'",
  '',
].join('\n');

// ---- 1. THE MAPPING, AND ITS REFUSAL TO GUESS -----------------------------

test('the macOS floor becomes a DARWIN version, because that is what the updater compares', () => {
  // The whole point. 13.0 is what Electron declares and what goes in
  // Info.plist; 22.0.0 is what the feed must say for the same floor.
  assert.strictEqual(floor.darwinForMacOS('13.0'), '22.0.0');
  assert.strictEqual(floor.darwinForMacOS('12'), '21.0.0');
  assert.strictEqual(floor.darwinForMacOS('15.1'), '24.0.0');
});

test('an unknown macOS major throws rather than computing a plausible wrong number', () => {
  // macOS + 9 held from 11 to 15 and then stopped: 26 is Darwin 25. A formula
  // would answer 35 for a floor of 26 and the gate would pass everybody.
  assert.strictEqual(floor.darwinForMacOS('26'), '25.0.0');
  assert.throws(() => floor.darwinForMacOS('16'), /no Darwin major known/);
  assert.throws(() => floor.darwinForMacOS('27'), /no Darwin major known/);
});

// ---- 2. THE KEY SURVIVES electron-updater's OWN PARSE ---------------------
//
// The one thing nobody had verified, and the thing the whole gate rests on.
// Not js-yaml directly: parseUpdateInfo is the function the providers call,
// so this is the path a real update check takes.

test('a hand-added minimumSystemVersion survives electron-updater parseUpdateInfo', () => {
  const written = floor.injectFloor(FEED_1_5_7, '22.0.0');
  const info = parseUpdateInfo(written, 'latest-mac.yml', 'https://example.test/latest-mac.yml');
  assert.strictEqual(info.minimumSystemVersion, '22.0.0',
    'the updater must see the key we appended, or the gate never fires');
  // And nothing else was disturbed on the way.
  assert.strictEqual(info.version, '1.5.7');
  assert.strictEqual(info.files.length, 2);
  assert.strictEqual(info.path, 'This-Seven-Goes-to-Eleven-1.5.7-universal-mac.zip');
});

test('injecting twice replaces rather than appending a second key', () => {
  const once = floor.injectFloor(FEED_1_5_7, '22.0.0');
  const twice = floor.injectFloor(once, '23.0.0');
  assert.strictEqual((twice.match(/^minimumSystemVersion:/gm) || []).length, 1);
  assert.strictEqual(parseUpdateInfo(twice, 'f', 'u').minimumSystemVersion, '23.0.0');
});

// ---- 3. THE GATE FIRES, BOTH DIRECTIONS -----------------------------------
//
// checkIfUpdateSupported is a pure comparison of two strings, so a Monterey
// machine is not needed — only a Monterey ANSWER from os.release(). It reads
// `os_1.release` at call time, so patching the shared module object reaches
// the real method. A gate tested only in the passing direction is the shape of
// bug this project keeps finding.

function supportedWhenOSIs(release, minimumSystemVersion) {
  const real = os.release;
  os.release = () => release;
  try {
    const logger = { info() {}, warn() {} };
    return AppUpdater.prototype.checkIfUpdateSupported.call(
      { _logger: logger }, { minimumSystemVersion }
    );
  } finally {
    os.release = real;
  }
}

test('Monterey is REFUSED the update and Ventura is allowed it', () => {
  // Darwin 21.6.0 is Monterey — the machine that must not be offered 1.5.8.
  assert.strictEqual(supportedWhenOSIs('21.6.0', '22.0.0'), false,
    'Monterey must not be offered a build it cannot open');
  // Darwin 22.6.0 is Ventura — the first release that can run it.
  assert.strictEqual(supportedWhenOSIs('22.6.0', '22.0.0'), true,
    'Ventura must still get updates');
});

test('and 13.0 — the obvious value — would have let Monterey straight through', () => {
  // THE TRAP, PINNED. This is not a test of our code; it is the measurement
  // that justifies storing a Darwin version at all. If somebody later
  // "corrects" the feed to the marketing number, this is the line that says
  // what that does.
  assert.strictEqual(supportedWhenOSIs('21.6.0', '13.0'), true,
    'semver reads 21 > 13, so the marketing number is not a gate at all');
});

test('with no key in the feed the gate cannot fire', () => {
  const logger = { info() {}, warn() {} };
  const info = parseUpdateInfo(FEED_1_5_7, 'f', 'u');
  assert.strictEqual(info.minimumSystemVersion, undefined);
  assert.strictEqual(
    AppUpdater.prototype.checkIfUpdateSupported.call({ _logger: logger }, info), true,
    'which is exactly how 1.5.7 would have offered 1.5.8 to Monterey'
  );
});

// ---- 4. THE GUARD THAT DOES NOT DEPEND ON ANYONE REMEMBERING --------------
//
// THIS SUITE RUNS ON UBUNTU (release.yml's verify job), AND ONE PART OF THE
// JOB CANNOT. Reading the declared floor means reading an app bundle's
// `Contents/Info.plist` with PlistBuddy: a macOS layout read by a macOS tool.
// An end-to-end test that called it passed on this desk and took down the
// 1.5.8 release on the one machine it had to run on (run 47745163470, test
// 726 — 741 passed, 1 failed, nothing built).
//
// THE SOURCE HAS SINCE MOVED, and the split survived it unchanged, which is
// the argument for the split. It read the `electron` dev dependency's own
// bundle; it now reads the app electron-builder just built, because `npm ci`
// can leave `node_modules/electron` with no `dist/` at all (run 47763722961,
// where the BUILD was fine — electron-builder caches its own Electron — and
// this step was the only thing that looked). Same platform problem, same
// seam, different file on the other side of it.
//
// So the two halves are tested separately, and the split is along the line of
// what needs a Mac rather than along what is convenient:
//
//   • THE CHAIN — read the feed, map the floor, inject, verify, write, and
//     gate — is plain text work and is proved HERE, on whatever platform is
//     running, with the derivation substituted and nothing else touched.
//   • THE DERIVATION is proved on a Mac, by the test after it, which passes
//     no substitute at all.
//
// A test that skipped on Linux would be a test that never runs anywhere that
// matters, which is the whole reason this gate exists.

function writeFeed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'floor-'));
  fs.writeFileSync(path.join(dir, 'latest-mac.yml'), FEED_1_5_7);
  return dir;
}

test('it writes the floor into a real feed, end to end — on any platform', () => {
  const dir = writeFeed();
  // '13.0' is what the installed Electron reports, standing in for the read
  // of it. The MAPPING is not substituted: 22.0.0 comes out of the real
  // table, which is where the trap lives.
  const wrote = floor.updateFloor(dir, { readMacFloor: () => '13.0' });
  assert.strictEqual(wrote, '22.0.0');

  const out = fs.readFileSync(path.join(dir, 'latest-mac.yml'), 'utf8');
  const info = parseUpdateInfo(out, 'latest-mac.yml', 'u');
  assert.strictEqual(info.minimumSystemVersion, '22.0.0');
  assert.strictEqual(info.version, '1.5.7', 'and the rest of the feed survived');
  assert.strictEqual(info.files.length, 2);

  // AND THE FILE IT WROTE ACTUALLY GATES. The old version of this test ended
  // at the key being present, which is one step short of the claim: the key
  // is only worth anything if electron-updater refuses the update on reading
  // it. Driven from the parsed feed, not from a literal.
  assert.strictEqual(supportedWhenOSIs('21.6.0', info.minimumSystemVersion), false,
    'the feed this wrote must refuse Monterey');
  assert.strictEqual(supportedWhenOSIs('22.6.0', info.minimumSystemVersion), true,
    'and must still offer Ventura the update');
});

// A dist-shaped directory: the feed, and a bundle where electron-builder
// leaves one. Not a fixture standing in for the read — PlistBuddy really
// parses this plist, and builtAppBundles really has to find it.
function writeBuiltApp(dir, { name = 'Floor Test', at = 'mac-universal', floorVersion = '13.0' } = {}) {
  const app = path.join(dir, at, `${name}.app`, 'Contents');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'Info.plist'), [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
      + '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    `  <key>CFBundleName</key><string>${name}</string>`,
    ...(floorVersion === null ? []
      : [`  <key>LSMinimumSystemVersion</key><string>${floorVersion}</string>`]),
    '</dict></plist>', '',
  ].join('\n'));
  return path.join(dir, at, `${name}.app`);
}

// Named by platform, so a skipped run says WHICH machine could not do it
// rather than reading as "not applicable". node:test reports it as skipped
// with this reason attached; `npm test` prints it in the summary.
const NEEDS_MAC = process.platform === 'darwin'
  ? false
  : `reading an app bundle's Info.plist needs PlistBuddy; this is ${process.platform}`;

test('on a Mac the floor comes from the built app, with nothing substituted',
  { skip: NEEDS_MAC }, () => {
    // NO SECOND ARGUMENT. This is the call the npm scripts and the workflow
    // make, so it is the one that has to work — the injection above would
    // hide a default that had been removed.
    const dir = writeFeed();
    writeBuiltApp(dir);
    const wrote = floor.updateFloor(dir);
    assert.strictEqual(wrote, '22.0.0',
      'macOS 13.0 in the bundle must become Darwin 22.0.0 in the feed');

    const out = fs.readFileSync(path.join(dir, 'latest-mac.yml'), 'utf8');
    const info = parseUpdateInfo(out, 'latest-mac.yml', 'u');
    assert.strictEqual(supportedWhenOSIs('21.6.0', info.minimumSystemVersion), false);
    assert.strictEqual(supportedWhenOSIs('22.6.0', info.minimumSystemVersion), true);
  });

test('A MISSING BUNDLE IS A FAILURE, NOT A SKIP', () => {
  // THE WHOLE REASON THE SOURCE MOVED. The old source — the `electron` dev
  // dependency's own Info.plist — was absent on the macOS runner, because
  // `npm ci` can exit 0 having never fetched the binary. Guarding that read
  // would have skipped the floor on the ONE machine that publishes, which is
  // precisely the silent failure this gate exists to stop.
  //
  // So nothing here is allowed to be forgiving. This runs on every platform:
  // there is no bundle to find, so it throws before PlistBuddy is reached.
  const dir = writeFeed();
  assert.throws(() => floor.updateFloor(dir), /no \.app bundle under/);
  const untouched = fs.readFileSync(path.join(dir, 'latest-mac.yml'), 'utf8');
  assert.ok(!/minimumSystemVersion/.test(untouched),
    'and it must not half-write the feed on its way out');
});

test('it never answers from a helper bundle inside the app', () => {
  // The search stops at two levels because `<Name>.app/Contents/Frameworks/
  // <Name> Helper.app` is a real bundle with a real plist, and a recursive
  // walk could answer from one. Platform-independent: this is directory
  // reading, not plist reading.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'floor-'));
  const app = writeBuiltApp(dir);
  fs.mkdirSync(path.join(app, 'Contents', 'Frameworks', 'Floor Test Helper.app', 'Contents'),
    { recursive: true });
  const found = floor.builtAppBundles(dir);
  assert.deepStrictEqual(found, [app], `found ${JSON.stringify(found)}`);
});

test('and the derivation it uses by default is the real one', () => {
  // THE ONE THING LINUX CANNOT CHECK ANY OTHER WAY. On a Mac the test above
  // proves this by running it; on Linux nothing calls builtAppMacFloor at
  // all, so deleting the default would leave every test here green while
  // `npm run dist:mac` wrote a feed with no floor in it — which is the
  // original bug, restored by a test that was meant to prevent it.
  //
  // Read off the function rather than the file, so it cannot drift with the
  // file's layout. Mutation-checked in the direction that matters: make
  // `readMacFloor` a plain parameter and this fails while the rest passes.
  assert.match(String(floor.updateFloor), /readMacFloor = builtAppMacFloor/,
    'updateFloor must still default to deriving the floor from the built app');
});

// ---- 5. AND SOMETHING ACTUALLY CALLS IT ----------------------------------
//
// THE PLACEMENT IS THE PART THAT WENT WRONG, so it is the part pinned hardest.
// Wired as `afterAllArtifactBuild` this file logged success and the built feed
// came back with no key: the hook runs inside packager.build().then(...) while
// PublishManager writes the update info afterwards in executeFinally
// (app-builder-lib/out/index.js:57-82). Every electron-builder hook runs
// earlier still, so there is no hook that works and the call has to come after
// electron-builder exits. Both callers are asserted as text, because the
// failure is silent in every direction: unwire either and the build is green,
// the artifacts are fine, and the feed quietly offers itself to Monterey.

test('the dist:mac scripts run it after electron-builder, not before', () => {
  const pkg = require('../package.json');
  for (const name of ['dist:mac', 'dist:mac:unsigned']) {
    const script = pkg.scripts[name];
    assert.ok(script, `${name} still exists`);
    assert.match(script, /node scripts\/update-floor\.js dist/,
      `${name} must inject the floor`);
    assert.ok(
      script.indexOf('electron-builder') < script.indexOf('update-floor'),
      `${name} must inject it AFTER the build — before, the build overwrites it`
    );
  }
});

test('the release workflow runs it before it uploads the feed', () => {
  // The one that matters: this is the feed that reaches users. A local
  // dist:mac is for checking, and the workflow is what publishes.
  const wf = fs.readFileSync(
    path.join(REPO, '.github', 'workflows', 'release.yml'), 'utf8');
  const build = wf.indexOf('electron-builder --mac --universal --publish never');
  const inject = wf.indexOf('node scripts/update-floor.js dist');
  const upload = wf.indexOf('dist/latest-mac.yml');
  assert.ok(build > -1, 'the mac build step is still recognisable');
  assert.ok(inject > -1, 'the mac job still injects the floor');
  assert.ok(build < inject, 'after the build, or the build overwrites it');
  assert.ok(inject < upload, 'and before the feed is handed to the publish job');
});

test('electron-builder.yml has not quietly taken the job back', () => {
  // It cannot do it — `mac.minimumSystemVersion` only writes
  // LSMinimumSystemVersion into Info.plist (macPackager.js) and never reaches
  // the feed — so a value here would read as a fix and gate nothing. The hook
  // stays pointed at the stapling, which is the thing a hook CAN do.
  const cfg = yaml.load(fs.readFileSync(path.join(REPO, 'electron-builder.yml'), 'utf8'));
  assert.strictEqual(cfg.afterAllArtifactBuild, 'scripts/staple-dmg.js');
  assert.strictEqual(cfg.mac.minimumSystemVersion, undefined,
    'a floor here is Info.plist only, and would look like a gate while being none');
});

test('a built feed for THIS version carries the floor', (t) => {
  // PRECONDITION, NOT A RESULT: there is only something to check here after a
  // mac build of the current version has run. dist/ holds 1.5.7's feed, built
  // before this hook existed, and checking that would be checking history.
  //
  // IT SAYS SO RATHER THAN RETURNING QUIETLY. This test passed on CI, where
  // there is no dist/ at all — so it sat in the green count next to the one
  // that failed, claiming a build had been checked. A skip with its reason is
  // the difference between "nothing to check" and "checked".
  const feed = path.join(REPO, 'dist', 'latest-mac.yml');
  if (!fs.existsSync(feed)) {
    t.skip('no dist/latest-mac.yml here — nothing has been built to check');
    return;
  }
  const text = fs.readFileSync(feed, 'utf8');
  const info = parseUpdateInfo(text, 'latest-mac.yml', 'u');
  const version = require('../package.json').version;
  if (info.version !== version) {
    t.skip(`dist/latest-mac.yml is ${info.version}, not this build's ${version}`);
    return;
  }
  assert.ok(info.minimumSystemVersion,
    `dist/latest-mac.yml is for ${version} and carries no minimumSystemVersion — `
    + 'the injection step did not run, and this build would offer itself to Monterey');
});
