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
// the next bump, so it is read rather than hardcoded beside a comment hoping
// somebody updates it. The macOS-to-Darwin mapping is not derivable from
// anything on disk — it is a fact about Apple's release history — so it is an
// explicit table, and an unknown major THROWS rather than guessing. The
// arithmetic shortcut is a trap: Darwin was macOS + 9 from 11 through 15, and
// macOS 26 is Darwin 25, so a formula would silently produce 35 the day that
// floor moves.
//
// AND IT IS READ FROM THE APP THAT SHIPS, not from the electron dev
// dependency beside it. That was the first thing this file tried and it took
// down a release: `npm ci` can leave `node_modules/electron` with no `dist/`
// and no `path.txt` while exiting 0 — the binary is fetched by a postinstall
// that can be skipped or can fail quietly — and the macOS runner of
// 47763722961 was in exactly that state. Nothing else noticed, because
// electron-builder downloads its OWN Electron into a cache: the build ran,
// the app was signed and notarized, and this step was the only thing in the
// job that went looking for a file that was not there.
//
// The built bundle is a better source on its own merits, independent of that
// failure. By the time this runs electron-builder has written
// `dist/mac-universal/<Name>.app`, whose `LSMinimumSystemVersion` is the
// floor that will be on the user's disk — the thing being shipped, rather
// than something standing next to it. It also cannot be absent at this point,
// and if it IS absent that is a failed build and this fails with it.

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

// Every .app the build left in `outDir`, one and two levels down.
//
// TWO LEVELS IS DELIBERATE, AND IT IS A CEILING RATHER THAN A GUESS.
// electron-builder writes `dist/mac-universal/<Name>.app`, and `dist/mac/` or
// `dist/mac-arm64/` for the single-arch cases — a directory name that is
// electron-builder's and has moved between versions, which is why this looks
// rather than hardcoding it. The ceiling is what keeps it honest: the helper
// bundles live at `<Name>.app/Contents/Frameworks/<Name> Helper.app`, carry
// their own plists, and a recursive search would find them and could answer
// from one. Nothing ever descends INTO a bundle.
function builtAppBundles(outDir) {
  const found = [];
  const look = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.name.endsWith('.app')) { found.push(full); continue; }
      if (depth > 0) look(full, depth - 1);
    }
  };
  look(outDir, 1);
  return found.sort();
}

// The floor THE SHIPPED APP DECLARES. macOS only, in both halves — an app
// bundle read by PlistBuddy, which is a macOS tool — which is why
// `updateFloor` makes this injectable rather than guarding it here: a Mac
// that cannot read this really is broken and must say so, and the only
// machine that publishes is a Mac.
function builtAppMacFloor(outDir) {
  const bundles = builtAppBundles(outDir);
  if (!bundles.length) {
    throw new Error(
      `update-floor: no .app bundle under ${outDir}. This step runs AFTER `
      + 'electron-builder, so a missing app means the build did not produce one. '
      + 'That is a failed build, not a reason to publish a feed with no floor.'
    );
  }

  // EVERY BUNDLE IS READ AND THEY MUST AGREE. One universal build leaves one
  // app and this is a formality; a directory holding two would otherwise be
  // answered from whichever sorted first, confidently.
  const byFloor = new Map();
  for (const app of bundles) {
    const plist = path.join(app, 'Contents', 'Info.plist');
    if (!fs.existsSync(plist)) {
      throw new Error(`update-floor: ${app} has no Contents/Info.plist`);
    }
    let value;
    try {
      value = execFileSync('/usr/libexec/PlistBuddy',
        ['-c', 'Print :LSMinimumSystemVersion', plist], { encoding: 'utf8' }).trim();
    } catch (err) {
      throw new Error(
        `update-floor: could not read LSMinimumSystemVersion from ${plist}. `
        + 'An app bundle that does not declare a floor cannot be gated — '
        + `${err.message}`
      );
    }
    byFloor.set(value, [...(byFloor.get(value) || []), path.basename(app)]);
  }

  if (byFloor.size > 1) {
    const seen = [...byFloor].map(([v, apps]) => `${v} (${apps.join(', ')})`).join('; ');
    throw new Error(
      `update-floor: the bundles under ${outDir} declare different floors — ${seen}. `
      + 'One feed cannot gate two of them; build them separately.'
    );
  }
  return [...byFloor.keys()][0];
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
// Reading the floor means reading an app bundle's Info.plist with PlistBuddy
// — a macOS layout, read by a macOS tool. Everything else here (find, inject,
// verify, write) is plain text work that any platform can prove, so
// `test/update-floor.test.js` substitutes the derivation and drives the rest
// end to end, and runs it undisturbed on a Mac.
//
// IT TAKES THE OUTPUT DIRECTORY, not the repo root: the floor now comes from
// the app electron-builder just wrote into it, which is the same directory
// the feed is in.
//
// The APP_TAG lesson applies, the same way it does to telemetry's `packaged`:
// on a Mac the default and an injection agree, so the Mac test deliberately
// passes NOTHING, and a third test reads the default off this function —
// delete it and Linux would stay green while `npm run dist:mac` wrote no
// floor at all.
function updateFloor(outDir, { readMacFloor = builtAppMacFloor } = {}) {
  const repoRoot = path.join(__dirname, '..');
  const dir = outDir || path.join(repoRoot, 'dist');
  const feed = path.join(dir, 'latest-mac.yml');
  // Windows-only runs have no mac feed, and that is not a failure. This is
  // the ONLY thing here that is allowed to decline quietly, and it is checked
  // before the bundle is looked for — a Windows job has no app to find and
  // nothing to gate, while a mac job with a feed and no app is a broken build.
  if (!fs.existsSync(feed)) {
    console.log('  • update-floor: no latest-mac.yml here — nothing to gate');
    return null;
  }

  const macFloor = readMacFloor(dir);
  const darwinFloor = darwinForMacOS(macFloor);
  const before = fs.readFileSync(feed, 'utf8');
  const after = injectFloor(before, darwinFloor);
  verifyFloor(after, darwinFloor);
  fs.writeFileSync(feed, after);

  console.log(
    `  • update-floor: the built app declares macOS ${macFloor}; wrote `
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
exports.builtAppMacFloor = builtAppMacFloor;
exports.builtAppBundles = builtAppBundles;
exports.injectFloor = injectFloor;
exports.verifyFloor = verifyFloor;
exports.DARWIN_BY_MACOS = DARWIN_BY_MACOS;
