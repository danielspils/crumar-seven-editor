'use strict';

// Electron main process. No MIDI, no device access — this shell only opens a
// window that renders the fixture library. The renderer never talks to a device;
// data reaches it through preload.js (see there for the swap point).

const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeImage, screen, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const fs = require('fs');
const path = require('path');
const { LibraryStore, writeAtomic } = require('./library-store');
const { Donations } = require('./donations');
const { Telemetry } = require('./telemetry');
const { buildCcMap } = require('./cc-map');
const demoCleanup = require('./demo-cleanup');
const libraryMigrate = require('./library-migrate');
const globalsCleanup = require('./globals-cleanup');
const { buildReport, reportFileName } = require('./instrument-report');
const { formatSetlist } = require('./setlist-text');
const { mailSetlist } = require('./mailto');
const { NotesSeen } = require('./notes-seen');
const { parseNotesFeed } = require('./notes-feed');
const { readBuffer, missingKeys } = require('./param-read');

// Where "Report this instrument" sends someone. The APP's repo — Issues
// enabled, checked 2026-08-15. It pointed at this-seven-goes-to-eleven, which
// is the WEBSITE repo (homepage copy, screenshots, favicons); instrument
// reports would have landed among favicon commits.
const ISSUE_URL = 'https://github.com/danielspils/crumar-seven-editor/issues/new';

// ---- Library IPC (the on-disk Library folder; see library-store.js) --------
// Lazy so app.getPath is ready and a broken Library folder can't stop launch.
let store = null;
function getStore() {
  if (!store) {
    const root = path.join(__dirname, '..');
    // SEVEN_LIBRARY_DIR: test-only override (e.g. pointing at an empty dir to
    // exercise the empty state). An EXISTING empty dir is not re-seeded.
    store = new LibraryStore(
      process.env.SEVEN_LIBRARY_DIR || path.join(app.getPath('userData'), 'Library'),
      JSON.parse(fs.readFileSync(path.join(root, 'schema', 'seven-1.37.json'), 'utf8')),
      JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'sample-library.json'), 'utf8')),
      // What the RUNNING app reports as its own version, into every patch file
      // it writes. Verified trustworthy when packaged against the shipped 1.4.0
      // artifact (Info.plist and the asar's package.json both 1.4.0), which is
      // the thing the whole injection rests on.
      { appVersion: app.getVersion() }
    );
  }
  return store;
}

function registerLibraryIpc() {
  ipcMain.handle('library:list', () => getStore().list());
  ipcMain.handle('library:rename', (_e, { file, patchIndex, newName }) => {
    try {
      return getStore().rename(file, patchIndex, String(newName).trim() || 'Untitled');
    } catch (err) {
      if (err.code === 'NAME_TAKEN') return { ok: false, error: err.message };
      throw err;
    }
  });
  ipcMain.handle('library:duplicate', (_e, { file, patchIndex, name }) => {
    try {
      return getStore().duplicate(file, patchIndex, name);
    } catch (err) {
      if (err.code === 'NAME_TAKEN') return { ok: false, error: err.message };
      throw err;
    }
  });
  ipcMain.handle('library:saveSound', (_e, { file, patchIndex, soundName, sampled }) =>
    getStore().savePatchSound(file, patchIndex || 0, soundName, sampled));
  ipcMain.handle('library:saveParams', (_e, { file, patchIndex, params }) =>
    getStore().savePatchParams(file, patchIndex || 0, params));
  ipcMain.handle('library:trash', (_e, { file }) =>
    shell.trashItem(getStore().absPath(file)));
  // SEVEN_NO_REVEAL: RECORD the path instead of opening it.
  //
  // Revealing spawns a real Finder window, which a test cannot un-spawn and a
  // suite would spray across the desktop. But a flag that merely SUPPRESSED the
  // call would produce a test that passes because nothing happened — and
  // "nothing happened" is indistinguishable from "the wrong folder was
  // revealed", which is the failure worth catching. It has to say WHERE it
  // would have gone, and the test has to check that.
  //
  // Both branches answer the same shape, so the test reads one field to know
  // which ran. Callers ignore the return today; nothing depends on it.
  ipcMain.handle('library:reveal', () => {
    getStore().ensureSeeded();
    const dir = getStore().dir;
    if (process.env.SEVEN_NO_REVEAL) return { revealed: false, path: dir };
    shell.showItemInFolder(dir);
    return { revealed: true, path: dir };
  });
  ipcMain.handle('library:export', async (e, { file, suggestedName }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Export patch',
      defaultPath: suggestedName || file,
      filters: [{ name: 'Seven library', extensions: ['sevenlib.json', 'json'] }],
    });
    if (canceled || !filePath) return false;
    fs.copyFileSync(getStore().absPath(file), filePath);
    return true;
  });
  // Native context menu for a library row; resolves with the chosen action
  // (or null when dismissed).
  const popupMenu = (e, template) =>
    new Promise((resolve) => {
      let done = false;
      const pick = (action) => () => { done = true; resolve(action); };
      const menu = Menu.buildFromTemplate(
        template.map((item) => (item.action ? { label: item.label, click: pick(item.action) } : item))
      );
      menu.popup({ window: BrowserWindow.fromWebContents(e.sender) });
      menu.on('menu-will-close', () => setTimeout(() => { if (!done) resolve(null); }, 120));
    });
  ipcMain.handle('library:contextMenu', (e) =>
    popupMenu(e, [
      { label: 'Rename', action: 'rename' },
      { label: 'Duplicate', action: 'duplicate' },
      { type: 'separator' },
      { label: 'Send to Seven…', action: 'send' },
      { type: 'separator' },
      { label: 'Export…', action: 'export' },
      { type: 'separator' },
      { label: 'Delete', action: 'trash' },
    ]));

  // ---- Setlists (all mutations persist immediately in setlists.json) -------
  ipcMain.handle('setlist:create', (_e, { name }) => getStore().createSetlist(name));
  // Opening one counts as using it — the list is ordered by last touched.
  ipcMain.handle('setlist:touch', (_e, { index }) => getStore().touchSetlist(index));
  // Hand-placed order, for both lists. `order` takes the whole displayed
  // sequence; `clearOrder` puts the list back to sorting itself.
  // Generating a patch from an instrument, in two steps so the UI can show
  // what it is about to copy from: what the donors are, then the write.
  ipcMain.handle('library:generateFromSound', (_e, { name, patchName }) => {
    try { return { ok: true, ...getStore().createPatchFromSound(name, { patchName }) }; }
    catch (err) { return { ok: false, error: String(err.message || err) }; }
  });
  // The name a new patch is offered before it is made: the sound's own,
  // numbered if that is taken.
  // Inline validation for the naming prompt: is this name free, and if not,
  // what should the field say. One answer from the store, so the dialog and
  // the write cannot disagree.
  ipcMain.handle('library:nameAvailable', (_e, { name, exceptFile, exceptPatchIndex }) => {
    try {
      // The STORE's own sentence, not a second copy of it here. Two copies of
      // one message drift, and this one now has to name the EXISTING patch —
      // which only the store knows.
      getStore().assertNameFree(name, { exceptFile, exceptPatchIndex });
      return { available: true };
    } catch (err) {
      if (err.code === 'NAME_TAKEN') return { available: false, message: err.message };
      // A library that cannot be read must not block the dialog; the write
      // itself is still guarded by the store.
      console.warn(`[library] name check failed: ${err.message}`);
      return { available: true };
    }
  });

  // Save as new: the live buffer as its own patch. THROWS on a taken name —
  // the target convention (CLAUDE.md), so a caller that forgets to check
  // cannot proceed on a refusal that looks like a filename.
  // `fromSlot` is { bank, preset } when these values were read off a preset on
  // the instrument, so the patch can say where it came from rather than
  // arriving in the library unexplained. Named through explicitly rather than
  // spreading the renderer's object: this handler is the boundary, and a
  // spread would carry whatever a future caller happened to put on it.
  ipcMain.handle('library:createFromLive', (_e, { name, soundName, sampled, params, fromSlot }) =>
    getStore().createPatchFromLive({ name, soundName, sampled, params, fromSlot }));
  ipcMain.handle('library:nextPatchName', (_e, { name }) => {
    try { return getStore().nextPatchName(name); }
    catch { return name; }
  });
  ipcMain.handle('library:patchOrder', (_e, { keys }) => getStore().writePatchOrder(keys));
  ipcMain.handle('library:clearPatchOrder', () => getStore().clearPatchOrder());
  // A setlist as plain text, on the clipboard. The player pastes it wherever
  // they already read things on a phone — no file, no save dialog, nothing
  // platform-specific. The renderer resolves the slots to the names its own
  // rows show and sends those; the formatting is src/setlist-text.js, which is
  // pure and tested, and the CLOCK IS READ HERE and passed in, so the
  // formatter has nothing to stub.
  // THE WRITE IS AWAITED, AND A FAILURE REFUSES (2026-12-06). Electron 44
  // rearchitected the clipboard module: writeText() returns a Promise now
  // rather than writing synchronously. This handler ignored it and returned
  // { ok: true } regardless, so a rejection was swallowed and the app said it
  // had copied the setlist when it had not. The text does land — measured on
  // the running 45.6.1 binary — so nothing was broken; what was wrong was the
  // REPORTING, which is the half a player can act on.
  //
  // This either copies or it does not, which is the throwing case in
  // CLAUDE.md's convention, so a refusal goes back as { ok: false } and the
  // preload seam turns it into an exception the caller cannot ignore.
  ipcMain.handle('setlist:copyText', async (_e, { name, slots, bank }) => {
    const text = formatSetlist({ name, slots, bank }, new Date());
    try {
      await clipboard.writeText(text);
    } catch (err) {
      return { ok: false, error: `The setlist could not be put on the clipboard: ${(err && err.message) || err}` };
    }
    return { ok: true, text };
  });
  // The same text, handed to whatever mail client the person already uses,
  // with no recipient — they choose who. SEVEN_NO_MAIL_CLIENT=1 forces the
  // no-client branch, which is otherwise unreachable on a machine that has
  // one: the failure it stands for is somebody else's empty Mail.app, and a
  // branch nobody can reach is a branch nobody has seen.
  ipcMain.handle('setlist:email', async (_e, { name, slots, bank }) => {
    // ONE formatter. The mail body is the clipboard text, character for
    // character, so BANK N arrives here for free and the two can never
    // disagree about what a setlist looks like.
    const text = formatSetlist({ name, slots, bank }, new Date());
    return mailSetlist({
      subject: name,
      body: text,
      openExternal: (url) => (process.env.SEVEN_NO_MAIL_CLIENT
        ? Promise.reject(new Error('no application knows how to open mailto: (SEVEN_NO_MAIL_CLIENT)'))
        : shell.openExternal(url)),
      writeClipboard: (t) => clipboard.writeText(t),
    });
  });
  ipcMain.handle('setlist:order', (_e, { indexes }) => getStore().writeSetlistOrder(indexes));
  ipcMain.handle('setlist:clearOrder', () => getStore().clearSetlistOrder());
  ipcMain.handle('setlist:rename', (_e, { index, name }) => getStore().renameSetlist(index, name));
  ipcMain.handle('setlist:delete', (_e, { index }) => getStore().deleteSetlist(index));
  ipcMain.handle('setlist:assign', (_e, { index, slot, file }) => getStore().assignSlot(index, slot, file));
  ipcMain.handle('setlist:clear', (_e, { index, slot }) => getStore().clearSlot(index, slot));
  ipcMain.handle('setlist:move', (_e, { index, from, to }) => getStore().moveSlot(index, from, to));
  ipcMain.handle('setlist:contextMenu', (e) =>
    popupMenu(e, [
      { label: 'Rename', action: 'rename' },
      { type: 'separator' },
      { label: 'Delete…', action: 'delete' },
    ]));
  // Deleting a setlist never deletes patches — the dialog says so.
  // A backup run writes "Bank 2 setlist (2026-08-09)" — a dated RECORD of what
  // the instrument held that day, not a set you built. Deleting one is a
  // different act from deleting a gig setlist and the dialog says so: the
  // record is the only thing that remembers that day's arrangement as a whole.
  const BACKUP_SETLIST = /^Bank ([1-4]) setlist \((\d{4})-(\d{2})-(\d{2})(, partial)?\)$/;

  // The WORDING is composed here — it needs the backup-record pattern above —
  // and the dialog is drawn in the renderer as one of the app's own modals.
  // It was dialog.showMessageBox, an OS panel with its own typeface, button
  // order and warning triangle, in an app that has its own language
  // (Daniel, 2026-08-13).
  ipcMain.handle('setlist:deletePrompt', async (_e, { name }) => {
    const m = BACKUP_SETLIST.exec(String(name));
    const when = m
      ? new Date(`${m[2]}-${m[3]}-${m[4]}T12:00:00Z`).toLocaleDateString([], {
          day: 'numeric', month: 'long', year: 'numeric',
        })
      : null;
    return {
      title: m
        ? `Delete the backup record of Bank ${m[1]} from ${when}?`
        : `Delete the setlist \u201C${name}\u201D?`,
      body: m
        ? `This is what a backup run saw in Bank ${m[1]} on that date. Deleting it ` +
          'removes the record of that day\u2019s arrangement — the eight patches ' +
          'themselves stay in your library, and each one still records the slot it ' +
          'came from.\n\nThis cannot be undone.'
        : 'Only the setlist is deleted — the patches it references stay in the library.',
      confirmLabel: m ? 'Delete backup record' : 'Delete setlist',
    };
  });
}

