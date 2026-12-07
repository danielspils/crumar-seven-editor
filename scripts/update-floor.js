'use strict';

// Put the macOS floor into latest-mac.yml, so a Mac too old to RUN this build
// is never OFFERED it. Run AFTER electron-builder, against its output dir:
//
//     node scripts/update-floor.js dist
//
// WHY A SEPARATE STEP AND NOT A HOOK, because the hook is the obvious answer
// and it does not work. `afterAllArtifactBuild` runs inside
// `packager.build().then(...)`, and PublishManager writes the update info
// afterwards in `executeFinally` (app-builder-lib/out/index.js:57-82) — so a
// hook that writes latest-mac.yml is overwritten by the build that called it.
// MEASURED, not reasoned: wired as a hook, this file logged "wrote
// minimumSystemVersion: 22.0.0" and `dist/latest-mac.yml` came back with no
// such key. It was found only because the artifact was read instead of the log
// being trusted. Every other electron-builder hook runs earlier still.
//
// So the callers are the `dist:mac` npm scripts and the release workflow's mac
// job, each immediately after electron-builder and before anything uploads.
// `test/update-floor.test.js` pins both wirings as text, because the failure is
// silent: unwire it and every build ships a feed with no floor while nothing
// about the build looks wrong.
//
// THE FAILURE THIS PREVENTS. Electron 44 raised the macOS floor to 13, and
// nothing in the release stopped a Monterey user taking the update:
//
//   1. electron-builder's `mac.minimumSystemVersion` writes
//      LSMinimumSystemVersion into Info.plist and NOWHERE ELSE
//      (app-builder-lib/out/macPackager.js). It never reaches the feed.
//   2. Our published latest-mac.yml carries no such field. Checked against
//      the live 1.5.7 feed, not assumed.
//   3. electron-updater's gate reads it FROM THE FEED —
//      `updateInfo.minimumSystemVersion` in AppUpdater.js's
//      checkIfUpdateSupported. Absent, the check never fires at all.
//
// So the update is offered, downloads, installs over a working copy, and then
// will not open. The updater swallows background failures by design, which is
// right everywhere except here.
//
// THE TRAP INSIDE THE FIX, and it is why this file exists rather than one
// line in electron-builder.yml. The comparison is
// `semver.lt(os.release(), minimum)`, and `os.release()` on macOS is the
// DARWIN version, not the marketing one. Measured on this machine:
// os.release() = 25.5.0 while sw_vers reports 26.5.2. Monterey is Darwin 21;
// Ventura is Darwin 22. A feed value of "13.0" — the obvious one, meaning
// macOS 13 — compares against Monterey's 21.6.0, finds 21 > 13, and lets the
// update through. It is the same bug wearing a fix's clothes, and it would
// have looked correct in every review.
//
// SO THE FEED CARRIES A DARWIN VERSION, and the Info.plist keeps the
// marketing one. They are different numbers for the same floor.
//
// WHAT IS DERIVED AND WHAT CANNOT BE. The floor FOLLOWS ELECTRON and moves on
// the next bump, so it is read from Electron's own Info.plist rather than
// hardcoded beside a comment hoping somebody updates it. The macOS-to-Darwin
// mapping is not derivable from anything on disk — it is a fact about Apple's
// release history — so it is an explicit table, and an unknown major THROWS
// rather than guessing. The arithmetic shortcut is a trap: Darwin was
// macOS + 9 from 11 through 15, and macOS 26 is Darwin 25, so a formula would
// silently produce 35 the day that floor moves.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

// macOS major -> Darwin major. 26 -> 25 is confirmed on this machine
// (os.release() 25.5.0, sw_vers 26.5.2); the rest are Apple's published
// release history. ANY MAJOR NOT IN HERE IS AN ERROR, not a guess.
const DARWIN_BY_MACOS = {
  11: 20,  // Big Sur
  12: 21,  // Monterey
  13: 22,  // Ventura
  14: 23,  // Sonoma
  15: 24,  // Sequoia
  26: 25,  // the year-based renumbering — note it does NOT continue the +9 run
};

function darwinForMacOS(macosVersion) {
  const major = Number(String(macosVersion).split('.')[0]);
  const darwin = DARWIN_BY_MACOS[major];
  if (!darwin) {
    throw new Error(
      `update-floor: no Darwin major known for macOS ${macosVersion}. `
      + 'Electron has raised its floor to a release this table has never seen. '
      + `Add it to DARWIN_BY_MACOS in ${path.basename(__filename)} — and do not `
      + 'compute it: Darwin was macOS + 9 up to 15 and that run ended at 26 -> 25.'
    );
  }
  return `${darwin}.0.0`;
}

