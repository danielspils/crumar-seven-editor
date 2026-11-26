'use strict';

// WHETHER THE APP CHECKS IN TODAY — every rule, without a network or a clock.
//
// The decision is separated from the sending precisely so this file can exist:
// an active-install count is only meaningful if each install checks in at most
// once a calendar day, and that rule lives here rather than in the Worker,
// which cannot verify it without remembering who asked.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Telemetry, dayOf } = require('../src/telemetry.js');

const fresh = (opts) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seven-telemetry-'));
  return { dir, t: new Telemetry(dir, opts) };
};
const at = (iso) => () => new Date(iso).getTime();

test('a fresh install checks in — absent means on', () => {
  const { t } = fresh({ now: at('2026-08-24T09:00:00') });
  assert.strictEqual(t.enabled(), true, 'no file is a new install, not an opt-out');
  assert.strictEqual(t.decide('1.5.2').ping, true);
});

test('once a calendar day, and it says why not', () => {
  const { t } = fresh({ now: at('2026-08-24T09:00:00') });
  const first = t.decide('1.5.2');
  assert.strictEqual(first.ping, true);
  t.recordPing(first.day);

  const again = t.decide('1.5.2');
  assert.strictEqual(again.ping, false);
  assert.match(again.reason, /already checked in today/,
    'a silent false is indistinguishable from a broken ping');
});

test('a CALENDAR day, not 24 hours', () => {
  // Somebody who opens the app each morning should count once a day. On a
  // rolling 24-hour rule, opening at 09:00 then 08:00 the next morning skips a
  // day — and then two launches land in one day later on.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seven-telemetry-'));
  const morning = new Telemetry(dir, { now: at('2026-08-24T09:00:00') });
  morning.recordPing(morning.decide('1.5.2').day);

  const earlierNextDay = new Telemetry(dir, { now: at('2026-08-25T08:00:00') });
  assert.strictEqual(earlierNextDay.decide('1.5.2').ping, true,
    'a new day is a new check-in even 23 hours later');
});

test('opting out is honoured, and survives a reread', () => {
  const { dir, t } = fresh({ now: at('2026-08-24T09:00:00') });
  t.setEnabled(false);
  assert.strictEqual(t.enabled(), false);
  assert.strictEqual(t.decide('1.5.2').ping, false);
  assert.match(t.decide('1.5.2').reason, /opted out/);
  // A PRESENT `false` MUST SURVIVE. Read with a plain `||` it would read as
  // absent, and absent means on — which would turn an opt-out back on.
  assert.strictEqual(new Telemetry(dir).enabled(), false, 'and it is still off in a new process');
});

test('opting back in forgets the old date rather than skipping a day', () => {
  const { dir } = fresh({});
  const t = new Telemetry(dir, { now: at('2026-08-24T09:00:00') });
  t.recordPing(t.decide('1.5.2').day);
  t.setEnabled(false);
  t.setEnabled(true);
  assert.strictEqual(t.decide('1.5.2').ping, true,
    'turning it back on must not be blocked by a stale lastPing');
});

test('a version that is not a version is never sent', () => {
  // It becomes a key in somebody's KV store and a path in GoatCounter. The
  // Worker rejects it too; finding out here costs no request.
  const { t } = fresh({ now: at('2026-08-24T09:00:00') });
  for (const bad of ['', null, undefined, '1.5', 'v1.5.2', '1.5.2-beta', '1.5.2.3', 'nightly']) {
    const d = t.decide(bad);
    assert.strictEqual(d.ping, false, `refused: ${JSON.stringify(bad)}`);
    assert.match(d.reason, /does not look like one/);
  }
  assert.strictEqual(t.decide('1.5.2').ping, true);
  assert.strictEqual(t.decide('10.20.30').ping, true);
});

test('a FAILED send does not consume the day', () => {
  // recordPing is called only when a ping actually left. If a failure marked
  // the day anyway, an app that is offline every morning would never check in.
  const { t } = fresh({ now: at('2026-08-24T09:00:00') });
  assert.strictEqual(t.decide('1.5.2').ping, true);
  // …send fails, nothing recorded…
  assert.strictEqual(t.decide('1.5.2').ping, true, 'still due');
});

test('an unreadable file means never pinged, never opted out — and never throws', () => {
  const { dir, t } = fresh({ now: at('2026-08-24T09:00:00') });
  fs.writeFileSync(path.join(dir, 'telemetry.json'), '{ this is not json');
  assert.doesNotThrow(() => t.read());
  assert.strictEqual(t.enabled(), true);
  assert.strictEqual(t.decide('1.5.2').ping, true);
});