// ---- MIDI IPC (src/seven-midi.js; all SysEx stays in the main process) -----
// Lazy like the library store: the native backend loads on first use, so a
// missing/broken @julusian/midi can't stop the app from launching.
let midiLayer = null;
function getMidi() {
  if (!midiLayer) {
    const { SevenMidi } = require('./seven-midi');
    midiLayer = new SevenMidi({
      userDataDir: app.getPath('userData'),
      // What connect() compares the instrument's own parameter table against.
      // Without it there is no comparison and nothing is gated.
      schemaParams: getSchema().parameters,
      schemaFirmware: getSchema().firmware || null,
    });
  }
  return midiLayer;
}

function registerMidiIpc() {
  ipcMain.handle('midi:connect', () => getMidi().connect());
  ipcMain.handle('midi:disconnect', () => getMidi().disconnect());
  // IS A SEVEN ON THE BUS? Asked SYNCHRONOUSLY, before the window paints.
  //
  // The app used to paint its full DISCONNECTED state for over a second on
  // launch — "No instrument connected", a Connect button, empty lists — while
  // the Seven was plugged in and already being read. The first thing it said
  // was false.
  //
  // The boot loader covers the window and so hides that, but it was shown by
  // the renderer a beat later, which is the beat you could see. The answer has
  // to be available BEFORE first paint, and `portPresent()` can give it:
  // port NAMES only, opening nothing and sending nothing, so it is safe to ask
  // at any moment and costs no round trip to the instrument.
  //
  // sendSync, deliberately. `invoke` is a promise, and a promise resolves after
  // the paint this exists to get in front of. This is the one place in the app
  // that needs an answer before a frame, and it is a two-field boolean rather
  // than anything that could block.
  ipcMain.on('midi:port-present', (e) => {
    try {
      e.returnValue = getMidi().portPresent();
    } catch {
      // NEVER THROWS INTO THE RENDERER'S FIRST SCRIPT. A failure here would
      // stop the page before anything rendered at all; a false answer only
      // costs the loader.
      e.returnValue = false;
    }
  });
  ipcMain.handle('midi:status', () => getMidi().status());
  // "Is one plugged in?" — port names only, nothing opened or sent, so the
  // renderer can ask on a timer while disconnected.
  // The report a stranger's Seven sends home. Builds the file, saves where the
  // owner chooses, reveals it, then opens the issue page — deliberately NOT
  // prefilled: a 110-parameter table does not fit in a URL, and a truncated
  // table is worse than an attached one.
  ipcMain.handle('midi:reportInstrument', async (e) => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false, error: 'The Seven is not connected.' };
    const created = new Date().toISOString();
    const report = buildReport({
      appVersion: app.getVersion(),
      schemaName: 'seven-1.37.json',
      appParamCount: getSchema().parameters.length,
      appFirmware: getSchema().firmware || null,
      firmware: midi.firmware,
      soundTable: midi.soundTable,
      paramTable: midi.paramTable,
      storage: midi.storage,
      verdict: midi.paramVerdict,
      created,
    });
    const win = BrowserWindow.fromWebContents(e.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save instrument report',
      defaultPath: path.join(app.getPath('desktop'), reportFileName(midi.firmware, created)),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePath) return { ok: false, cancelled: true };
    fs.writeFileSync(filePath, `${JSON.stringify(report, null, 2)}\n`);
    shell.showItemInFolder(filePath);
    await shell.openExternal(ISSUE_URL);
    return { ok: true, path: filePath };
  });
  // External links, allowlisted. The renderer hands a URL, not a command, and
  // only these two hosts are openable — a link is a way out of the app, and an
  // app that opens any URL the page asks for is a link-following machine.
  ipcMain.handle('shell:open', (_e, { url }) => {
    const ok = /^https:\/\/(www\.)?(crumar\.it|github\.com)\//.test(String(url || ''));
    if (!ok) return false;
    shell.openExternal(String(url));
    return true;
  });
  // SEVEN_UI_SIGNAL — development only. A UI test drives the app, but some of
  // this app's tests need a HUMAN in the loop: a three-second hold on the
  // panel, a listening judgement, a preset that only a person can press. The
  // script polls this file and the operator writes it when the human step is
  // done. Nothing reads it unless the env var is set.
  ipcMain.handle('dev:signal', () => {
    const p = process.env.SEVEN_UI_SIGNAL;
    if (!p) return null;
    try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; }
  });
  // A PROMPT NOBODY CAN SEE IS NOT A PROMPT (Daniel, 18 Nov 2026).
  //
  // ui.note() pushes onto an array that is emitted ONCE, as a single
  // [ui-test] line, when the scenario ends. So "WAITING FOR YOU: TURN THE
  // TREBLE KNOB" could not reach anybody until after the wait it was asking
  // about had already timed out. Both hands-on scenarios were therefore inert
  // in practice: the person is at the panel, waiting to be told what to do,
  // and the instruction arrives in the transcript thirty seconds too late.
  //
  // This goes straight to the main process's stdout, unbuffered, so the runner
  // can echo it the moment it is written. It carries no state and reads
  // nothing — a prompt is all it is.
  ipcMain.handle('dev:prompt', (_e, { text }) => {
    if (!process.env.SEVEN_UI_SIGNAL) return false;
    console.log(`[ui-prompt]${String(text || '').replace(/\s+/g, ' ').trim()}`);
    return true;
  });
  ipcMain.handle('midi:present', () => {
    try {
      return getMidi().portPresent();
    } catch {
      return false;
    }
  });
}

