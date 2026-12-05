'use strict';

// THE FIRST PRESS OF AN FX SECTION'S ON/OFF PILL (5 Dec 2026).
//
// THE BUG. On a patch that was not yet live, the first press did nothing and
// the second worked. `handleStatePill` flips the switch only while a session
// exists; with none it falls through to `offerAudition()`, which opens one and
// replays the move that prompted it via `pendingIntent`. That replay never
// fired for the pill, because `pendingIntent` was only ever assigned by
// `intentFrom` from selectors that all require a `.param` ancestor — and the
// pill lives in `.fx-head`, reaching the handler from its own listener in
// app.js. So the session opened, nothing was replayed, and the press was gone.
//
// A GAP IN THE 2026-08-12 FIX, not a new problem: that fix covered rows, bars
// and range handles and never got the section pill.
//
// AND IT WENT WITHOUT A TRACE, which is the symptom Daniel actually reported:
// `sendEdit` returns early when not live, so nothing was written and NO DRIFT
// WAS RECORDED — so the leave guard had nothing to guard and stayed silent
// afterwards. Two pills pressed, no edit, no warning.
//
// ── WHY THESE ARE UNIT TESTS AND NOT A UI SCENARIO ──────────────────────────
//
// ESTABLISHED BEFORE ANYTHING WAS WRITTEN, and the answer surprised me: there
// IS a seam. `src/audition.js` is a browser script with no CommonJS export —
// `})(window)` with a bare global — so it cannot be `require`d. But it loads
// in a `vm` context exactly the way test/renderer.test.js loads the renderer,
// and `handleStatePill` can then be driven with a stub pill against a faked
// `isLive()`. NOTHING WAS ADDED TO `src/` TO MAKE THIS POSSIBLE: the harness
// below is all in this file, and the module under test is the shipped one.
//
// The first thing it did was reproduce the bug headlessly — session opened,
// `setParam` never called — which is what made it worth testing here rather
// than in the UI suite, where the equivalent assertion needs the instrument.
//
// WHAT A UI SCENARIO WOULD STILL ADD: the real click listener in app.js
// (`detailEl` → `.fx-state` → `handleStatePill`). These tests call the handler
// directly, so a listener that stopped delivering the press would not show up
// here. `test/ui/scenarios/pill-always-acts.js` covers the live case on
// hardware; it presses pills only AFTER making a patch live, so the first-press
// path was outside it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
// THE REAL DRIFT MODULE, not a stub. Drift is the whole of assertion (c), and
// a stub that answered "yes, drifted" would pass whether or not anything was
// written to the buffer.
const SevenDrift = require('../src/drift.js');

const schema = JSON.parse(fs.readFileSync(path.join(root, 'schema', 'seven-1.37.json'), 'utf8'));

// A session opened by `preview()` seeds BOTH sides of the drift comparison from
// the values the sender reports, so the buffer starts matching the file and
// only a later write can make it differ.
const SENT_VALUES = { fx1_sw: 1, veq_byp: 1, amp_sw: 0 };

function harness({ connected = true, target = { file: 'a.json', patchIndex: 0 } } = {}) {
  const writes = [];
  const toasts = [];
  let state = { connected, target };

  const win = {
    addEventListener() {}, removeEventListener() {},
    sevenAPI: {
      midi: {
        audition: async () => ({ ok: true, values: { ...SENT_VALUES }, soundName: 'Sound' }),
        // ECHOES WHAT IT WAS ASKED FOR, which is what the instrument does on a
        // switch. `sendEdit` stores the echo, never the request.
        setParam: async (key, value) => { writes.push({ key, value }); return { ok: true, value }; },
        readParam: async () => ({ ok: false }),
        ccMap: async () => ({}),
      },
    },
  };

  const ctx = {
    window: win,
    document: {
      getElementById: (id) => (id === 'connection-row'
        ? { classList: { contains: (c) => c === 'connected' && state.connected } }
        : null),
    },
    // The panel poll is a real interval in the shipped file. Swallowing it
    // keeps the test from being held open by it; nothing here asserts on it.
    setInterval: () => 0, clearInterval() {},
    setTimeout, clearTimeout, console,
    SevenToast: { show: (text) => toasts.push(String(text)), hide() {} },
    SevenDrift,
    SevenModal: { open() {} },
    SevenSavePlan: {}, SevenModalPanel: {},
  };
  ctx.global = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'src', 'audition.js'), 'utf8'), ctx);

  const api = win.SevenAudition.create({
    el: { addEventListener() {}, removeEventListener() {}, querySelector: () => null },
    getTarget: () => state.target,
    getPatch: () => ({ soundName: 'Sound', params: { ...SENT_VALUES } }),
    renderDetail() {}, refreshLibrary: async () => {},
    getEntries: () => [], undoStack: null,
    schema: { parameters: schema.parameters },
    getSlot: () => null, lastTouchedDevice: () => false,
  });

  // A pill as the renderer draws it: `data-switch` and the RAW value.
  const pill = (key, raw) => ({ dataset: { switch: key, switchValue: String(raw) } });
  // `handleStatePill` does not return the promise `offerAudition` starts, so a
  // press has to be given room to finish. Draining macrotasks is enough: every
  // await in the path resolves against one of the stubs above.
  const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0)); };

  return { api, writes, toasts, pill, settle, state };
}

// ── (b) THE BEHAVIOUR ───────────────────────────────────────────────────────

