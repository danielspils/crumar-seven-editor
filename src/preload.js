'use strict';

// The one place that knows where the data comes from. The swap this file was
// built for has happened: the renderer's data is the on-disk library (IPC to
// library-store) and the live device (IPC to seven-midi) — fixtures no longer
// reach the renderer at all (they only seed a first-run demo library in the
// main process).

const { contextBridge, ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');
const { throwIfRefused } = require('./ipc-result');

const root = path.join(__dirname, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// Every renderer callback for a decoded MIDI event. ONE ipcRenderer listener
// dispatches to all of them, so registering and unregistering is a Set
// operation rather than another listener on the channel.
const midiListeners = new Set();
ipcRenderer.on('midi-event', (_e, ev) => {
  // A copy, so a callback that throws cannot stop the ones after it and a
  // callback that unsubscribes during dispatch cannot mutate the live set.
  for (const cb of [...midiListeners]) {
    try { cb(ev); } catch (err) { console.error('[midi] listener threw:', err); }
  }
});

contextBridge.exposeInMainWorld('sevenAPI', {
  // Static reference data (parameter map + panel artwork), not device state.
  getSchema: () => readJson('schema/seven-1.37.json'),
  // Per-sound factory values, read off Bank 1 (which cannot be stored to).
  // Version gated like every other schema file. Missing is survivable: the
  // renderer then marks nothing as factory, which is the honest failure.
  getFactoryDefaults: () => {
    try { return readJson('schema/factory-defaults-1.37.json'); } catch { return null; }
  },
  // Crumar's published expansion list (data/expansions.json). DOCUMENTATION,
  // not evidence: titles, dates and ZIP download sizes copied from their
  // support page, none of it measured on an instrument. What is INSTALLED
  // comes from the connected unit's sound table and nowhere else.
  // Opens a link in the system browser. The main process allowlists the host;
  // the renderer cannot open anything it likes.
  openExternal: (url) => ipcRenderer.invoke('shell:open', { url }),
  // Development only (SEVEN_UI_SIGNAL): lets a UI test wait for a human step —
  // a panel hold, a listening judgement — instead of guessing at a delay.
  devSignal: () => ipcRenderer.invoke('dev:signal'),
  // Prints a human-step prompt to the runner's stdout immediately. ui.note()
  // cannot do this: notes are emitted once when the scenario ends, which is
  // after the wait they describe has already timed out.
  devPrompt: (text) => ipcRenderer.invoke('dev:prompt', { text }),
  getExpansions: () => {
    try { return readJson('data/expansions.json'); } catch { return null; }
  },
  // The SVG's internal @font-face uses a path relative to assets/ so the file
  // renders standalone; inlined into the DOM it would resolve against src/ and
  // 404 (masking the app-supplied face). Strip it — getFontCss() provides the
  // same family document-wide.
  getPanelSvg: () =>
    readText('assets/seven-panel.svg').replace(/@font-face\s*{[^}]*}\s*/g, ''),
  // THE SEVEN'S LOGO, traced once as paths (four subpaths, viewBox 0 0 1987
  // 688, fill="currentColor"). It is the Seven tab in the four-tab nav and it
  // LIGHTS when chosen, which is why it is paths rather than a webfont: a face
  // cannot be made to glow along its strokes, and fonts.gstatic.com is blocked
  // by this app's CSP anyway (index.html's font-src is 'self' data:).
  //
  // INLINED, LIKE THE PANEL AND THE INSTRUMENTS, and for the same reason. An
  // SVG loaded through <img> is its own document and inherits nothing, so
  // `currentColor` would resolve to nothing and neither the theme nor the lit
  // state would reach it. One file, both themes, both states.
  //
  // ONE DRAWING. Same rule as modal-panel.js cropping the single panel SVG
  // rather than redrawing it: two drawings of one object drift, and the one
  // used less is the one that is wrong when you look at it.
  getLogoSvg: () => readText('assets/seven-logo.svg'),
  // THE ONE FLAG THE RENDERER NEEDS AT STARTUP, read here because this is the
  // only seam that runs BEFORE app.js. The harness also hands SEVEN_-prefixed
  // flags across as window.__SEVEN_ENV, but it does that on did-finish-load —
  // after the renderer's scripts have run and, measured, after the boot loader
  // has already decided its timings. A flag that arrives late is not a flag.
  //
  // SEVEN_BOOT_STATUS_MS moves the threshold at which the loader starts
  // saying what it is waiting on. Development only: it exists because the
  // real threshold is 4000ms and the alternative way to reach that path is to
  // half-unplug a cable by hand. Absent, it answers null and app.js keeps its
  // own default — a forgotten flag cannot silently change the shipped timing.
  bootStatusAfterMs: () => {
    const raw = Number(process.env.SEVEN_BOOT_STATUS_MS);
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  },
  // IS A SEVEN ON THE BUS, ANSWERED BEFORE THE FIRST PAINT.
  //
  // Read by boot-flag.js, a blocking script in <head> that runs before <body>
  // is parsed — which is the only moment early enough to decide whether the
  // boot loader covers the window or never appears at all.
  //
  // SYNCHRONOUS ON PURPOSE. Every other call here is `invoke`, which is a
  // promise, and a promise resolves after the paint this exists to get in
  // front of. It asks for port NAMES only: nothing is opened, nothing is sent,
  // and the instrument is not touched.
  //
  // It answers "is it worth showing a loader", never "is the instrument
  // alive" — connect()'s liveness probe is what decides that, and it runs
  // later as it always did.
  instrumentAttached: () => {
    try {
      return ipcRenderer.sendSync('midi:port-present') === true;
    } catch {
      // A false answer costs the loader; a throw would stop the page's first
      // script and with it the whole app.
      return false;
    }
  },
  // Instrument illustrations, inlined. They must be INLINE for their CSS
  // variables to resolve: an SVG loaded through <img> is a separate document
  // and inherits nothing from the page, so it would render its fallback
  // colours in both themes.
  // Two kinds live side by side: SVG line art, inlined so its CSS variables
  // resolve against the page's theme, and full-colour PNG illustrations, which
  // bring their own palette and are served as data: URIs so the renderer needs
  // no file access. A PNG wins where both exist.
  getInstrumentArt: () => {
    const dir = path.join(root, 'assets', 'instruments');
    const out = {};
    for (const file of fs.readdirSync(dir)) {
      const rel = path.join('assets', 'instruments', file);
      if (file.endsWith('.svg')) {
        const name = file.replace(/\.svg$/, '');
        if (!out[name]) out[name] = { kind: 'svg', markup: readText(rel) };
      } else if (file.endsWith('.png')) {
        out[file.replace(/\.png$/, '')] = {
          kind: 'png',
          src: `data:image/png;base64,${fs.readFileSync(path.join(root, rel)).toString('base64')}`,
        };
      }
    }
    return out;
  },
  // Which keys each sound answers to (schema/key-ranges-1.37.json). Version
  // gated like every other schema file: a range heard on 1.37 says nothing
  // about any other firmware. Missing or malformed is not an error — it means
  // no keyboard is drawn, which is the correct answer when nothing has been
  // heard yet.
  getKeyRanges: () => {
    try {
      return JSON.parse(readText(path.join('schema', 'key-ranges-1.37.json')));
    } catch {
      return { keybed: null, ranges: {} };
    }
  },
  // Self-hosted fonts as data: URIs — path-independent and fully offline.
  getFontCss: () => {
    const face = (family, rel, { weight = '100 900', style = 'normal' } = {}) => {
      const b64 = fs.readFileSync(path.join(root, rel)).toString('base64');
      return (
        `@font-face { font-family: '${family}'; ` +
        `src: url(data:font/woff2;base64,${b64}) format('woff2'); ` +
        `font-weight: ${weight}; font-style: ${style}; font-display: swap; }`
      );
    };
    return [
      face('Archivo', 'assets/fonts/Archivo-Variable.woff2'),
      face('Archivo Narrow', 'assets/fonts/ArchivoNarrow-Italic-Variable.woff2', {
        weight: '400 700',
        style: 'italic',
      }),
      face('Inter', 'assets/fonts/Inter-Variable.woff2'),
    ].join('\n');
  },
  // View-menu commands from the main process (Show raw values, Expand/Collapse
  // all). View state only — nothing here touches patch data.
  onViewCommand: (cb) => ipcRenderer.on('view-command', (_e, msg) => cb(msg)),
  // On-disk Library folder (library-store.js in the main process). Display
  // entries in, file operations out — the renderer never touches the disk.
  library: {
    list: () => ipcRenderer.invoke('library:list'),
    // THROWS when the store refuses the name. The handler answers either with
    // a filename or with { ok: false, error }, and a union whose success half
    // is a bare string has no marker on it — so the failure half read as a
    // truthy result and sailed through every caller. It cost an undo that
    // reported success while doing nothing at all (2026-08-18).
    //
    // Throwing is the only shape a caller cannot ignore by accident. See
    // CLAUDE.md, "Two conventions for a refused write" — this is the target
    // shape for calls that either do the thing or don't.
    rename: async (file, patchIndex, newName) => throwIfRefused(
      await ipcRenderer.invoke('library:rename', { file, patchIndex, newName }),
      'NAME_TAKEN'
    ),
    duplicate: (file, patchIndex, name) =>
      ipcRenderer.invoke('library:duplicate', { file, patchIndex, name }),
    trash: (file) => ipcRenderer.invoke('library:trash', { file }),
    saveSound: (file, patchIndex, soundName, sampled) =>
      ipcRenderer.invoke('library:saveSound', { file, patchIndex, soundName, sampled }),
    saveParams: (file, patchIndex, params) =>
      ipcRenderer.invoke('library:saveParams', { file, patchIndex, params }),
    export: (file, suggestedName) => ipcRenderer.invoke('library:export', { file, suggestedName }),
    reveal: () => ipcRenderer.invoke('library:reveal'),
    contextMenu: () => ipcRenderer.invoke('library:contextMenu'),
    // The Patches list's hand-placed order: the whole visible sequence as
    // `file#patchIndex` keys, or cleared to go back to sorting by recency.
    // What a generated patch would copy its values from, and the write itself.
    createFromLive: (args) => throwIfRefused(ipcRenderer.invoke('library:createFromLive', args)),
    nextPatchName: (name) => ipcRenderer.invoke('library:nextPatchName', { name }),
    // Asked while someone types in the naming prompt, so the refusal arrives
    // before the button rather than after the write.
    nameAvailable: (name, exceptFile, exceptPatchIndex) =>
      ipcRenderer.invoke('library:nameAvailable', { name, exceptFile, exceptPatchIndex }),
    generateFromSound: (name, patchName) =>
      ipcRenderer.invoke('library:generateFromSound', { name, patchName }),
    setPatchOrder: (keys) => ipcRenderer.invoke('library:patchOrder', { keys }),
    clearPatchOrder: () => ipcRenderer.invoke('library:clearPatchOrder'),
  },
  // Real MIDI (src/seven-midi.js in the main process). The renderer speaks
  // only in decoded events and high-level calls — it never learns what SysEx
  // is. connect() rejects with a user-facing message on failure.
  midi: {
    connect: () => ipcRenderer.invoke('midi:connect'),
    disconnect: () => ipcRenderer.invoke('midi:disconnect'),
    status: () => ipcRenderer.invoke('midi:status'),
    present: () => ipcRenderer.invoke('midi:present'),
    // Save the instrument's own description to a file the owner can attach to
    // an issue. Offered only when the write gate is closed — see param-compat.
    reportInstrument: () => ipcRenderer.invoke('midi:reportInstrument'),
    // ONE ipcRenderer LISTENER, EVER — the renderer's callbacks live in a Set
    // beside it and onEvent returns the way to take one out again.
    //
    // It used to be a bare `ipcRenderer.on` per call with no unsubscribe, and
    // the destination chooser registers one every time it opens. Two things
    // followed, and the second was found by reproducing it on hardware: the
    // listeners accumulated for the life of the session, and a Program Change
    // NOBODY CAUSED silently replaced the player's chosen destination —
    // measured 2026-08-22, BANK 3 · PRESET 5 became BANK 2 · PRESET 1 when the
    // app recalled a slot and the instrument echoed it back.
    //
    // listenerCount is here so a test can assert the Set empties again. A leak
    // is invisible by construction — nothing misbehaves until much later — so
    // the only way it stops recurring is if something can count.
    onEvent: (cb) => { midiListeners.add(cb); return () => midiListeners.delete(cb); },
    listenerCount: () => midiListeners.size,
    // Two steps: the wording (which needs main-process knowledge of what the
    // panel has told us) and the run. The dialog itself is the app's own.
    backupPlan: () => ipcRenderer.invoke('backup:plan'),
    backup: () => ipcRenderer.invoke('backup:start'),
    // Audition: load a patch (or a bare sound) into the edit buffer so it can
    // be heard. Stores nothing — keeping it needs a three-second panel hold.
    audition: (file, patchIndex) => ipcRenderer.invoke('audition:send', { file, patchIndex }),
    // A bare sound into the edit buffer: 0x46 and nothing else, no destination
    // and no recall. See the note above the handler in main.js.
    auditionSound: (name) => ipcRenderer.invoke('audition:sound', { name }),
    // One live parameter write to the edit buffer; resolves to the value the
    // instrument actually took.
    setParam: (key, value) => ipcRenderer.invoke('edit:param', { key, value }),
    readParam: (key) => ipcRenderer.invoke('edit:read', { key }),
    // The WHOLE edit buffer, read off the instrument. What a save is built
    // from, so the file says what is sounding rather than what the app sent.
    // All-or-nothing: `ok:false` means nothing may be written.
    readBuffer: () => ipcRenderer.invoke('edit:buffer'),
    ccMap: () => ipcRenderer.invoke('edit:ccMap'),
    // Send CC is the player's setting; the editor BORROWS it so it can follow
    // a knob, and gives it back on leaving the tab. The marker on disk covers
    // a crash in between (seven-midi.js).
    borrowSendCc: () => ipcRenderer.invoke('edit:borrowSendCc'),
    returnSendCc: () => ipcRenderer.invoke('edit:returnSendCc'),
    // Recall a slot on the instrument (bank/preset are 0-based).
    recall: (bank, preset) => ipcRenderer.invoke('midi:recall', { bank, preset }),
    globals: () => ipcRenderer.invoke('midi:globals'),
    setGlobal: (index, value) => ipcRenderer.invoke('midi:setGlobal', { index, value }),
  },
  // Transfer: a setlist onto a bank. Nothing here can bypass the runner's
  // rules — these are messages, not decisions.
  transfer: {
    selectBank: (bank) => ipcRenderer.invoke('transfer:selectBank', { bank }),
    releaseBank: () => ipcRenderer.invoke('transfer:releaseBank'),
    preflight: (setlistIndex, bank) => ipcRenderer.invoke('transfer:preflight', { setlistIndex, bank }),
    start: (setlistIndex, bank, confirmed) =>
      ipcRenderer.invoke('transfer:start', { setlistIndex, bank, confirmed }),
    startSlot: (bank, preset, ref) => ipcRenderer.invoke('transfer:startSlot', { bank, preset, ref }),
    next: () => ipcRenderer.invoke('transfer:next'),
    // byInstrument: the Seven's own burst advanced the walk, not the button.
    confirm: (byInstrument) => ipcRenderer.invoke('transfer:confirm', { byInstrument }),
    cancel: () => ipcRenderer.invoke('transfer:cancel'),
    cancelBackup: () => ipcRenderer.invoke('backup:cancel'),
  },
  // Newest post on thissevengoestoeleven.com, so the app can point at Notes
  // rather than run a mailing list. Fetch and URL are fixed in the main
  // process; this side can only ask.
  // The donation prompt. The renderer can ask whether an ask is due, say that
  // one was shown, and report the answer — it cannot reach Ko-fi itself, and
  // there is no payment surface anywhere in this app (docs/DONATIONS.md).
  donations: {
    due: () => ipcRenderer.invoke('donations:due'),
    shown: () => ipcRenderer.invoke('donations:shown'),
    answer: (answer) => ipcRenderer.invoke('donations:answer', answer),
    open: () => ipcRenderer.invoke('donations:open'),
  },
  // What the one-time demo cleanup removed, if anything. Read once: the main
  // process clears it, so a reload cannot repeat the notice.
  demoCleanup: {
    notice: () => ipcRenderer.invoke('demo-cleanup:notice'),
  },
  notes: {
    latest: () => ipcRenderer.invoke('notes:latest'),
    open: (url) => ipcRenderer.invoke('notes:open', url),
    // Dismissing and following both count as having been told, so the strip
    // does not come back on the next launch.
    dismiss: (url) => ipcRenderer.invoke('notes:dismiss', url),
  },
  // Setlist mutations (setlists.json; every mutation persists immediately).
  setlists: {
    create: (name) => ipcRenderer.invoke('setlist:create', { name }),
    rename: (index, name) => ipcRenderer.invoke('setlist:rename', { index, name }),
    touch: (index) => ipcRenderer.invoke('setlist:touch', { index }),
    delete: (index) => ipcRenderer.invoke('setlist:delete', { index }),
    assign: (index, slot, file) => ipcRenderer.invoke('setlist:assign', { index, slot, file }),
    clear: (index, slot) => ipcRenderer.invoke('setlist:clear', { index, slot }),
    move: (index, from, to) => ipcRenderer.invoke('setlist:move', { index, from, to }),
    // The Setlists list's own hand-placed order — the displayed sequence as
    // positions in the file array, which stays put because it is identity.
    setOrder: (indexes) => ipcRenderer.invoke('setlist:order', { indexes }),
    clearOrder: () => ipcRenderer.invoke('setlist:clearOrder'),
    contextMenu: () => ipcRenderer.invoke('setlist:contextMenu'),
    // Plain text on the clipboard, for pasting into whatever the player reads
    // on stage. `slots` is eight display names (or nulls) — the view resolves
    // them, because it is what knows what each row says.
    // Throws when the clipboard refuses, rather than handing back a truthy
    // { ok: false } that reads as success — the same shape library.rename
    // goes through, and for the same reason.
    copyText: async (name, slots, bank) => throwIfRefused(
      await ipcRenderer.invoke('setlist:copyText', { name, slots, bank }),
      'CLIPBOARD_REFUSED'
    ),
    // Opens the default mail client with the message composed and no
    // recipient. Answers { ok: true, via: 'mail' | 'clipboard' } — BOTH are
    // successes, so this is not the throwing convention: the caller is picking
    // a sentence, not handling a failure.
    email: (name, slots, bank) => ipcRenderer.invoke('setlist:email', { name, slots, bank }),
    deletePrompt: (name) => ipcRenderer.invoke('setlist:deletePrompt', { name }),
  },
});