// ---- Backup run (src/backup-runner.js) -------------------------------------
let backupRunner = null;
function getBackupRunner() {
  if (!backupRunner) {
    const { BackupRunner } = require('./backup-runner');
    const root = path.join(__dirname, '..');
    backupRunner = new BackupRunner({
      midi: getMidi(),
      store: getStore(),
      schema: JSON.parse(fs.readFileSync(path.join(root, 'schema', 'seven-1.37.json'), 'utf8')),
    });
    backupRunner.on('event', (ev) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('midi-event', ev);
      }
    });
  }
  return backupRunner;
}

let schemaCache = null;
function getSchema() {
  if (!schemaCache) {
    const root = path.join(__dirname, '..');
    schemaCache = JSON.parse(
      fs.readFileSync(path.join(root, 'schema', 'seven-1.37.json'), 'utf8')
    );
  }
  return schemaCache;
}

let patchSender = null;
function getPatchSender() {
  if (!patchSender) {
    const { PatchSender } = require('./patch-sender');
    patchSender = new PatchSender({ midi: getMidi(), schema: getSchema() });
  }
  return patchSender;
}

// Audition: put a library patch in the edit buffer so it can be HEARD. It
// stores nothing — the panel hold is the only way to keep it, and the UI says
// so. The patch is read from disk here rather than accepted from the renderer:
// the file on disk is the single source of truth for what gets sent.
function registerAuditionIpc() {
  // AUDITIONING A SOUND CLAIMS NO DESTINATION.
  //
  // This is 0x46 and nothing else. It exists because the carousel used to go
  // through TransferRunner.startSlot, which recalls the target slot before it
  // loads anything — and a recall replaces the whole edit buffer, so the
  // player's effects went with it. Measured on the wire 2026-09-08: 0x46 alone
  // leaves fx1 identical, a recall alone replaces it. The recall was the
  // cause, and _chainFor was a second reset on top of it.
  //
  // That recall is CORRECT for a transfer — a three-second hold stores to
  // whatever button you press in whatever bank the panel is on, so the walk
  // recalls first to make sure the hold lands where it should. It is the right
  // answer to a question this feature stopped asking on 2026-08-12, when
  // picking an instrument was redefined from "change what a preset holds" to
  // "AUDITION it; it never rewrites a file". The purpose changed and the
  // plumbing did not.
  //
  // Pre-positioning during an audition is the app guessing at an intent the
  // player has not expressed: somebody browsing sounds has not chosen a slot.
  // If they want to keep what they are hearing, Send to Seven has a
  // destination, a recall and a hold screen, and all three already work.
  //
  // DELIBERATELY NOT INHERITED, on this path only: hold detection and the
  // Send PC borrow. Both exist to notice a STORE, and nothing here stores.
  // This is not a feature routing around the rules — the rules it leaves were
  // written for a different feature.
  //
  // Still enforced, because patch-sender does it and not the runner: the sound
  // is resolved by NAME against the connected unit's own table, and a unit
  // that lacks it is refused rather than guessed at.
  ipcMain.handle('audition:sound', async (_e, { name }) => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false, error: 'The Seven is not connected.' };
    try {
      const result = await getPatchSender().send({ sound: { name }, params: {} });
      return { ok: true, name, ...result };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });

  ipcMain.handle('audition:send', async (_e, { file, patchIndex }) => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false, error: 'The Seven is not connected.' };
    try {
      const parsed = getStore().readFile(file);
      if (!parsed.library) throw new Error('That patch file is not readable.');
      const patch = parsed.library.patches[patchIndex || 0];
      if (!patch) throw new Error('No such patch in that file.');
      const result = await getPatchSender().send(patch);
      return { ok: true, name: patch.name, ...result };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });

}

// Live editing: one parameter, one write, to the EDIT BUFFER. The renderer
// sends a schema KEY, never an id — ids are firmware-specific and the key is
// the stable identity (docs/FORMAT.md). The device echoes the value it took,
// which is what we return: the UI shows what the instrument did, not what we
// asked for. Still stores nothing; the panel hold remains the only way to keep
// an edit on the instrument, and "Save to library" keeps it on the computer.
function registerEditIpc() {
  ipcMain.handle('edit:param', async (_e, { key, value }) => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false, error: 'The Seven is not connected.' };
    const spec = getSchema().parameters.find((p) => p.key === key);
    if (!spec) return { ok: false, error: `Unknown parameter “${key}”.` };
    const wanted = Math.max(0, Math.min(spec.max, Number(value)));
    try {
      const r = await midi.setParamValue(spec.id, wanted);
      return { ok: true, key, value: r.value, requested: wanted };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });

  // Read one parameter back. Used when the panel announces a change by CC:
  // the CC says WHICH parameter moved, this says what it now is.
  ipcMain.handle('edit:read', async (_e, { key }) => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false };
    const spec = getSchema().parameters.find((p) => p.key === key);
    if (!spec) return { ok: false };
    try {
      const r = await midi.readParamValue(spec.id);
      return { ok: true, key, value: r.value };
    } catch {
      return { ok: false };
    }
  });

  // THE WHOLE EDIT BUFFER, which is what a save is built from.
  //
  // WYHIWYG: the file records what the instrument is holding, not what the app
  // believes it sent. Some of what is sounding may have come from the panel —
  // and even where the app follows a control, its copy is a belief and this is
  // a reading. Measured at roughly 1.3s, which is why this is on a deliberate
  // save and never on the navigate-away path.
  //
  // The id list comes from the INSTRUMENT's own parameter table, not the
  // schema (the same rule backup-runner.js:117 follows). A unit reporting
  // fewer parameters than the schema carries has no value for those keys, so
  // they come back under `missing` to be named — never back-filled from the
  // app's copy, which would mix a reading with a belief inside one file and
  // leave nothing able to tell which was which.
  ipcMain.handle('edit:buffer', async () => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false, error: 'The Seven is not connected.' };
    const schemaParams = getSchema().parameters;
    const table = midi.paramTable;
    const ids = table
      ? table.params.map((p) => p.id)
      : [...schemaParams].sort((a, b) => a.id - b.id).map((p) => p.id);
    const startedAt = Date.now();
    try {
      const { params } = await readBuffer(midi, ids);
      return {
        ok: true,
        params,
        missing: missingKeys(schemaParams.map((p) => p.key), params),
        count: Object.keys(params).length,
        // Reported so the cost stays a measurement rather than an estimate
        // somebody wrote down once (CLAUDE.md: "A number with a date beats a
        // claim"). The save screen does not show it; the UI probe reads it.
        elapsedMs: Date.now() - startedAt,
      };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });

  // BORROWING Send CC, so the app can follow a knob the player turns.
  //
  // Off, the panel announces nothing and the Save button would sit there
  // outlined while the sound changed under it — the app telling a lie about
  // its own state. Nothing is LOST either way, because a save reads the whole
  // buffer regardless; this is about the button being honest.
  //
  // A failed borrow is reported and never fatal. The editor still works, the
  // save still reads everything, and the one consequence is a button that is
  // slower to notice a panel move. Blocking a save on it would trade the thing
  // that matters for the thing that does not.
  ipcMain.handle('edit:borrowSendCc', async () => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false, error: 'The Seven is not connected.' };
    try {
      return { ok: true, borrowed: await midi.setSendCc(1) };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });

  ipcMain.handle('edit:returnSendCc', async () => {
    const midi = getMidi();
    try {
      await midi.restoreSendCc();
      return { ok: true };
    } catch (err) {
      // The marker outlives this: the next connect puts it back.
      return { ok: false, error: String(err.message || err) };
    }
  });

  // The CC number -> parameter key map. Built from `flag`, not from `cc`:
  // see src/cc-map.js for why reading `cc` alone put Bank Select and the Mod
  // Wheel into the map as expression-pedal parameters.
  ipcMain.handle('edit:ccMap', () => buildCcMap(getSchema().parameters));

  // The instrument's own global options. Read is the whole array; the write
  // is refused by the MIDI layer for any index whose meaning has not been
  // pinned against the device (see PINNED_GLOBALS there).
  ipcMain.handle('midi:globals', async () => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false };
    const { PINNED_GLOBALS, GLB_FIELDS } = require('./seven-midi');
    const g = midi.globals || await midi.readGlobals();
    // glb and tun only — the reply also carries wfp, which the parse layer has
    // already replaced and which must never travel further than this process.
    //
    // The field table travels WITH the values so the renderer never keeps its
    // own copy of what a global means. One table, beside the guard that
    // enforces it: a label the UI can show is exactly a value the wire will
    // accept, and neither can drift from the other.
    return {
      ok: true, tun: g.tun, glb: g.glb.slice(), writable: [...PINNED_GLOBALS],
      fields: GLB_FIELDS.map((f) => ({
        name: f.name, max: f.max, labels: { ...f.labels }, complete: f.complete,
      })),
    };
  });

  ipcMain.handle('midi:setGlobal', async (_e, { index, value }) => {
    try {
      return { ok: true, ...(await getMidi().setGlobalOption(index, value)) };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });

  // Recall a preset ON THE INSTRUMENT. The bank region mirrors hardware, so
  // clicking a slot there should move the hardware — the library region never
  // does this, because a file is not a slot.
  ipcMain.handle('midi:recall', async (_e, { bank, preset }) => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false };
    try {
      midi.sendProgramChange(bank * 8 + preset); // 0-based global slot
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
}

let transferRunner = null;
function getTransferRunner() {
  if (!transferRunner) {
    const slotCheckLog = require('./slot-check-log.js');
    const { TransferRunner } = require('./transfer-runner');
    transferRunner = new TransferRunner({
      midi: getMidi(),
      store: getStore(),
      sender: getPatchSender(),
      // WHY A SLOT WAS SKIPPED, OR WASN'T — one line each, in userData, capped
      // and always on. A restore that reports success and writes nothing left
      // no trace at all on 2026-08-23 and cost a day to investigate from the
      // outside (src/slot-check-log.js).
      log: (record) => {
        const file = path.join(app.getPath('userData'), 'slot-checks.log');
        slotCheckLog.append(fs, file, slotCheckLog.line(record));
      },
    });
    transferRunner.on('event', (ev) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('midi-event', ev);
    });
  }
  return transferRunner;
}