test('the FIRST press of a pill opens the session AND makes the edit', async () => {
  const h = harness();
  assert.strictEqual(h.api.isLive(), false, 'nothing is live to begin with');

  h.api.handleStatePill(h.pill('fx1_sw', 1));
  await h.settle();

  assert.strictEqual(h.api.isLive(), true, 'the press opened a session');
  // THE ASSERTION THE BUG FAILED. Before the fix this was [] — the session
  // opened and the move that asked for it was dropped.
  assert.deepStrictEqual(h.writes, [{ key: 'fx1_sw', value: 0 }],
    'and the flip the player asked for was written exactly once');
});

test('a second press on the now-live session writes again, as it always did', async () => {
  const h = harness();
  h.api.handleStatePill(h.pill('fx1_sw', 1));
  await h.settle();
  // The live branch reads the SESSION's value, not the pill's — the pill's
  // attribute is stale markup by now, and this is why the live branch is
  // untouched by this fix.
  h.api.handleStatePill(h.pill('fx1_sw', 1));
  await h.settle();
  assert.deepStrictEqual(h.writes.map((w) => w.value), [0, 1],
    'off, then back on — the second press reads the live value and flips that');
});

test('the EQ bypass flips on its RAW value, not the one on screen', async () => {
  // veq_byp 1 renders OFF. Pressing it asks for 0 — which is ON for a bypass.
  // A flip derived from the displayed state would send 1 and change nothing.
  const h = harness();
  h.api.handleStatePill(h.pill('veq_byp', 1));
  await h.settle();
  assert.deepStrictEqual(h.writes, [{ key: 'veq_byp', value: 0 }],
    'raw 1 (reading OFF) asks for 0');

  const g = harness();
  g.api.handleStatePill(g.pill('veq_byp', 0));
  await g.settle();
  assert.deepStrictEqual(g.writes, [{ key: 'veq_byp', value: 1 }],
    'raw 0 (reading ON) asks for 1');
});

test('a pill with no usable raw value drops the press rather than guessing', async () => {
  // One lost click is better than one wrong write. Each of these opens the
  // session — reaching for a control is still the request — and writes nothing.
  for (const bad of [undefined, '', 'ON', 'NaN', '5', '-1']) {
    const h = harness();
    h.api.handleStatePill({ dataset: { switch: 'fx1_sw', switchValue: bad } });
    await h.settle();
    assert.strictEqual(h.api.isLive(), true, `${JSON.stringify(bad)}: the session still opens`);
    assert.deepStrictEqual(h.writes, [], `${JSON.stringify(bad)}: and nothing is written`);
  }
});

// ── (c) THE SYMPTOM DANIEL SAW: THE LEAVE GUARD STAYED SILENT ───────────────

test('after a first-press flip there is drift, so the leave guard has something to guard', async () => {
  const h = harness();
  assert.strictEqual(h.api.hasUnsavedEdit(), false, 'nothing is drifted before the press');

  h.api.handleStatePill(h.pill('fx1_sw', 1));
  await h.settle();

  // THE USER-VISIBLE FAILURE. Nothing was written, so nothing differed from
  // the baseline, so the guard had no reason to fire and the player got no
  // second signal that the press had been missed.
  assert.strictEqual(h.api.hasUnsavedEdit(), true,
    'the first press counts as unsaved work');
  assert.strictEqual(h.api.hasUnsavedEditFor('a.json', 0), true,
    'and it is attributed to the patch that was on screen');
});

test('a first press that is put straight back leaves no drift', async () => {
  // The other half of the same claim: drift is a COMPARISON, not a flag. Two
  // presses return the switch to where it started, and that is not unsaved work.
  const h = harness();
  h.api.handleStatePill(h.pill('fx1_sw', 1));
  await h.settle();
  h.api.handleStatePill(h.pill('fx1_sw', 1));
  await h.settle();
  assert.deepStrictEqual(h.writes.map((w) => w.value), [0, 1], 'off and back on');
  assert.strictEqual(h.api.hasUnsavedEdit(), false, 'so there is nothing to save');
});

// ── A REFUSED ENTRY MUST NOT LEAVE THE FLIP LYING IN WAIT ───────────────────
//
// `offerAudition` cleared `pendingIntent` only on its last branch — after
// `preview` ran and failed to go live. Its four earlier guards returned with
// the intent still set, so a refused reach left a move waiting for the next
// successful entry. `app.js` opens a session from a mode dropdown with no
// intent of its own, so the stale flip would have fired there: a write the
// player did not ask for, while they were doing something else.

test('a press refused for want of an instrument is dropped, not queued', async () => {
  const h = harness({ connected: false });
  h.api.handleStatePill(h.pill('fx1_sw', 1));
  await h.settle();
  assert.deepStrictEqual(h.writes, [], 'nothing is written while disconnected');
  assert.ok(h.toasts.some((t) => /Connect the Seven/i.test(t)), 'and the app says why');

  // Now the instrument arrives and something ELSE asks for a session — the
  // mode dropdown's path, which carries no intent.
  h.state.connected = true;
  await h.api.offerAudition();
  await h.settle();
  assert.strictEqual(h.api.isLive(), true, 'the session opens');
  assert.deepStrictEqual(h.writes, [],
    'and the earlier refused flip did NOT fire behind the player');
  assert.strictEqual(h.api.hasUnsavedEdit(), false, 'so there is nothing drifted either');
});

test('a press refused for want of a chosen patch is dropped too', async () => {
  const h = harness({ target: null });
  h.api.handleStatePill(h.pill('rev_sw', 0));
  await h.settle();
  assert.deepStrictEqual(h.writes, [], 'nothing is written with no patch selected');
  assert.ok(h.toasts.some((t) => /Choose a patch first/i.test(t)), 'and the app says why');

  h.state.target = { file: 'a.json', patchIndex: 0 };
  await h.api.offerAudition();
  await h.settle();
  assert.deepStrictEqual(h.writes, [], 'the refused flip stayed dropped');
});