test('an unwritable directory cannot stop the app', () => {
  // A PATH UNDER A FILE, not a magic OS location. This used to point at
  // /proc/definitely-not-writable, which does not exist on macOS — so it
  // failed instantly here and was never exercised on Linux, where /proc is a
  // live procfs. The first CI run that reached this file HUNG for ten minutes
  // and took two other test files down with it, twice, and reported only
  // "cancelled".
  //
  // Nesting under a regular file gives ENOTDIR on every platform, immediately,
  // with no permission semantics to differ and no root caveat (chmod is
  // ignored for root, so a chmod-based version would pass vacuously in any
  // container that runs as root). The property under test is "the directory
  // cannot be made or written", and this establishes exactly that.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seven-telemetry-'));
  const blocker = path.join(dir, 'not-a-directory');
  fs.writeFileSync(blocker, 'x');
  const t = new Telemetry(path.join(blocker, 'nested'), { now: at('2026-08-24T09:00:00') });
  assert.doesNotThrow(() => t.setEnabled(false));
  assert.doesNotThrow(() => t.recordPing('2026-08-24'));
  // And it really is unusable — otherwise this asserts nothing.
  assert.throws(() => fs.mkdirSync(path.join(blocker, 'nested'), { recursive: true }));
});

test('dayOf is local, so the day boundary is the user\'s midnight', () => {
  const d = new Date(2026, 7, 24, 23, 59, 0);   // local 24 Aug, late evening
  assert.strictEqual(dayOf(d.getTime()), '2026-08-24');
  const nextMorning = new Date(2026, 7, 25, 0, 1, 0);
  assert.strictEqual(dayOf(nextMorning.getTime()), '2026-08-25');
});

// ── A development build must not check in to the production relay ──────
//
// These exist because it already happened: a stray 1.5.3 reached the live
// relay from `npm start` and the UI suite, and the metrics page reported a
// version nobody had. The count was wrong in the one direction that matters —
// upward, in the author's favour, from the author's own machine.

test('a dev build does not ping, and says so rather than going quiet', () => {
  const { t } = fresh({ now: at('2026-08-25T09:00:00'), packaged: false, env: {} });
  const d = t.decide('1.5.3');
  assert.strictEqual(d.ping, false);
  assert.match(d.reason, /development build/,
    'a quiet false here would be indistinguishable from a broken ping in production');
});

test('a dev build that declines does NOT consume the day', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seven-telemetry-'));
  const dev = new Telemetry(dir, { now: at('2026-08-25T09:00:00'), packaged: false, env: {} });
  assert.strictEqual(dev.decide('1.5.3').ping, false);
  // Same folder, same day, packaged this time: the shipped app must still
  // check in. A dev run that wrote lastPing would silence the real one.
  const shipped = new Telemetry(dir, { now: at('2026-08-25T09:00:00'), packaged: true, env: {} });
  assert.strictEqual(shipped.decide('1.5.3').ping, true);
});

test('SEVEN_PING_DEV=1 is the deliberate way through, and only that value', () => {
  const mk = (env) => fresh({ now: at('2026-08-25T09:00:00'), packaged: false, env }).t;
  assert.strictEqual(mk({ SEVEN_PING_DEV: '1' }).decide('1.5.3').ping, true);
  // Presence is not consent: a stray empty or truthy-looking value must not
  // open the real endpoint.
  for (const v of ['', '0', 'true', 'yes']) {
    assert.strictEqual(mk({ SEVEN_PING_DEV: v }).decide('1.5.3').ping, false, `SEVEN_PING_DEV=${v}`);
  }
});

test('OPTING OUT still wins over the dev override', () => {
  const { t } = fresh({ now: at('2026-08-25T09:00:00'), packaged: false, env: { SEVEN_PING_DEV: '1' } });
  t.setEnabled(false);
  assert.strictEqual(t.decide('1.5.3').ping, false);
  assert.match(t.decide('1.5.3').reason, /opted out/,
    'a debugging flag must never override a person saying no');
});

test('a PACKAGED build is unaffected by the flag being absent', () => {
  const { t } = fresh({ now: at('2026-08-25T09:00:00'), packaged: true, env: {} });
  assert.strictEqual(t.decide('1.5.3').ping, true);
});

// ── Counting a NEW INSTALL once, and only once ──────────────────────────
//
// A separate field from `lastPing`, because `setEnabled(false)` deliberately
// clears `lastPing` so a stale date cannot skip a day on re-enable. That makes
// `lastPing` unusable as "have we counted this install" — see the note in
// src/telemetry.js.

test('a fresh install reports first:true, exactly once', () => {
  const { dir, t } = fresh({ now: at('2026-11-25T09:00:00') });
  const d = t.decide('1.5.7');
  assert.strictEqual(d.ping, true);
  assert.strictEqual(d.first, true, 'nothing on disk is a new install');

  t.recordPing(d.day, { first: d.first });

  // Same day: not due at all.
  assert.strictEqual(t.decide('1.5.7').ping, false);

  // Next day, same install directory: due again, and no longer new.
  const tomorrow = new Telemetry(dir, { now: at('2026-11-26T09:00:00') });
  const d2 = tomorrow.decide('1.5.7');
  assert.strictEqual(d2.ping, true, 'still checks in daily');
  assert.strictEqual(d2.first, false, 'but is never new again');
});