// Transfer: a setlist onto a bank, one preset at a time. Every rule that keeps
// this safe lives in the runner (Bank 1 blocked, pre-flight before any write,
// no timers), so these handlers stay thin — they must not be able to route
// around it.
function registerTransferIpc() {
  // Bank picked, nothing decided yet: put the instrument on that bank so the
  // "replace this?" question is about something the player can hear.
  ipcMain.handle('transfer:selectBank', (_e, { bank }) => getTransferRunner().selectBank(bank));
  ipcMain.handle('transfer:releaseBank', () => getTransferRunner().releaseBank());

  ipcMain.handle('transfer:preflight', (_e, { setlistIndex, bank }) =>
    getTransferRunner().preflight(setlistIndex, bank));

  // The confirmation this needs is the app's own modal now — an OS alert says
  // "the computer needs something from you", when what this moment says is
  // "here is what is about to happen to your instrument". `confirmed` is not a
  // formality: without it this refuses, so a caller that skips the question has
  // to say so in its own source rather than merely omit it.
  ipcMain.handle('transfer:start', async (_e, { setlistIndex, bank, confirmed }) => {
    const runner = getTransferRunner();
    const plan = runner.preflight(setlistIndex, bank);
    if (!plan.ok) return plan;
    if (confirmed !== true) return { ok: false, cancelled: true };
    return runner.start(setlistIndex, bank);
  });

  // One preset, from the bank region. No confirm dialog here: the user picked
  // a sound for a specific slot they were already looking at, and the walk
  // itself is the confirmation — nothing is stored until they hold the button.
  ipcMain.handle('transfer:startSlot', (_e, { bank, preset, ref }) =>
    getTransferRunner().startSlot(bank, preset, ref));

  ipcMain.handle('transfer:next', () => getTransferRunner().nextSlot());
  ipcMain.handle('transfer:confirm', (_e, args) =>
    getTransferRunner().confirmSlot(!!(args && args.byInstrument)));
  ipcMain.handle('transfer:cancel', () => getTransferRunner().cancel());
}

function registerBackupIpc() {
  // Confirm EVERY run — no "don't show again". The confirmation states where
  // the instrument will be left before anything is sent.
  //
  // The WORDING is composed here and the dialog is drawn in the renderer, as
  // one of the app's own modals. It used to be dialog.showMessageBox, which is
  // an OS panel: a different typeface, a different button order, and a yellow
  // warning triangle in an app that has its own visual language. Only the
  // TEXT needs main-process knowledge — whether the panel has told us which
  // preset it is on — so only the text comes from here.
  ipcMain.handle('backup:plan', async () => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { ok: false };
    // Daniel's copy, 2026-08-13. One thing the previous wording carried is
    // deliberately not here: where the Seven is left afterwards, and the tip
    // about pressing a preset button first so the run can come back to it.
    // Flagged to him; his call.
    return {
      ok: true,
      title: 'Backing up 32 presets',
      bodyHtml:
        '<p class="bk-sum">4 banks x 8 buttons = 32 presets</p>' +
        '<p class="bk-arrow" aria-hidden="true">\u2193</p>' +
        '<p class="bk-sum">computer</p>' +
        '<p class="bk-time">It takes about 60 seconds.</p>' +
        '<p class="bk-time">Any unsaved edits will be lost.</p>',
      confirmLabel: 'Back Up',
    };
  });

  // Starting is separate from confirming, and stays gated on the connection.
  ipcMain.handle('backup:start', async () => {
    const midi = getMidi();
    if (midi.state !== 'connected') return { started: false };
    const runner = getBackupRunner();
    runner.run().catch((err) => {
      for (const w of BrowserWindow.getAllWindows()) {
        w.webContents.send('midi-event', { type: 'backup-done', ok: false, error: err.message });
      }
    });
    return { started: true };
  });
  ipcMain.handle('backup:cancel', () => { getBackupRunner().cancel(); });
}

// ---- Notes pointer (thissevengoestoeleven.com) ----------------------------
// The only network call the app makes, and the renderer can trigger it but
// never aim it: the URL is fixed here. It returns the newest Notes entry;
// the renderer compares it against what the user has already seen and shows
// a one-line strip. Any failure returns {ok:false} and nothing is shown.
const NOTES_FEED_URL = 'https://thissevengoestoeleven.com/feed.xml';
const NOTES_SITE = 'https://thissevengoestoeleven.com/';

// The ONE address, and the only thing this app ever does about money: open
// Ko-fi in the browser. No in-app payment handling of any kind, no embedded
// view, no card fields (docs/DONATIONS.md).
const KOFI_URL = 'https://ko-fi.com/danielspils';
let donations = null;

let notesSeen = null;
function getNotesSeen() {
  if (!notesSeen) {
    notesSeen = new NotesSeen(app.getPath('userData'));
    // SEVEN_RESET_NOTES: development only, and permanent, for the same reason
    // SEVEN_RESET_DONATIONS is — this state is one-directional, so without it
    // the strip can be seen exactly once per published post and no change to
    // it could ever be verified.
    if (process.env.SEVEN_RESET_NOTES) {
      notesSeen.reset();
      console.log('[notes] seen-state reset (SEVEN_RESET_NOTES)');
    }
  }
  return notesSeen;
}

function getDonations() {
  if (!donations) {
    donations = new Donations(app.getPath('userData'));
    // SEVEN_RESET_DONATIONS: development only, and permanent. Without it the
    // second showing is seven days away and "I already donated" is a dead end,
    // so any change to this copy or these triggers would be unverifiable.
    if (process.env.SEVEN_RESET_DONATIONS) {
      donations.reset();
      console.log('[donations] state reset (SEVEN_RESET_DONATIONS)');
    }
  }
  return donations;
}

// ── The daily check-in ──────────────────────────────────────────────────
//
// How many installs are actually running, and on which version — the one
// question a website cannot answer. It is answered by counting, not by
// identifying: each install checks in at most once a calendar day, so a day's
// ping count IS the active-install count. No identifier is sent and none is
// derived (relay/worker.js on the site repo says the same from the other end).
//
// MAIN STATES THE WHOLE PAYLOAD. Version and platform both come from here, so
// nothing in the renderer can influence what is sent. src/telemetry.js decides
// WHETHER; this sends.
const PING_URL = 'https://ping.thissevengoestoeleven.com/ping';
const PING_TIMEOUT_MS = 5000;
let telemetry = null;
function getTelemetry() {
  // `packaged` is the real thing, not a literal: a dev run must not check in
  // to the production relay (see the note in telemetry.js).
  if (!telemetry) telemetry = new Telemetry(app.getPath('userData'), { packaged: app.isPackaged });
  return telemetry;
}

// Fire-and-forget, and it must stay that way: a person's piano editor does not
// care that an analytics endpoint was down. Every failure — offline, blocked,
// endpoint missing, DNS refused — is the same silent nothing, and the day is
// NOT consumed, so tomorrow it tries again.
async function sendDailyPing() {
  const t = getTelemetry();
  const version = app.getVersion();
  const decision = t.decide(version);
  if (!decision.ping) {
    console.log(`[ping] not today: ${decision.reason}`);
    return;
  }
  const platform = process.platform === 'win32' ? 'win'
    : process.platform === 'darwin' ? 'mac' : null;
  if (!platform) return;   // unsupported platform → never ping
  // `first` IS ADDED ONLY WHEN TRUE, and as a literal boolean. The relay
  // accepts a literal `true` and nothing else, and an ABSENT key is its
  // documented "not a new install" — so `first: false` would be a third thing
  // to agree about for no gain, and `first: 'true'` would be silently ignored.
  // Built conditionally rather than passed through, so neither can happen.
  const body = { platform, version };
  if (decision.first) body.first = true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PING_TIMEOUT_MS);
  try {
    await fetch(PING_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    // Recorded only because it left. A failure that consumed the day would
    // mean an app that is offline every morning never checks in at all — and
    // a first ping that failed must stay first, or an install whose first
    // launch was offline is never counted.
    t.recordPing(decision.day, { first: decision.first });
  } catch {
    /* offline, blocked, endpoint down — all fine, all silent */
  } finally {
    clearTimeout(timer);
  }
}