// Electron's OWN declaration, so this tracks the dependency rather than a
// note in a file. 45.6.1 reports 13.0.
//
// macOS ONLY, in both halves: the path is an app bundle that exists only in
// the darwin Electron dist, and PlistBuddy is a macOS tool. On ubuntu the
// existsSync below is what fires — the missing bundle, not a missing
// PlistBuddy — and that is the shape of CI's own failure on run 47745163470.
// It is also why this is injectable at `updateFloor` rather than guarded
// here: a Mac that cannot read this really is broken, and must say so.
function electronMacFloor(repoRoot) {
  const plist = path.join(
    repoRoot, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'Info.plist'
  );
  if (!fs.existsSync(plist)) {
    throw new Error(`update-floor: Electron's Info.plist is missing at ${plist}`);
  }
  return execFileSync('/usr/libexec/PlistBuddy',
    ['-c', 'Print :LSMinimumSystemVersion', plist], { encoding: 'utf8' }).trim();
}

// SURGICAL, NOT A RE-SERIALISE. Loading the yml and dumping it back would
// rewrite every sha512 and the file ordering for the sake of one key, and the
// updater reads this file byte for byte on somebody's machine. Replace the
// line if it is there, append it if it is not.
function injectFloor(ymlText, darwinFloor) {
  const line = `minimumSystemVersion: ${darwinFloor}`;
  if (/^minimumSystemVersion:.*$/m.test(ymlText)) {
    return ymlText.replace(/^minimumSystemVersion:.*$/m, line);
  }
  return `${ymlText.replace(/\s*$/, '')}\n${line}\n`;
}

// AND READ IT BACK THROUGH A REAL PARSE. A write that produced invalid YAML,
// or landed the key inside the files: list, would be silent here and fatal on
// a user's machine — the updater would fail to parse the feed and every
// update would stop. This is the same js-yaml load electron-updater's
// parseUpdateInfo uses.
function verifyFloor(ymlText, expected) {
  const parsed = yaml.load(ymlText);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('update-floor: the feed did not parse back as an object');
  }
  if (parsed.minimumSystemVersion !== expected) {
    throw new Error(
      `update-floor: wrote ${expected} but the feed parses back as `
      + `${JSON.stringify(parsed.minimumSystemVersion)}`
    );
  }
  return parsed;
}

// `readMacFloor` IS INJECTABLE FOR ONE REASON: the derivation is the only
// part of this file that needs a Mac, and the test suite runs on ubuntu.
// Reading Electron's floor means reading `Electron.app/Contents/Info.plist`
// with PlistBuddy — a macOS app bundle, read by a macOS tool — and on Linux
// `node_modules/electron/dist` has no bundle at all. Everything else here
// (inject, verify, write) is plain text work that any platform can prove, so
// `test/update-floor.test.js` substitutes the derivation and drives the rest
// end to end, and runs it undisturbed on a Mac.
//
// The APP_TAG lesson applies, the same way it does to telemetry's `packaged`:
// on a Mac the default and an injection agree, so the Mac test deliberately
// passes NOTHING, and a third test reads the default off this function —
// delete it and Linux would stay green while `npm run dist:mac` wrote no
// floor at all.
function updateFloor(outDir, { readMacFloor = electronMacFloor } = {}) {
  const repoRoot = path.join(__dirname, '..');
  const dir = outDir || path.join(repoRoot, 'dist');
  const feed = path.join(dir, 'latest-mac.yml');
  // Windows-only runs have no mac feed, and that is not a failure.
  if (!fs.existsSync(feed)) {
    console.log('  • update-floor: no latest-mac.yml here — nothing to gate');
    return null;
  }

  const macFloor = readMacFloor(repoRoot);
  const darwinFloor = darwinForMacOS(macFloor);
  const before = fs.readFileSync(feed, 'utf8');
  const after = injectFloor(before, darwinFloor);
  verifyFloor(after, darwinFloor);
  fs.writeFileSync(feed, after);

  console.log(
    `  • update-floor: Electron declares macOS ${macFloor}; wrote `
    + `minimumSystemVersion: ${darwinFloor} (Darwin) into latest-mac.yml`
  );
  console.log(
    '  • update-floor: this stops the update being OFFERED. A hand download '
    + 'from the website is still unguarded.'
  );
  return darwinFloor;
}

// Run directly — the npm scripts and the release workflow both call it this
// way. A refusal must FAIL the build: a feed published without the floor is
// the whole bug, and it is invisible in the artifact unless something looks.
if (require.main === module) {
  try {
    updateFloor(process.argv[2]);
  } catch (err) {
    console.error(`update-floor: ${err.message}`);
    process.exit(1);
  }
}

exports.updateFloor = updateFloor;
exports.darwinForMacOS = darwinForMacOS;
exports.electronMacFloor = electronMacFloor;
exports.injectFloor = injectFloor;
exports.verifyFloor = verifyFloor;
exports.DARWIN_BY_MACOS = DARWIN_BY_MACOS;