test('AN EXISTING USER IS NOT A NEW INSTALL — the whole point of the release', () => {
  // Every file written before this change has a lastPing and no
  // installCounted. If that did not count as already-counted, shipping this
  // would report the entire existing user base as new installs.
  const { dir, t } = fresh({ now: at('2026-11-25T09:00:00') });
  fs.writeFileSync(path.join(dir, 'telemetry.json'),
    JSON.stringify({ enabled: true, lastPing: '2026-11-24' }));
  assert.strictEqual(t.read().installCounted, true,
    'a file with a lastPing has demonstrably pinged before');
  const d = t.decide('1.5.7');
  assert.strictEqual(d.ping, true, 'still due today');
  assert.strictEqual(d.first, false, 'and must never be reported as new');
});

test('installCounted SURVIVES THE TOGGLE IN BOTH DIRECTIONS', () => {
  // Asserted at each step, not just across the round trip: a bug that dropped
  // the field on the way OUT and restored it on the way back IN would pass a
  // test that only looked at the end.
  const { t } = fresh({ now: at('2026-11-25T09:00:00') });
  const d = t.decide('1.5.7');
  t.recordPing(d.day, { first: d.first });
  assert.strictEqual(t.read().installCounted, true, 'counted');

  t.setEnabled(false);
  assert.strictEqual(t.read().installCounted, true,
    'turning the ping OFF must not forget that this install was counted');
  assert.strictEqual(t.read().lastPing, null,
    'while still clearing lastPing — that is what the off branch is for');

  t.setEnabled(true);
  assert.strictEqual(t.read().installCounted, true, 'and back on');
  assert.strictEqual(t.decide('1.5.7').first, false,
    'off and on again is not a new install');
});

test('a FAILED first ping stays first', () => {
  // The sharper half of "a failed send does not consume the day": an install
  // whose very first launch is offline must still be counted later, not never.
  const { t } = fresh({ now: at('2026-11-25T09:00:00') });
  assert.strictEqual(t.decide('1.5.7').first, true);
  // …send throws, recordPing never runs…
  assert.strictEqual(t.read().installCounted, false, 'nothing was recorded');
  assert.strictEqual(t.decide('1.5.7').first, true, 'still the first ping');
});

test('recordPing WRITES installCounted only on a literal true', () => {
  // ASSERTED ON THE FILE, NOT THROUGH read(), and that is the point of the
  // test rather than a detail of it. recordPing also sets `lastPing`, so from
  // that moment read() derives installCounted: true from the lastPing clause
  // whatever was passed — the first version of this test went through read()
  // and asserted a value the derivation had already decided, which is a test
  // that cannot see the thing it names.
  //
  // The practical consequence, stated plainly: after any successful ping the
  // derivation settles it, so the literal-true guard in recordPing is a
  // belt-and-braces check and the read() clause is what actually prevents an
  // existing user being counted. The guard still earns its place — it is what
  // keeps the FILE honest about why the install is counted.
  const written = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'telemetry.json'), 'utf8'));

  const a = fresh({ now: at('2026-11-25T09:00:00') });
  a.t.recordPing('2026-11-25', { first: true });
  assert.strictEqual(written(a.dir).installCounted, true, 'a literal true counts it');

  const b = fresh({ now: at('2026-11-25T09:00:00') });
  b.t.recordPing('2026-11-25', { first: 'true' });
  assert.strictEqual(written(b.dir).installCounted, false, 'a string is not a boolean');

  const c = fresh({ now: at('2026-11-25T09:00:00') });
  c.t.recordPing('2026-11-25', {});
  assert.strictEqual(written(c.dir).installCounted, false, 'absent is not true');

  const d = fresh({ now: at('2026-11-25T09:00:00') });
  d.t.recordPing('2026-11-25');
  assert.strictEqual(written(d.dir).installCounted, false, 'no options at all is not true');
});

test('first is a literal boolean, never a string', () => {
  const { t } = fresh({ now: at('2026-11-25T09:00:00') });
  assert.strictEqual(typeof t.decide('1.5.7').first, 'boolean',
    'the relay accepts a literal boolean only');
});

test('a dev build cannot spend the flag — it returns before first is computed', () => {
  const { t } = fresh({ now: at('2026-11-25T09:00:00'), packaged: false, env: {} });
  const d = t.decide('1.5.7');
  assert.strictEqual(d.ping, false);
  assert.strictEqual(d.first, undefined,
    'no npm start and no UI scenario can report itself as a new install');
  assert.strictEqual(t.read().installCounted, false);
});

test('the early returns carry no first at all', () => {
  const { t } = fresh({ now: at('2026-11-25T09:00:00') });
  t.setEnabled(false);
  assert.strictEqual(t.decide('1.5.7').first, undefined, 'opted out');

  const { t: t2 } = fresh({ now: at('2026-11-25T09:00:00') });
  assert.strictEqual(t2.decide('nope').first, undefined, 'bad version');

  const { t: t3 } = fresh({ now: at('2026-11-25T09:00:00') });
  t3.recordPing('2026-11-25', { first: true });
  assert.strictEqual(t3.decide('1.5.7').first, undefined, 'already checked in today');
});