function registerDonationIpc() {
  // Which showing this trigger earns, or 0. The renderer asks only after an
  // operation has COMPLETED and its summary has been dismissed — a cancelled
  // or failed run never gets here.
  ipcMain.handle('donations:due', () => getDonations().dueShowing());
  ipcMain.handle('donations:shown', () => { getDonations().recordShown(); });
  ipcMain.handle('donations:answer', (_e, answer) => {
    getDonations().recordAnswer(String(answer || ''));
    if (answer === 'donate') shell.openExternal(KOFI_URL);
  });
  // The Help menu's way in. It opens the same page and touches no state:
  // asking for it is not the app asking, so it can never count as a showing.
  ipcMain.handle('donations:open', () => { shell.openExternal(KOFI_URL); });
}

function registerNotesIpc() {
  // Read once and cleared: the notice is a single sentence after an update,
  // not a state the app keeps returning to.
  ipcMain.handle('demo-cleanup:notice', () => {
    const notice = demoCleanupNotice;
    demoCleanupNotice = null;
    return notice;
  });

  // EVERY WAY THIS CAN DECLINE NOW SAYS WHICH ONE IT WAS.
  //
  // The old version returned a bare { ok: false } from seven different paths,
  // and the strip's absence is also its normal state — so a feed that had
  // 404'd, a shape that had changed, and "no new post" were one observable.
  // The renderer half was missing entirely for ten days and nothing could have
  // revealed it (Daniel, 2026-08-20). The log line is for the maintainer, in
  // the terminal; users are never told the blog was unreachable.
  const noStrip = (reason) => {
    console.warn(`[notes] no strip: ${reason}`);
    return { ok: false, reason };
  };

  ipcMain.handle('notes:latest', async () => {
    const debug = !!process.env.SEVEN_NOTES_DEBUG;
    let res;
    try {
      res = await fetch(NOTES_FEED_URL, { signal: AbortSignal.timeout(6000) });
    } catch (err) {
      // Offline, DNS, TLS, or the 6s timeout — all arrive here.
      return noStrip(`feed unreachable (${(err && err.name) || 'error'}: ${(err && err.message) || err})`);
    }
    if (!res.ok) return noStrip(`feed returned HTTP ${res.status}`);

    let xml;
    try {
      xml = await res.text();
    } catch (err) {
      return noStrip(`feed body unreadable (${(err && err.message) || err})`);
    }

    // The parse lives in src/notes-feed.js so `npm test` can reach every one
    // of its refusals — the UI scenario runs against the LIVE feed and cannot
    // produce a title-less entry.
    const parsed = parseNotesFeed(xml, NOTES_SITE);
    if (!parsed.ok) return noStrip(parsed.reason);
    const { title, url, published } = parsed;

    // SEVEN_NOTES_DEBUG shows the strip whatever has been dismissed, so the
    // feature can be seen more than once per published post.
    const seen = debug ? false : getNotesSeen().hasSeen(url);
    if (debug) console.log(`[notes] ${JSON.stringify(title)} → ${url} (seen check bypassed)`);
    else if (seen) console.log(`[notes] newest post already dismissed: ${url}`);

    return { ok: true, title, url, published, seen };
  });

  // Dismissed, or followed — both count as having been told.
  ipcMain.handle('notes:dismiss', (_e, url) => {
    const wrote = getNotesSeen().markSeen(url);
    if (!wrote) console.warn(`[notes] could not record dismissal of ${url}`);
    return { ok: wrote };
  });
  // Opening is gated on the same prefix — a renderer bug can't launch
  // arbitrary URLs.
  ipcMain.handle('notes:open', (_e, url) => {
    if (typeof url === 'string' && url.startsWith(NOTES_SITE)) shell.openExternal(url);
  });
}

// Decoded events (status, current-sound, program-change, sound-name) fan out
// to every open window. No frame bytes cross this boundary.
function forwardMidiEvents() {
  getMidi().on('event', (ev) => {
    // The store answers "does this instrument have that sound?" for every row
    // in the library, and it has no MIDI handle of its own — so the table is
    // pushed in here, and cleared the moment the instrument goes away. A stale
    // table would describe an instrument that is no longer attached.
    if (ev.type === 'status') {
      try {
        const live = ev.state === 'connected';
        getStore().setDeviceSounds(live ? getMidi().soundTable : null);
        getStore().setDeviceFirmware(live ? getMidi().firmware : null);
      } catch { /* a broken Library folder must not break the connection */ }
    }
    for (const win of BrowserWindow.getAllWindows()) {
      // A window can be torn down between the device sending and us
      // forwarding — the instrument keeps talking while the app closes. The
      // send then throws from inside a MIDI callback, where there is no
      // caller to catch it.
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
      win.webContents.send('midi-event', ev);
    }
  });
}

// HELP ▸ ABOUT, ON EVERY PLATFORM — because `role: 'about'` is not one.
//
// That role exists only inside the macOS app menu, and the app menu is itself
// behind a darwin check below. So on Windows there was no About anywhere, and
// therefore NO VERSION NUMBER ANYWHERE IN THE APP: nothing in the UI says
// which build you are running. Chris May hit exactly this on JP Patches
// testing on Windows 11 — he could not find the version before upgrading —
// and Daniel hit it independently. 7/11 had the identical hole.
//
// IT PASSES AN EXPLICIT `title:` AND THAT IS NOT DECORATION. Without one,
// Windows paints the dialog's title bar from the app's name, which in a dev
// run is package.json's `name` — the lowercase slug "crumar-seven-editor".
// The fix is the title here, NEVER renaming the app: the name derives the
// userData path, and migrateLegacyLibrary() below already carries a one-time
// move from the old "Crumar Seven Editor" folder. Renaming it again orphans
// every user's library.
//
// WHAT IT REPORTS is what somebody about to file a bug needs and nothing
// else: the name, the version, and the Electron and Chrome it is running on.
// This release changes Electron, which is precisely when that pair earns its
// place. No logo, no credits, no links — Help already carries Report an Issue
// and Support this app.
//
// app.getVersion() rather than reading package.json, matching the four other
// places that ask the same question (CLAUDE.md: a recorded fact must not
// stand in for current state).
//
// ---- What JP Patches learned, brought over -------------------------------
//
// That dialog has been in front of a real Windows 11 user; this one has not,
// so where the two apps agree, this follows it. Where they do not, they do
// not: the two say different things about themselves and nothing was copied
// wholesale.
//
// NOT app.showAboutPanel(). It looks like the obvious answer and it is a
// trap: its `website` option is LINUX-ONLY, so a site link set that way is
// silently absent on Windows — and Windows is the platform this dialog exists
// for. A message box renders the same everywhere and can carry the link as a
// button that is really there.
//
// `type: 'none'` rather than 'info', so the drawing below is the only image
// in the box instead of sitting next to a system badge.
//
// THE ICON COMES FROM assets/, AND THAT IS NOT A PREFERENCE. Every other
// raster of the mark lives in build/, which is `buildResources` and is NOT in
// electron-builder.yml's `files` — a path into it resolves in a dev run and
// is simply missing from the built app, which is the worst kind of wrong.
// assets/ is packaged. assets/about-icon.png is generated by
// tools/build-icons.py from the same drawing as the containers, so it cannot
// drift from them.
//
// The Crumar line is the one JP carries for Roland. This app talks to
// somebody else's instrument over a protocol nobody published, and puts their
// trademark in its own wordmark; saying plainly that it is not theirs costs
// two words and answers the question before it is asked.
const APP_TITLE = 'This Seven Goes to Eleven';
const SITE_URL = 'https://thissevengoestoeleven.com';
const ABOUT_ICON = path.join(__dirname, '..', 'assets', 'about-icon.png');

function showAbout(win) {
  const options = {
    type: 'none',
    title: `About ${APP_TITLE}`,
    icon: nativeImage.createFromPath(ABOUT_ICON),
    message: APP_TITLE,
    // ONE PER LINE, measured rather than guessed: with Electron and Chrome on
    // the same line the box wraps mid-version-number — "Chrome" on one line
    // and "156.0.8078.129" on the next — which is the one part of this a
    // person has to read back accurately into a bug report.
    detail: `Version ${app.getVersion()}\n`
      + `Electron ${process.versions.electron}\n`
      + `Chrome ${process.versions.chrome}\n\n`
      + 'An editor and backup tool for the Crumar Seven.\n'
      + 'Not affiliated with Crumar or GSi.\n\n'
      + `© ${new Date().getFullYear()} Daniel Spils`,
    buttons: ['OK', 'Visit thissevengoestoeleven.com'],
    // Both 0, so Enter and Escape are the same harmless answer. A second
    // button that opens a browser must never be what a stray keypress hits.
    defaultId: 0,
    cancelId: 0,
  };
  // Parented so it arrives as a sheet on the window, except when the menu is
  // live with no window — which on macOS it can be.
  const shown = (win && !win.isDestroyed())
    ? dialog.showMessageBox(win, options)
    : dialog.showMessageBox(options);
  shown.then(({ response }) => {
    if (response === 1) shell.openExternal(SITE_URL);
  }).catch(() => { /* the dialog was dismissed by something else; nothing to do */ });
}

// View menu: display-only toggles routed to the renderer. Expand/collapse and
// raw-value visibility are view state — never written to patch data.
function buildMenu(win) {
  const send = (payload) => win.webContents.send('view-command', payload);
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        {
          label: 'Show raw values',
          type: 'checkbox',
          checked: false,
          click: (item) => send({ type: 'showRaw', value: item.checked }),
        },
        { type: 'separator' },
        {
          label: 'Appearance',
          submenu: [
            { label: 'Dark', click: () => send({ type: 'theme', value: 'dark' }) },
            { label: 'Light', click: () => send({ type: 'theme', value: 'light' }) },
          ],
        },
        { type: 'separator' },
        // Captures the live window — whatever state it is in — at native
        // resolution. Used for release and website screenshots; the OS
        // screenshot tools need screen-recording permission, this doesn't.
        {
          label: 'Capture Window…',
          accelerator: 'Shift+CmdOrCtrl+S',
          click: async () => {
            const image = await win.webContents.capturePage();
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const file = path.join(app.getPath('desktop'), `crumar-seven-${stamp}.png`);
            fs.writeFileSync(file, image.toPNG());
            console.log(`captured ${file}`);
          },
        },
        { type: 'separator' },
        { label: 'Expand all sections', click: () => send({ type: 'expandAll' }) },
        { label: 'Collapse all sections', click: () => send({ type: 'collapseAll' }) },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        // FIRST, not last. Windows convention puts About at the bottom of
        // Help, but the bug this fixes is somebody hunting for a version
        // number and not finding one — so it goes where a hunt starts. On
        // macOS it is the second door: the app menu's own About stays exactly
        // as it was, and a Mac user who looks in Help now finds it there too.
        { label: `About ${APP_TITLE}`, click: () => showAbout(win) },
        { type: 'separator' },
        // The only update path that reports anything. Everything automatic is
        // silent, including its failures.
        { label: 'Check for Updates…', click: () => checkForUpdates({ manual: true }) },
        { type: 'separator' },
        // Always available, so anyone who changes their mind can find it.
        // Never counts as a showing (docs/DONATIONS.md).
        { label: 'Support this app', click: () => shell.openExternal(KOFI_URL) },
        { type: 'separator' },
        {
          label: 'Report an Issue',
          click: () => shell.openExternal(
            'https://github.com/danielspils/crumar-seven-editor/issues/new'
          ),
        },
        { type: 'separator' },
        // THE OPT-OUT LIVES HERE because this app has no Settings screen to
        // put it in, and a switch nobody can find is not a choice. Checked by
        // default, one click to turn off, and what it sends is one line away
        // in the item under it.
        {
          label: 'Send anonymous daily ping',
          type: 'checkbox',
          checked: getTelemetry().enabled(),
          click: (item) => {
            getTelemetry().setEnabled(item.checked);
            console.log(`[ping] ${item.checked ? 'on' : 'off'} by menu`);
          },
        },
        {
          label: 'What the ping sends…',
          click: () => shell.openExternal('https://thissevengoestoeleven.com/privacy/'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  // Fit the primary display: never open larger than the work area, and never
  // let the minimum width exceed the screen itself.
  const work = screen.getPrimaryDisplay().workAreaSize;
  // SEVEN_WINDOW_WIDTH — development only, and it exists because otherwise a
  // whole class of bug is untestable here.
  //
  // The carousel's narrow-width rule is a media query on the VIEWPORT, and
  // `window.resizeTo` is ignored in Electron's renderer (CLAUDE.md). A
  // scenario can squeeze #main, but that changes no media query — so the one
  // thing that needed proving, that a narrow window tucks the peeks away from
  // the Save patch button, could only be reasoned about.
  //
  // It lowers minWidth with the width, because minWidth would otherwise clamp
  // the window straight back up and the test would silently measure the
  // default. Clamped to 480 so a typo cannot open an unusable window.
  const asked = Number(process.env.SEVEN_WINDOW_WIDTH) || 0;
  const forced = asked > 0 ? Math.max(480, asked) : 0;
  const win = new BrowserWindow({
    useContentSize: true,
    width: forced || Math.min(1440, work.width),
    height: Math.min(900, work.height),
    minWidth: forced || Math.min(1280, work.width),
    backgroundColor: '#141416',
    title: 'Crumar Seven Editor',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // preload uses fs to read the fixture/schema/svg
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  buildMenu(win);

  // UI scenario runner (test/ui). Loads the harness, runs one scenario against
  // the real app, prints a single machine-readable line and exits. Kept beside
  // the screenshot hook because it is the same idea grown up: drive the actual
  // interface rather than reason about what it probably does.
  if (process.env.SEVEN_UI_TEST) {
    win.webContents.once('did-finish-load', async () => {
      const report = (payload) => {
        console.log(`[ui-test]${JSON.stringify(payload)}`);
        app.exit(0);
      };
      try {
        const root = path.join(__dirname, '..');
        // executeJavaScript resolves with the script's LAST expression, and it
        // has to survive structured cloning. The harness ends by building an
        // object full of functions, so end on a primitive instead.
        // A scenario runs in the RENDERER and cannot read process.env, so the
        // few flags one needs are handed across here. Only SEVEN_-prefixed
        // names, and only as data — a scenario opting in to something has to
        // do it through a flag the operator set, not by reaching for it.
        const testEnv = Object.fromEntries(
          Object.entries(process.env).filter(([k]) => k.startsWith('SEVEN_'))
        );
        await win.webContents.executeJavaScript(
          `window.__SEVEN_ENV = ${JSON.stringify(testEnv)};\n`
          + `${fs.readFileSync(path.join(root, 'test', 'ui', 'harness.js'), 'utf8')}\n;true;`
        );
        // THE BOOT LOADER COVERS THE APP WHILE THE INSTRUMENT IS READ, and
        // did-finish-load fires long before that read resolves. A scenario
        // starting there meets a full-window overlay: measured 16 Nov 2026,
        // picker-caret.js failed with "a click at its centre lands on
        // <boot-loader>, not the control" — the scenario was right and the
        // app was fine.
        //
        // So the suite waits for the app to be ready for a gesture, which is
        // what every scenario has always assumed. This is the runner's job
        // and not each scenario's: a starting state every one of them needs
        // is infrastructure, and sixty copies of a poll is sixty chances to
        // forget one.
        //
        // SEVEN_UI_WATCH_BOOT opts out, for the one scenario whose SUBJECT is
        // the loader — it has to see it up, and waiting would hide the thing
        // it measures. It changes the starting state rather than disarming an
        // assertion, which is the distinction @env exists for.
        if (!process.env.SEVEN_UI_WATCH_BOOT) {
          await win.webContents.executeJavaScript(
            'new Promise((done) => {'
            + ' const t0 = Date.now();'
            + ' (function poll() {'
            + '   const n = document.getElementById("boot-loader");'
            + '   if (!n || n.hidden || Date.now() - t0 > 20000) return done(true);'
            + '   setTimeout(poll, 50);'
            + ' })();'
            + '})'
          );
        }
        const outcome = await win.webContents.executeJavaScript(
          `Promise.resolve(${fs.readFileSync(process.env.SEVEN_UI_TEST, 'utf8')})` +
            // `hand` RIDES ALONG, because the runner has to tell two kinds of
            // skip apart and cannot do it from the reason text (18 Nov 2026).
            // A device pass that skipped a scenario needing a HAND at the
            // panel is a failed pass the same way a missing instrument is —
            // but "nobody answered the prompt" does not match "no instrument
            // attached", so it was being reported as an ordinary precondition
            // and the pass ended without saying so. A flag the scenario sets
            // is not a regex on prose: it cannot be defeated by rewording.
            '.then((r) => (r && r.skipped'
            + ' ? { skipped: String(r.skipped), hand: !!r.hand }'
            + ' : null))'
        );
        if (outcome && outcome.skipped) return report(outcome);
        report(await win.webContents.executeJavaScript('window.ui.result()'));
      } catch (err) {
        report({ failures: [`scenario threw: ${err && err.message}`], notes: [] });
      }
    });
    return;
  }

  // Dev tooling: SEVEN_SHOT=<path> captures the window once it has settled and
  // exits. Used for release/website screenshots — the app renders itself at
  // native resolution, which the OS screenshot tools can't do without
  // screen-recording permission.
  // A TEST MUST NEVER WRITE TO THE REAL LIBRARY.
  //
  // test/ui/run.js copies the library to a scratch dir and passes
  // SEVEN_LIBRARY_DIR, so scenarios are isolated. `SEVEN_UI_TEST=… npm start`
  // does NOT — and on 2026-09-08 a probe run that way renamed a sound in
  // Daniel's real nada-clav.sevenlib.json. It was caught and put back, but
  // only because the probe happened to print what it had done.
  //
  // The hole was that isolation lived in the RUNNER while the hazard lived in
  // the flag. So the flag now refuses: a script that can drive the app can
  // save patches, and there is no version of that which is safe against real
  // data. If a probe is only meaningful against the real library, the probe is
  // wrong — take a copy and point at it.
  // SEVEN_REEL IS THE SAME HAZARD AND TAKES THE SAME REFUSAL. It drives the
  // app from a script for several seconds, which means it can save patches —
  // the exact shape of the 2026-09-08 probe that renamed a sound in the real
  // library. A capture hook is not a safe hook just because its OUTPUT is a
  // picture.
  if (process.env.SEVEN_REEL && !process.env.SEVEN_LIBRARY_DIR) {
    console.error(
      'REFUSED: SEVEN_REEL with no SEVEN_LIBRARY_DIR would run against the '
      + 'REAL library, and a driving script can write to it.\n'
      + 'Point SEVEN_LIBRARY_DIR at a scratch directory — out/reel/reel.sh '
      + 'copies one per shot.'
    );
    app.exit(2);
    return;
  }

  if (process.env.SEVEN_UI_TEST && !process.env.SEVEN_LIBRARY_DIR) {
    console.error(
      'REFUSED: SEVEN_UI_TEST with no SEVEN_LIBRARY_DIR would run against the '
      + 'REAL library, and a driving script can write to it.\n'
      + 'Use `npm run test:ui <name>`, which copies the library first, or set '
      + 'SEVEN_LIBRARY_DIR to a scratch directory.'
    );
    app.exit(2);
    return;
  }

  if (process.env.SEVEN_SHOT) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        // SEVEN_SHOT_JS runs in the page first — lets a capture show a state
        // that normally takes clicks to reach.
        if (process.env.SEVEN_SHOT_JS) {
          try {
            const result = await win.webContents.executeJavaScript(process.env.SEVEN_SHOT_JS);
            if (result !== undefined) console.log('[shot-js]', JSON.stringify(result));
            await new Promise((r) => setTimeout(r, 400));
          } catch (err) {
            console.error('SEVEN_SHOT_JS failed:', err.message);
          }
        }
        const image = await win.webContents.capturePage();
        fs.writeFileSync(process.env.SEVEN_SHOT, image.toPNG());
        console.log(`captured ${process.env.SEVEN_SHOT}`);
        app.quit();
      }, Number(process.env.SEVEN_SHOT_DELAY || 1500));
    });
  }

  // ---- SEVEN_REEL: MANY FRAMES FROM ONE SESSION --------------------------
  //
  // SEVEN_SHOT above captures once and quits, which is right for a release
  // screenshot and useless for MOTION. This is its sibling: a driving script
  // runs in the page while an interval writes numbered frames, and the run
  // ends when that script's promise settles.
  //
  //   SEVEN_REEL=<dir>         0001.png, 0002.png, … written here
  //   SEVEN_REEL_JS=<path>     the driving script, same shape as a scenario
  //   SEVEN_REEL_FPS=15        capture rate
  //   SEVEN_REEL_SLOWMO=4      how much to slow the app's own motion
  //
  // SLOW THE APP, SPEED THE VIDEO. The card stack's transition is 0.3s; at
  // 15fps that is four frames and reads as teleporting. So every animation's
  // playbackRate is divided by SLOWMO and ffmpeg plays the result back at
  // FPS * SLOWMO — smooth motion, and NOTHING SHIPPED CHANGES. It scales
  // rather than replaces: a blanket `*` override would flatten every
  // deliberately different duration in the stylesheet into one.
  //
  // THE WEB ANIMATIONS API DOES THE SCALING, not a CSS rewrite. CSS
  // transitions are real Animation objects in document.getAnimations(), and
  // playbackRate on a running one slows the remainder. Hooking
  // transitionstart/animationstart catches each at its first frame, and a
  // slow sweep catches anything that started between ticks.
  //
  // CAPTURES DO NOT QUEUE. capturePage() is slower than 15fps asks for, so a
  // tick arriving while one is in flight is SKIPPED AND COUNTED rather than
  // stacked — an unbounded queue would drift further behind the whole run and
  // the timings would be a fiction. The counts are printed at the end,
  // because a shot that skipped a third of its ticks did not capture what its
  // timings claim.
  if (process.env.SEVEN_REEL) {
    win.webContents.once('did-finish-load', async () => {
      const dir = process.env.SEVEN_REEL;
      const fps = Math.max(1, Number(process.env.SEVEN_REEL_FPS) || 15);
      const slowmo = Math.max(1, Number(process.env.SEVEN_REEL_SLOWMO) || 4);
      let n = 0; let captured = 0; let skipped = 0; let busy = false; let timer = null;
      try {
        fs.mkdirSync(dir, { recursive: true });
        const root = path.join(__dirname, '..');
        const reelEnv = Object.fromEntries(
          Object.entries(process.env).filter(([k]) => k.startsWith('SEVEN_'))
        );
        await win.webContents.executeJavaScript(
          `window.__SEVEN_ENV = ${JSON.stringify(reelEnv)};\n`
          + `${fs.readFileSync(path.join(root, 'test', 'ui', 'harness.js'), 'utf8')}\n;true;`
        );
        const reduced = await win.webContents.executeJavaScript(
          "matchMedia('(prefers-reduced-motion: reduce)').matches"
        );
        if (reduced) console.error('[reel] WARNING: prefers-reduced-motion is ON — there is no motion to shoot');
        // SCALING THE COMPUTED CSS DURATIONS, not the Web Animations
        // playbackRate. The playbackRate route was tried first and MEASURED
        // not to work: setting 0.25 by hand on all five of the stack's
        // running transitions, and reading it back as 0.25, left the movement
        // taking 347ms against an untouched 348ms. Chromium accepts the rate
        // on a CSSTransition and does not retime it.
        //
        // So each element's own transition-duration, animation-duration and
        // the matching delays are read and MULTIPLIED, element by element.
        // That keeps every deliberately different duration in the stylesheet
        // in proportion — a blanket `*` override would flatten the 140ms
        // chevron, the 180ms tray and the 300ms stack into one number.
        //
        // RE-APPLIED ON EVERY RENDER. The detail pane replaces its contents
        // wholesale, so elements scaled a moment ago are gone and their
        // replacements arrive at shipped speed. A MutationObserver re-sweeps,
        // debounced to a frame so a burst of renders costs one pass.
        await win.webContents.executeJavaScript(`(() => {
          const k = ${slowmo};
          window.__REEL_SLOWMO = k;
          const mul = (list) => list.split(',').map((v) => {
            const t = v.trim();
            const ms = t.endsWith('ms') ? parseFloat(t) : parseFloat(t) * 1000;
            return (Number.isFinite(ms) ? ms * k : 0) + 'ms';
          }).join(', ');
          const anyNonZero = (s) => /[1-9]/.test(s || '');
          const scale = (el) => {
            if (!el || el.nodeType !== 1 || el.dataset.reelScaled === String(k)) return;
            const cs = getComputedStyle(el);
            if (anyNonZero(cs.transitionDuration)) el.style.transitionDuration = mul(cs.transitionDuration);
            if (anyNonZero(cs.transitionDelay)) el.style.transitionDelay = mul(cs.transitionDelay);
            if (anyNonZero(cs.animationDuration)) el.style.animationDuration = mul(cs.animationDuration);
            if (anyNonZero(cs.animationDelay)) el.style.animationDelay = mul(cs.animationDelay);
            el.dataset.reelScaled = String(k);
          };
          const sweep = () => { document.querySelectorAll('*').forEach(scale); };
          let queued = false;
          const soon = () => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => { queued = false; sweep(); });
          };
          sweep();
          new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true });
          window.__reelSweep = sweep;

          // AND THE APP'S OWN TIMERS, or the two halves come apart.
          //
          // Scaling CSS alone was measured failing: the stack's transition
          // became 1200ms while app.js's TURN_MS stayed at 300, so the turn
          // ENDED and re-rendered a quarter of the way through the movement,
          // cancelling the transitions. The animations reported themselves as
          // 1200ms and finished in 348ms, which is the signature of being
          // cancelled rather than completing.
          //
          // "Slow the app down" has to mean the whole app. setTimeout and
          // setInterval are multiplied by the same k, so JS sequencing and CSS
          // motion stay in step — view-anim's own timer guarantees, the
          // stack's TURN_MS, the tray's 180ms, all of it moves together.
          //
          // IT SLOWS THE DRIVING SCRIPT TOO, which is wanted rather than
          // tolerated: ui.sleep stretches by k, so the same gesture is
          // captured in k times as many frames, and ffmpeg plays them back at
          // FPS * k for normal-speed motion at k times the temporal
          // resolution. That is the whole trick.
          if (k !== 1) {
            const ST = window.setTimeout.bind(window);
            const SI = window.setInterval.bind(window);
            window.setTimeout = (fn, d, ...rest) => ST(fn, (Number(d) || 0) * k, ...rest);
            window.setInterval = (fn, d, ...rest) => SI(fn, (Number(d) || 0) * k, ...rest);
          }
          return k;
        })()`);
        // The boot loader covers the window while the instrument is read, the
        // same reason the UI runner waits above.
        await win.webContents.executeJavaScript(
          'new Promise((done) => { const t0 = Date.now(); (function poll() {'
          + ' const b = document.getElementById("boot-loader");'
          + ' if (!b || b.hidden || Date.now() - t0 > 20000) return done(true);'
          + ' setTimeout(poll, 50); })(); })'
        );
        // ARMING: SHOTS SHOULD START ON THE ACTION, not on the app loading.
        //
        // Every shot needs setup — open the library, select a patch, wait for
        // the pane — and captured from the first frame that is seconds of
        // nothing at the head of a two-second clip. A script that wants a
        // tight start logs `[reel-arm]` when its setup is done and capture
        // begins there. Scripts that do not say anything are captured from
        // the beginning, which is the old behaviour and the safe default.
        //
        // VIA console-message rather than polling the page: asking the
        // renderer for a flag on every tick is an IPC round trip per frame,
        // and the ticks are already the thing competing with capturePage.
        let armed = true;
        if (process.env.SEVEN_REEL_ARM) {
          armed = false;
          win.webContents.on('console-message', (_e, _lvl, message) => {
            if (!armed && String(message).includes('[reel-arm]')) armed = true;
          });
        }
        timer = setInterval(() => {
          if (!armed) return;
          if (busy) { skipped += 1; return; }
          busy = true;
          win.webContents.capturePage().then((img) => {
            n += 1;
            fs.writeFileSync(path.join(dir, `${String(n).padStart(4, '0')}.png`), img.toPNG());
            captured += 1;
          }).catch(() => { /* a frame lost is a frame, not a run */ })
            .finally(() => { busy = false; });
        }, Math.round(1000 / fps));
        // THE SCRIPT'S ANSWER IS PRINTED. The harness buffers ui.note for the
        // UI runner to render, and nothing renders it here — so a measuring
        // shot that returned its findings had them silently discarded. A reel
        // script that wants to SAY something returns it.
        const answer = await win.webContents.executeJavaScript(
          `Promise.resolve(${fs.readFileSync(process.env.SEVEN_REEL_JS, 'utf8')})`
        );
        if (answer !== undefined) console.log(`[reel-says] ${JSON.stringify(answer)}`);
        clearInterval(timer); timer = null;
        // FLUSH. A capture in flight when the script resolved is a frame that
        // exists; exiting on top of it would truncate the PNG.
        for (let i = 0; i < 100 && busy; i += 1) {
          await new Promise((r) => setTimeout(r, 20));
        }
        console.log(`[reel] captured ${captured} skipped ${skipped} fps ${fps} slowmo ${slowmo} reduced ${reduced}`);
        app.exit(0);
      } catch (err) {
        if (timer) clearInterval(timer);
        console.error(`[reel] driving script failed: ${(err && err.message) || err}`);
        app.exit(1);
      }
    });
  }
}

// ── Auto-update (electron-updater + GitHub Releases) ────────────────────────
// Silent on launch: check, download in the background, and say one thing when
// there is something to say. Declining is not deferral — autoInstallOnAppQuit
// means the update lands the next time the app closes, without asking again.
//
// Background failures stay silent. Someone on a festival stage with no wifi
// does not need a dialog about GitHub; the only path that ever reports an
// error is the menu item, where a person just asked.
//
// The release layout this depends on: ONE release per version carrying BOTH
// platforms' assets. JP Patches published Mac and Windows as separate
// releases, so the Windows updater looked for latest.yml on a release that
// only had Mac assets and 404'd silently for months. The workflow in
// .github/workflows/release.yml enforces the single release; this end just
// assumes it.
let manualUpdateCheck = false;

function setupAutoUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-not-available', () => {
    if (!manualUpdateCheck) return;
    manualUpdateCheck = false;
    dialog.showMessageBox({
      type: 'info',
      message: 'You’re up to date',
      detail: `This Seven Goes to Eleven ${app.getVersion()} is the latest version.`,
      buttons: ['OK'],
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    manualUpdateCheck = false;
    dialog.showMessageBox({
      type: 'info',
      message: 'Update ready to install',
      detail: `Version ${(info && info.version) || ''} has been downloaded. `
        + 'Restart now to finish updating, or it will be installed the next '
        + 'time you quit.',
      buttons: ['Restart Now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => {
      if (response === 0) autoUpdater.quitAndInstall();
    });
  });

  autoUpdater.on('error', (err) => {
    if (!manualUpdateCheck) return;
    manualUpdateCheck = false;
    dialog.showMessageBox({
      type: 'error',
      message: 'Update check failed',
      detail: String((err && err.message) || err),
      buttons: ['OK'],
    });
  });
}

function checkForUpdates({ manual = false } = {}) {
  if (!app.isPackaged) {
    if (manual) {
      dialog.showMessageBox({
        type: 'info',
        message: 'Updates unavailable in development',
        detail: 'Auto-update only works in the installed app.',
        buttons: ['OK'],
      });
    }
    return;
  }
  manualUpdateCheck = manual;
  autoUpdater.checkForUpdates().catch(() => { /* reported by the error handler */ });
}

// The library folder Electron picks is derived from productName, and 1.0
// renames the app from "Crumar Seven Editor" to what it has been called
// everywhere else — which moves that folder. Bring an existing library
// across, ONCE, and only by copying: if any of this is wrong, the original is
// still sitting where it was. Guarded, because failing to find an old library
// must never stop the app opening.
// THE DECISION IS IN src/library-migrate.js, where `npm test` can reach it.
// This is a data migration that runs once on a real library, so the four
// rules it has to keep — never touch an existing destination, copy rather
// than move, no-op on a missing source, never stop the app opening — are
// pinned in test/library-migrate.test.js against a real temporary directory.
// Main only supplies the paths.
function migrateLegacyLibrary() {
  const r = libraryMigrate.migrateLegacyLibrary({
    userDataDir: app.getPath('userData'),
    libraryOverride: process.env.SEVEN_LIBRARY_DIR || null,
    log: (line) => console.log(line),
  });
  if (!r.ran && r.error) console.warn(`[library] ${r.reason}`);
  return r;
}

// What the cleanup did, for the renderer to say once. Held in memory: if the
// app closes before it is read, the marker on disk still stops the cleanup
// running again, and a notice nobody saw is not worth a second file.
let demoCleanupNotice = null;

// Removes the demo patches 1.0 shipped by mistake. Runs once per install,
// before any window exists, so the library is already correct when it renders.
// Failure here must never stop the app opening — a cleanup that cannot run is
// a library left exactly as it was.
async function runDemoCleanup() {
  try {
    const result = await demoCleanup.run({
      store: getStore(),
      fixture: JSON.parse(fs.readFileSync(
        path.join(__dirname, '..', 'fixtures', 'sample-library.json'), 'utf8')),
      userDataDir: app.getPath('userData'),
      trash: (abs) => shell.trashItem(abs),
    });
    if (result.ran && result.removed > 0) demoCleanupNotice = result;
    if (result.ran) {
      console.log(`[demo-cleanup] removed ${result.removed}, kept ${result.keptEdited} edited, ` +
        `${result.keptInSetlist} in setlists`);
    }
  } catch (err) {
    console.warn(`[demo-cleanup] skipped: ${err.message}`);
  }
}

// Redacts the 1.0 leak out of globals snapshots already on disk. Quiet on
// purpose — a console line, no dialog: it only affects someone whose Wi-Fi
// password contains a semicolon, and announcing it would alarm everyone else
// for something that did not happen to them (Daniel, 2026-08-17).
function runGlobalsCleanup() {
  try {
    globalsCleanup.run({
      dir: getStore().dir,
      userDataDir: app.getPath('userData'),
      write: writeAtomic,
    });
  } catch (err) {
    console.warn(`[globals-cleanup] skipped: ${err.message}`);
  }
}

app.whenReady().then(async () => {
  migrateLegacyLibrary();
  await runDemoCleanup();
  runGlobalsCleanup();
  setupAutoUpdater();
  checkForUpdates();
  registerLibraryIpc();
  registerMidiIpc();
  registerBackupIpc();
  registerAuditionIpc();
  registerEditIpc();
  registerTransferIpc();
  registerNotesIpc();
  registerDonationIpc();
  // AFTER the window is on its way, and never in front of it. Ten seconds
  // because nothing depends on the answer: the launch has no reason to wait
  // for a counter, and a slow endpoint should not be able to sit inside the
  // first thing a person sees.
  // .catch IS NOT DECORATION. Three statements in sendDailyPing sit outside
  // its own try — getTelemetry, app.getVersion, decide — so the promise this
  // returns can reject, nothing awaits it, and there is no unhandledRejection
  // handler in this process. Under Node's default that is fatal, which would
  // make a usage counter capable of stopping the app opening: exactly what the
  // comment above sendDailyPing says must never happen.
  //
  // It LOGS. A silent swallow is the shape this project keeps getting caught
  // by — the failure happens and nothing says so — and the whole point of
  // `decide` returning a reason was to make a missing ping explicable.
  setTimeout(() => {
    sendDailyPing().catch((err) => console.log(`[ping] failed: ${err && err.message}`));
  }, 10_000);
  forwardMidiEvents();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// If this session changed the Send PC global, put it back before dying —
// disconnect() restores the pending marker (and leaves it on disk for the
// next startup if the device is already gone).
app.on('before-quit', () => {
  if (midiLayer && midiLayer.state === 'connected') {
    midiLayer.disconnect().catch(() => {});
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
