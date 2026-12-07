'use strict';

// App glue: owns UI state (selected bank/patch + view state), injects the panel
// SVG, and asks SevenRenderer for HTML. The ONLY data sources are the sevenAPI
// getters and IPC namespaces — no view code touches a device. The bank region
// derives from the on-disk library's backup patches; nothing renders fixtures.

(function () {
  // Appearance: dark (default) or the antiqued-light theme. Applied before
  // anything renders so there is no flash, and persisted like the other UI
  // state — never patch data.
  const THEME_KEY = 'seven.theme';
  const THEME_FADE_MS = 1050; // a beat longer than the CSS, so nothing is cut off
  let themeFade = null;
  // `fade` only when a person asked for it. On boot the theme must land
  // instantly — fading in from the wrong palette IS the flash we avoid by
  // applying it before anything renders.
  const applyTheme = (name, fade) => {
    const root = document.documentElement;
    const theme = name === 'light' ? 'light' : 'dark';
    if (fade && root.dataset.theme !== theme) {
      // The transition lives on a class rather than on the elements, so it
      // exists only for the moment of the switch and never slows an ordinary
      // hover or re-render.
      root.classList.add('theme-fading');
      clearTimeout(themeFade);
      themeFade = setTimeout(() => root.classList.remove('theme-fading'), THEME_FADE_MS);
    }
    root.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
    // Keep the divider's switch in step whichever route set the theme.
    for (const b of document.querySelectorAll('[data-theme-set]')) {
      b.setAttribute('aria-pressed', String(b.dataset.themeSet === theme));
    }
  };
  applyTheme(localStorage.getItem(THEME_KEY) || 'dark');
  document.addEventListener('DOMContentLoaded', () =>
    applyTheme(localStorage.getItem(THEME_KEY) || 'dark'));
  document.addEventListener('click', (e) => {
    const pick = e.target.closest('[data-theme-set]');
    if (pick) applyTheme(pick.dataset.themeSet, true);
  });

  // Self-hosted fonts (Archivo for the panel strip, Inter for the UI) — must be
  // registered before any rendering so nothing flashes in a fallback face.
  const fontStyle = document.createElement('style');
  fontStyle.textContent = window.sevenAPI.getFontCss();
  document.head.appendChild(fontStyle);

  // ---- Data -----------------------------------------------------------------
  const schema = window.sevenAPI.getSchema();

  // Sounds the carousel pages through. The CONNECTED unit's own table wherever
  // there is one — a player should page through the instruments their Seven
  // actually has — falling back to the schema's list when nothing is plugged
  // in. Modeled first, then sampled: the same order as the picker's groups, so
  // paging and browsing agree.
  let soundList = [];
  const setSoundList = (table) => {
    const src = (table && table.sounds && table.sounds.length) ? table.sounds : (schema.sounds || []);
    soundList = [...src].sort((a, b) => (a.sampled === b.sampled ? 0 : a.sampled ? 1 : -1));
    // One list, three consumers. The renderer's not-installed warning and the
    // picker's Instruments tab used to read schema.sounds directly, which is
    // this build's list rather than this instrument's — so a Seven with
    // different expansions was described by the wrong table in two places
    // while the carousel had it right (Daniel, 2026-08-14).
    R.setKnownSounds(soundList);
  };
  // Factory values per sound, from Bank 1 (schema/factory-defaults-1.37.json).
  // Absent file -> nothing is marked as factory, rather than a guess.
  const R = SevenRenderer.createRenderer(
    schema,
    SevenDefaults.createDefaults(window.sevenAPI.getFactoryDefaults())
  );
  // AFTER R exists: the seed call feeds it too, and `const R` is in its
  // temporal dead zone until here — even `typeof R` throws there.
  setSoundList(null);

  // Banks 1–4 mirror the INSTRUMENT, derived from the latest backup patch per
  // slot (origin bank/preset) — never demo data. The Seven can't be asked
  // what's in its banks (no read-slot opcode), so this view is honest about
  // being "as of the last backup": banksAsOf feeds the region header, and a
  // slot with no backup renders as unknown rather than pretending.
  const emptyBanks = () =>
    Array.from({ length: 4 }, (_, i) => ({ name: String(i + 1), patches: Array(8).fill(null) }));
  let banks = emptyBanks();
  let banksAsOf = null; // newest capture date across the mapped slots

  // WHAT THE APP HAS ACTUALLY VERIFIED, slot by slot: "bank:preset" ->
  // { soundName, at }. Filled from the 0x45 the app's OWN recall produces —
  // never from a broadcast it did not ask for, because a 0x45 also fires when
  // the player picks a sound from the carousel, and that changes the EDIT
  // BUFFER rather than the slot. Recording one as slot truth would have the
  // app claiming a preset changed when nothing was stored.
  const verifiedSlots = new Map();
  let verifiedAt = null;      // when the most recent slot was read
  // The window in which a current-sound broadcast is understood to answer the
  // recall we just sent. Short, and consumed on use.
  let awaitingSlotRead = null;
  const SLOT_READ_MS = 1500;

  // ONE THING INHERITED FROM THE REFRESH-ALL SWEEP, which was removed on
  // 2026-08-21 for taking too long to be worth it:
  //
  // THE SWEEP WAS OBSERVED STOPPING AT SLOT 12 with the instrument attached,
  // and the cause was never diagnosed — deliberately, the feature was going.
  // A row click reads a slot through the SAME recall path, one at a time. So
  // whatever stalled there can stall here, where it will look like the app
  // hanging when somebody clicks a patch.
  //
  // If that is ever reported, this is the first place to look.
    const expectSlotRead = (bank, preset) => {
    awaitingSlotRead = { bank, preset, until: Date.now() + SLOT_READ_MS };
  };
  const recordSlotSound = (soundName) => {
    const w = awaitingSlotRead;
    awaitingSlotRead = null;
    if (!w || Date.now() > w.until || !soundName) return false;
    verifiedAt = new Date();
    verifiedSlots.set(`${w.bank}:${w.preset}`, { soundName, at: verifiedAt });
    return true;
  };
  // Disconnecting does NOT forget what was read: the timestamp says when it was
  // true, and the connection dot says the cable is out. Forgetting would throw
  // away the only thing the app actually knows about those slots.
  const slotVerdict = (bank, preset) => {
    const seen = verifiedSlots.get(`${bank}:${preset}`);
    const slot = banks[bank] && banks[bank].patches[preset];
    return SevenOtsFreshness.slotState({
      backupSound: slot ? slot.soundName : null,
      verifiedSound: seen ? seen.soundName : null,
    });
  };
  const verifiedSound = (bank, preset) => {
    const seen = verifiedSlots.get(`${bank}:${preset}`);
    return seen ? seen.soundName : null;
  };

  // AFTER AN OVERWRITE WAS ASKED FOR, THE APP NO LONGER KNOWS THIS SLOT.
  //
  // The app knows the attempt happened because it STARTED it: Save patch,
  // "Overwrite Bank 2 · Preset 5", and a hold screen naming that slot. What it
  // cannot know is whether the three-second hold followed — there is no store
  // opcode and no acknowledgement, which is the whole reason the Discarding
  // Edits dialog has to say "this app can't tell if you have".
  //
  // Neither confident answer is available, and both are wrong in a way that
  // reads as certainty:
  //
  //   - recording the values that were sent CLAIMS A STORE HAPPENED
  //   - leaving it marked live CLAIMS THE OLD VALUES ARE CURRENT, and the row
  //     goes on drawing them at full strength with the backup's name on it
  //
  // "I no longer know what is in this slot" is the only honest state, and the
  // freshness work of 16 Nov already draws it: forget the reading, the row
  // falls back to faded, and selecting it reads it fresh for free.
  //
  // 0-BASED, like every other key in verifiedSlots. The hold screen's slot is
  // 1-based, and the conversion happens at the seam that hands it over — see
  // the `forgetSlot` dep below, and CLAUDE.md's "Two coordinate conventions,
  // one seam apart".
  const forgetSlot = (bank, preset) => {
    if (!verifiedSlots.delete(`${bank}:${preset}`)) return;
    // NOTHING ELSE REDRAWS ON THIS PATH. With the tick box cleared the save
    // flow answers 'stay' and writes nothing, so there is no refreshLibrary
    // behind this — the row would keep its old look until something unrelated
    // happened to re-render. The rows carry the fade and the line above them
    // counts what is verified; renderDetail is deliberately not called, since
    // a dialog is on screen and the detail pane says nothing about freshness.
    renderList();
    updateFreshLine();
  };

  function rebuildBanks(entries) {
    banks = emptyBanks();
    banksAsOf = null;
    const latest = new Map(); // "bank:preset" -> newest backup entry
    for (const e of entries) {
      if (e.invalid || !e.origin || e.origin.kind !== 'backup') continue;
      const b = e.origin.bank - 1;
      const p = e.origin.preset - 1;
      if (b < 0 || b > 3 || p < 0 || p > 7) continue;
      const k = `${b}:${p}`;
      const prev = latest.get(k);
      if (!prev || String(e.origin.date || '') > String(prev.origin.date || '')) latest.set(k, e);
    }
    for (const [k, e] of latest) {
      const [b, p] = k.split(':').map(Number);
      banks[b].patches[p] = {
        // Backup names embed their slot ("Bank 2 Preset 3 — Reed Piano");
        // inside the bank row that prefix is noise, so strip it — a
        // user-renamed patch shows its rename untouched.
        name: e.name.replace(new RegExp(`^Bank ${b + 1} Preset ${p + 1}\\s*—\\s*`), ''),
        nameFrom: e.nameFrom || null,
        soundName: e.soundName,
        sampled: e.sampled,
        params: e.params,
        file: e.file,
        // Per-slot, not per-region: slots can come from different backup runs,
        // and the row says which one this slot is "as of".
        date: e.origin.date || null,
      };
      if (e.origin.date && (!banksAsOf || e.origin.date > banksAsOf)) banksAsOf = e.origin.date;
    }
  }

  // ---- UI state -------------------------------------------------------------
  // TWO independent selections, held side by side — setlist editing and
  // transfer both need a source and a target selected simultaneously.
  // Selecting in one region never clears the other; `lastTouched` decides
  // which one the detail panel renders.
  let bankIndex = 0; // which bank the list DISPLAYS — navigation, not selection
  let deviceSel = { bank: 0, preset: 0 }; // the Seven boots at preset 1-1
  // The last status the main process reported. Kept because two questions need
  // an answer NOW rather than one IPC round trip later: whether Send PC is on,
  // which decides whether the app can honestly name the slot the Seven is
  // sitting on, and whether anything is connected at all.
  let lastStatus = null;
  // WHICH SELECTION THE DETAIL PANEL SHOWS, and nothing else. Both regions
  // keep their selection at once, so the panel has to pick one, and "the thing
  // you last chose" is not derivable from anything on screen — remembering is
  // the correct semantics for that question.
  //
  // IT MUST NEVER AGAIN DECIDE WHO OWNS AN INPUT EVENT. It did, twice, and
  // shipped a bug both times: first as a gate that was never true, then as one
  // that never reset. Ownership of a keypress is answered by focusedRegion(),
  // read from the DOM at press time (Daniel, 2026-08-20).
  let lastTouched = 'device'; // 'device' | 'library'

  // ---- Send CC, borrowed while the instrument view is in front -------------
  //
  // `glb[2]` is Send CC: "emit a CC when a panel control moves". With it off
  // the panel announces nothing, so the app cannot follow a knob the player
  // turns, and the Save button would sit there outlined while the sound
  // changed under it. Nothing is LOST either way — a save reads the whole
  // buffer regardless — so this is about the button being honest, not about
  // keeping work.
  //
  // BORROWED on entering ON THE SEVEN, GIVEN BACK on leaving the view rather
  // than on app quit. The one USB cable moves between this app and Daniel's
  // JUNO-X rig, and a Send CC left on means his knobs send CC into the X until
  // he recalls a scene. That writes nothing to the X's memory, so it is
  // temporary and harmless — "low risk item that we shouldn't over-design for"
  // (Daniel, 14 Nov) — which is why there is no warning system and no
  // reconciliation here. A crash or a yanked cable is covered by the marker
  // file that already exists (seven-midi.js), and by nothing else.
  let ccBorrowed = false;
  // A FAILED BORROW IS REMEMBERED, NOT ANNOUNCED. It used to toast at the
  // moment of entering the view: true, and three seconds later gone, said
  // while nobody was saving anything. It matters at one moment only — a save,
  // where the button may have sat outlined through a panel move — so the save
  // modal reads this and says it there (docs/save-what-you-hear.md §5b, "say so
  // once in the save modal and carry on"). Never fatal, in either place.
  let ccFailed = false;

  async function borrowSendCc() {
    if (ccBorrowed || !isConnected()) return;
    ccBorrowed = true; // set FIRST: a second entry mid-await must not re-ask
    const r = await window.sevenAPI.midi.borrowSendCc();
    ccBorrowed = !!(r && r.ok);
    // CLEARED ON SUCCESS, so a borrow that works after one that did not stops
    // the save modal repeating a complaint about a state that has passed.
    ccFailed = !ccBorrowed;
  }

  async function returnSendCc() {
    if (!ccBorrowed) return;
    ccBorrowed = false;
    ccFailed = false; // nothing is borrowed, so there is nothing to warn about
    await window.sevenAPI.midi.returnSendCc();
  }

  // The ONE place the view changes, so the borrow cannot be missed by a new
  // caller that sets the variable directly.
  function setLastTouched(which) {
    if (lastTouched === which) return;
    lastTouched = which;
    if (which === 'device') borrowSendCc();
    else returnSendCc();
  }

  // Where the sound carousel is parked. null = follow the patch; a number
  // means the user has paged away from it and is browsing.
  let carouselAt = null;

  // WHERE THE EXPRESSION PEDAL IS, 0..127, or null if it has not moved this
  // session. NULL IS NOT ZERO: a pedal that has said nothing is in a position
  // the app does not know, and drawing it at the heel would be a claim rather
  // than a reading. The mark appears the first time CC 11 arrives.
  const PEDAL_CC = 11;
  let pedalPos = null;

  // Moves both marks without re-rendering — the READING on the pedal's own
  // range bar, and the ESTIMATE on whichever row the pedal drives. Returns
  // false when there was nothing on screen to move, which is the ordinary
  // case: the rows are only drawn when a patch is open and its section
  // expanded.
  //
  // THE ESTIMATES COME FROM renderer.js, not from a second copy of the
  // formula. Two copies of `exp_mn + (cc/127) * (exp_mx - exp_mn)` — one that
  // draws and one that moves — is how the mark on screen and the mark after a
  // re-render would come to disagree.
  // THE CONTRACT IS "IS THE SCREEN NOW RIGHT", not "did I move something".
  // Those differ in the case that matters: with no patch open there is nothing
  // to move and nothing is wrong, and a function answering "did I move
  // anything" would say no and earn a render for every one of ~140 messages —
  // the exact cost this whole mechanism exists to avoid. So it answers true
  // when the drawing is correct, including when there is nothing to draw, and
  // false ONLY when a render is genuinely owed.
  function movePedalMark() {
    if (pedalPos == null) return true;
    const mark = document.querySelector('#detail .pedal-pos');
    if (mark) {
      mark.style.left = `${(pedalPos / 127) * 100}%`;
      mark.setAttribute('title', `Expression pedal: ${pedalPos}`);
    } else if (document.querySelector('#detail .param.param-range')) {
      // The pedal's own row is on screen with no reading on it — the Tier 1
      // birth case, and the bug of 18 Nov: a mark cannot be moved into
      // existence.
      return false;
    }
    // shownPatch(), NOT currentPatch(). In a live session the pane renders
    // `working` — the live edit buffer — and `currentPatch().params` is still
    // what the FILE says. Reading the file here made this function answer for
    // the pedal's OLD assignment: measured on hardware 18 Nov 2026, with
    // exp_fn moved to FX 2 Rate through its dropdown, the estimate lookup
    // missed on every message and earned a render for each — 133 renders for
    // 133 messages, the one thing this path exists to avoid. The marks were
    // drawn CORRECTLY throughout, because the render reads the working copy,
    // so nothing on screen looked wrong.
    const patch = shownPatch();
    const est = R.pedalEstimates((patch && patch.params) || null, pedalPos);
    const driven = document.querySelectorAll('#detail .param.is-pedal');
    // A DRIVEN-LOOKING ROW THE PEDAL NO LONGER DRIVES IS A STALE CLAIM, and
    // the assignment can move under us: a panel recall, or a live edit of
    // exp_fn, exp_mn or the amp switch. A hatched fill left where the pedal
    // has no effect is exactly the wrong statement for a feature whose whole
    // point is not to overclaim, so that case asks for a render rather than a
    // nudge — and a render also restores the fill to the stored value, which
    // nothing here could do from the DOM alone.
    for (const row of driven) {
      const key = row.getAttribute('data-key');
      const max = Number(row.getAttribute('data-max')) || 0;
      const fill = row.querySelector('.param-bar-fill');
      if (!est || !key || est[key] == null || max <= 0 || !fill) return false;
      const v = est[key];
      fill.style.width = `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
      const bar = row.querySelector('.param-bar');
      if (bar) {
        bar.setAttribute('title',
          `Expression pedal: about ${v} — estimated, not read from the Seven.`);
      }
    }
    // And the other direction: a destination row that IS on screen and is not
    // yet marked as driven needs the class, the hatch and the permanent circle,
    // which only a render can give it. Checked per row rather than by counting,
    // because a row in a COLLAPSED section is absent for reasons that have
    // nothing to do with the pedal — counting would force a render on every
    // message whenever a section was folded.
    if (est) {
      for (const key of Object.keys(est)) {
        const row = document.querySelector(`#detail .param[data-key="${key}"]`);
        if (row && !row.classList.contains('is-pedal')) return false;
      }
    }
    return true;
  }
  // The sound the INSTRUMENT says its buffer holds, when that is no longer the
  // one the patch names — after choosing a different instrument in audition
  // mode. The panel must describe what you are hearing, not what the file
  // remembers: the picture, the name, and the engine's own controls all follow
  // the sound, and showing the old one meant editing parameters that belong to
  // an instrument that is no longer playing.
  let liveSound = null;
  // View state only — never written to a patch or the library.
  let showRaw = false;
  let collapsed = {}; // section group -> bool

  // The patch the detail panel renders: whichever region was touched last.
  // libSelected/libToRendererPatch are declared in the library block below;
  // this closure only runs at render time, after the IIFE has initialised.
  const currentPatch = () => {
    if (lastTouched === 'library' && libSelected) return libToRendererPatch(libSelected);
    if (deviceSel) return banks[deviceSel.bank].patches[deviceSel.preset] || null;
    return null;
  };

  // ALL sections start collapsed regardless of switch state — the collapsed
  // header (name, summary, ON/OFF pill) is the resting view for the whole
  // chain. Recomputed whenever the selected patch changes.
  function resetCollapsed() {
    collapsed = {};
    for (const s of R.FX_SECTIONS) collapsed[s.group] = true;
  }

  // Long scrollers fade their bottom edge while there is more below. This one
  // outlives every re-render, so it is watched once.
  window.SevenScrollFade.watch(document.getElementById('detail'));

  // ---- Undo -----------------------------------------------------------------
  // One stack for the whole app. Each action registers how to put itself back
  // at the moment it happens, which is the only moment the previous state is
  // known for certain. What can't be undone says so rather than pretending
  // (see src/undo.js for the list and why).
  let libData = { patches: [], setlists: [] };
  const undoStack = SevenUndo.createUndoStack();

  // Status messages live in src/toast.js; these are the app's names for them.
  const toast = (text, opts) => SevenToast.show(text, opts);
  const hideToast = () => SevenToast.hide();

  async function runUndo() {
    if (!undoStack.depth) return toast('Nothing to undo');
    try {
      const label = await undoStack.undo();
      toast(`Undid: ${label}`);
    } catch (err) {
      toast(`Couldn’t undo: ${err.message}`);
    }
  }

  // Choosing the sound for ONE preset on the instrument, from the picture in
  // the detail panel. The tiles are the library's own grid — the same artwork
  // and the same order — hosted here because the target is a slot on the
  // Seven rather than a slot in a setlist.
  // The tile grid in a dialog of our own. Sounds come from the CONNECTED
  // unit's table where there is one — ids differ per instrument, so the list a
  // player sees is their instrument's list — and fall back to the schema's
  // when choosing for a file with nothing plugged in.
  async function chooseSound(title, note) {
    const status = await window.sevenAPI.midi.status();
    const live = status.soundTable && status.soundTable.sounds;
    const sounds = (live && live.length) ? live : schema.sounds || [];
    if (!sounds.length) return null;

    const modal = SevenModal.open({
      title,
      bodyHtml:
        `<p class="tx-note tx-fine">${esc(note)}</p>` +
        `<div class="pick-body pick-inline">${SevenLibraryView.renderSoundTiles({ pickSearch: '' }, sounds)}</div>`,
      confirmLabel: 'Cancel',
      cancelLabel: 'Cancel',
      tone: 'is-transfer',
    });
    const name = await new Promise((resolve) => {
      modal.body.addEventListener('click', (e) => {
        const tile = e.target.closest('[data-pick-sound]');
        if (tile) resolve(tile.dataset.pickSound);
      });
      // The dialog's own button is the way out; it resolves nothing.
      modal.action().then(() => resolve(null));
    });
    modal.close();
    if (!name) return null;
    const found = sounds.find((s) => s.name === name);
    return { name, sampled: found ? !!found.sampled : undefined };
  }

  async function pickSoundForSlot(bank, preset) {
    // Bank 1 never reaches here — the picture is not a control on those slots.
    if (!isConnected()) return toast('Connect the Seven to choose a sound for a preset');
    const pickedSound = await chooseSound(
      `Bank ${bank} · Preset ${preset}`,
      // §4 of docs/save-what-you-hear.md: the hold is no longer the only way
      // to keep a sound, so this no longer says it is. Save Patch writes the
      // whole buffer to a file, which can be sent back any time; the hold is
      // what keeps it ON THE INSTRUMENT, in this slot, which is a different
      // and optional thing. The old sentence — "Nothing is kept until you
      // hold the button on the Seven" — is now false, and it was false in the
      // direction that loses work: it told him the computer was not an option.
      'Choosing an instrument sends it to this preset and plays it. Save Patch keeps it on ' +
      'your computer; holding the button on the Seven keeps it in this preset.'
    );
    if (!pickedSound) return;
    const chosen = pickedSound.name;

    const started = await window.sevenAPI.transfer.startSlot(bank, preset, `sound:${chosen}`);
    if (!started || !started.started) {
      return SevenModal.confirm({
        title: 'Cannot send that sound',
        body: started && started.error
          ? started.error
          : (started && started.blocked && started.blocked[0] && started.blocked[0].reason) ||
            'That sound could not be sent to this preset.',
        confirmLabel: 'OK',
        tone: 'is-warning',
      });
    }
    transferRunning = true;
    return transferWalk(started.slots, bank);
  }

  // Send ONE patch from the library to one preset. Same walk as a setlist
  // transfer and as the sound picker — the target is chosen here instead of
  // coming from a setlist's position.
  // WHEN THE PATCH ON SCREEN HAS BEEN EDITED, ask before doing either thing.
  //
  // What used to happen: the send discarded the live edits, told the player
  // afterwards that they were gone, sent the file's version anyway, and left
  // them looking at a cleared save button. Every part of that was true and the
  // player was never asked (Daniel, 2026-08-21).
  //
  // Both answers are offered at equal weight. There is no sensible default —
  // one keeps what you made, the other plays what the file says — so the modal
  // does not lean, and the corner X changes nothing at all.
  //
  // NO SUPPRESSION FLAG for the "your unsaved edits are gone" note on the send
  // path. Ending the session first IS what the player chose, and the note is
  // already gated on a live session existing, so with none there is nothing to
  // suppress. A flag that silenced a warning could get stuck silencing a real
  // one; this cannot, because it silences nothing.
  async function confirmSendWhenEdited(entry) {
    // The DECISION is in src/send-choice.js, pure and unit-tested — including
    // the branch nobody would try by hand, where the name is cancelled and the
    // question has to come back. Nothing here can reach a UI scenario: drift
    // needs a live session and a live session needs the cable.
    return SevenSendChoice.decideSend({
      hasDrift: audition.hasUnsavedEditFor(entry.file, entry.patchIndex || 0),
      ask: () => SevenModal.confirm({
        title: 'Send to Seven',
        bodyHtml:
          `<p class="bk-sum">${esc(SevenLibraryView.displayName(entry))} has been edited</p>` +
          '<p class="bk-time">Sending the original replaces what you\u2019re hearing. ' +
          'Your edits are lost.</p>',
        secondaryLabel: 'Save edits to new patch',
        confirmLabel: 'Send original',
        cancelLabel: 'Close',
        tone: 'is-equal',
      }),
      saveAsNew: () => audition.saveAsNew(),
    });
  }

  // Pick a bank and a preset ON A PICTURE OF THE PANEL, and resolve
  // { bank, preset } — or null if the player closed it.
  //
  // THE LAMPS MIRROR THE INSTRUMENT, Bank 1 included. The player can put the
  // Seven on any bank from its own front panel and this picture has to agree
  // with what is in front of them; a lamp that refused to show Bank 1 would be
  // lying about the machine. Bank 1 simply cannot be a DESTINATION — the
  // message says why and NEXT stays dim.
  async function chooseDestination(entry) {
    const panelSvg = SevenModalPanel.buildPanel(window.sevenAPI.getPanelSvg(), {});
    const m = SevenModal.open({
      title: 'Send to Seven',
      bodyHtml:
        `<p class="tx-step-name">${esc(SevenLibraryView.displayName(entry))}</p>` +
        // BANK 0 · PRESET 0 before anything is chosen: it reads as the
        // instrument's own display would, and claims no destination
        // (Daniel, 2026-08-22).
        '<p class="tx-step-where mp-where">BANK 0 · PRESET 0</p>' +
        panelSvg +
        // One slot, two contents — the same shape as the transfer walk's, so
        // the modal cannot change height as the message changes.
        '<div class="tx-slot mp-slot">' +
          '<div class="tx-face" data-face="pick">' +
            '<p class="tx-note">Select the target bank and preset, then ‘next’ below</p>' +
          '</div>' +
          '<div class="tx-face is-off" data-face="bank1">' +
            '<p class="tx-note">Bank 1 is reserved for factory presets</p>' +
          '</div>' +
        '</div>',
      confirmLabel: 'Next …',
      cancelLabel: 'Close',
      tone: 'is-transfer',
    });

    const svg = m.body.querySelector('svg.modal-panel');
    const where = m.body.querySelector('.mp-where');
    const pickFace = m.body.querySelector('[data-face="pick"]');
    const bank1Face = m.body.querySelector('[data-face="bank1"]');
    const nextBtn = m.body.parentElement.querySelector('.seven-modal-ok');

    let bank = null;
    let preset = null;

    const paint = () => {
      SevenModalPanel.setBank(svg, bank);
      SevenModalPanel.setPreset(svg, preset);
      SevenModalPanel.setStage(svg, preset ? 'chosen' : (bank ? 'preset' : 'bank'));
      where.textContent = `BANK ${bank || 0} · PRESET ${preset || 0}`;
      const onFactory = bank === 1;
      pickFace.classList.toggle('is-off', onFactory);
      bank1Face.classList.toggle('is-off', !onFactory);
      // DIM UNTIL THERE IS SOMEWHERE TO SEND. Half a destination is not a
      // thing that should be possible to advance with, and Bank 1 is not a
      // destination at all — so the button says so as well as the message.
      if (nextBtn) nextBtn.disabled = !(bank && bank !== 1 && preset);
    };
    paint();

    // The hit rects are the click targets: `button svg` in this app is
    // pointer-events: none, so the drawing's own transparent .btn-hit rects —
    // already sized to each bezel — are what receive the press.
    svg.addEventListener('click', (e) => {
      if (e.target.closest('[data-mp-bank]')) {
        bank = SevenModalPanel.nextBank(bank);
        // Changing bank keeps the preset: the player is retargeting, not
        // starting over, and clearing it would punish a change of mind.
        paint();
        return;
      }
      const hit = e.target.closest('[data-mp-hit]');
      if (!hit || !bank) return;         // no bank yet: the row is not live
      const g = hit.closest('[data-mp-preset]');
      if (g) { preset = Number(g.dataset.mpPreset); paint(); }
    });

    // FOLLOW THE INSTRUMENT. With Send PC on, pressing bank or preset on the
    // Seven arrives as a slot-identified Program Change — so the player can
    // choose on the hardware and the picture keeps up. It costs them the sound
    // in the edit buffer, because a recall replaces it; the patch that
    // eventually goes to the instrument is unaffected (Daniel, 2026-08-22).
    const follow = (ev) => {
      if (!ev || ev.type !== 'program-change') return;
      // NOT OURS. The instrument echoes every Program Change it receives, so
      // an app-initiated recall arrives here looking exactly like a hand on
      // the panel — and following one silently retargets a destination the
      // player chose deliberately. Reproduced on hardware: BANK 3 · PRESET 5
      // became BANK 2 · PRESET 1 with nobody near the instrument, because the
      // app recalled a slot (2026-08-22).
      if (ev.echo) return;
      bank = ev.bank;
      preset = ev.preset;
      paint();
    };
    // The dialog focuses its action button on open and paint() then disables
    // it, which left a keyboard user with focus on nothing at all. Focus goes
    // to the thing that has to be pressed first instead.
    SevenModalPanel.bindKeys(svg);
    SevenModalPanel.focusControl(svg);

    const unfollow = window.sevenAPI.midi.onEvent(follow);

    try {
      const ok = await m.action();
      return ok && bank && bank !== 1 && preset ? { bank, preset } : null;
    } finally {
      // EVERY exit — chosen, cancelled, the X, Esc, or a throw. The listener
      // used to be left registered forever, one per opening, because onEvent
      // had no way to take one out.
      unfollow();
      m.close();
    }
  }

  // WHICH BANK A WHOLE SETLIST GOES INTO, chosen on the panel — the same
  // picture, the same drawing, the same bank control as everything else.
  //
  // It was four green buttons labelled Bank 1-4. They worked, and they asked
  // the question in a vocabulary the player was not looking at: the thing in
  // front of them has ONE bank button that cycles, and a column of lamps that
  // says where it is. So this is the single-patch chooser with its second
  // question removed.
  //
  // THE EIGHT PRESETS ARE LIT AND NONE OF THEM IS PICKABLE. They are the
  // destination — every one of them is about to be written — which is a
  // report, not an offer, and the difference is carried by what answers a
  // click rather than by the light.
  //
  // Bank 1 lights when the control passes through it, because the instrument
  // can be there, and cannot be sent to. Same rule and same reason as the
  // single-patch flow.
  async function chooseBank(name) {
    const m = SevenModal.open({
      title: 'Send to Seven',
      bodyHtml:
        // The setlist being sent, named ABOVE the panel: the question is asked
        // by the panel now, and this says what it is about (Daniel,
        // 2026-08-14, order preserved).
        `<p class="tx-step-name"><em>${esc(name)}</em></p>` +
        SevenModalPanel.buildPanel(window.sevenAPI.getPanelSvg(), { brackets: ['bank'] }) +
        '<div class="tx-slot mp-slot">' +
          '<div class="tx-face" data-face="pick">' +
            '<p class="tx-note">Select which bank to send, then \u2018next\u2019 below</p>' +
          '</div>' +
          '<div class="tx-face is-off" data-face="bank1">' +
            '<p class="tx-note">Bank 1 is for factory presets</p>' +
          '</div>' +
        '</div>',
      confirmLabel: 'Next \u2026',
      cancelLabel: 'Close',
      tone: 'is-transfer',
    });

    const svg = m.body.querySelector('svg.modal-panel');
    const pickFace = m.body.querySelector('[data-face="pick"]');
    const bank1Face = m.body.querySelector('[data-face="bank1"]');
    const nextBtn = m.body.parentElement.querySelector('.seven-modal-ok');

    let bank = null;
    const paint = () => {
      SevenModalPanel.setBank(svg, bank);
      SevenModalPanel.setStage(svg, bank ? 'row' : 'bank');
      pickFace.classList.toggle('is-off', bank === 1);
      bank1Face.classList.toggle('is-off', bank !== 1);
      if (nextBtn) nextBtn.disabled = !(bank && bank !== 1);
    };
    paint();

    svg.addEventListener('click', (e) => {
      if (!e.target.closest('[data-mp-bank]')) return;
      bank = SevenModalPanel.nextBank(bank);
      paint();
    });
    // Same reason as the single-patch chooser: NEXT starts dim, so the dialog's
    // own focus lands on a disabled button and evaporates.
    SevenModalPanel.bindKeys(svg);
    SevenModalPanel.focusControl(svg);

    const ok = await m.action();
    m.close();
    return ok && bank && bank !== 1 ? bank : null;
  }

  async function sendPatchToSlot(entry) {
    if (!isConnected()) return toast('Connect the Seven to send a patch to it');
    const choice = await confirmSendWhenEdited(entry);
    if (choice !== 'send') return;
    // The edits are discarded because that is what was chosen. Doing it HERE,
    // before the walk moves the instrument, is also what keeps the recall from
    // reporting them as lost after the fact.
    audition.endSession();
    // ONE PANEL, FOUR STAGES. This was three screens: four generic bank
    // buttons, then eight generic preset buttons, then — only at the end,
    // after all the choosing was done — a picture of the instrument. The
    // player chose with controls that looked nothing like the thing in front
    // of them (Daniel, 2026-08-22).
    //
    // Now the panel IS the choosing surface. Drawn once from the dashboard's
    // own artwork and never redrawn; what changes is which parts are live and
    // which are lit.
    const dest = await chooseDestination(entry);
    if (!dest) return;
    const { bank, preset } = dest;

    const started = await window.sevenAPI.transfer.startSlot(bank, preset, entry.file);
    if (!started || !started.started) {
      return SevenModal.confirm({
        title: 'Cannot send that patch',
        body: (started && started.error) ||
          (started && started.blocked && started.blocked[0] && started.blocked[0].reason) ||
          'That patch could not be sent.',
        confirmLabel: 'OK',
        tone: 'is-warning',
      });
    }
    transferRunning = true;
    return transferWalk(started.slots, bank);
  }

  // A Crumar preset, copied so the copy can be edited. Offered UP FRONT rather
  // than happening quietly at save time: a copy discovered after the edits is
  // a surprise, and the thing being protected — a file every generated patch
  // of that model is seeded from — is worth naming while there is still a
  // choice (Daniel, 2026-08-14).
  //
  // Resolves { file, patchIndex } for the copy, or null if declined.
  async function duplicateForEditing(entry, what) {
    const ok = await SevenModal.confirm({
      title: 'Duplicate and edit',
      bodyHtml:
        `<p class="bk-sum">${esc(entry.name || 'This patch')}</p>` +
        '<p class="bk-time">This is a Crumar factory preset, captured from Bank 1. Every patch ' +
        'generated from this model is built from it, so it is kept as it is.</p>' +
        `<p class="bk-time">${esc(what || 'Your changes')} on a copy instead?</p>`,
      confirmLabel: 'Duplicate and edit',
      cancelLabel: 'Cancel',
    });
    if (!ok) return null;
    const copy = await window.sevenAPI.library.duplicate(entry.file, entry.patchIndex || 0);
    if (!copy || !copy.file) {
      toast('Could not make a copy');
      return null;
    }
    await refreshLibrary();
    // Land on the copy: what you go on editing is the thing you just made.
    const made = libEntries.find(
      (e) => e.file === copy.file && (e.patchIndex || 0) === (copy.patchIndex || 0)
    );
    if (made) {
      libView.reveal(copy.file, copy.patchIndex, { tab: 'patches' });
      selectLibraryEntry(made);
    }
    return copy;
  }

  // Choosing the sound a stored PATCH names. The parameters stay: the Seven
  // keeps engine settings across a sound change (verified on the device), so
  // the file does too. Undoable, like every other library edit.
  async function pickSoundForPatch(file, patchIndex) {
    const chosen = await chooseSound('Choose this patch’s sound',
      'The settings stay as they are — only which instrument the patch names changes.');
    if (!chosen) return;
    // A DONOR is copied, not rewritten — the same rule saving parameters
    // follows, for the same reason. A Bank 1 capture seeds every generated
    // patch of that model, and changing which instrument it names changes
    // what those patches are built from, silently and retroactively
    // (Daniel, 2026-08-14).
    const entry = libEntries.find(
      (e) => e.file === file && (e.patchIndex || 0) === (patchIndex || 0)
    );
    if (entry && entry.origin && entry.origin.bank === 1) {
      const copy = await duplicateForEditing(entry, `Give it the ${chosen.name} sound`);
      if (!copy) return;
      file = copy.file;
      patchIndex = copy.patchIndex || 0;
    }
    const r = await window.sevenAPI.library.saveSound(file, patchIndex, chosen.name, chosen.sampled);
    const was = r && r.previous && r.previous.name;
    if (was) {
      undoStack.push(`sound → ${chosen.name}`, async () => {
        await window.sevenAPI.library.saveSound(file, patchIndex, was, r.previous.sampled);
        await refreshLibrary();
      });
    }
    await refreshLibrary();
    toast(`Sound is now ${chosen.name}`);
  }

  // Selecting a library patch — from a click, or from the arrow keys. One
  // function, because the arrows used to fake a click on the neighbouring row
  // and that raced the list's own re-render: the highlight stopped advancing
  // and the panel showed the patch before last (Daniel, 2026-08-12).
  async function selectLibraryEntry(entry, opts = {}) {
    // LEAVING A CHANGED PATCH ASKS FIRST, before anything moves. This is one
    // of the two doors Daniel walked out of on 13 Nov looking for a save
    // control, losing the edits he was looking for. Nothing has changed ->
    // nothing is drawn, so browsing is untolled.
    //
    // `answered` IS FOR AN ARRIVAL THE APP ITSELF DROVE — the trip to a patch
    // the app has just written, from revealPatch. Saving a COPY leaves the
    // session dirty on purpose (the new file records this moment; the open
    // patch is still edited), so the guard fired AGAIN on the way to the file
    // the player had just made — a second "You have unsaved changes" sitting
    // behind the "Saved to Patches" confirmation and revealed when it was
    // dismissed (Daniel, 2026-11-14). The question had been answered; this is
    // the answer being carried out.
    //
    // IT DOES NOT CLEAR THE DRIFT, and must not: the buffer genuinely still
    // differs from the stored preset, and a flag cleared to quiet a dialog is
    // how a restored value stayed "dirty" once already. What is skipped is the
    // ASKING, on the one path where the player has already said where these
    // values go.
    if (!opts.answered && !(await audition.confirmLeave())) return;
    // Independent of the device selection — both stay set, both stay visibly
    // selected; the detail panel follows the last touch.
    libSelected = entry;
    setLastTouched('library');
    resetCollapsed();
    renderAll();
    // Moving to another patch leaves audition mode, here as in the bank region.
    audition.endSession();
    liveSound = null;
    // Selecting a patch PLAYS it, in the flat list as well as in a setlist.
    // The flat list was treated as a filing cabinet — selecting a row meant
    // "show me this", not "play this" — but that distinction was the app's, not
    // the player's: you click a patch to hear it. preview() collapses rapid
    // selections into one load, so arrowing down a list does not pile up sends.
    audition.preview({ file: entry.file, patchIndex: entry.patchIndex || 0 });
  }

  // Paging the carousel. The index lives here rather than in the renderer,
  // which is a pure view — and it is reset whenever the selection changes, so
  // the carousel goes back to showing what the newly selected patch names.
  const soundIndexOf = (name) => Math.max(0, soundList.findIndex((x) => x.name === name));

  // Paging turns the carousel rather than cutting to the next frame: each face
  // moves one position along — the one you clicked into the middle, the middle
  // one out to its side — and only then does the panel re-render. Without it
  // the pictures simply changed where they stood, which reads as a jump cut
  // rather than a wheel (Daniel, 2026-08-12).
  const TURN_MS = 340;
  const SCAN_MS = 550;         // must match sampled-reveal / sampled-line in index.html
  const LAND_MS = SCAN_MS + 400; // the class outlasts the animation

  // A landing in progress, so it can be picked up again if the panel is
  // re-rendered underneath it. Choosing a sound sends 0x46 and the Seven
  // BROADCASTS the change back; that arrives a moment later, sets liveSound
  // and re-renders — which replaced the element the scan was running on and
  // left the rest of the instrument to simply appear (Daniel, 2026-08-13).
  let sampledLanding = null; // { startedAt, name }

  // A sampled instrument is REVEALED by the scan that crosses it: nothing is
  // there, the line passes, and the instrument exists behind it.
  const SAMPLED_ARRIVAL = 'scan';

  // Where the picture ACTUALLY is inside its box.
  //
  // The art is object-fit: contain, so a wide flat instrument fills the box's
  // width and leaves empty bands above and below, while a tall one fills the
  // height. A scan animated over the BOX therefore spends much of its travel
  // crossing nothing. CSS cannot see a contained image's drawn rect, so it is
  // measured here and handed over as custom properties.
  //
  // Three things this has to get right, and each one broke it once:
  //
  //   LAYOUT PIXELS, NOT SCREEN PIXELS. The hero is transform: scale(1.12)
  //   while the carousel is open, so getBoundingClientRect() returns 143px for
  //   a 128px box. Those numbers then land back in CSS, which applies them
  //   before the transform — a 12% overshoot that made the reveal finish early
  //   and left the last of the instrument to simply appear. offsetWidth /
  //   offsetHeight are layout sizes and ignore transforms.
  //
  //   A DECODED IMAGE. naturalWidth is 0 until the picture is decoded, and a
  //   fresh render can be measured before that happens. Measuring then gives a
  //   fallback span, which is wrong for anything that is not square.
  //
  //   NO SLIVER AT THE END. Sub-pixel rounding can leave a hairline unrevealed,
  //   so the travel finishes a pixel past the bottom edge.
  //
  // Everything is derived from the image's own dimensions, so an instrument
  // added later needs no work here: drop the PNG in, and the scan fits it.
  function measureScanBox(wrap) {
    const img = wrap.querySelector('img');
    if (!img) return false;
    const boxW = img.offsetWidth;
    const boxH = img.offsetHeight;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh || !boxW || !boxH) return false;
    const scale = Math.min(boxW / nw, boxH / nh); // `contain`
    const drawnH = nh * scale;
    const drawnW = nw * scale;
    const set = (k, v) => wrap.style.setProperty(k, v);
    set('--scan-top', `${((boxH - drawnH) / 2).toFixed(2)}px`);
    set('--scan-span', `${(drawnH + 1).toFixed(2)}px`); // +1: no hairline left over
    set('--scan-left', `${((boxW - drawnW) / 2).toFixed(2)}px`);
    set('--scan-w', `${drawnW.toFixed(2)}px`);
    // The instrument's own picture, handed to CSS as a MASK — that is what
    // makes the line follow the silhouette instead of running the full width.
    set('--art-src', `url("${img.src}")`);
    return true;
  }

  // Measure, then start. If the picture has not decoded yet the animation
  // waits for it rather than running against a guess — a few milliseconds
  // later is invisible, a mis-measured scan is not.
  // `card` since 18 Nov 2026: it was `hero`, which was the wheel's name for
  // the centre face. The caller passes the front card of the depth stack.
  function startSampledArrival(card, name) {
    const wrap = card.querySelector('.sound-art.is-sampled');
    const begin = () => {
      if (wrap) {
        sampledLanding = { startedAt: Date.now(), name };
        wrap.style.setProperty('--scan-delay', '0ms');
      }
      card.classList.add('is-landing', `is-${SAMPLED_ARRIVAL}`);
      setTimeout(() => {
        card.classList.remove('is-landing', `is-${SAMPLED_ARRIVAL}`);
        sampledLanding = null;
      }, LAND_MS);
    };
    if (!wrap) { begin(); return; }          // modeled: no scan to size
    if (measureScanBox(wrap)) { begin(); return; }
    const img = wrap.querySelector('img');
    if (!img) { begin(); return; }
    const go = () => { measureScanBox(wrap); begin(); };
    if (img.decode) img.decode().then(go, go);
    else img.addEventListener('load', go, { once: true });
  }

  // THE HOVER-OPEN TEST IS GONE WITH THE PEEKS (18 Nov 2026).
  //
  // What stood here: `carouselOpen`, OPEN_MARGIN_X/Y, a document-level
  // `pointermove` listener comparing clientX/clientY against the carousel's
  // rect once a frame, and a `seven-modal-open` listener whose only job was
  // to close the wheel when a dialog arrived over it.
  //
  // ALL OF IT EXISTED BECAUSE THE PEEKS WERE DRAWN OUTSIDE THE BOX. An
  // element big enough to cover them would have caught passing traffic, so
  // the test was done in coordinates instead — and a coordinate test on
  // `document` does not care what is painted over the rect it is testing.
  // That is where the modal click-through came from (Daniel, 2026-11-14):
  // the wheel went on opening and animating under an open save dialog. It
  // was fixed by asking SevenModal.isOpen(), which was the right fix for
  // that bug and left the shape of the hazard in place.
  //
  // The depth stack draws entirely inside its own cell and has no hover
  // state at all — the chevrons are the only hit targets — so there is
  // nothing to open and nothing to test. REMOVED RATHER THAN LEFT INERT,
  // which is Daniel's instruction and the right one: a dead listener gets
  // re-found and re-fixed later by somebody who cannot tell it is dead.
  //
  // SevenModal.isOpen() KEEPS ITS OTHER CALLERS and is not removed; only
  // this one stopped needing it. Same for the `seven-modal-open` event,
  // which modal.js still dispatches.
  let turning = false;

  // Where the wheel is now: liveSound when the instrument is holding something
  // other than what the file names, otherwise the file's own sound. Counting
  // from the FILE swallowed the first turn after a selection — the wheel
  // stepped one place from where it used to be, landing back where it already
  // was (Daniel, 2026-08-12).
  const carouselHome = () => {
    const patch = currentPatch();
    return soundIndexOf((liveSound && liveSound.name) || (patch && patch.soundName));
  };

  // Re-apply an in-flight scan to the freshly rendered face. A NEGATIVE delay
  // is what makes this a continuation rather than a restart: the animation
  // starts already that far through, so the line is where it would have been
  // had nothing interrupted it.
  function resumeSampledArrival() {
    if (!sampledLanding) return;
    const elapsed = Date.now() - sampledLanding.startedAt;
    if (elapsed >= SCAN_MS) { sampledLanding = null; return; }
    const front = document.querySelector('[data-carousel] .is-front');
    if (!front) return;
    // Only if it is still the same instrument — a scan must never be handed
    // to whatever happens to be in the middle now.
    if (front.dataset.carName !== sampledLanding.name) return;
    const wrap = front.querySelector('.sound-art.is-sampled');
    if (!wrap || front.classList.contains('is-landing')) return;
    measureScanBox(wrap);
    wrap.style.setProperty('--scan-delay', `${-elapsed}ms`);
    front.classList.add('is-landing', `is-${SAMPLED_ARRIVAL}`);
  }

  function turnCarousel(dir) {
    if (turning) return;
    const car = document.querySelector('[data-carousel]');
    const from = carouselAt == null ? carouselHome() : carouselAt;
    if (!car) { carouselAt = from + dir; renderDetail(); return; }
    turning = true;
    // ONE CLASS PER DIRECTION. There used to be a second, `is-open`, and a
    // note about doubling the rule's specificity "so a pointer resting on
    // the face it just clicked cannot pin it in its hover position while the
    // wheel turns". Neither survives the stack: the cards have no hover
    // state and `pointer-events: none`, so there is no hover to be pinned in
    // and nothing for a second class to out-rank.
    car.classList.add('is-turning', dir > 0 ? 'is-turning-next' : 'is-turning-prev');
    setTimeout(() => {
      turning = false;
      carouselAt = from + dir;
      renderDetail();
      // THE FRESH CARDS MUST NOT ANIMATE INTO PLACE. The faces are rebuilt
      // at their new resting positions, and without this they would
      // transition there from wherever the browser considers their start —
      // which plays the whole step a second time, backwards.
      //
      // What this replaces: the same `no-anim` trick applied to re-open a
      // wheel that would otherwise vanish under a stationary cursor. The
      // vanishing is gone with the hover state; the one-frame suppression is
      // still needed, for the different reason above.
      const fresh = document.querySelector('[data-carousel]');
      if (fresh) {
        fresh.classList.add('no-anim');
        void fresh.offsetWidth; // settle the new positions before animating again
        requestAnimationFrame(() => fresh.classList.remove('no-anim'));
      }
    }, TURN_MS);
  }

  // "Send to Seven" — the panel hold, explained the way the transfer explains
  // it: the same picture of the panel with the bank LED and the button lit
  // where they will light, and the same short lines under it. The player is
  // looking at the instrument, so "hold THAT one" is a location rather than a
  // sentence (Daniel, 2026-08-13).
  // "Send to Seven" now SENDS, and is named for what it does. It used to be
  // called "Save to Seven" and open a dialog that drew the panel
  // and said "hold a preset for 3 seconds" — instructions, not an action: it
  // moved nothing, sent nothing, and never learned whether the hold landed.
  // Worse, it drew the button from whatever the app had selected while the
  // instrument sat wherever it sat, so the picture could point at one preset
  // and the hold land on another.
  //
  // It runs the guided walk instead: bank chooser with Bank 1 unpickable, the
  // instrument moved to the bank so a hold cannot go astray, the slot recalled
  // and read back in full — skipping the hold entirely when it already holds
  // this patch — then the send, and the store watched for. The same walk a
  // setlist transfer uses, for one preset (Daniel, 2026-08-16).
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-save-to-seven]')) return;
    const target = currentTarget();
    if (!target) return;
    const entry = (libEntries || []).find(
      (x) => x.file === target.file && (x.patchIndex || 0) === (target.patchIndex || 0)
    );
    if (!entry) return toast('That patch is not in the library any more');
    await sendPatchToSlot(entry);
  });

  document.addEventListener('click', (e) => {
    // THE CHEVRONS ARE THE ONLY HIT TARGETS (18 Nov 2026). They used to
    // exist only below the no-peek width, as a stand-in for peeks that were
    // hidden there; with the depth stack there is nothing aimable on a card,
    // so they are the control at every width.
    const step = e.target.closest('[data-car-step]');
    if (step && step.closest('[data-carousel]')) {
      turnCarousel(Number(step.dataset.carStep) > 0 ? 1 : -1);
      return;
    }
    // THE CARD IS THE CONTROL (Daniel, 18 Nov 2026). Clicking the front
    // card loads it. The Select button that used to sit under the stack is
    // gone — it appeared when the front card differed, which meant the block
    // below it moved the moment you turned.
    //
    // IT DOES EXACTLY WHAT SELECT DID: chosenFromCarousel, 0x46 and nothing
    // else. No change to the audition path, the kept chain, or the save flow.
    //
    // THE AFFORDANCE AND THE ACTION ARE THE SAME CONDITION, which is why
    // neither needs a guard here. The front card only takes pointer events
    // under `.has-moved:not(.is-unverified)` (index.html), and the chip is
    // only in the DOM under the same test (renderer.js) — so a click cannot
    // reach this branch when the front card is already loaded, or offline.
    //
    // WHY A DELEGATED CLICK IS NOT THE THING THE BRIEF WARNS ABOUT. The
    // modal click-through came from a `pointermove` listener comparing
    // clientX/clientY against getBoundingClientRect: a COORDINATE test,
    // which is blind to whatever is painted over the rect it is testing.
    // This is hit-testing — `e.target` is whatever the browser decided the
    // press landed on, so with a dialog up the target is the dialog's own
    // backdrop and `closest()` finds no card. The property the brief asks
    // for holds by construction rather than by a guard, and
    // view-anim-fires.js pins the modal half of it.
    const card = e.target.closest('[data-carousel] .car-face.is-front');
    if (card) {
      chosenFromCarousel(card.dataset.carName);
      return;
    }

    // Clicking away from the wheel puts it back where it was. Turning it is a
    // QUESTION — you spin two places to look at something, decide against it,
    // and there is no cancel button to press; the only exits were choosing
    // one or living with a stranger in the middle. Anywhere else on the page
    // is now the way out, and it rolls back to the instrument that is
    // actually playing rather than the one you were browsing.
    //
    // The pad counts as inside: it is a pseudo-element of the carousel, so a
    // click on the empty space either side of the pictures targets the
    // carousel itself and is not "away" (Daniel, 2026-08-12).
    if (turning) return;
    // `carouselAt === null` IS THE WHOLE TEST NOW. It used to be
    // `carouselAt === null && !carouselOpen` — with the wheel, a hovered
    // carousel that had not been turned was still a state worth leaving,
    // because the peeks were out. The stack has no open state: it looks the
    // same whether or not a pointer is near it, so the only thing a click
    // away can undo is a step that was actually taken.
    if (carouselAt === null) return;
    if (e.target.closest('[data-carousel]')) return;
    carouselAt = null;
    renderDetail();
  });

  // What clicking the centred instrument means depends on what is selected —
  // the same split the picture has always had: a slot on the Seven gets it
  // sent and asks for the hold; a patch on disk has its file rewritten.
  async function chosenFromCarousel(name) {
    // Picking an instrument AUDITIONS it. It never rewrites a file.
    //
    // It used to: with a library patch selected, choosing a sound wrote the new
    // name straight into the patch on disk. That is a reasonable thing to be
    // able to do and a terrible thing to do by accident — five of Daniel's
    // backup records were silently renamed by what he thought was auditioning
    // (2026-08-12). A file is edited by asking to edit it, not by listening.
    // Bank 1 is allowed here. It cannot be SAVED to, but trying a sound stores
    // nothing — the slot is recalled and a sound is loaded into the edit
    // buffer, which the next recall replaces. Refusing the picker there meant
    // the factory presets, the eight sounds a player is most likely to want to
    // hear, were the only ones you could not try anything on
    // (Daniel, 2026-08-13).
    // NO PRESET NEEDED. This gate asked for a DESTINATION, and auditioning no
    // longer has one: the sound goes to the edit buffer, nothing is recalled
    // and nothing is stored. It was the last piece of the old model, and while
    // it stood, trying an instrument from Patches or Backups told you to go
    // and select a preset for a send that goes nowhere near one.
    //
    // Nothing else on this path reads deviceSel — checked, not assumed — and
    // the live session resolves its own target through currentTarget(), which
    // prefers the LIBRARY selection and only falls back to the bank slot.

    // AUDITIONING CLAIMS NO DESTINATION. This used to run the sound through
    // TransferRunner.startSlot, which recalls the target slot first — and a
    // recall replaces the edit buffer, taking the player's effects with it.
    // The recall is right for a transfer and wrong here: browsing sounds is
    // not choosing a slot, and if you want to keep what you are hearing,
    // Send to Seven has a destination flow that recalls properly.
    //
    // Snapshot the effects the player is running first. The instrument keeps
    // them across 0x46 (measured), so this is what the panel must go on
    // showing.
    const keptChain = audition.liveParams();
    const sent = await window.sevenAPI.midi.auditionSound(name);
    if (!sent || !sent.ok) {
      return SevenModal.confirm({
        title: 'Cannot try that sound',
        body: (sent && sent.error) || 'That sound could not be loaded.',
        confirmLabel: 'OK',
        tone: 'is-warning',
      });
    }

    carouselAt = null;
    liveSound = soundList.find((x) => x.name === name) || null;
    // Drift from the moment the instrument differs from what the slot stores —
    // the save instructions belong here, not one parameter edit later. The
    // comparison is against the file's sound, so choosing the original one
    // again clears it without anything having to remember that you did.
    // THE EFFECTS SURVIVE THE SWAP, and the working copy has to say so.
    //
    // The runner now sends the sound alone, so the instrument keeps whatever
    // chain it was already running. But beginLive() rebuilds the working copy
    // from the PATCH FILE, which would put the file's effects on screen while
    // the instrument plays the player's — the panel lying about the thing it
    // is there to show.
    //
    // So the values the player had are carried across explicitly. They are the
    // app's own belief about the buffer from a moment ago, and nothing has
    // been sent that could have changed them.
    //
    // Nothing but the sound was sent, so the effects the player had are still
    // the effects the instrument is running.
    // WITH NOTHING SELECTED THERE IS NO SNAPSHOT, SO ASK THE INSTRUMENT.
    //
    // `liveParams()` answers null when no session is open — and browsing the
    // carousel from an empty setlist, or from anything else with no patch
    // behind it, is exactly that state. The spread below then turned null
    // into `{}` and carried nothing, so the pane drew the FILE's chain while
    // the instrument ran the player's: three of six section switches showing
    // OFF with the Seven playing them (measured 16 Nov 2026,
    // test/ui/scenarios/fx-chain-hangover.js).
    //
    // THE WHOLE CHAIN, NOT THE SIX SWITCHES (Daniel, 16 Nov). With switches
    // only a block renders "PHASER · ON · Level 44" — the ON read from the
    // instrument and true, the Phaser and the 44 still the file's. Today the
    // OFF pill makes the whole block read as not-in-play so the numbers
    // beside it are ignored; the moment it says ON they are believed. A block
    // honest about running and wrong about what it is running is a worse lie
    // than a visibly stale one, not a smaller one.
    //
    // ONCE PER SESSION, NOT PER STEP. Turning the wheel calls nothing — only
    // CHOOSING reaches here — and a session opens on the choice, so the next
    // one has a snapshot to carry and never reaches this branch. Confirmed on
    // hardware: 39 live rows after the first choice.
    //
    // AFTER THE SEND, DELIBERATELY. The instrument keeps its effects across
    // `0x46` (measured 2026-08-09, read-back verified), so reading before or
    // after gives the same values — and reading first would make the sound
    // itself wait ~500ms on a control whose whole job is browsing.
    const chain = keptChain || await readChainFromInstrument();
    audition.beginLive({ soundName: name, params: { ...(chain || {}) } });
    renderDetail();
    // Land the choice on the freshly rendered face — the old one is gone.
    const front = document.querySelector('[data-carousel] .is-front');
    if (front) {
      startSampledArrival(front, name);
    }
  }



  // ---- Arrow keys walk whichever list you last touched --------------------
  // The instrument's own rows recall as you land on them, exactly as clicking
  // does — but a held arrow key repeats, and a recall per repeat would be a
  // burst of Program Changes at the Seven. So the SELECTION moves at once and
  // the recall follows the last one, once you stop.
  let recallTimer = null;
  const RECALL_SETTLE_MS = 320;

  function moveBankSelection(dir) {
    const here = deviceSel && deviceSel.bank === bankIndex ? deviceSel.preset : null;
    const next = here == null ? (dir > 0 ? 0 : 7) : here + dir;
    if (next < 0 || next > 7) return; // stop at the ends: a bank is 8 slots
    deviceSel = { bank: bankIndex, preset: next };
    setLastTouched('device');
    resetCollapsed();
    renderAll();
    const row = listEl.querySelector(`.patch-row[data-index="${next}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
    clearTimeout(recallTimer);
    recallTimer = setTimeout(() => {
      const b = next === null ? 0 : deviceSel.bank;
      expectSlotRead(b, next);
      audition.recallOnDevice(b, next);
    }, RECALL_SETTLE_MS);
  }

  function moveLibrarySelection(dir) {
    // The DOM gives the ORDER — grouped and filtered exactly as displayed —
    // and nothing else. The move itself goes through the same function a click
    // does, rather than dispatching a fake click and hoping the re-render has
    // not replaced the node underneath it.
    // BOTH kinds of patch row. A setlist's slots are `.lib-slot`, not
    // `.lib-row.lib-patch`, so this found nothing at all inside a setlist and
    // the arrows did nothing there (Daniel, 2026-08-14) — while line for line
    // below, `inSetlist` already expected to be walking them. `[data-file]`
    // is what makes a slot a patch: an empty slot has no file, and a missing
    // one has nothing to select.
    const rows = [...document.querySelectorAll(
      '#library .lib-row.lib-patch, #library .lib-slot[data-file]'
    )];
    if (!rows.length) return;
    const at = rows.findIndex((r) => r.classList.contains('selected'));
    const next = rows[at < 0 ? (dir > 0 ? 0 : rows.length - 1) : at + dir];
    if (!next) return;
    const entry = libEntries.find(
      (e) => e.file === next.dataset.file && (e.patchIndex || 0) === (Number(next.dataset.pi) || 0)
    );
    if (!entry) return;
    // The SLOT, when the row is one: two slots can hold the same file, and
    // without this the highlight lands on every slot that shares it.
    const slot = next.dataset.slot != null ? Number(next.dataset.slot) : null;
    libView.select(entry, { slot });  // the highlight, now, with no round trip
    next.scrollIntoView({ block: 'nearest' });
    selectLibraryEntry(entry, { inSetlist: !!next.closest('.lib-slot'), slot });
  }

  // Left and right walk the bank tabs, the way up and down walk the presets
  // inside one. Navigation only, exactly like clicking a tab: browsing banks
  // changes no selection and sends the instrument nothing (Daniel, 2026-08-16).
  // It CLAMPS rather than wrapping — the tabs stand for four buttons on the
  // panel, and those do not wrap either.
  function moveBankTab(dir) {
    // Not while the tabs are off screen: with the library open full the tray
    // has no height, and stepping a bank nobody can see is a keypress that
    // appears to do nothing.
    if (!tabsEl.offsetParent) return false;
    const next = bankIndex + dir;
    if (next < 0 || next >= banks.length) return true; // at the end; still ours
    bankIndex = next;
    renderAll();
    return true;
  }

  // ---- Who owns the arrow keys ---------------------------------------------
  //
  // WHICH LIST OWNS THE ARROW KEYS: the one on screen. Derived from the tab.
  //
  // THREE ANSWERS BECAME ONE, and the history is why that matters. It was
  // `lastTouched` twice and broke twice — first as a gate that was never true
  // (opening a backup run is not "selecting", so the flag stayed 'device'
  // while a run filled the screen), then as a gate that never reset: once you
  // had clicked a patch, left/right were swallowed for as long as the library
  // stayed open, and up/down kept driving the library's selection, auditioning
  // a different patch on the instrument on every press, while the list you
  // were watching never moved (Daniel, on 1.4.0, 2026-08-20).
  //
  // The fix after that was FOCUS: read from the DOM at press time, at region
  // level, with "a closed library owns nothing" as a special case. It was
  // right for a screen holding two regions at once, and it had a special case
  // precisely because two regions could both be present while only one was
  // usable.
  //
  // With four tabs there is exactly ONE navigable list on screen, so the
  // question "which region is this keypress for" has a single derivable
  // answer and no case left to get wrong. Deliberately NOT kept alongside the
  // focus answer: two answers to "who owns the arrows" is the bug class
  // itself, and adding this one on top would make three states to reason
  // about instead of one (Daniel, 14 Nov 2026).
  //
  // It is still derived at press time and still never remembered — the tab is
  // read from the same state the markup renders from, so nothing can drift.
  const focusedRegion = () => (view === 'seven' ? 'bank-region' : 'library');

  document.addEventListener('keydown', (e) => {
    const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
    const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    if (!vertical && !horizontal) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    // A dialog owns the keyboard while it is up — including the picker, where
    // the arrows belong to the grid.
    if (document.querySelector('.seven-modal-overlay, .pick-overlay')) return;
    if (horizontal) {
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      // The library was the last thing touched, so its list owns the arrows.
      // An open backup answers them with its own bank tabs (SEVEN_BANK_TABS);
      // anywhere else in the library they still mean nothing, and swapping the
      // instrument's bank behind an open library would move something the
      // reader is not looking at.
      // An OPEN BACKUP answers first, whatever was touched last. Gating this on
      // lastTouched looked right and did nothing: opening a run is not
      // "selecting" anything, so lastTouched was still 'device' and the arrows
      // walked the instrument's tabs while a backup filled the screen
      // (Daniel, 2026-08-20). moveBackupBank answers false unless its tabs are
      // actually visible — flag on, a run open, no search — so this claims the
      // keys only in the one state where they obviously belong to it.
      // The library answers only when you are working IN it. An open backup's
      // bank tabs are the one thing there that left/right mean something to.
      if (focusedRegion() === 'library') {
        if (libView.moveBackupBank && libView.moveBackupBank(dir)) e.preventDefault();
        return;
      }
      if (moveBankTab(dir)) e.preventDefault();
      return;
    }
    e.preventDefault();
    const dir = e.key === 'ArrowDown' ? 1 : -1;
    // Same rule, same source of truth. ownsVerticalArrows still asks whether
    // the library has a list worth driving — an open run or setlist with rows
    // on screen — but it is asked ONLY when you are working in the library. On
    // its own it claimed up/down for as long as a run stayed open, whatever
    // you were looking at.
    if (focusedRegion() === 'library'
        && libView.ownsVerticalArrows && libView.ownsVerticalArrows()) {
      moveLibrarySelection(dir);
      return;
    }
    if (focusedRegion() === 'library') moveLibrarySelection(dir);
    else moveBankSelection(dir);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'z' && e.key !== 'Z') return;
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
    // Inside a text field the platform's own undo is the right one — a rename
    // in progress should undo characters, not the last thing the app did.
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    e.preventDefault();
    runUndo();
  });

  // ---- Notes strip ----------------------------------------------------------
  //
  // THE HALF THAT WAS NEVER WRITTEN. The main process has answered
  // `notes:latest` since 2026-08-10 and nothing ever called it, so the strip
  // could not appear for anybody — and because its absence is also its normal
  // state, ten days passed without a sign (Daniel, 2026-08-20).
  //
  // ONCE, AT LAUNCH. A blog post is not urgent; polling would be a background
  // network call in an app whose only other network call is the updater. If it
  // is missed today it is there on the next launch, because "seen" is the URL
  // that was dismissed, not a date that expires.
  //
  // Every decline is silent to the user and logged with its reason in the main
  // process. Someone opening the app to back up presets never learns that a
  // blog was unreachable.
  async function showNotesStrip() {
    const strip = document.getElementById('notes-strip');
    const openBtn = document.getElementById('notes-strip-open');
    const closeBtn = document.getElementById('notes-strip-close');
    if (!strip || !openBtn || !closeBtn) return;

    let latest;
    try {
      latest = await window.sevenAPI.notes.latest();
    } catch {
      return; // the main process has already said why
    }
    if (!latest || !latest.ok || latest.seen || !latest.title) return;

    openBtn.textContent = `New in Notes — ${latest.title}`;
    openBtn.title = latest.title;
    strip.hidden = false;

    // Following it counts as having been told: it must not be waiting again
    // on the next launch.
    const done = () => {
      strip.hidden = true;
      window.sevenAPI.notes.dismiss(latest.url);
    };
    openBtn.addEventListener('click', () => {
      window.sevenAPI.notes.open(latest.url);
      done();
    });
    closeBtn.addEventListener('click', done);
  }
  showNotesStrip();

  window.sevenAPI.onViewCommand((msg) => {
    if (msg && msg.type === 'undo') runUndo();
  });

  // Walks the player through a transfer: one preset, one hold, one confirm.
  // Nothing here advances on a timer — only the player can see the panel.
  // The runner recalls each target slot on the instrument before it loads it,
  // so the Seven's own bank and preset LEDs land on the button the modal is
  // pointing at. Those Program Changes come back to us as events; this flag
  // keeps them from being read as the player reaching for the panel.
  let transferRunning = false;
  // Set while a step is waiting: the runner tells us when it has SEEN the hold
  // land on the instrument, and that resolves the same wait the button does.
  let transferStored = null;

  // The preset the walk moves to after `slot`, from the plan the runner already
  // made. Knowing it up front is what lets the picture move the moment the
  // player says they held the button, rather than after the next patch has
  // finished loading.
  function nextTransferSlot(slots, after) {
    for (let i = after + 1; i < slots.length; i++) {
      const a = slots[i].action;
      if (a === 'send' || a === 'send-sound') return slots[i];
    }
    return null;
  }

  // ONE modal for the whole walk. Eight presets is one task, not eight
  // questions, and closing the dialog between them made the app flash at
  // someone standing at the instrument with both hands busy. So the dialog
  // stays and the picture moves: the highlight and the HOLD legend travel to
  // the next button, which is the move the player's own hand is about to make.
  // `slots` is the runner's plan, which already knows the first target — so the
  // dialog can open on it BEFORE the instrument is touched. Loading a patch is
  // a recall plus ~110 verified writes, and doing that behind a closed dialog
  // left a second of nothing happening between "Send to Bank 3" and the walk
  // appearing. Now the walk appears at once, showing the button you are about
  // to hold, with its actions inert until the patch is actually there.
  async function transferWalk(slots, bank) {
    const firstSlot = nextTransferSlot(slots, -1);
    if (!firstSlot) return transferDone(await window.sevenAPI.transfer.next());
    // A picture of the panel rather than a sentence about it: the player is
    // looking at the instrument, and "hold THAT one" is a location, not a
    // fact. The bank LED and the button both light where they will light.
    const modal = SevenModal.open({
      title: 'Send to Seven',
      bodyHtml:
        '<p class="tx-step-name"></p>' +
        '<p class="tx-step-hear">(you can hear it now)</p>' +
        '<p class="tx-step-where"></p>' +
        // THE SAME DRAWING THE CHOOSER USES. This was a second panel —
        // src/panel-mini.js, its own SVG built in JS, its own coordinates,
        // its own flatter caps — and that is how it came to be missing the
        // BANK button for eleven days: nothing compared the two, because
        // there was nothing that could. The hold screen now shows the
        // instrument's own artwork, at the `hold` stage.
        //
        // NO BOTTOM BRACKETS here: those caption what is being CHOSEN, and
        // nothing is being chosen at a hold.
        SevenModalPanel.buildPanel(window.sevenAPI.getPanelSvg(), { brackets: false }) +
        // ONE SLOT, TWO FACES, and the slot is as tall as the taller of them.
        //
        // These used to be two paragraphs that were HIDDEN on a skipped preset,
        // so the modal shrank and grew as the walk stepped through. Daniel ran
        // a bank send where seven of eight already matched and could not follow
        // what was happening — not because the app was silent, but because the
        // box moved under the words and his eye could not hold onto them.
        //
        // Both faces sit in the same grid cell, so the row is the height of the
        // taller one and neither state can collapse into it. Same principle as
        // the instrument picture's slot: reserve the space, do not let the
        // content drive the box.
        '<div class="tx-slot">' +
          // THE HOLD INSTRUCTION, from the one place it is written
          // (modal-panel.js). The save flow shows the same thing for the same
          // act, and two copies of an instruction drift.
          '<div class="tx-face" data-face="hold">' +
            SevenModalPanel.holdFaceHtml() +
          '</div>' +
          '<div class="tx-face is-off" data-face="skip">' +
            // DELIBERATELY THE SAME SENTENCE as the subtitle under the patch
            // name. The player's eye is on the panel, not the header, and this
            // is the line they will actually read (Daniel, 2026-08-22).
            '<p class="tx-note tx-skip-line"></p>' +
            // The part that was missing: that the dialog is about to move on by
            // itself. Without it a modal advancing unasked reads as the app
            // doing something unexplained.
            '<p class="tx-note tx-aside">auto-advancing</p>' +
          '</div>' +
        '</div>',
      confirmLabel: 'Held it — next',
      denyLabel: 'Stop',
      cancelLabel: 'Stop',
      tone: 'is-transfer',
    });
    const panel = modal.body.querySelector('svg.modal-panel');
    // Where the walk is pointing. setBank and setPreset are both called every
    // time: a walk is one bank today, but the picture should not be the thing
    // that assumes it.
    const pointAt = (b, preset) => {
      if (!panel) return;
      SevenModalPanel.setBank(panel, b);
      SevenModalPanel.setPreset(panel, preset);
      SevenModalPanel.setStage(panel, 'hold');
    };
    pointAt(bank, firstSlot.slot + 1);
    const nameEl = modal.body.querySelector('.tx-step-name');
    const whereEl = modal.body.querySelector('.tx-step-where');
    const hearEl = modal.body.querySelector('.tx-step-hear');
    const holdFace = modal.body.querySelector('.tx-face[data-face="hold"]');
    const skipFace = modal.body.querySelector('.tx-face[data-face="skip"]');
    const skipLine = modal.body.querySelector('.tx-skip-line');
    // is-off hides a face WITHOUT removing it from the grid, so the slot keeps
    // the height of the taller one either way.
    //
    // The press-the-picture correction is wired from modal-panel.js, beside the
    // instruction it corrects. resetHoldLine puts the standing instruction back
    // at the next preset.
    const holdLine = modal.body.querySelector('.tx-hold-line');
    const resetHoldLine = SevenModalPanel.wireHoldHint(panel, holdLine);

    const showFace = (which) => {
      holdFace.classList.toggle('is-off', which !== 'hold');
      skipFace.classList.toggle('is-off', which !== 'skip');
    };

    // A slot the instrument already holds needs no hold — the runner read all
    // 110 parameters back and they match. Say so plainly and move on by
    // itself: the alternative is a dialog asking for a three-second hold that
    // would change nothing, which is what stalled Daniel twice on preset 6.
    const showAlreadyThere = (step) => {
      nameEl.textContent = step.name || '';
      whereEl.textContent = `Bank ${step.bank} · Preset ${step.preset}`;
      pointAt(step.bank, step.preset);
      hearEl.textContent = step.instruction; // "Preset 6 already holds this patch."
      skipLine.textContent = step.instruction;
      showFace('skip');
    };
    const showHoldAgain = () => {
      hearEl.textContent = '(you can hear it now)';
      showFace('hold');
    };
    // textContent, not markup: patch names come off disk and the device.
    const showStep = (bank, preset, name) => {
      nameEl.textContent = name || '';
      whereEl.textContent = `Bank ${bank} · Preset ${preset}`;
      pointAt(bank, preset);
      // A new preset is a new instruction: the correction belongs to the press
      // that earned it, not to the rest of the walk.
      resetHoldLine();
    };

    // The plan's version of the first step, on screen immediately; the runner's
    // version replaces it the moment the patch has actually landed.
    showStep(bank, firstSlot.slot + 1, firstSlot.name);
    modal.busy(true);
    let step = await window.sevenAPI.transfer.next();
    modal.busy(false);
    if (!step || step.type === 'transfer-done') return await transferDone(step, modal);
    showStep(step.bank, step.preset, step.name);
    // Every exit is `await`ed rather than returned: in an async function the
    // finally below runs the moment a return EXPRESSION is evaluated, which
    // would close the dialog out from under the report being written into it.
    try {
      for (;;) {
        // Nothing to hold: shown for long enough to read, then the walk moves
        // on without asking. next(), never confirm() — the player stored
        // nothing here and the report must not say they did.
        if (step && step.alreadyThere) {
          showAlreadyThere(step);
          await new Promise((r) => setTimeout(r, 1400));
          showHoldAgain();
          modal.busy(true);
          step = await window.sevenAPI.transfer.next();
          modal.busy(false);
          if (!step || step.type === 'transfer-done') return await transferDone(step, modal);
          showStep(step.bank, step.preset, step.name);
          continue;
        }
        // Two ways forward, and the instrument usually wins: the button, or the
        // Seven telling us the preset changed under the player's hand. Neither
        // is a timer. modal.action() is idempotent, so losing this race and
        // asking again on the next pass reuses the same pending click.
        const seen = new Promise((resolve) => { transferStored = resolve; });
        let byInstrument = false;
        const go = await Promise.race([
          modal.action(),
          seen.then(() => { byInstrument = true; return true; }),
        ]);
        transferStored = null;
        // The instrument answered, so the button's wait is stale. Dropping it
        // is what stops a habitual click landing on the NEXT preset and
        // recording it as held when it never was.
        if (byInstrument) modal.clearPending();
        if (!go) return await transferDone(await window.sevenAPI.transfer.cancel(), modal);
        // Move to the next button first, then load it. The player is already
        // reaching; the picture should be where they are going, not where they
        // were, for the second it takes to send a patch.
        const ahead = nextTransferSlot(slots, step.slot);
        if (ahead) showStep(step.bank, ahead.slot + 1, ahead.name);
        modal.busy(true);
        // Which answer arrived is part of what gets recorded: the report
        // distinguishes what the Seven showed us from what the player told us.
        step = await window.sevenAPI.transfer.confirm(byInstrument);
        modal.busy(false);
        if (!step || step.type === 'transfer-done') return await transferDone(step, modal);
        // Reconcile with what the runner actually did — the plan is a guess
        // about the future and the report is not.
        showStep(step.bank, step.preset, step.name);
      }
    } finally {
      // A four-second timer outliving the dialog would write into nodes that
      // are gone. Harmless, and exactly the kind of thing that stops being
      // harmless the day somebody reuses the class name. resetHoldLine clears
      // it — the timer belongs to wireHoldHint now.
      resetHoldLine();
      modal.close();
    }
  }

  // The end of the walk, shown IN the walk's own dialog. The report is the last
  // step of the thing you just did, not a new conversation about it — so the
  // panel picture and the step fade out and this fades in, in the same frame.
  async function transferDone(report, modal) {
    transferRunning = false;
    if (!report) return;
    // The summary itself is in src/transfer-summary.js, pure and string-out,
    // because two of its three shapes cannot be produced by hand: a run where
    // every slot already held its patch, and a ONE-SLOT SETLIST, which has to
    // read as a bank send rather than a single one. Reaching either from the
    // UI means writing to somebody's instrument.
    const bodyHtml = SevenTransferSummary.body(report);
    // report.note — "listed as stored because you confirmed the hold" — is
    // deliberately NOT shown. It was written when a hold could only be taken on
    // the player's word; now the walk mostly advances because the instrument
    // broadcast the changed preset, which is evidence rather than a claim. The
    // caveat still holds for a slot advanced by the button, but the distinction
    // costs more to explain than it is worth on screen. It stays on the report
    // object for anything that wants the fine print.
    // One name for the action, so its ending carries the same word.
    const title = SevenTransferSummary.title(report);
    const tone = report.error ? 'is-warning is-transfer' : 'is-transfer';

    if (modal) {
      await modal.replace({ title, bodyHtml, confirmLabel: 'Done', tone });
      await modal.action();
      modal.close();
      // The summary is gone; now, and only for a run that finished.
      if (!report.error && !report.cancelled) await maybeAsk();
    } else {
      // No dialog to reuse (nothing reaches this today; kept so a future caller
      // that reports without a walk still says the same things).
      await SevenModal.confirm({ title, bodyHtml, confirmLabel: 'Done', tone });
    }
    await refreshLibrary();
  }

  // ---- Panel strip (inline SVG so element ids are addressable) -------------
  const panelStrip = document.getElementById('panel-strip');
  panelStrip.innerHTML = window.sevenAPI.getPanelSvg(); // keeps class="readonly"

  // Panel knob → effects section. Navigation only: clicking a knob reveals and
  // highlights the section it controls; it never changes a value. Preset/bank
  // buttons are patch selection and are not part of this mapping.
  const KNOB_TO_SECTION = {
    'knob-volume': 'efx_veq',
    'knob-bass-mid': 'efx_veq',
    'knob-treble-midf': 'efx_veq',
    'knob-reverb': 'efx_rev',
    'knob-fx1': 'efx_fx1',
    'knob-fx2': 'efx_fx2',
    'knob-amp-drive': 'efx_amp',
    'knob-pad': 'efx_pad',
  };
  const SECTION_TO_KNOBS = {};
  for (const [knob, group] of Object.entries(KNOB_TO_SECTION)) {
    (SECTION_TO_KNOBS[group] = SECTION_TO_KNOBS[group] || []).push(knob);
  }
  // Mapped knobs get the nav-knob class: it re-enables pointer events (the
  // strip stays readonly otherwise) and carries the cursor/hover affordance.
  for (const id of Object.keys(KNOB_TO_SECTION)) {
    const el = panelStrip.querySelector(`#${id}`);
    if (el) el.classList.add('nav-knob');
  }

  // Three distinct cues (keep them distinct — docs/DESIGN.md):
  //   amber glow on a knob  = effect is on (patch data; not yet implemented)
  //   accent ring on a knob = its section is expanded (view state, persistent)
  //   brief accent tint     = you just opened this section (transient ~1.2s)

  // Persistent expanded-state rings: a knob wears the accent ring while its
  // section is open. Recomputed from `collapsed`, never from clicks directly.
  function updateKnobRings() {
    for (const [group, knobs] of Object.entries(SECTION_TO_KNOBS)) {
      for (const id of knobs) {
        const el = panelStrip.querySelector(`#${id}`);
        if (el) el.classList.toggle('nav-ring', !collapsed[group]);
      }
    }
  }

  // Transient open-confirmation tint, fading over ~1.2s. Animation-driven;
  // restart cleanly if the section is re-opened mid-fade.
  const tintTimers = {};
  function flashTint(el, group) {
    el.classList.remove('nav-flash');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('nav-flash');
    clearTimeout(tintTimers[group]);
    tintTimers[group] = setTimeout(() => el.classList.remove('nav-flash'), 1200);
  }

  // BRING A JUST-OPENED SECTION INTO VIEW — AFTER IT HAS ROOM TO BE IN.
  //
  // THE TIMING IS THE WHOLE THING, and getting it wrong is silent. The body
  // animates `grid-template-rows: 0fr -> 1fr` over 180ms, so at the moment the
  // class is toggled the pane's scrollHeight STILL EQUALS its clientHeight —
  // there is nowhere to scroll yet. A scrollIntoView issued there is not
  // ignored, it SUCCEEDS at scrollTop 0, and by the time the section has
  // height the scroll is long finished. Measured 18 Nov 2026: opening the
  // Expression Pedal tray gave `scrollTop 0 -> 0 of 86`, with the contents
  // ending 57px below the pane.
  //
  // Waiting also makes the measurement exact rather than predicted, so this
  // asks the plain question — is any of it outside the pane — against the real
  // rect.
  //
  // transitionend AND A TIMER, because a cancelled transition never fires one
  // (the same hazard view-anim.js guards for modals, and for the same reason:
  // the tray that fails to arrive is the bug). Whichever comes first wins, and
  // `once` makes the second a no-op.
  function scrollSectionIntoView(el) {
    const body = el.querySelector('.fx-body');
    const reduced = SevenViewAnim.reducedMotion();
    const go = () => {
      const dr = detailEl.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      if (er.top >= dr.top && er.bottom <= dr.bottom) return;   // already whole
      // BLOCK: 'START' — "anchor down to that tray" (Daniel, 18 Nov 2026).
      // 'nearest' does the smallest scroll that satisfies the test, which for
      // a tall section leaves its header at the bottom edge and most of it
      // still below. Anchoring the top is also the same answer however the
      // tray was opened, by its own header or by a knob on the panel strip.
      // The browser clamps it, which is what makes the LAST section behave:
      // it comes up as far as there is room for and no further.
      el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    };
    if (reduced || !body) { go(); return; }
    let done = false;
    const once = () => {
      if (done) return;
      done = true;
      body.removeEventListener('transitionend', once);
      go();
    };
    body.addEventListener('transitionend', once);
    setTimeout(once, 260);
  }

  // Single path for all expand/collapse changes: keeps the `collapsed` map and
  // the DOM class in sync, animates via CSS (no re-render), and applies the
  // open cues. Closing is plain — no highlight.
  function setSectionCollapsed(group, isCollapsed, opts = {}) {
    collapsed[group] = isCollapsed;
    const el = detailEl.querySelector(`.fx-section[data-group="${group}"]`);
    if (el) {
      el.classList.toggle('collapsed', isCollapsed);
      if (!isCollapsed) {
        if (opts.scroll) scrollSectionIntoView(el);
        if (opts.tint !== false) flashTint(el, group);
      }
    }
    updateKnobRings();
  }

  // Knob click TOGGLES its section (even when bypassed). Opening scrolls it
  // into view if needed. Values never change.
  function navToSection(group) {
    setSectionCollapsed(group, !collapsed[group], { scroll: true });
  }

  // BANK acts on mousedown, hardware-like: the bank advances and the LEDs
  // update at press time. The press VISUAL (.bank-pressed inversion) holds for
  // a minimum ~150ms so a quick click reads as intentional rather than a
  // glitch; held longer, it stays until release (window mouseup, so dragging
  // off the button still releases it).
  const BANK_MIN_PRESS_MS = 150;
  let bankPressedAt = 0;
  let bankReleaseTimer = null;
  panelStrip.addEventListener('mousedown', (e) => {
    const hit = e.target.closest('[data-hit="bank"]');
    if (!hit) return;
    const g = hit.closest('g');
    clearTimeout(bankReleaseTimer);
    g.classList.add('bank-pressed');
    bankPressedAt = performance.now();
    // Navigation only — the device selection is untouched until a preset is
    // pressed (mirrors the hardware's pending-bank behaviour loosely).
    bankIndex = (bankIndex + 1) % banks.length;
    renderAll();
  });
  window.addEventListener('mouseup', () => {
    const g = panelStrip.querySelector('g.bank-pressed');
    if (!g) return;
    const held = performance.now() - bankPressedAt;
    const remaining = Math.max(0, BANK_MIN_PRESS_MS - held);
    clearTimeout(bankReleaseTimer);
    bankReleaseTimer = setTimeout(() => g.classList.remove('bank-pressed'), remaining);
  });

  // Panel buttons drive the same state as the tabs/list below; preset buttons
  // select directly.
  panelStrip.addEventListener('click', (e) => {
    const knob = e.target.closest('[id^="knob-"]');
    if (knob && KNOB_TO_SECTION[knob.id]) {
      navToSection(KNOB_TO_SECTION[knob.id]);
      return;
    }
    const preset = e.target.closest('[id^="preset-"]');
    if (preset) {
      const n = Number(preset.id.replace('preset-', ''));
      if (n >= 1 && n <= 8) {
        deviceSel = { bank: bankIndex, preset: n - 1 };
        // Same act as clicking the slot in the list, so it does the same
        // thing: these buttons are a PICTURE OF THE PANEL, and pressing the
        // panel moves the instrument. They only moved the app's selection,
        // which left the app showing one preset while the Seven played
        // another (Daniel, 2026-08-13).
        carouselAt = null;
        liveSound = null;
        setLastTouched('device');
        resetCollapsed();
        renderAll();
        expectSlotRead(deviceSel.bank, deviceSel.preset);
    audition.recallOnDevice(deviceSel.bank, deviceSel.preset);
      }
    }
  });

  function setLed(id, on) {
    const el = panelStrip.querySelector(`#${id}`);
    if (el) el.classList.toggle('on', on);
  }

  function updatePanelLeds() {
    // Preset LEDs follow the device selection, and only while its bank is
    // the one displayed (same rule as the list rows).
    const sel = deviceSel && deviceSel.bank === bankIndex ? deviceSel.preset : -1;
    for (let b = 1; b <= 4; b++) setLed(`led-bank-${b}`, b - 1 === bankIndex);
    for (let p = 1; p <= 8; p++) setLed(`led-preset-${p}`, p - 1 === sel);
    // Preset button fills follow the LEDs.
    for (let p = 1; p <= 8; p++) {
      const btn = panelStrip.querySelector(`#preset-${p} .btn`);
      if (btn) btn.classList.toggle('on', p - 1 === sel);
    }
    updateFxLeds();
  }

  // THE FX MODE LEDS FOLLOW THE PATCH. The panel drawing has carried
  // led-fx1-0..3 and led-fx2-0..3 since the first Electron shell on
  // 2026-07-31, and until now nothing in src/ ever referenced them — the
  // artwork was there and the wiring never was. Selecting Delay in FX2 lit
  // nothing, because there was no code to light it.
  //
  // The mapping is the DEVICE'S OWN enum labels, not an assumption:
  //   fx1_md 0..3  Mono Tremolo, Stereo Panner, LFO Wha-Wha, Pedal Wha-Wha
  //   fx2_md 0..3  Chorus, Phaser, Flanger, Delay
  // which is the panel's TREM / PAN / A-WHA / P-WHA and
  // CHORUS / PHASER / FLANGER / DELAY, index for index.
  //
  // OFF DARKENS THEM ALL. The switch and the mode are one binding: an unlit
  // row says the effect is not running, which is what the hardware shows, and
  // a mode LED glowing under a switched-off effect would be the panel
  // claiming something the instrument is not doing.
  //
  // It lives INSIDE updatePanelLeds rather than beside it, so every path that
  // repaints the panel gets it without anyone remembering to add a fourth
  // call — the same reasoning as the comment on dressParamSelects.
  function updateFxLeds() {
    const patch = shownPatch();
    for (const fx of [1, 2]) {
      const on = !!patch && patch.params[`fx${fx}_sw`] === 1;
      const mode = patch ? patch.params[`fx${fx}_md`] : null;
      for (let i = 0; i < 4; i++) setLed(`led-fx${fx}-${i}`, on && mode === i);
    }
  }

  // ---- Library list ---------------------------------------------------------
  const tabsEl = document.getElementById('bank-tabs');
  const listEl = document.getElementById('patch-list');
  const detailEl = document.getElementById('detail');

  // `bankLabel(i)` IS GONE (17 Nov 2026). It read `Bank ${banks[i].name}`
  // and had exactly one caller — the view field feeding the sound-engine
  // block's "Bank 1 · Preset 3" caption, which was removed the same day.
  // Deleted with it rather than left as a helper nothing calls: the one-line
  // grep this repo uses to find dead surfaces would have reported it
  // forever, and the string is trivially rebuilt if it is ever wanted.
  // Bank numbering still matches the hardware panel (1-4) everywhere it
  // appears; restore prompts name the physical button.

  // Bank 1 is Crumar's, and the Seven refuses writes to it. That used to be a
  // badge on all eight of its rows and on none anywhere else — a fact about
  // the bank, worn by the presets. It belongs on the tab, once
  // (Daniel, 2026-08-16). The lock is decoration for the label beside it, so
  // it is hidden from the accessibility tree and the tab keeps its own name.
  // Daniel's words, 2026-08-16, corrected to "cannot" on 16 Nov 2026 — and no
  // longer written here. ONE DEFINITION: save-plan.js owns the sentence and
  // every surface that states this fact reads it, so the tab lock, the save
  // dialog's note and the transfer runner's three refusals cannot drift into
  // three phrasings of one rule. They already had two.
  const BANK1_LOCK_TIP = SevenSavePlan.BANK1_LOCKED;
  const LOCK =
    '<svg class="bank-tab-lock" viewBox="0 0 12 14" width="10" height="12" aria-hidden="true" ' +
    'fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" ' +
    'stroke-linejoin="round"><rect x="1.7" y="6" width="8.6" height="7" rx="1.4"/>' +
    '<path d="M3.8 6V4.1a2.2 2.2 0 0 1 4.4 0V6"/></svg>';

  function renderTabs() {
    tabsEl.innerHTML = banks
      .map((b, i) => {
        const locked = b.name === '1';
        return `<button class="bank-tab${i === bankIndex ? ' active' : ''}` +
          `${locked ? ' is-locked' : ''}" data-bank="${i}" type="button"` +
          `${locked ? ` title="${BANK1_LOCK_TIP}"` : ''}>` +
          `<span class="bank-tab-label">Bank ${b.name}</span>${locked ? LOCK : ''}</button>`;
      })
      .join('');
  }

  function renderList() {
    // The device selection shows only when its bank is the one displayed —
    // and it shows even while a library patch is ALSO selected (intended).
    // A slot with no backup renders honestly unknown; it is still selectable
    // (the selection is a POSITION on the hardware, not the patch data).
    const bank = banks[bankIndex];
    const sel = deviceSel && deviceSel.bank === bankIndex ? deviceSel.preset : -1;
    listEl.innerHTML = bank.patches
      .map((p, i) =>
        p && i === bankRenaming
          // The input prefills with what the ROW shows, not the stored name.
          // A backup's stored name is "Bank 4 Preset 1 — Tine Piano"; handing
          // that back means deleting a prefix you never saw before you can
          // type. Accepting it unchanged simply drops the prefix — no
          // information is lost, since bank and preset live in `origin`.
          ? `<div class="patch-row selected" data-index="${i}">` +
            `<span class="patch-num">${i + 1}</span>` +
            `<input class="lib-rename-input bank-rename" type="text" spellcheck="false" ` +
            `value="${String(p.name).replace(/"/g, '&quot;')}">` +
            `</div>`
          : p
          // THE SLOT NO LONGER HOLDS WHAT THE BACKUP RECORDED, and the app
          // learned it for free from the recall the click already sent. The
          // BACKUP'S NAME COMES OFF THE ROW: the Seven stores no names, so
          // there is no way to know what this slot is called now, and leaving
          // the old one there would be a claim the app cannot support. The
          // SOUND is known — it is what the broadcast carried — so it is shown
          // where a row's sound already has a place.
          ? (slotVerdict(bankIndex, i) === 'changed'
            ? `<button class="patch-row is-changed${i === sel ? ' selected' : ''}" data-index="${i}" type="button" ` +
              `title="Your backup recorded “${esc(p.name)}” here. This slot now holds a different ` +
              `sound, so the app cannot know its name.">` +
              `<span class="patch-num">${i + 1}</span>` +
              `<span class="patch-name">Changed since backup</span>` +
              `<span class="patch-sound">${esc(verifiedSound(bankIndex, i) || '')}</span>` +
              `</button>`
            : R.renderPatchRow(p, i, sel, undefined, bankIndex + 1))
          : `<button class="patch-row empty-slot${i === sel ? ' selected' : ''}" data-index="${i}" type="button">` +
            `<span class="patch-num">${i + 1}</span>` +
            `<span class="patch-name">Not backed up</span>` +
            `</button>`
      )
      .join('');

    // ---- STEP 2: DRAW THE FRESHNESS -------------------------------------
    //
    // A slot the app has not heard from THIS SESSION is showing the past: a
    // backup record, which may or may not still be what the Seven holds. It
    // is drawn faded. Selecting it recalls it, the 0x45 names the sound,
    // recordSlotSound files it and renderList() runs again — so the row comes
    // up to full on its own, with no refresh path of its own to maintain.
    //
    // THE VERDICT COMES FROM src/ots-freshness.js, which is step 1 and is
    // where this decision is unit-tested. The rule drawn here is only
    // "from-backup is faded": a live-read row is current, and an EMPTY row is
    // not claiming anything about the past to be stale about — it already
    // says "Not backed up" in words.
    //
    // THE CLASS IS APPLIED AFTER THE MARKUP rather than threaded through
    // renderer.js's renderPatchRow: three of the four row shapes are built
    // here and one is built there, and a parameter added to the shared
    // renderer for a state only this list has would be the wrong place for
    // it.
    //
    // NO SHIMMER. 0bf1c9b carries a `pending` flag for the ~1.4s while the
    // parameters arrive, and drawing it would mean tracking liveParams per
    // slot — a second piece of session state to keep. It is not free, so it
    // is not here. Daniel, 16 Nov: "It's such a short period of time that the
    // FX chain will be wrong. Let's not over-engineer this."
    for (const row of listEl.querySelectorAll('.patch-row')) {
      const i = Number(row.dataset.index);
      const slot = bank.patches[i];
      const seen = verifiedSlots.get(`${bankIndex}:${i}`);
      const view = SevenOtsFreshness.slotView({
        backupName: slot ? slot.name : null,
        backupSound: slot ? slot.soundName : null,
        liveSound: seen ? seen.soundName : null,
      });
      // BANK 1 NEVER FADES. The fade says "this describes the past and may
      // have moved since". A factory bank cannot be stored to, so its record
      // is still current however old it is — fading it would be the same
      // false caveat the line above the rows just stopped making.
      row.classList.toggle('is-stale',
        view.state === 'from-backup' && !SevenOtsFreshness.bankIsFactory(bankIndex));
    }
  }

  let lastDetailKey = null;
  let lastSaveBar = false; // was the save block showing on the previous render?

  // THE CAPTION SITS BELOW THE PAINTED DRAWING, NOT BELOW THE BOX.
  //
  // `.car-count` was pinned to the box at `bottom: -2px`. The box is square
  // and the art is centred inside it by object-fit: contain, so how much empty
  // space there is under the drawing DEPENDS ON THE DRAWING: a landscape one
  // leaves letterboxing the caption can fall into, and a PORTRAIT one fills
  // the box top to bottom and leaves none at all.
  //
  // So the caption bit into the artwork on every portrait instrument —
  // bechstein_piano, venice, both uprights, reed — and had done since it was
  // written. carousel-caption reported it as a 0.8px overlap because it
  // happened to be measuring a 512x418 landscape drawing, and the red
  // CLEARED when the box went to 160 for the same accidental reason: the
  // letterbox grew past the caption's fixed offset. The cause moved out from
  // under the test rather than being fixed (Daniel, 18 Nov 2026).
  //
  // CSS CANNOT EXPRESS THIS — there is no selector for the painted area under
  // object-fit — so the offset is computed from the image's natural ratio,
  // which is the same arithmetic the scenario already does to measure it.
  const CAPTION_GAP = 2;
  function placeCaption() {
    const cap = detailEl.querySelector('.car-count');
    const img = detailEl.querySelector('.engine-carousel .car-face.is-front img');
    if (!cap || !img) return;
    const box = detailEl.querySelector('.engine-carousel');
    if (!box) return;
    const side = box.getBoundingClientRect().height;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    // NOT LOADED YET MEANS NOT MEASURABLE. Placing it on a guess would be the
    // same mistake one layer down, so wait for the image and re-place then.
    if (!nw || !nh || !side) {
      img.addEventListener('load', placeCaption, { once: true });
      return;
    }
    const scale = Math.min(side / nw, side / nh);
    const letterbox = (side - nh * scale) / 2;   // empty space under the art
    const capH = cap.getBoundingClientRect().height || 14.5;
    // `bottom` is measured up from the box's bottom edge; negative hangs below.
    cap.style.bottom = `${letterbox - capH - CAPTION_GAP}px`;
  }

  function renderDetail() {
    const patch = currentPatch();
    // A library patch has no bank position — the pos line is omitted. A
    // device patch shows ITS bank/preset (the selection's, not the tab's).
    const pos =
      lastTouched === 'library' && libSelected
        ? {
          // The same picture, the same gesture — but here it changes what the
          // FILE says, not what the instrument holds. No connection needed:
          // this is editing a patch on disk.
          canPickSound: { file: libSelected.file, patchIndex: libSelected.patchIndex || 0 },
          connected: isConnected(),
          sounds: soundList,
          carouselAt,
        }
        : deviceSel
          ? {
            // NO bankLabel/patchNumber. They existed solely to feed the
            // "Bank 1 · Preset 3" caption in the sound-engine block, which
            // was removed 17 Nov 2026 — and a view field with no reader is
            // what this repo calls the tell for an unfinished capability, so
            // they went with their consumer rather than sitting here looking
            // wired. Both are one line from deviceSel if ever wanted back.
            // Bank 1 is the factory presets and the app will not write there,
            // so the picture is not a control at all on those slots — it says
            // why on hover instead. A button that opens only to refuse is a
            // dead end dressed as an offer.
            //
            // Bank 1 included: hearing an instrument on a factory preset stores
            // nothing, and those eight are the ones a player most wants to try
            // things against. What Bank 1 cannot do is KEEP the result, and the
            // save controls say so rather than the picker refusing to open.
            canPickSound: { bank: deviceSel.bank + 1, preset: deviceSel.preset + 1 },
            connected: isConnected(),
            sounds: soundList,
            carouselAt,
          }
          : {};
    const emptyMsg =
      lastTouched === 'device' && deviceSel
        // Two statements, not one long line: what is missing, then what to do
        // about it (Daniel, 2026-08-13).
        ? `No backup for Bank ${deviceSel.bank + 1} · Preset ${deviceSel.preset + 1}\n\n` +
          'Connect to a Crumar Seven and click the “Back up Seven” button.'
        : 'Select a patch';
    // While a patch is live, the panel shows the WORKING copy — the values the
    // instrument currently holds, including edits not yet saved to disk.
    const live = audition.isLive();
    // ONE EXPRESSION FOR "THE PATCH AS SHOWN", shared with everything else
    // that has to agree with this pane. It was written out longhand here AND
    // in shownPatch() — the same three lines twice — and on 18 Nov 2026 a new
    // consumer reached for the wrong one: movePedalMark read currentPatch(),
    // got the FILE's exp_fn while the pane was rendering the working copy's,
    // and so disagreed with this render on every single CC message.
    let shown = shownPatch();
    // The buffer's own instrument wins while live: name, badge, illustration
    // and — through engineGroupFor — which engine's controls are shown.
    if (live && liveSound && shown) {
      shown = { ...shown, soundName: liveSound.name, sampled: !!liveSound.sampled };
    }
    // Every live edit re-renders this panel, and replacing its contents resets
    // its scroll — so editing a parameter halfway down threw the view back to
    // the top on every change. Hold the position across the swap; a genuine
    // change of patch starts at the top, which is what detailKey tracks.
    const key = `${lastTouched}:${(currentTarget() || {}).file || ''}:${patch && patch.name}`;
    const keepScroll = key === lastDetailKey ? detailEl.scrollTop : 0;
    // The save controls live INSIDE the sound engine column now, under the
    // bank line — above the whole panel they pushed both columns down, which
    // read as the layout breaking rather than something arriving
    // (Daniel, 2026-08-13). Only the parameters move.
    const saveBar = patch ? audition.renderBar(patch, live) : '';
    // The block is always there; what changes is whether it is LIVE. Animate
    // only on the change from quiet to live — every edit re-renders this
    // panel and a fresh node replays its animation, so without this the
    // controls would flare on every drag.
    const nowActive = !!patch && audition.saveIsActive();
    const saveBarNew = nowActive && !lastSaveBar;
    lastSaveBar = nowActive;
    detailEl.innerHTML = patch
      ? R.renderDetail(shown, {
        showRaw, collapsed, live, saveBar, saveBarNew, pedalPos, ...pos,
      })
      : `<div class="placeholder">${emptyMsg}</div>`;
    detailEl.scrollTop = keepScroll;
    lastDetailKey = key;
    updateKnobRings();
    dressParamSelects(detailEl);
    resumeSampledArrival();
    placeCaption();
    // LAST, because it decorates what was just painted. Every path that
    // repaints the panel goes through here, so nothing has to remember to
    // re-apply it.
    updatePanelReach();
  }

  // IS THE PANEL DESCRIBING SOMETHING THAT IS ON SCREEN?
  //
  // The detail panel can describe a patch that is not in the list you are
  // looking at — selected in Patches, then the Backups tab, and the right side
  // still describes it (Daniel, 2026-08-23).
  //
  // ONE RULE, ASKED OF THE DOM: is the row for the thing being described
  // rendered right now. Not a list of triggers. Tabs, bank tabs, search,
  // clearing search, selecting a search result and switching back are all the
  // same question, and none of them appears in this code — which is the point.
  // The same lesson as the arrow keys: a remembered flag cannot answer "where
  // am I now", because nothing that happens on screen updates it.
  //
  // Two containers, because the two regions identify their rows differently —
  // the library by file, the bank list by position. That is one lookup
  // expressed twice, not two rules: both ask "is this row here".
  function selectionOnScreen() {
    const target = currentTarget();
    if (!target) return true;          // nothing described, nothing to dim
    // BOOLEAN, not the entry. `lastTouched === 'library' && libSelected` is the
    // selected patch when it is set, and comparing an object against a boolean
    // below is always unequal — so everything read as "its list is not the one
    // showing" and nothing ever dimmed.
    const fromLibrary = lastTouched === 'library' && !!libSelected;
    // THE TWO REGIONS TRADE PLACES: opening the Library collapses "On the
    // Seven" to a strip and closing it hands the space back, so exactly one of
    // the two lists is on screen at any moment. Read from the app's own state
    // rather than measured, because the swap is ANIMATED — a box measured
    // during the slide answers for a layout that is on its way out.
    //
    // IF THE LIST THIS SELECTION CAME FROM IS NOT THE ONE SHOWING, nothing
    // dims. Hiding a whole region is not "you are looking at a different
    // list", and dimming there would put the panel's controls out of reach
    // whenever a tray moved — a behaviour change, where this is a visual cue
    // (Daniel, 2026-08-23: "not a behaviour change").
    if (fromLibrary !== (view !== 'seven')) return true;
    // Now the only question left, and it is the one the whole thing is about:
    // is the row for what is being described actually rendered. Tabs, bank
    // tabs, search and clearing search all answer it by themselves — a row
    // that is filtered out, on another tab or on another bank is simply not
    // there. None of those cases appears here, which is the point.
    if (fromLibrary) {
      return !!document.querySelector(
        `#library .lib-list [data-file="${CSS.escape(target.file)}"][data-pi="${libSelected.patchIndex || 0}"]`
      );
    }
    return !!deviceSel && deviceSel.bank === bankIndex
      && !!listEl.querySelector(`.patch-row[data-index="${deviceSel.preset}"]`);
  }

  let reachWasOut = false;
  function updatePanelReach() {
    const cols = detailEl.querySelector('.detail-cols');
    if (!cols) { reachWasOut = false; return; }
    const out = !selectionOnScreen();
    cols.classList.toggle('out-of-view', out);
    const existing = cols.querySelector('.panel-reach');
    if (!out) {
      if (existing) existing.remove();
      reachWasOut = false;
      return;
    }
    if (!existing) {
      const el = document.createElement('div');
      el.className = 'panel-reach';
      // Daniel's copy, and the arrow points at the list it is asking you to
      // use. aria-hidden on the arrow: it is the sentence that says this, and
      // a screen reader announcing "left arrow" adds nothing.
      el.innerHTML =
        '<svg class="reach-arrow" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" '
        + 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" '
        + 'stroke-linejoin="round"><path d="M20 12H5"/><path d="M11 6 5 12l6 6"/></svg>'
        + '<div><p class="reach-lead">select patch</p>'
        + '<p class="reach-sub">to refresh sound engine &amp; effects chain</p></div>';
      cols.appendChild(el);
    }
    // The nudge plays on ENTERING this state and not on the re-renders that
    // happen while it is showing — the panel repaints on every live value from
    // the instrument, and an animation restarted by each of those would never
    // stop.
    const el = cols.querySelector('.panel-reach');
    if (!reachWasOut) el.classList.add('is-new');
    else el.classList.remove('is-new');
    reachWasOut = true;
  }

  // Enum rows keep their <select> and gain a picker in front of it.
  //
  // The select is not replaced, only hidden: every listener that matters hangs
  // off it — the live path in audition.js, the not-live path here, undo, and
  // the UI scenarios — all delegating on a `change` event from `.param-select`.
  // Swapping the element would have meant rewriting the live-edit path, which
  // is hardware-verified. Setting the value and firing `change` means none of
  // them can tell the difference, and the OS menu is still gone.
  function dressParamSelects(root) {
    for (const sel of root.querySelectorAll('.param-select')) {
      if (sel.dataset.dressed) continue;
      sel.dataset.dressed = '1';
      const options = [...sel.options].map((o) => ({ value: Number(o.value), label: o.textContent }));
      const pick = SevenPicker.create({
        value: Number(sel.value),
        options,
        label: sel.closest('.param')?.querySelector('.param-label')?.textContent || undefined,
        disabled: sel.disabled,
        onChange: (v) => {
          sel.value = String(v);
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        },
      });
      pick.classList.add('picker-param');
      const wrap = sel.closest('.select-wrap') || sel;
      wrap.classList.add('is-dressed');
      wrap.after(pick);
    }
  }

  // Audition mode and live editing (src/audition.js). It owns the live session;
  // app.js owns the selection it acts on.
  // The connection row is app.js's own element, so this lives here rather than
  // being borrowed from the audition module — which is where it went during
  // the split, leaving "Send to bank…" calling a function that no longer
  // existed. The click threw and nothing happened.
  const isConnected = () => {
    const row = document.getElementById('connection-row');
    return !!row && row.classList.contains('connected');
  };

  // Which patch the detail panel is acting on: the library selection when that
  // was touched last, otherwise the selected bank slot. Both app.js and the
  // audition module work from this one answer.
  // THE EFFECTS CHAIN, READ OFF THE INSTRUMENT. Used only where the app has
  // no snapshot to carry — see chosenFromCarousel, which is the one caller.
  //
  // THE KEYS COME FROM THE SCHEMA, not from a list written here. The chain is
  // every `efx_` parameter — 39 of 110, measured by tools/fx-chain-size.js —
  // and a hardcoded copy would be a second definition of "the chain" to keep
  // in step with the renderer's sections.
  //
  // ALL OR NOTHING, the same rule src/param-read.js applies to a buffer read.
  // A chain of thirty values read and nine remembered is worse than one
  // visibly stale: nothing afterwards could tell which were which, and the
  // panel would be confidently wrong about the nine.
  async function readChainFromInstrument() {
    if (!isConnected()) return null;
    const keys = (schema.parameters || [])
      .filter((p) => /^efx_/.test(p.group))
      .map((p) => p.key);
    const out = {};
    for (const key of keys) {
      const r = await window.sevenAPI.midi.readParam(key);
      if (!r || !r.ok) return null;
      out[key] = r.value;
    }
    return out;
  }

  function currentTarget() {
    if (lastTouched === 'library' && libSelected) {
      return { file: libSelected.file, patchIndex: libSelected.patchIndex || 0 };
    }
    const p = deviceSel && banks[deviceSel.bank].patches[deviceSel.preset];
    return p && p.file ? { file: p.file, patchIndex: 0 } : null;
  }

  // Generating a patch from an instrument: say what it will be copied FROM
  // before writing anything, and let that be changed. Resolves the new file, or
  // null if the dialog was dismissed.
  //
  // The starting point is never guessed at from filename shape or rename
  // status — those are proxies for something the user knows directly, so the
  // question is asked instead (Daniel, 2026-08-14).
  // Naming a new patch. No donor question any more: a MODEL starts from
  // Crumar's Bank 1 preset for that engine, a SAMPLE from a clean slate, and
  // both are the same every time (library-store.js). What is left to ask is
  // what to call it (Daniel, 2026-08-16).
  //
  // The field is pre-filled with the sound's name, numbered if that is taken,
  // and its text is selected: Enter accepts, typing replaces. Emptying it
  // falls back to that default rather than creating an unnamed patch.
  // One field, pre-filled and selected: Enter accepts, typing replaces, and an
  // empty field falls back to the suggestion rather than making something
  // unnamed. Shared by "new patch from a sound" and "duplicate out of a
  // backup", because they ask the same question.

  // ---- The donation ask (docs/DONATIONS.md) --------------------------------
  // Called ONLY after an operation completed and its summary was dismissed.
  // Never on launch, never on a timer, and never on top of a result: the user
  // waited through the operation to read what it did, and covering that with
  // an ask squanders the goodwill the operation just earned.
  //
  // Whether it actually appears is the main process's decision — two showings
  // ever, seven days apart, and never again after "I already donated". This
  // side only asks and draws.
  async function maybeAsk() {
    let showing = 0;
    try {
      showing = await window.sevenAPI.donations.due();
    } catch {
      return; // a donation prompt must never break the thing that triggered it
    }
    if (!showing) return;

    // Daniel's words, 2026-08-16, verbatim. Not to be edited, tightened or
    // "improved" without him (docs/DONATIONS.md).
    const body =
      'This Seven Goes to Eleven is free. But donations help cover code ' +
      'signing and hosting. Thanks from Seattle! - Daniel';

    // The middle button is the only difference between the two showings, and
    // all three carry the same weight on purpose: the way out has to be as
    // easy as the way in, or this is a trick rather than an ask.
    const middle = showing === 1
      ? { label: 'Remind me later', value: 'later' }
      : { label: "Don't ask again", value: 'never' };

    await window.sevenAPI.donations.shown();
    const answer = await SevenModal.choose({
      title: 'This app is free',
      body,
      choices: [
        { label: 'Donate', value: 'donate' },
        middle,
        { label: 'I already donated', value: 'already' },
      ],
      cancelLabel: 'Close',
    });
    // Dismissed with Escape or the corner X: the same as "later" — it does not
    // silence anything, and the two-showing cap still holds.
    await window.sevenAPI.donations.answer(answer || 'later');
  }

  // `except` is the patch being renamed, so renaming something to the name it
  // already has is not a clash. Absent for the paths that MAKE a patch.
  // `em` is ONE WORD OF THE TITLE TO EMPHASISE, not markup. The modal escapes
  // its title on purpose — patch names go through there elsewhere ("Save
  // “Tine Piano”") and a titleHtml option would be a way for a filename to
  // become markup. So the caller names the word and this splits the title
  // around it, escaping all three pieces. Nothing that arrives as data can
  // become a tag, whatever the caller passes.
  async function askForName({ title, suggested, confirmLabel, em = '', except = null }) {
    const m = SevenModal.open({
      title,
      bodyHtml: `<input class="name-input" type="text" spellcheck="false" value="${esc(suggested)}">`
        + '<p class="name-taken" hidden></p>',
      confirmLabel,
      cancelLabel: 'Cancel',
    });
    const titleEl = m.body.parentElement.querySelector('.seven-modal-title');
    if (em && titleEl) {
      const at = title.indexOf(em);
      if (at >= 0) {
        titleEl.innerHTML = esc(title.slice(0, at))
          + `<strong>${esc(em)}</strong>`
          + esc(title.slice(at + em.length));
      }
    }
    const field = m.body.querySelector('.name-input');
    const note = m.body.querySelector('.name-taken');
    const okBtn = m.body.parentElement.querySelector('.seven-modal-ok');

    // INLINE, WHILE TYPING. The name rule is binding in the store, so without
    // this the refusal would arrive as an error after the press — and the
    // press is the moment someone believes it worked. The suggested name is
    // free by construction, so this only ever fires on something typed over
    // it (Daniel, 2026-08-18).
    let seq = 0;
    let free = true;
    const check = async () => {
      const typed = field.value.trim();
      const mine = ++seq;
      if (!typed) {                       // empty falls back to the suggestion
        if (mine === seq) setState(true, '');
        return;
      }
      const r = await window.sevenAPI.library.nameAvailable(
        typed, except && except.file, except && (except.patchIndex || 0)
      );
      if (mine !== seq) return;           // a later keystroke already answered
      setState(!r || r.available !== false, (r && r.message) || '');
    };
    const setState = (available, message) => {
      free = available;
      note.textContent = message;
      note.hidden = available;
      if (okBtn) okBtn.disabled = !available;
    };

    if (field) {
      field.focus();
      field.select();
      field.addEventListener('input', check);
      field.addEventListener('keydown', (e) => {
        // Enter cannot slip past a name the store will refuse.
        if (e.key === 'Enter') { e.preventDefault(); if (free) m.confirm(); }
      });
    }

    const ok = await m.action();
    const typed = field ? field.value.trim() : '';
    m.close();
    return ok ? (typed || suggested) : null;
  }

  async function generateFromInstrument(name) {
    const suggested = await window.sevenAPI.library.nextPatchName(name);
    const chosen = await askForName({
      title: 'Name this patch', suggested, confirmLabel: 'Create patch',
    });
    if (!chosen) return null;

    const made = await window.sevenAPI.library.generateFromSound(name, chosen);
    if (!made || !made.ok) {
      toast((made && made.error) || `Could not create a patch from ${name}`);
      return null;
    }
    return made.file;
  }

  const audition = SevenAudition.create({
    el: detailEl,
    getTarget: currentTarget,
    getPatch: () => currentPatch(),
    // The panel strip goes with it. A live edit re-renders the detail, and the
    // strip was left showing the value before the change — the knobs are part
    // of the same picture of the instrument, not decoration beside it.
    renderDetail: () => { renderDetail(); updateKnobLit(); updateClaviGroup(); updateFxLeds(); },
    refreshLibrary: () => refreshLibrary(),
    getEntries: () => libEntries,
    // Which slot the Seven is on, so a session can put it back when it ends.
    // Referenced by audition.js and MISSING until now, which is why leaving
    // audition mode left you still hearing the sound you were trying out.
    getSlot: () => (deviceSel ? { bank: deviceSel.bank, preset: deviceSel.preset } : null),
    // Whether the panel is showing that slot, as opposed to a library patch.
    // The save bar needs it to tell "a Bank 1 preset is on screen" from "a
    // patch is on screen and a Bank 1 slot happens to be selected too".
    lastTouchedDevice: () => lastTouched === 'device',
    // CAN THE APP HONESTLY NAME THE SLOT THE SEVEN IS SITTING ON?
    //
    // Only with Send PC on, and the condition really is that narrow. The hold
    // overwrites whichever slot the instrument is currently on — not the one
    // on screen — and with Send PC off a panel button press tells the app
    // nothing, so `deviceSel` can be stale from the moment it is set. Naming a
    // slot from a stale belief would be an instruction to overwrite something
    // the player did not mean, which is worse than naming nothing at all
    // (docs/save-what-you-hear.md §3).
    //
    // The app's own recalls do NOT make this true. They put the instrument
    // somewhere, but say nothing about where it has been moved to since.
    slotIsKnown: () => !!(lastStatus && lastStatus.sendPc === 1),
    // AN OVERWRITE WAS ATTEMPTED HERE, so the app's reading of that slot is no
    // longer good for anything. See forgetSlot above for why forgetting is the
    // only honest answer.
    //
    // 1-BASED IN, 0-BASED OUT, converted here rather than at either end: the
    // hold screen's slot comes from holdSlot(), which adds one so the dialog
    // can print what the instrument's own panel prints, and verifiedSlots is
    // keyed the way the bank rows are indexed. This project already has two
    // bank/preset conventions one IPC call apart, and a slot that lands on the
    // wrong one does not fail — it answers about somebody else's preset
    // (CLAUDE.md, "Two coordinate conventions, one seam apart").
    forgetSlot: (slot) => forgetSlot(slot.bank - 1, slot.preset - 1),
    // Whether Send CC could not be borrowed, so the save modal can say that
    // panel moves may not have reached the screen. See ccFailed above: the
    // alternative was a toast at a moment when it did not yet matter.
    sendCcFailed: () => ccFailed,
    // What the edit buffer is actually PLAYING, which after a trip through the
    // carousel is not what the patch file says. Saving without this wrote the
    // new settings under the old instrument's name.
    getLiveSound: () => liveSound,
    // The rename modal, reused: same prepopulated suggestion and the same
    // uniqueness rules as every other place the app asks for a patch name.
    askForName: (opts) => askForName(opts),
    // Take the user to a patch on disk: open the library, land on Patches,
    // scroll the row in and select it. Saving can CREATE a file — a backup
    // record is never overwritten, so keeping its edit makes a new patch —
    // and the dialog that says so now offers to go there (Daniel, 2026-08-14).
    // Selecting it is the same act as clicking the row, playing included, so
    // arriving by link and arriving by click leave the app in one state.
    revealPatch: (file, patchIndex) => {
      const entry = libEntries.find(
        (e) => e.file === file && (e.patchIndex || 0) === (patchIndex || 0)
      );
      if (!entry) return;
      // THE TAB IS THE TRIP NOW. This used to open the library tray; with four
      // tabs, going to a patch means selecting the tab that holds it. The
      // component's own reveal() moves its internal view too — setView keeps
      // the two in step rather than letting the tab strip and the list
      // disagree about which one is showing.
      setView('patches');
      libView.reveal(file, patchIndex, { tab: 'patches' });
      // ALREADY ANSWERED. This is the app completing a save the player asked
      // for, not the player navigating away from one — and the save leaves the
      // session dirty by design, so the leave guard would ask a second time
      // about work that is already on disk. See selectLibraryEntry.
      selectLibraryEntry(entry, { answered: true });
    },
    undoStack,
    schema, // for a parameter's display name in the undo label
  });

  const esc = (v) =>
    String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Audition: hear the selected patch on the instrument. The bar exists only
  // while connected — offering it otherwise would be a button that can't work.
  // The wording never implies the patch is SAVED: it isn't, and can't be
  // without a three-second panel hold (no store opcode exists).
  // The honesty label: this view is what the LAST BACKUP saw, not a live read
  // — the Seven has no read-slot opcode. It lives on its own line above the
  // rows now (#bank-asof); the region header that used to carry it is gone
  // with the two-tray layout.
  // Shared by the expanded header and the collapsed strip, so the two can
  // never drift or depend on each other's render order.
  // HOW OLD, not just when.
  //
  // This was a bare day and month — "as of last backup · 19 Aug" — with no
  // year and nothing relative, so a backup from last August read exactly like
  // yesterday's. The label's whole job is to make the reader doubt what is
  // under it, and a date nobody can date does not do that.
  //
  // SevenLibraryView.ago counts CALENDAR days in local time and is the same
  // formatter every dated row in the library already uses, so the two regions
  // say age the same way.
  // ONE DATE STYLE for both halves of this label, so a refreshed time and a
  // backup date cannot drift into two formats.
  const fmtDay = (d) => d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  // 12-hour, lowercase, no space: "2:32pm".
  const fmtClock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    .replace(/\s?([AP])M/i, (m, p) => `${p.toLowerCase()}m`);

  // Has THIS bank got a backup record behind any of its slots? Per bank,
  // because `banksAsOf` is the newest date across all four and says nothing
  // about which ones are covered.
  const bankHasRecord = (b) => !!(banks[b] && banks[b].patches.some(Boolean));

  function asOfText() {
    // BANK 1 IS FACTORY AND CANNOT GO STALE. The decision and both of its
    // cases are in src/ots-freshness.js, where they are unit-tested; this
    // only supplies which bank is on screen and whether it has a record.
    if (SevenOtsFreshness.bankIsFactory(bankIndex)) {
      return SevenOtsFreshness.factoryBankLabel({ hasRecord: bankHasRecord(bankIndex) });
    }
    // THE SAME-DAY SPECIAL CASE IS GONE, and it is gone because the general
    // rule swallowed it (17 Nov 2026). It read:
    //
    //   if (age === 'today' && !verifiedSlots.size) return 'as of last backup · today';
    //
    // and its comment said why — "the age IS the answer, and printing the
    // date beside it makes somebody read '21 Aug' to work out that it means
    // today". That reasoning was never specific to today. asOfLabel now
    // prints the age alone on every day, so this branch had become a copy of
    // what the function it guards already returns, and a second place that
    // would have to be found and changed the next time the wording moves.
    return SevenOtsFreshness.asOfLabel({
      banksAsOf,
      verified: verifiedSlots.size,
      total: 32,
      readAt: verifiedAt,
      now: new Date(),
      fmtDate: fmtDay,
      fmtTime: fmtClock,
      ago: (iso) => SevenLibraryView.ago(iso),
    });
  }

  // THE DAY CHANGES WHILE THE APP IS OPEN.
  //
  // Both places that print the age render it — but they render on a LIBRARY
  // REFRESH, and nothing refreshes the library because a clock ticked. Left
  // open overnight the header went on saying "today" about yesterday's backup,
  // which is the same class of wrong the age was added to fix: a label that
  // stops tracking the thing it claims to describe.
  //
  // The scheduling lives in src/day-rollover.js, pure and unit-tested, because
  // the property that matters — THE NEXT TICK IS ARMED BEFORE THE CALLBACK
  // RUNS, so one throw cannot end day tracking for the session — cannot be
  // proven against a closure in here, and nobody is going to wait until
  // midnight to watch it.
  //
  // Two triggers, because neither is sufficient alone. The timer handles an app
  // sitting open on a stage all night; the focus listener handles a laptop that
  // was ASLEEP across midnight, where the timer may not have fired at all.
  // ONE PLACE SAYS IT NOW, which is what this indirection was always for.
  //
  // It used to appear twice — in the region header and in the collapsed strip
  // — and repainting one without the other left two places on screen making
  // different claims about the same slots, which is what happened when a slot
  // read called updateSevenHead() alone (2026-08-21). The second place is gone
  // with the trays; the indirection stays, because the next thing to show it
  // should join here rather than paint its own copy.
  //
  // So every trigger goes through here rather than picking a renderer: the day
  // rollover, the window focus listener, and a slot read.
  const refreshAgeLabels = () => {
    updateFreshLine();
  };
  SevenDayRollover.startDayRollover({ onRollover: refreshAgeLabels });
  // Labels only — NOT refreshLibrary(). Measured with 54 files: 0.096ms per
  // focus event against 6.6ms for one library.list() round trip, so alt-tabbing
  // costs about a seventieth of a fetch and touches no disk.
  window.addEventListener('focus', refreshAgeLabels);

  // RESTORED 2026-08-22, having been destroyed the day it shipped. It went in
  // with 7a0db58 and out with 0db93b6 — the refresh-all removal, whose scripted
  // deletion sliced a range that this function happened to sit inside. The
  // sweep was verified gone; nothing verified what else went with it.
  //
  // It was called on every connect and defined nowhere, so connecting threw a
  // ReferenceError out of the 'connected' branch and skipped everything after
  // the if/else chain — connBtn.disabled, backupBtn.hidden and the WRITE GATE
  // BANNER. The prompt itself had been tested on the instrument in both
  // directions the day before.
  // SEND PC IS OFF — say so, every time.
  //
  // Not once, not remembered, not suppressed by a previous dismissal (Daniel,
  // 2026-08-21). The setting lives on the player's instrument and they may turn
  // it off again; a prompt that gave up after one showing would leave the app
  // quietly half-working for the rest of its life.
  //
  // The trigger is a READ, never a default. status().sendPc is 0, 1, or null
  // when the globals could not be read — and null is not zero
  // (src/send-pc-prompt.js).
  let sendPcModalOpen = false;
  async function maybeOfferSendPc(status) {
    if (sendPcModalOpen || !SevenSendPcPrompt.shouldPrompt(status)) return;
    sendPcModalOpen = true;
    try {
      // Daniel's words, unedited.
      const explain = 'SEND PC is a global setting on your Crumar Seven that '
        + 'allows information to pass between the app and the Seven. It needs to '
        + 'be on for all features to work.';
      let note = '';
      for (;;) {
        const go = await SevenModal.confirm({
          title: note ? 'SEND PC is still OFF' : 'SEND PC is OFF',
          // The failure, when there is one, goes ABOVE the explanation: it is
          // the news, and the explanation is the same paragraph it always was.
          bodyHtml: (note ? `<p class="bk-sum">${esc(note)}</p>` : '')
            + `<p class="bk-time">${esc(explain)}</p>`,
          confirmLabel: note ? 'try again' : 'turn on SEND PC',
          cancelLabel: 'Close',
        });
        // X: nothing written, the instrument untouched.
        if (!go) return;

        const r = await SevenSendPcPrompt.turnOn({
          setGlobal: (i, v) => window.sevenAPI.midi.setGlobal(i, v),
        });
        if (r.ok) {
          toast('SEND PC is on');
          return;
        }
        // IT DID NOT TAKE, so the modal stays and says why. Closing here would
        // report a change to somebody's instrument that never happened — and
        // the setting is reachable from the Seven's own menu either way, which
        // is worth saying once the app has failed at it.
        note = `${r.error} You can also turn it on from the Seven\u2019s own menu.`;
      }
    } finally {
      sendPcModalOpen = false;
    }
  }

  // updateSevenHead is GONE with the "ON THE SEVEN" region header it wrote.
  // The tab says which region you are in, and the freshness caveat it used to
  // carry is its own line now — updateFreshLine, which uses the same
  // asOfText() this did, so there is still exactly one place that sentence is
  // built.

  // Lit knob = its effect is ON in the selected patch (amber cap fill + amber
  // outline; the accent EXPANDED ring is a separate cue on the outer ring only
  // — both can show at once). Interim amber scheme; the eventual target is the
  // manual's RGB value-encoding (docs/DESIGN.md).
  const KNOB_LIT_SWITCH = {
    // Master volume has no switch — always lit. Its Local Off state (knob turns
    // BLUE on the hardware; slow push ≥100ms toggles, quick push switches the
    // displayed parameter) is a device-reported cue for when MIDI lands —
    // TODO(device); SysEx visibility unknown (docs/PROJECT-SCOPE.md).
    // veq_byp is EQ *Bypass* — INVERTED: 1 means bypassed, so the EQ knobs are
    // lit when it reads 0.
    'knob-volume': null,
    'knob-bass-mid': { sw: 'veq_byp', invert: true },
    'knob-treble-midf': { sw: 'veq_byp', invert: true },
    'knob-reverb': { sw: 'rev_sw' },
    'knob-fx1': { sw: 'fx1_sw' },
    'knob-fx2': { sw: 'fx2_sw' },
    'knob-amp-drive': { sw: 'amp_sw' },
    'knob-pad': { sw: 'pad_sw' },
  };
  // The value each knob DISPLAYS (its default parameter — the one the
  // hardware shows before any push-toggle). The manual's lighting scheme
  // (DESIGN.md "Knob lighting"): colour encodes value, green at low running
  // to red at high — confirmed live on the Volume knob. The Reverb Decay
  // blue→red and pulsing FX Rate variants apply to the knobs' ALTERNATE
  // parameters, which the strip doesn't render.
  const KNOB_VALUE_PARAM = {
    'knob-volume': 'veq_vol',
    'knob-reverb': 'rev_lv',
    'knob-bass-mid': 'veq_bas',
    'knob-treble-midf': 'veq_trb',
    'knob-fx1': 'fx1_dp',
    'knob-fx2': 'fx2_dp',
    'knob-amp-drive': 'amp_dr',
    'knob-pad': 'pad_lv',
  };
  const KNOB_COLOR_VARS = [
    '--k-glow-fill', '--k-bore-fill', '--k-bore-stroke', '--k-top-stroke',
    '--k-mid-stroke', '--k-skirt-stroke', '--k-rib-stroke', '--k-shadow',
  ];
  // The patch AS SHOWN: the working copy while a session is live, so the panel
  // strip agrees with the parameter rows. The strip used to read the saved
  // patch, so toggling the Synth Pad during an audition lit its section pill
  // and left its knob dark (Daniel, 2026-08-12: "the pad is on, but the knob
  // is not lit").
  function shownPatch() {
    const base = currentPatch();
    if (!base) return base;
    const working = audition.isLive() ? audition.workingParams() : null;
    return working ? { ...base, params: working } : base;
  }

  function updateKnobLit() {
    const patch = shownPatch();
    for (const [id, spec] of Object.entries(KNOB_LIT_SWITCH)) {
      const el = panelStrip.querySelector(`#${id}`);
      if (!el) continue;
      const lit =
        !!patch &&
        (spec === null ||
          (spec.invert ? patch.params[spec.sw] === 0 : patch.params[spec.sw] === 1));
      el.classList.toggle('knob-lit', lit);
      if (!lit) {
        for (const v of KNOB_COLOR_VARS) el.style.removeProperty(v);
        continue;
      }
      // Value → hue: green (120°) at 0 sweeping to red (0°) at max.
      const key = KNOB_VALUE_PARAM[id];
      const max = (schema.parameters.find((p) => p.key === key) || {}).max || 127;
      const value = Math.max(0, Math.min(max, patch.params[key] ?? 0));
      const hue = Math.round(120 * (1 - value / max));
      const c = (l, a) => `hsla(${hue}, 90%, ${l}%, ${a})`;
      el.style.setProperty('--k-glow-fill', c(55, 0.30));
      el.style.setProperty('--k-bore-fill', c(72, 1));
      el.style.setProperty('--k-bore-stroke', c(55, 1));
      el.style.setProperty('--k-top-stroke', c(70, 0.65));
      el.style.setProperty('--k-mid-stroke', c(65, 0.35));
      el.style.setProperty('--k-skirt-stroke', c(65, 0.55));
      el.style.setProperty('--k-rib-stroke', c(70, 0.4));
      el.style.setProperty('--k-shadow', c(55, 0.45));
    }
  }

  // Clavi tabs only act on the modeled Clavi engine. Dim the whole group unless
  // the selected sound resolves to pno_zd6 — resolved from the ENGINE GROUP, not
  // the sound name: "Sampled Clavi Piano" runs the pno_rom sample player and
  // must render inactive.
  function updateClaviGroup() {
    const group = panelStrip.querySelector('#clavi-group');
    if (!group) return;
    const base = shownPatch();
    // liveSound wins: the buffer's instrument decides which engine is playing.
    const patch = base && liveSound && audition.isLive()
      ? { ...base, soundName: liveSound.name, sampled: !!liveSound.sampled }
      : base;
    const active = !!patch && R.engineGroupFor(patch) === 'pno_zd6';
    group.classList.toggle('inactive', !active);
  }

  function renderAll() {
    renderTabs();
    renderList();
    const renameField = listEl.querySelector('.bank-rename');
    if (renameField) { renameField.focus(); renameField.select(); }
    renderDetail();
    updatePanelLeds();
    updateKnobLit();
    updateClaviGroup();
    // Function declaration in the library block below — hoisted, and
    // renderAll only ever runs after the whole IIFE has initialised.
    updateFreshLine();
  }

  tabsEl.addEventListener('click', (e) => {
    const tab = e.target.closest('.bank-tab');
    if (!tab) return;
    // Navigation only — browsing banks never changes either selection.
    //
    // NOT YET: auto-selecting preset 1 here (Daniel wants that) fired a recall
    // on every tab click and broke four UI scenarios, one of which showed a
    // library patch's stored value changing underneath it. The recall races
    // whatever session is open. It needs doing deliberately — end the live
    // session first, then select — not by synthesising a click.
    bankIndex = Number(tab.dataset.bank);
    renderAll();
    // The bank tabs themselves hold still; the eight rows under them fade.
    // AFTER renderAll, which replaces #patch-list's contents — fading before
    // it would animate the rows that are about to be thrown away.
    SevenViewAnim.fadeIn(listEl);
  });

  // Same paired-click rename as the library (see library-view.js for why a
  // dblclick listener can't work here).
  let lastSlotClick = { key: null, t: 0 };

  listEl.addEventListener('click', async (e) => {
    const row = e.target.closest('.patch-row');
    if (!row) return;
    if (e.target.closest('.patch-name') && banks[bankIndex].patches[Number(row.dataset.index)]) {
      const key = `${bankIndex}:${row.dataset.index}`;
      const now = Date.now();
      if (lastSlotClick.key === key && now - lastSlotClick.t < 450) {
        lastSlotClick = { key: null, t: 0 };
        bankRenaming = Number(row.dataset.index);
        renderAll();
        return;
      }
      lastSlotClick = { key, t: now };
    }
    // A slot's name IS its backup patch's name — the Seven stores none. The
    // pencil therefore renames that library file; both regions then show the
    // new name, because both read the same file.

    // THE OTHER DOOR. A recall replaces the edit buffer wholesale, so moving
    // to another slot destroys whatever was being worked on — and this is the
    // view Daniel was in when he lost two patches on 13 Nov. Asked BEFORE any
    // state moves, and silent when nothing has changed.
    if (!(await audition.confirmLeave())) return;
    deviceSel = { bank: bankIndex, preset: Number(row.dataset.index) };
    carouselAt = null; // a new selection brings the carousel back to its sound
    liveSound = null;
    // No endSession() here: recallOnDevice below closes the old session and
    // opens one on this slot. Ending it first also RESTORED the instrument to
    // the slot we are leaving, one recall before recalling the slot we want —
    // two moves where the player asked for one.
    setLastTouched('device');
    resetCollapsed();
    renderAll();
    // The Seven already moves the app when you press a preset button; this is
    // the other direction. Only the bank region does it — those rows ARE the
    // instrument's slots, while a library patch is a file with no slot to
    // recall. A recall replaces the edit buffer, so unsaved live edits get a
    // say first.
    expectSlotRead(deviceSel.bank, deviceSel.preset);
    audition.recallOnDevice(deviceSel.bank, deviceSel.preset);
  });

  async function commitBankRename(value) {
    const i = bankRenaming;
    bankRenaming = null;
    const patch = banks[bankIndex].patches[i];
    const entry = patch && libEntries.find((x) => x.file === patch.file);
    const name = String(value).trim();
    if (!entry || !name || name === entry.name) { renderAll(); return; }
    // This field has no validation in front of it — the naming PROMPT checks
    // while you type, but the bank view renames inline. A refusal used to be
    // discarded here, so the row quietly reverted and said nothing.
    try {
      await window.sevenAPI.library.rename(entry.file, entry.patchIndex, name);
    } catch (err) {
      toast(err.message);
      renderAll();   // the field goes back to the name that is actually stored
      return;
    }
    await refreshLibrary();
  }

  listEl.addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('bank-rename')) return;
    if (e.key === 'Enter') commitBankRename(e.target.value);
    else if (e.key === 'Escape') { bankRenaming = null; renderAll(); }
  });
  listEl.addEventListener('focusout', (e) => {
    if (e.target.classList.contains('bank-rename') && bankRenaming != null) {
      commitBankRename(e.target.value);
    }
  });

  // Transient inline note next to a device-state control that can't act yet.
  // Clicking a section header toggles it regardless of switch state — values in
  // a bypassed section must stay reachable. The state pill is its own control
  // and must not toggle collapse.
  detailEl.addEventListener('click', (e) => {
    const pill = e.target.closest('.fx-state');
    if (pill) {
      audition.handleStatePill(pill);
      return;
    }
    const head = e.target.closest('.fx-head');
    if (!head || !head.dataset.group) return;
    // Toggle without re-render so the body height animates. Knob rings update
    // as part of setSectionCollapsed (persistent while open; pdl_exp has none).
    //
    // SCROLL: TRUE SINCE 18 Nov 2026 (Daniel) — opening a tray anchors to it,
    // as the JUNO-Xtra editor does. The option and its logic already existed
    // and only the PANEL-KNOB path passed it, so navigating to a section from
    // the instrument's drawing brought it into view and opening the very same
    // section by its own header did not. One behaviour now, both doors.
    // Closing never scrolls: nothing arrived to look at.
    setSectionCollapsed(head.dataset.group, !collapsed[head.dataset.group], { scroll: true });
  });

  // Enum dropdowns follow the same honesty rule as the pill: a change never
  // updates local state. Revert to the patch value and say why. Because state
  // never forks, the FX2-mode-conditional sub-parameters (phaser at 1, delay
  // at 3) always read the same patch.params value the select shows.
  detailEl.addEventListener('change', (e) => {
    // A LIVE row is handled above: the change is sent and the value the device
    // echoes is what sticks. This path is only for a row that isn't live, and
    // it used to run for both — reverting the select immediately after the
    // live handler had legitimately changed it.
    const sel = e.target.closest('.param:not(.is-live) .param-select');
    if (!sel) return;
    // TODO(device): when MIDI lands, this becomes:
    //   1. send set-parameter (0x20) for the param behind sel.dataset.key with
    //      Number(sel.value),
    //   2. await the device reply,
    //   3. re-render from the value the DEVICE reports (which also refreshes
    //      any mode-conditional sub-parameters).
    // Not live: put the select back where the patch says it is, and offer the
    // way in. The control reflects device state, so it must not fork.
    const patch = currentPatch();
    if (patch) sel.value = String(patch.params[sel.dataset.key] ?? 0);
    // Chromium keeps :focus-visible on selects after mouse interaction; drop
    // focus so the accent ring doesn't linger as a false selected state.
    sel.blur();
    audition.offerAudition();
  });

  // ---- The four tabs (on-disk library; data via preload IPC) ---------------
  //
  // ONE LIST ON SCREEN. Seven | Patches | Setlists | Backups at level 1, with
  // the bank tabs as a second level under Seven. The three word tabs are the
  // library's own three views, which used to be a segmented control INSIDE the
  // library tray; they are level 1 now and the tray is gone.
  //
  // The body is still the self-contained SevenLibraryView component — data in,
  // events out — and it is still the thing that knows what a setlist row looks
  // like. All that changed is who tells it which of its three views to show.
  const libRoot = document.getElementById('library');
  const topTabs = document.getElementById('top-tabs');
  const bankAsOf = document.getElementById('bank-asof');
  // #foot-seven IS NOT READ FROM HERE ANY MORE. Bank 1's sentence moved up
  // to #fresh-line on 17 Nov; the element stays in index.html for the
  // Seven-tab action its own comment reserves it for, and a const pointing
  // at it with no reader would be the thing this file keeps warning about.
  const bank1Note = document.getElementById('bank1-note');
  // WHICH TAB, and the persisted key the tray used to write. The tray's
  // open/closed state and its dragged split are both gone; what persists now
  // is simply which of the four you were on.
  const VIEW_KEY = 'seven.view';
  const VIEWS = ['seven', 'patches', 'setlists', 'backups'];
  let view = VIEWS.includes(localStorage.getItem(VIEW_KEY))
    ? localStorage.getItem(VIEW_KEY) : 'seven';

  // THE LOGO IS INLINED, never loaded through <img>: an <img> SVG is its own
  // document and inherits nothing, so currentColor would resolve to nothing
  // and neither the theme nor the lit state would reach it. Same rule the
  // panel drawing and the instrument art already follow.
  {
    const ink = topTabs.querySelector('.top-logo-ink');
    if (ink) ink.innerHTML = window.sevenAPI.getLogoSvg();
  }

  function setView(next, opts = {}) {
    if (!VIEWS.includes(next)) return;
    view = next;
    libRoot.dataset.view = view;
    for (const b of topTabs.querySelectorAll('.top-tab')) {
      b.setAttribute('aria-selected', String(b.dataset.view === view));
    }
    localStorage.setItem(VIEW_KEY, view);
    // The three word tabs ARE the library's own views, so selecting one tells
    // the component which to render. 'seven' is not one of its views, so it is
    // left showing whatever it last had — nothing is on screen either way.
    const libRendered = view !== 'seven' && libView ? libView.setTab(view) : false;

    // EXACTLY ONE updatePanelReach PER TAB CHANGE, which is what the tray swap
    // this replaces also did. The out-of-reach cue nudges only on the pass
    // that ENTERS the state (`is-new`, guarded by reachWasOut), so a second
    // pass in the same change strips the class and the arrow never moves —
    // and panel-reach.js asserts it is running. The library's own render ends
    // in on.rendered, which is one such pass, so this only adds one when
    // nothing rendered.
    //
    // NO renderAll(). Swapping which list is on screen re-renders neither of
    // them — the rows are already drawn and the tab only decides which are in
    // the layout — exactly as the two trays traded places without re-rendering.
    // Calling it here would repaint the detail panel too, which is the second
    // pass this is avoiding.
    if (!opts.quiet && !libRendered) updatePanelReach();
    if (!opts.quiet) fadeList();
  }

  // FADE ONLY WHAT CHANGED (18 Nov 2026, ported from JUNO-Xtra).
  //
  // Xtra fades the body BELOW a shared strip rather than the whole view, and
  // the reason transfers exactly: a whole-pane fade flashes the thing you
  // just clicked, which reads as the app redrawing rather than responding.
  //
  // HERE THE SHARED STRIP IS EVERYTHING ABOVE THE ROWS — the nav, the four
  // top tabs, and the bank tabs — and the LIST is what fades. On the Seven
  // tab that is #patch-list; on the other three it is the library's own
  // .lib-list. One of the two is on screen at a time.
  //
  // NOT .lib-bar, AND THAT IS A REPORTED EDGE rather than an oversight: the
  // bar's contents do change between tabs (the search field is absent on
  // Backups' run list) and it does not fade, so on those two moves a control
  // appears without the motion the rows get. Daniel's brief named the list;
  // widening it to the bar is his call, not a CSS one.
  function fadeList() {
    const el = view === 'seven' ? listEl : libRoot.querySelector('.lib-list');
    SevenViewAnim.fadeIn(el);
  }

  topTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.top-tab');
    if (!tab) return;
    setView(tab.dataset.view);
  });

  // SPRING-LOADING, kept. Dragging a patch onto the Setlists tab opens it, as
  // it has since the tab was a segment inside the library tray — the behaviour
  // moved out here with the control rather than being lost to the redesign.
  topTabs.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !e.dataTransfer.types.includes('text/seven-file')) return;
    const tab = e.target.closest('.top-tab[data-view="setlists"]');
    if (tab && view !== 'setlists') setView('setlists');
  });
  // Which patches the Patches tab lists. A PREFERENCE, so it survives a
  // launch — the tab you were on and the text in the search box are things
  // you did, and they do not (Daniel, 2026-08-14).

  // Library selection: when set, the detail view renders this entry instead of
  // the bank patch. Bank/preset clicks clear it.
  let libSelected = null;
  let libEntries = [];
  let bankRenaming = null; // preset index being renamed in the bank list

  const libToRendererPatch = (entry) => ({
    name: entry.name,
    soundName: entry.soundName,
    sampled: entry.sampled,
    params: entry.params,
  });

  // Named, so the launch-time resume offer can reach sendSetlist — the same
  // path the library's own button takes, rather than a second one.
  const libHandlers = {
      // The header counts what is on screen; the FOLDER total moved next to
      // the button that opens the folder, where it belongs.
      // A backup row whose count exceeds the instrument's 32 slots. The row
      // says "32+"; this says why, and that nothing is lost. The number is the
      // one actually computed, never a constant.
      async countWarning(count) {
        const m = SevenModal.open({
          title: 'More patches than the Seven has',
          bodyHtml:
            `<p>This backup shows ${esc(String(count))} patches, but the Seven only has 32 slots.</p>` +
            '<p>Two backups ran the same day and one stopped partway, so the app grouped ' +
            'them as one. Nothing is lost — your patches are fine.</p>' +
            '<p>Run another backup and you’ll get a clean 32.</p>',
          confirmLabel: 'OK',
          cancelLabel: 'Close',
        });
        await m.action();
        m.close();
      },
      // The picker's Instruments tab. A GETTER, read at each render, so it
      // follows the connected unit's table the moment one is read and falls
      // back to the schema when nothing is plugged in (setSoundList). Slots
      // reference these by NAME, never by id: ids are not portable across
      // units (schema soundsNote).
      // THE COMPONENT CHANGED ITS OWN VIEW, so the tab strip follows. It does
      // that from reveal() and from beginSetlistRename() — paths that move you
      // to where the thing you asked for actually lives. Without this the
      // strip would still say Patches while the list showed Setlists: two
      // places answering "where am I" differently, which is exactly what one
      // list on screen is supposed to make impossible.
      //
      // setView calls back into libView.setTab, which returns immediately when
      // the tab already matches — so this cannot loop.
      tabChanged: (tab) => setView(tab),
      get sounds() { return soundList; },
      select: (entry, opts = {}) => selectLibraryEntry(entry, opts),
      // The row's own Send control. THE SAME PATH the context menu uses, so
      // the edited-patch question is asked once, in one place — never a second
      // implementation of send.
      sendToSeven: (entry) => sendPatchToSlot(entry),
      // The list moved. Whether the detail panel is describing something still
      // on screen is decided by looking, so this is all it takes to cover
      // tabs, search, clearing search and switching back.
      rendered: () => updatePanelReach(),
      async contextMenu(entry) {
        const action = await window.sevenAPI.library.contextMenu();
        if (!action) return;
        if (action === 'rename') {
          libView.beginRename(entry);
          return;
        }
        if (action === 'send') return sendPatchToSlot(entry);
        if (action === 'duplicate') await window.sevenAPI.library.duplicate(entry.file, entry.patchIndex);
        else if (action === 'trash') {
          await window.sevenAPI.library.trash(entry.file);
          if (libSelected && libSelected.file === entry.file) libSelected = null;
        } else if (action === 'export') {
          await window.sevenAPI.library.export(entry.file, `${entry.name}.sevenlib.json`);
          return; // nothing on disk changed inside the library folder
        }
        await refreshLibrary();
      },
      async rename(entry, newName) {
        const oldName = entry.name;
        let newFile;
        try {
          newFile = await window.sevenAPI.library.rename(entry.file, entry.patchIndex, newName);
        } catch (err) {
          // Nothing happened, so nothing goes on the undo stack. It used to
          // push an entry for a rename that never took place, and then reveal
          // the ERROR OBJECT as if it were a filename.
          toast(err.message);
          return;
        }
        // Renaming moves the FILE too, so the undo has to address the new one.
        undoStack.push(`rename to “${newName}”`, async () => {
          // THE UNDO HAS NO PROMPT TO VALIDATE IN. If the old name belongs to
          // something else by now, the honest answer is that this cannot be
          // put back — not a name nobody chose ("Alpha 2"), and not a dialog
          // in front of a keystroke people press without looking.
          //
          // Throwing is how an undo says so: runUndo catches it and toasts,
          // and src/undo.js discards an entry that throws rather than leaving
          // it on top to jam every later undo. That rule already covers "a
          // file renamed underneath it"; a name taken out from under it is
          // the same thing.
          //
          // Nothing is caught and re-worded here, because it CANNOT be:
          // contextBridge strips custom properties off a thrown Error, so the
          // `code` the seam sets does not survive into the renderer — measured
          // 2026-08-18, `err.code` arrives undefined with no own keys at all.
          // The store's own sentence crosses intact and is the better one
          // anyway: "There's already a patch called “Alpha”."
          await window.sevenAPI.library.rename(newFile, entry.patchIndex, oldName);
          await refreshLibrary();
        });
        if (libSelected && libSelected.file === entry.file) {
          libSelected = { ...libSelected, file: newFile, name: newName };
        }
        await refreshLibrary();
        // The file is renamed too and the list is name-sorted, so the row has
        // moved — follow it, otherwise the rename looks like it was discarded.
        libView.reveal(newFile, entry.patchIndex);
      },
      // ---- setlist editing (every mutation persists via IPC, then re-syncs) --
      async createSetlist(name) {
        await window.sevenAPI.setlists.create(name);
        await refreshLibrary();
        undoStack.push(`new setlist “${name}”`, async () => {
          // Find it by name at undo time: indexes shift as setlists come and go.
          const i = libData.setlists.findIndex((x) => x.name === name);
          if (i >= 0) await window.sevenAPI.setlists.delete(i);
          await refreshLibrary();
        });
      },
      async renameSetlist(index, name) {
        const oldName = (libData.setlists[index] || {}).name;
        await window.sevenAPI.setlists.rename(index, name);
        await refreshLibrary();
        undoStack.push(`rename setlist to “${name}”`, async () => {
          const i = libData.setlists.findIndex((x) => x.name === name);
          if (i >= 0) await window.sevenAPI.setlists.rename(i, oldName);
          await refreshLibrary();
        });
      },
      // A patch, from the row's own trash icon. Same confirm the context
      // menu's Delete uses.
      async trashPatch(entry) {
        // Name what uses it, or say nothing. The old wording warned that "any
        // setlist that references it will show the slot as missing" whether or
        // not one did — which is noise on the common case and, worse, never
        // mentioned BACKUPS at all, so the one deletion you cannot undo by
        // reassigning was the quietest (Daniel, 2026-08-13).
        const BACKUP = /^Bank [1-4] setlist \((\d{4}-\d{2}-\d{2})(, partial)?\)$/;
        const setlists = [];
        const backups = new Set();
        for (const sl of libData.setlists || []) {
          if (!(sl.slots || []).includes(entry.file)) continue;
          const m = BACKUP.exec(sl.name);
          if (m) backups.add(m[1]);
          else setlists.push(sl.name);
        }
        const fmt = (iso) => {
          const d = iso.split('-');
          const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
            'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          return `${Number(d[2])} ${MON[Number(d[1]) - 1]}`;
        };
        // "the Long Winters gig setlist and the 13 Aug backup"
        const parts = [
          ...setlists.map((n) => `the ${n} setlist`),
          ...[...backups].sort().reverse().map((d) => `the ${fmt(d)} backup`),
        ];
        const join = (a) => (a.length > 1
          ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`
          : a[0]);

        // Which bank slots this file is currently DRAWN in. Read straight off
        // the rendered banks rather than re-derived from origin: only the
        // newest backup claiming a slot is on screen, so an older record for
        // the same slot would name a row that is not showing this patch.
        //
        // This is the consequence the player actually sees — Daniel deleted a
        // patch and found Bank 1 · 1 reading "Not backed up" (2026-08-13).
        // Every claimed slot is named, however many there are: a count is
        // shorter and tells you nothing about which row is about to change.
        const slots = [];
        banks.forEach((b, bi) => b.patches.forEach((q, p) => {
          if (q && q.file === entry.file) slots.push(`Bank ${banks[bi].name} · ${p + 1}`);
        }));

        const where = [
          parts.length ? `is used in ${join(parts)}` : '',
          slots.length ? `shows in ${join(slots)}` : '',
        ].filter(Boolean).join(' and ');

        const after = [
          setlists.length ? 'Those setlist slots will show as missing.' : '',
          slots.length
            ? (slots.length > 1
              ? 'Those bank slots go back to reading “Not backed up”.'
              : `${slots[0]} goes back to reading “Not backed up”.`)
            : '',
          // A backup is a record of a day. A hole in it cannot be filled by
          // reassigning, only by another run — which records TODAY.
          backups.size
            ? (backups.size > 1
              ? 'Those backups will no longer be complete records of their days.'
              : 'The backup will no longer be a complete record of that day.')
            : '',
          // The bank region is a picture of the last backup, not the
          // instrument — the Seven has no read-slot opcode. Without this line
          // "removes it from the banks" reads as "deletes it off the piano",
          // which is untrue and is the misreading that would stop someone
          // deleting a file they meant to delete.
          slots.length || backups.size
            ? 'The preset on the Seven itself is unaffected.' : '',
        ].filter(Boolean).join(' ');

        const used = where ? `“${entry.name}” ${where}.\n\n${after}\n\n` : '';
        const ok = await SevenModal.confirm({
          title: `Delete “${entry.name}”?`,
          body: `${used}The file moves to the Trash.`,
          confirmLabel: 'Delete patch',
          cancelLabel: 'Cancel',
          tone: 'is-warning',
        });
        if (!ok) return;
        await window.sevenAPI.library.trash(entry.file);
        if (libSelected && libSelected.file === entry.file) libSelected = null;
        await refreshLibrary();
      },
      // A whole backup RUN: the four per-bank lists it is stored as go
      // together, because one of them alone is not a thing the player has.
      // `dates` is a comma-joined list: one library row can stand for several
      // runs that read identically (see backupRuns), and the row is all of
      // them — so deleting it deletes all of them.
      // One date, one row, one delete. This took a comma-separated list while
      // identical runs collapsed into a span and the trash icon had to remove
      // every night the row stood for; each backup has its own row again
      // (Daniel, 2026-08-14).
      // Takes the RUN — its exact setlist indexes — rather than a date. A date
      // pattern matched every setlist of that day, so deleting one of two runs
      // took the other with it (Daniel, 2026-08-16).
      async deleteBackup(run) {
        const hits = ((run && run.indexes) || [])
          .filter((i) => libData.setlists[i])
          .map((i) => ({ i }));
        if (!hits.length) return;
        const ok = await SevenModal.confirm({
          title: 'Delete this backup?',
          body: `This removes the record of what the Seven held that day — ${hits.length} ` +
            'bank' + (hits.length === 1 ? '' : 's') + '. The patches themselves stay in ' +
            'your library.\n\nThis cannot be undone.',
          confirmLabel: 'Delete backup',
          cancelLabel: 'Cancel',
          tone: 'is-warning',
        });
        if (!ok) return;
        // Descending, or each delete renumbers the ones after it.
        for (const { i } of hits.sort((a, b) => b.i - a.i)) {
          await window.sevenAPI.setlists.delete(i);
        }
        await refreshLibrary();
      },
      // Shared by the trash icon and the context menu's Delete — one confirm,
      // one path. Deleting a setlist never touches the patches it references.
      async deleteSetlist(index, name) {
        const prompt = await window.sevenAPI.setlists.deletePrompt(name);
        const ok = await SevenModal.confirm({
          title: prompt.title,
          body: prompt.body,
          confirmLabel: prompt.confirmLabel,
          cancelLabel: 'Cancel',
          tone: 'is-warning',
        });
        if (ok) {
          // Keep the whole thing — a setlist is a name and eight references,
          // so putting it back is exact, not approximate.
          const gone = JSON.parse(JSON.stringify(libData.setlists[index] || { name, slots: [] }));
          await window.sevenAPI.setlists.delete(index);
          await refreshLibrary();
          undoStack.push(`delete setlist “${name}”`, async () => {
            await window.sevenAPI.setlists.create(gone.name);
            await refreshLibrary();
            const i = libData.setlists.findIndex((x) => x.name === gone.name);
            if (i >= 0) {
              for (let slot = 0; slot < gone.slots.length; slot++) {
                if (gone.slots[slot]) await window.sevenAPI.setlists.assign(i, slot, gone.slots[slot]);
              }
            }
            await refreshLibrary();
          });
        }
      },
      // ---- Transfer: a setlist onto a bank ---------------------------------
      // The runner owns the rules; this walks the player through them. Bank 1
      // is absent from the choices AND refused by the runner, so neither this
      // nor any future caller can write over the factory presets.
      // A gig sheet you can read on a phone. Beside Send because it is the
      // same idea — this setlist, somewhere else — and the clipboard is the
      // whole of it: whatever the player already uses to read things on stage
      // is a better destination than anything this app could build.
      // A REFUSAL THAT PRODUCES NO SENTENCE IS THE SAME BUG ONE FLOOR UP. The
      // seam throws now when the clipboard write fails, and a throw out of a
      // click handler is silent — the toast below would simply never run and
      // the click would look like it did nothing, which is exactly the
      // failure the throw was introduced to stop.
      //
      // AND THE SENTENCE IS NOT THE ERROR (Daniel's call, 6 Dec 2026). This
      // toasted `err.message`, which is whatever the OS clipboard said —
      // "NSPasteboard write failed" or worse — developer text in a player's
      // face, and the one thing they can do about it is try again, which the
      // raw string does not tell them. The cause is not lost: the refusal
      // still carries it across the seam through ipc-result, and it goes to
      // the console where it is useful to whoever is debugging. It just
      // stops being the sentence.
      async copySetlist(name, slots, bank) {
        try {
          await window.sevenAPI.setlists.copyText(name, slots, bank);
        } catch (err) {
          console.error('[setlist] the clipboard refused the copy:', err);
          toast('Couldn’t copy the setlist');
          return;
        }
        toast('Setlist copied');
      },
      // Hands the setlist to the mail client with no recipient. If there is no
      // mail client the click would do nothing visible, so the setlist goes to
      // the clipboard instead and the toast says which of the two happened —
      // either way you are holding it.
      //
      // EXCEPT WHEN YOU ARE NOT. Both doors can shut: no mail client and a
      // clipboard that refused. That case used to be reported as "copied
      // instead", which is the one sentence that sends somebody to paste
      // nothing, so it gets its own.
      async emailSetlist(name, slots, bank) {
        const r = await window.sevenAPI.setlists.email(name, slots, bank);
        if (r && r.ok === false) {
          toast('Couldn’t open a mail app or copy the setlist');
          return;
        }
        toast(r && r.via === 'clipboard'
          ? 'No mail app — setlist copied instead'
          : 'Setlist ready to send');
      },
      async sendSetlist(index, name) {
        if (!isConnected()) {
          toast('Connect the Seven to send a setlist to it');
          return;
        }
        const bank = await chooseBank(name);
        if (!bank) return;

        // Move the Seven to that bank now, while the decision is still open.
        // The next two dialogs ask whether to replace what is in it — better
        // asked with the instrument sitting on it, playable. A recall replaces
        // the edit buffer, so it is skipped while a live edit is unsaved: the
        // user has not agreed to anything yet, and losing their work at the
        // point of merely picking a bank would be indefensible.
        if (!audition.hasUnsavedEdit()) await window.sevenAPI.transfer.selectBank(bank);
        // Anything below that stops short of starting puts the panel back.
        const release = () => window.sevenAPI.transfer.releaseBank();
        // Whether the run will have to borrow Send PC, so the dialog can say so
        // before it happens rather than after.
        const sendPcOff = (await window.sevenAPI.midi.status()).sendPc === 0;

        const plan = await window.sevenAPI.transfer.preflight(index, bank);
        if (!plan.ok) {
          // A blocked plan is not a failure to hide — it names what this
          // instrument cannot play, which is the whole point of checking.
          await SevenModal.confirm({
            title: plan.error ? 'Cannot send this setlist' : 'This instrument is missing sounds',
            body: plan.error || plan.blocked
              .map((b) => `Slot ${b.slot + 1}${b.name ? ` (${b.name})` : ''}: ${b.reason}`)
              .join('\n\n'),
            confirmLabel: 'OK',
            tone: 'is-warning',
          });
          await release();
          return;
        }

        // The point of no return, in the app's own voice. Built as a movement
        // rather than a sentence — what is going, where it lands — because
        // that is the shape of the thing and a paragraph makes you assemble it
        // yourself. Declining gets a button of its own and the keyboard starts
        // on it: losing presets you never captured is the one mistake here
        // that cannot be undone.
        const go = await SevenModal.confirm({
          title: 'Send to Seven',
          bodyHtml:
            `<p class="tx-from">${esc(plan.setlist)}</p>` +
            `<p class="tx-count">${plan.willWrite} preset${plan.willWrite === 1 ? '' : 's'}</p>` +
            '<p class="tx-arrow" aria-hidden="true">↓</p>' +
            `<p class="tx-to">Crumar Seven’s Bank ${bank}</p>` +
            '<p class="tx-note tx-aside">(Backup your current bank tones before they say ' +
            'ciao!)</p>' +
            // Only when we are about to touch a setting that is theirs. Said
            // here rather than after the fact, because borrowing something
            // quietly is the part that would feel like a liberty.
            (sendPcOff
              ? '<p class="tx-note tx-fine">Send PC is off on your Seven. The transfer switches ' +
                'it on so the app can follow along, and switches it back when it’s done.</p>'
              : ''),
          confirmLabel: `Send to Bank ${bank}`,
          // No Cancel button: the X is the way out, and the single red button
          // is then unmistakably the one thing this dialog does. The keyboard
          // still starts on the X rather than on the destructive action.
          cancelLabel: 'Cancel',
          defaultDeny: true,
          tone: 'is-warning is-transfer',
        });
        if (!go) {
          await release();
          return;
        }

        const started = await window.sevenAPI.transfer.start(index, bank, true);
        if (!started || !started.started) {
          await release();
          return;
        }
        // Set before the first step: the runner recalls the slot inside next(),
        // and that Program Change is ours, not the player's.
        transferRunning = true;
        transferWalk(started.slots, bank);
      },
      // Opening a setlist marks it as the most recently used, so it rises to
      // the top of the list. Deliberately not awaited and not re-rendered: the
      // reorder should be waiting for you when you come BACK to the list, not
      // happen under your eyes as you open it.
      // Fire and forget again. The await-and-refresh existed so the recency
      // order would visibly update on open; the list sorts by CREATION now, so
      // opening one moves nothing and re-reading the whole library to show a
      // change that cannot happen was work for its own sake
      // (Daniel, 2026-08-14). The stamp is still written: it is a fact about
      // the setlist, just not one the order rests on.
      openSetlist(index) {
        window.sevenAPI.setlists.touch(index);
      },
      async setlistMenu(index, name) {
        const action = await window.sevenAPI.setlists.contextMenu();
        if (action === 'rename') {
          libView.beginSetlistRename(index);
        } else if (action === 'delete') {
          // Confirm first; deleting a setlist never touches the patches.
          const prompt = await window.sevenAPI.setlists.deletePrompt(name);
        const ok = await SevenModal.confirm({
          title: prompt.title,
          body: prompt.body,
          confirmLabel: prompt.confirmLabel,
          cancelLabel: 'Cancel',
          tone: 'is-warning',
        });
        if (ok) {
            await window.sevenAPI.setlists.delete(index);
            await refreshLibrary();
          }
        }
      },
      async assignSlot(index, slot, file) {
        const prev = ((libData.setlists[index] || {}).slots || [])[slot] || null;
        // Choosing an instrument GENERATES a patch, and a generated patch is a
        // copy of some reading of that sound. Which reading is a real question
        // with a real answer, so it is asked rather than guessed
        // (Daniel, 2026-08-14).
        if (String(file).startsWith('sound:')) {
          const made = await generateFromInstrument(String(file).slice('sound:'.length));
          // Cancelled at the naming dialog. The FALSE matters: the picker is
          // still on screen behind this prompt, and it needs to know the
          // assignment never happened so it can put itself back.
          if (!made) return false;
          file = made;
        }
        await window.sevenAPI.setlists.assign(index, slot, file);
        await refreshLibrary();
        undoStack.push(`fill slot ${slot + 1}`, async () => {
          if (prev) await window.sevenAPI.setlists.assign(index, slot, prev);
          else await window.sevenAPI.setlists.clear(index, slot);
          await refreshLibrary();
        });
        return true;
      },
      async clearSlot(index, slot) {
        const prev = ((libData.setlists[index] || {}).slots || [])[slot] || null;
        await window.sevenAPI.setlists.clear(index, slot);
        await refreshLibrary();
        if (prev) {
          undoStack.push(`clear slot ${slot + 1}`, async () => {
            await window.sevenAPI.setlists.assign(index, slot, prev);
            await refreshLibrary();
          });
        }
      },
      // ---- hand-placed order -------------------------------------------------
      // Both lists sort by recency until a drag says otherwise. The whole
      // displayed sequence is written, so rows that were floating at the top
      // (never named by an order) get a place of their own.
      async reorderPatches(keys) {
        const previous = (libData.patchOrder || []).slice();
        await window.sevenAPI.library.setPatchOrder(keys);
        await refreshLibrary();
        undoStack.push('reorder patches', async () => {
          // Back to sorting itself if that is where this started, rather than
          // to an empty order, which is a different state.
          if (previous.length) await window.sevenAPI.library.setPatchOrder(previous);
          else await window.sevenAPI.library.clearPatchOrder();
          await refreshLibrary();
        });
      },
      async clearPatchOrder() {
        const previous = (libData.patchOrder || []).slice();
        await window.sevenAPI.library.clearPatchOrder();
        await refreshLibrary();
        undoStack.push('sort patches by recency', async () => {
          if (previous.length) await window.sevenAPI.library.setPatchOrder(previous);
          await refreshLibrary();
        });
      },
      async reorderSetlists(indexes) {
        const previous = libData.setlists.map((s) => (Number.isFinite(s.order) ? s.order : null));
        await window.sevenAPI.setlists.setOrder(indexes);
        await refreshLibrary();
        undoStack.push('reorder setlists', async () => {
          const had = previous.some((o) => o != null);
          if (had) {
            // Rebuild the previous sequence: the positions, in the order they
            // held.
            const seq = previous
              .map((o, i) => ({ o, i }))
              .filter((x) => x.o != null)
              .sort((a, b) => a.o - b.o)
              .map((x) => x.i);
            await window.sevenAPI.setlists.setOrder(seq);
          } else {
            await window.sevenAPI.setlists.clearOrder();
          }
          await refreshLibrary();
        });
      },
      async clearSetlistOrder() {
        const previous = libData.setlists
          .map((s, i) => ({ o: Number.isFinite(s.order) ? s.order : null, i }))
          .filter((x) => x.o != null)
          .sort((a, b) => a.o - b.o)
          .map((x) => x.i);
        await window.sevenAPI.setlists.clearOrder();
        await refreshLibrary();
        undoStack.push('sort setlists by recency', async () => {
          if (previous.length) await window.sevenAPI.setlists.setOrder(previous);
          await refreshLibrary();
        });
      },
      async moveSlot(index, from, to) {
        await window.sevenAPI.setlists.move(index, from, to);
        await refreshLibrary();
        undoStack.push(`move slot ${from + 1} to ${to + 1}`, async () => {
          await window.sevenAPI.setlists.move(index, to, from);
          await refreshLibrary();
        });
      },
  };

  const libView = SevenLibraryView.createLibraryView({
    el: document.getElementById('library-body'),
    on: libHandlers,
  });

  async function refreshLibrary() {
    const data = await window.sevenAPI.library.list();
    libData = data; // last known state — undo steps capture from it
    libEntries = data.patches;
    libView.update(data);
    // The bank region derives from the same list — one fetch feeds both.
    rebuildBanks(data.patches);
    updateFreshLine();
    // Keep the detail in sync if the selected entry changed on disk.
    if (libSelected) {
      const fresh = data.patches.find(
        (e) => e.file === libSelected.file && e.patchIndex === libSelected.patchIndex
      );
      if (fresh) {
        libSelected = fresh;
        libView.select(fresh);
      } else {
        libSelected = null;
        // The library half of the split selection is gone; the detail panel
        // falls back to the device selection.
        if (lastTouched === 'library') setLastTouched('device');
      }
    }
    renderAll();
  }

  // THE FRESHNESS CAVEAT, on its own line above the slot rows.
  //
  // It replaces the one-line summary strip the collapsed bank region used to
  // show — bank, selected preset and this same label all on one line, where
  // three unshrinkable items produced the "— Bank 3" overlap found on 14 Nov.
  // With one list on screen there is nothing left to summarise: the rows are
  // visible, so only the caveat needs saying.
  //
  // asOfText(), not a second copy of the sentence. It used to be built
  // independently here and in the region header, which is two places for one
  // rule to drift.
  function updateFreshLine() {
    const text = asOfText();
    if (bankAsOf) {
      bankAsOf.textContent = text;
      // HIDDEN WHEN IT SAYS NOTHING, so it costs #fresh-line no gap. An
      // empty span is still a flex item, and on Bank 1 — where the caveat is
      // deliberately blank — that put 12px between the Bank 1 sentence and
      // the right edge that the caveat does not have on banks 2-4.
      bankAsOf.hidden = !text;
    }
    updateBank1Note();
  }

  // WHAT BANK 1 IS, ON THE SAME LINE AS THE FRESHNESS CAVEAT
  // (Daniel, 17 Nov 2026).
  //
  // IT MOVED OUT OF #foot-seven, where it spent one day. There it was at the
  // bottom of the whole pane, two elements below the list, in 12px green
  // sentence case (.foot-slot, color: var(--action-text)) — and DESIGN.md
  // reserves green for things that DO something. This sentence does nothing;
  // it is a footnote about the eight rows above it, which is exactly what the
  // freshness caveat is, so it shares that line and that type.
  //
  // #foot-seven IS ONCE AGAIN AN ELEMENT WITH NO CONSUMER, and that is worth
  // saying out loud rather than leaving for the next person to find: it is
  // kept deliberately, because its own comment in index.html says it still
  // has to hold "Save this bank as a setlist" when that lands. The JS
  // reference to it is gone, so nothing reads as wired that is not.
  //
  // THE DESCRIPTION, NOT THE REFUSAL. SevenSavePlan.BANK1_FOOT is a second
  // sentence from the same file, and the reason there are two is written
  // beside them: a refusal answers "why did that not work" and belongs at
  // the moment somebody tries, while this answers "what is this bank" and
  // sits there whether anybody tries or not. Using BANK1_LOCKED here would
  // tell a player looking at the factory presets that they cannot overwrite
  // something they were not attempting to overwrite.
  //
  // THE CAPS ARE CSS. .fresh carries text-transform: uppercase, so the
  // literal stays sentence case — the refusals read the same constant and
  // 65a7969's tests assert it character for character.
  //
  // NO LOCK GLYPH (Daniel, 17 Nov 2026). It carried the Bank 1 tab's own
  // LOCK for one revision, on the argument that the tab and this line should
  // say one thing with one drawing. They still do — the TAB has the lock,
  // and this line is the words. Two padlocks on screen at once, one in the
  // tab strip and one directly under the rows it describes, is the same fact
  // drawn twice; and a lock beside a line that only DESCRIBES the bank
  // pushes it back towards reading as a refusal, which is the distinction
  // BANK1_FOOT exists to hold apart from BANK1_LOCKED.
  //
  // IT FOLLOWS bankIsFactory RATHER THAN A LITERAL 1, so the one place that
  // knows which bank is the factory's stays the one place that knows.
  // ots-freshness.js already owns that question for the caveat beside it.
  function updateBank1Note() {
    if (!bank1Note) return;
    const show = SevenOtsFreshness.bankIsFactory(bankIndex);
    bank1Note.hidden = !show;
    // textContent, NOT innerHTML, now that there is no glyph to inject. The
    // previous version had to use innerHTML because LOCK is SVG markup; with
    // the lock gone this is a string, and a string goes in as text.
    bank1Note.textContent = show ? SevenSavePlan.BANK1_FOOT : '';
  }

  // The result is returned but unused: SEVEN_NO_REVEAL makes it say whether it
  // opened Finder and where it would have gone, which is for tests. Nothing in
  // the UI changes either way.
  // BY DELEGATION, because the button is rendered by the library view now and
  // is destroyed and rebuilt on every render. A listener bound to the node
  // itself would work exactly once — until the first re-render, which is the
  // kind of break that looks like "the folder button stopped working
  // sometimes".
  libRoot.addEventListener('click', (e) => {
    if (e.target.closest('[data-reveal]')) window.sevenAPI.library.reveal();
  });

  // WHICH TAB YOU WERE ON, restored at launch. What used to be here was the
  // two-tray state: whether the Library was expanded, and the height you had
  // dragged the divider to. Both are gone with the trays — there is one list
  // on screen and nothing to split — so the only view state left to keep is
  // which of the four tabs you had open.
  //
  // AFTER libView EXISTS. setView tells the component which of its three
  // views to show, and `const libView` is in the temporal dead zone until its
  // declaration above runs.
  setView(view, { quiet: true });
  refreshLibrary();

  // THE DEMO PATCHES 1.0 SHIPPED BY MISTAKE. The main process removes them
  // once, before this window exists; this says so, once. Told rather than
  // asked: they were never the user's patches, two of them named sounds no
  // Seven has ever had, and any of them could be sent to an instrument by
  // someone who had backed nothing up. Silent removal is what makes people
  // uneasy; removal they were told about is a fix (Daniel, 2026-08-17).
  //
  // The count is the REAL one — anything edited, renamed, or used in a setlist
  // of their own was left alone, so it is not always 32.
  (async () => {
    if (!window.sevenAPI.demoCleanup) return;
    const notice = await window.sevenAPI.demoCleanup.notice();
    if (!notice || !notice.removed) return;
    const n = notice.removed;
    await SevenModal.confirm({
      title: 'Demo patches removed',
      body: `Removed the ${n} demo ${n === 1 ? 'patch' : 'patches'} that mistakenly ` +
        'shipped with 1.0. Sorry!',
      confirmLabel: 'OK',
      cancelLabel: 'Close',
    });
  })();

  // ---- View menu commands (main process → here) -----------------------------
  if (window.sevenAPI.onViewCommand) {
    window.sevenAPI.onViewCommand((msg) => {
      if (msg.type === 'theme') {
        applyTheme(msg.value);
      } else if (msg.type === 'showRaw') {
        showRaw = !!msg.value;
        renderDetail();
      } else if (msg.type === 'expandAll') {
        // Animated class toggles; no tint — the open-confirmation cue is for
        // direct opens, not bulk menu actions.
        for (const s of R.FX_SECTIONS) setSectionCollapsed(s.group, false, { tint: false });
      } else if (msg.type === 'collapseAll') {
        for (const s of R.FX_SECTIONS) setSectionCollapsed(s.group, true);
      }
    });
  }

  // ---- Connection row (real MIDI through the preload seam) ------------------
  // The renderer only sees decoded status objects and events; connect() rejects
  // with a user-facing message (probe failure, device missing).
  if (window.sevenAPI.midi) {
    const connRow = document.getElementById('connection-row');
    const connText = document.getElementById('connection-text');
    const connBtn = document.getElementById('conn-button');
    const backupBtn = document.getElementById('backup-button');
    const writeGate = document.getElementById('write-gate');
    const writeGateText = document.getElementById('write-gate-text');
    const reportBtn = document.getElementById('report-instrument');
    let backupRunning = false;
    // The connected unit's sound table, held so Settings can open it on
    // demand. Cleared on disconnect: it describes THIS instrument, and a
    // stale one would be a list of what some other Seven had.
    let soundTable = null;
    let deviceStorage = null; // the device's own storage string, meaning unknown

    // Expansion visibility: the connected unit's own sound table. Ids are
    // unit-specific (they shift with installed expansions), which is exactly
    // why it shows them next to the names — and why backups record the table
    // fingerprint in the footer.
    //
    // Built as NODES, never as an HTML string: every name here came off the
    // instrument, and textContent is what makes that safe to draw.
    // ---- Sample expansions -------------------------------------------------
    // READ-ONLY, always. The app cannot install an expansion and must never
    // imply it can: installing happens on the instrument's own Wi-Fi editor,
    // which needs Crumar's Wi-Fi USB adapter. Someone without that dongle
    // cannot install expansions at all, and should learn that here rather than
    // after downloading one.
    const expansionCatalogue = window.sevenAPI.getExpansions();

    const buildSoundsBody = (table) => {
      const wrap = document.createElement('div');
      wrap.className = 'exp-modal';
      const r = window.SevenExpansions.classify(expansionCatalogue || {}, table ? table.sounds : null);

      // The device's own number, verbatim and unlabelled — because the device
      // does not label it. Never a bar, never a used/free split, and never
      // arithmetic against the catalogue's download sizes: those are ZIP sizes
      // from a web page and this is a figure of unknown meaning
      // (docs/protocol.md, ACTION 0x0A).
      // NO STORAGE LINE. ACTION 0x0A returns one unlabelled figure — "4.0GB",
      // with nothing saying whether that is total, used or free — so there is
      // nothing honest to show (Daniel, 2026-08-15). The string is still read
      // and still travels in an instrument report, where a second owner's file
      // could settle what it measures. Do not reinstate this without that
      // evidence.

      const group = (cls, title, sub, rows) => {
        const div = document.createElement('div');
        div.className = `exp-group ${cls}`;
        const h = document.createElement('h4');
        h.textContent = title;
        const p = document.createElement('p');
        p.className = 'exp-sub';
        p.textContent = sub;
        div.append(h, p);
        for (const row of rows) div.appendChild(row);
        return div;
      };

      // Four cells, always, so the columns line up down the list even when a
      // cell is empty: name, date, size, status. One line per expansion — the
      // date sits beside the size rather than under the name.
      // POSITION, not the wire id. The instrument numbers its sounds from 0,
      // and every capture, instrument report and protocol note uses that — but
      // a list ending at 23 reads as 23 sounds, so the list counts from 1
      // (Daniel, 2026-08-15). The offset lives here and nowhere else: nothing
      // addressed to the device ever goes through it.
      const position = (id) => String(id + 1);

      // The permanent sixteen: a number and a name. No size, no status — there
      // is nothing to install or remove, and a status column here would be a
      // column of blanks.
      const idRow = (sound) => {
        const row = document.createElement('div');
        row.className = 'exp-row is-plain';
        const id = document.createElement('span');
        id.className = 'exp-id';
        id.textContent = position(sound.id);
        const n = document.createElement('span');
        n.className = 'exp-name';
        n.textContent = sound.name;
        row.append(id, n);
        return row;
      };

      const gridRow = (name, { ids = '', size = '' } = {}) => {
        const row = document.createElement('div');
        row.className = 'exp-row';
        const idc = document.createElement('span');
        idc.className = 'exp-id';
        idc.textContent = ids;
        const n = document.createElement('span');
        n.className = 'exp-name';
        n.textContent = name;
        const sz = document.createElement('span');
        sz.className = 'exp-size';
        sz.textContent = size;
        row.append(idc, n, sz);
        return row;
      };

      const PILL = {
        installed: ['Installed', 'is-installed'],
        'not-installed': ['Not installed', 'is-missing'],
        unverified: ['Unverified', 'is-unverified'],
        partial: ['Partly installed', 'is-partial'],
        unknown: ['', ''],
      };

      // BOTH VIEWS LIST SOUNDS. What differs is the NUMBER beside each one and
      // what the size column can honestly say — and the heading names both
      // units so either view reconciles against it. Do not "fix" the two views
      // into agreement: the numbers mean different things on purpose.
      //
      //   DISCONNECTED  1-11, the sound's place in this list. There is no
      //                 instrument, so a device position does not exist.
      //   CONNECTED     the device's own position, 17 and up, behind sixteen
      //                 built-ins (ids 0-15, rendered id+1).
      //
      // THEY CANNOT COLLIDE while the built-ins number sixteen. IF THAT COUNT
      // EVER DROPS BELOW ELEVEN the ranges start overlapping and this needs
      // revisiting — "number 4" would then mean two different things depending
      // on whether a cable was plugged in.
      //
      // THE SIZE BELONGS TO THE DOWNLOAD, NOT THE SOUND. Venice Upright U1/Felt
      // is one file supplying two sounds, so only one row can carry 354.09 Mb;
      // printing it on both would imply 708 Mb of downloads. The second row
      // used to be BLANK, which reads as missing data — that is how a user
      // reported this (Rich Olivieri via Daniel, 2026-08-20). It now says what
      // is true instead: that the sound arrives with the other one.
      const expRows = (e, numberFrom) => {
        const size = window.SevenExpansions.downloadSize(e.downloadMb);
        const withPill = (row, status) => {
          const [label, cls] = PILL[status] || PILL.unknown;
          if (!label) return row;
          const pill = document.createElement('span');
          pill.className = `exp-pill ${cls}`;
          pill.textContent = label;
          pill.title = status === 'unverified'
            ? 'Nobody has told this app what sounds this expansion adds, so it cannot say whether you have it'
            : '';
          row.appendChild(pill);
          return row;
        };

        // Nothing is known about what this download installs, so the catalogue
        // title is all there is to list — one row, and it is not a sound.
        if (!e.soundRows) {
          return [withPill(
            gridRow(e.title, { ids: r.connected ? '' : String(numberFrom), size }),
            e.status
          )];
        }

        return e.soundRows.map((sr, i) => {
          // MEASURED: the size column is 65px, which holds "354.09 Mb" and
          // little else — "with Venice Upright U1 Felt" overflowed it. So the
          // cell says the short true thing and the full sentence, with the
          // download's own name and its size, rides on the tooltip.
          const shared = i > 0;
          const row = gridRow(sr.name, {
            ids: r.connected ? (sr.id === null ? '' : position(sr.id)) : String(numberFrom + i),
            size: shared ? 'included' : size,
          });
          if (shared) {
            row.classList.add('exp-shared-download');
            const cell = row.querySelector('.exp-size');
            if (cell) cell.title = `Included in the ${e.title} download (${size}) — not a separate file`;
          }
          return withPill(
            row,
            r.connected ? (sr.installed ? 'installed' : 'not-installed') : 'unknown'
          );
        });
      };

      // TWO COLUMNS, not tabs. The whole question this modal answers is "what
      // do I have and what am I missing" — tabs would hide half the answer
      // behind a click (Daniel, 2026-08-15). Left is the permanent sixteen,
      // short rows with their ids; right is the ten expansions, which are the
      // only rows carrying a date, a size or a status.
      const cols = document.createElement('div');
      cols.className = r.connected ? 'exp-cols' : 'exp-cols is-single';
      const left = document.createElement('div');
      const right = document.createElement('div');
      cols.append(left, right);
      wrap.appendChild(cols);

      if (r.connected) {
        left.appendChild(group(
          'is-modeled', `Modeled (${r.modeled.length})`,
          'Permanent Crumar models — can’t be deleted.',
          r.modeled.map((s) => idRow(s))
        ));
        left.appendChild(group(
          'is-sampled', `Included samples (${r.included.length})`,
          'Permanent Crumar samples — can’t be deleted.',
          r.included.map((s) => idRow(s))
        ));
      }

      // Numbered ACROSS the flattened list, not within each download: a
      // multi-sound download contributes two numbers, so the counter has to
      // carry between entries.
      let soundNo = 1;
      const expansionRows = [...r.expansions]
        .sort((a, b) => a.title.localeCompare(b.title))
        .flatMap((e) => {
          const rows = expRows(e, soundNo);
          soundNo += rows.length;
          return rows;
        });
      // Sounds the instrument reports that no catalogue entry claims. Shown,
      // never dropped: if the matching is wrong, a sound you own must appear
      // as unaccounted for rather than be silently reported missing.
      for (const s of r.unaccounted) {
        const row = gridRow(s.name, { ids: position(s.id) });
        const pill = document.createElement('span');
        pill.className = 'exp-pill is-unverified is-wide';
        pill.textContent = 'Installed, not in the catalogue';
        row.appendChild(pill);
        expansionRows.push(row);
      }
      right.appendChild(group(
        // BOTH NUMBERS DERIVED. Downloads is the catalogue entry count; sounds
        // is the total across their sounds arrays. An entry whose sounds are
        // unknown contributes none, so the second number is what the catalogue
        // can account for — today that is every one of them.
        'is-sampled',
        `Expansions (${r.expansions.length} downloads / `
          + `${r.expansions.reduce((n, e) => n + ((e.sounds && e.sounds.length) || 0), 0)}`
          + ' total sounds)',
        'Available from Crumar — can be added and removed.',
        expansionRows
      ));

      const foot = document.createElement('div');
      foot.className = 'exp-foot';

      // Offline, the one thing worth saying is how to make the list mean
      // something. Said only when it applies.
      if (!r.connected) {
        const off = document.createElement('p');
        off.className = 'exp-note';
        off.textContent = 'Connect your Seven to see which sounds are installed.';
        foot.appendChild(off);
      }

      // No steps of our own. Crumar's page is the authority on how to install,
      // and a copy of it here would go stale without anyone noticing
      // (Daniel, 2026-08-15).
      const how = document.createElement('p');
      how.className = 'exp-note';
      how.append(document.createTextNode('To install an expansion, visit '));
      const a = document.createElement('a');
      a.href = '#';
      // The app's own link treatment, not the browser's. Unclassed, this
      // rendered in default link blue — rgb(0,0,238) on the dark panel's
      // rgb(35,35,38), a measured 1.67:1 against the 4.5:1 that normal text
      // needs, and unreadable on Daniel's screen (2026-08-21). Light mode
      // passed at 6.95:1, which is how it survived: one theme was fine.
      a.className = 'modal-link';
      a.textContent = 'crumar.it';
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        window.sevenAPI.openExternal('https://www.crumar.it/?a=support&b=36');
      });
      how.appendChild(a);
      foot.appendChild(how);

      // Carried over from the old Installed-sounds modal: when this list was
      // read off the instrument, and the fingerprint backups record so a patch
      // can name a sound another Seven lacks. Quiet, because it is a fact you
      // look up rather than read.
      if (table) {
        const when = new Date(table.readAt);
        const stamp = document.createElement('p');
        stamp.className = 'exp-stamp';
        stamp.textContent =
          `Read ${when.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ` +
          `${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ` +
          `fingerprint ${table.fingerprint}`;
        foot.appendChild(stamp);
      }

      // Under the EXPANSIONS column, not under both. The copy is about
      // expansions, and stacking it beneath the columns made the modal taller
      // than the window it opens in (measured 764px in a 687px window).
      right.appendChild(foot);
      return wrap;
    };

    // Sample expansions: what exists, and which of them this Seven has. Sits
    // beside the sound list because it answers the next question that list
    // provokes — "what about the ones I don't have?" — and it is offered with
    // NOTHING CONNECTED as well, because the catalogue is worth reading before
    // downloading an expansion, and because that is when someone is deciding.
    const soundsRow = () => {
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'set-row set-link';
      const name = document.createElement('span');
      name.className = 'set-name';
      name.textContent = 'Sounds on this Seven';
      const val = document.createElement('span');
      val.className = 'set-value';
      // The count that means something: what this instrument has. Offline
      // there is no such number, and the modal's own header says why.
      //
      // FREE SPACE SITS BESIDE IT because that pairing is the question the
      // number actually answers — will another expansion fit. The word "free"
      // is not optional: a bare "2.5GB" beside a sound count reads as capacity,
      // which is the misreading that got this display deleted once already
      // (c052079, and see src/storage-label.js).
      // THESE ROWS ARE BUILT WHEN THE PANEL OPENS AND NEVER REPAINTED.
      // That is safe only because storage is read ONCE, on connect
      // (seven-midi.js _connect), so it cannot change while the panel is
      // showing. If anything ever starts re-reading it mid-session, this row
      // goes stale in front of the reader and needs repainting like the
      // freshness line does (refreshAgeLabels).
      const free = SevenStorageLabel.storageLabel(deviceStorage);
      val.textContent = soundTable
        ? `${soundTable.sounds.length}${free ? ` \u00b7 ${free}` : ''}`
        : '';
      const chev = document.createElement('span');
      chev.className = 'set-chev';
      chev.textContent = '›';
      link.append(name, val, chev);
      link.addEventListener('click', () => {
        setSettingsOpen(false);
        openSoundsModal();
      });
      return link;
    };

    const openSoundsModal = async () => {
      // STRUCTURAL GUARD, not a fix for a bug anyone reproduced. A measurement
      // on 2026-08-15 once reported this modal's contents twice, which would
      // mean two stacked modals; a clean re-run showed one, and the cause was
      // never found. Rather than chase an intermittent by clicking, this makes
      // it impossible: if a Sounds modal is already open, the second call
      // focuses it instead of building another, and says so loudly enough to
      // find in a log. The likeliest cause would be a listener bound twice, and
      // a guard here covers that wherever it might happen.
      const existing = document.querySelector('.seven-modal.is-expansions');
      if (existing) {
        console.warn('[seven] Sounds modal asked to open while already open — focusing the existing one');
        const focusable = existing.querySelector('.seven-modal-ok, .seven-modal-cancel, button');
        if (focusable) focusable.focus({ focusVisible: false });
        return;
      }
      // The header IS the answer at a glance: how many sounds this instrument
      // has, and how many more are available to download — Crumar's expansions
      // are FREE, so "available" means a set this Seven does not have, never a
      // shopping list. Offline there is no first number,
      // and the title says what the list is instead of implying it describes
      // your Seven.
      const cat = window.SevenExpansions.classify(expansionCatalogue || {},
        soundTable ? soundTable.sounds : null);
      const available = window.SevenExpansions.availableCount(cat.expansions);
      const m = window.SevenModal.open({
        title: soundTable
          ? `Sounds on this Seven — ${soundTable.sounds.length} installed · ${available} available`
          : 'Sounds — the published list. Connect to see what’s installed.',
        confirmLabel: 'Close',
        cancelLabel: 'Close',
        tone: 'is-expansions',
      });
      m.body.appendChild(buildSoundsBody(soundTable));
      await m.action();
      m.close();
      // Seeing what your instrument actually holds is the third thing this app
      // does that is worth something — and like the other two, the ask waits
      // until the reader has finished with the result.
      await maybeAsk();
    };

    // ---- Instrument settings (the nine globals) ---------------------------
    // Every slot is shown, because a raw value is worth seeing even when we
    // cannot name it. As of 2026-08-12 every global's name AND every one of its
    // values has been read off the instrument (sweep + nine dropdown
    // photographs, docs/protocol.md), so all nine are real named choices here.
    const settingsBtn = document.getElementById('settings-button');
    const settingsPanel = document.getElementById('settings-panel');
    // The field table comes from the main process WITH the values — one
    // source of truth, sitting beside the wire guard that enforces it, so a
    // label this panel can show is exactly a value the instrument will accept.
    // Nothing here knows what a global means on its own.
    // What counts as "off" — the device's words, so the switch shows its
    // vocabulary rather than ours.
    const OFF_WORDS = new Set(['OFF', 'No']);

    const renderSettings = (g) => {
      const rows = settingsPanel.querySelector('.settings-rows');
      const writable = new Set(g.writable || []);
      const fields = g.fields || [];
      rows.replaceChildren(...g.glb.map((value, index) => {
        const field = fields[index] || { name: `Global ${index}`, labels: {} };
        const canWrite = writable.has(index) && field.complete;
        const row = document.createElement('div');
        row.className = `set-row${canWrite ? '' : ' is-unverified'}`;
        const name = document.createElement('span');
        name.className = 'set-name';
        name.textContent = field.name;
        row.appendChild(name);

        // A two-value field whose LOW value is an off-word gets a switch. The
        // test is on the device's own label, not on the range: Sustain Pol.
        // (N.C./N.O.) and Volume Type (From Preset/Global) are two-valued too,
        // and neither has an off — a switch would invent one and leave you
        // guessing which end "on" meant.
        const isSwitch = canWrite && field.max === 1 && OFF_WORDS.has(field.labels[0]);

        if (isSwitch) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'set-toggle';
          btn.setAttribute('aria-pressed', String(value === 1));
          // The instrument's word for the state it is in — "Yes", not our "On".
          btn.textContent = field.labels[value];
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            const r = await window.sevenAPI.midi.setGlobal(index, value === 1 ? 0 : 1);
            btn.disabled = false;
            if (!r.ok) return toast(r.error || 'The Seven refused that change');
            const fresh = await window.sevenAPI.midi.globals();
            if (fresh.ok) renderSettings(fresh);
          });
          row.appendChild(btn);
        } else if (canWrite) {
          const options = [];
          for (let v = 0; v <= field.max; v++) options.push({ value: v, label: field.labels[v] });
          const pick = SevenPicker.create({
            value, options, label: field.name,
            onChange: async (wanted) => {
              pick.disabled = true;
              const r = await window.sevenAPI.midi.setGlobal(index, wanted);
              pick.disabled = false;
              if (!r.ok) {
                toast(r.error || 'The Seven refused that change');
                renderSettings(g); // put the control back to what the device holds
                return;
              }
              // Re-read rather than assume: the panel shows what the instrument
              // reports it now holds, not what we asked for.
              const fresh = await window.sevenAPI.midi.globals();
              if (fresh.ok) renderSettings(fresh);
            },
          });
          row.appendChild(pick);
        } else {
          // A field whose values are not all named stays readable and stays
          // unwritable — the number is still worth seeing.
          const tag = document.createElement('span');
          tag.className = 'set-guess';
          tag.textContent = 'not all values named';
          tag.title = 'Some of this setting\u2019s values have not been read off the ' +
            'instrument, so the app will not write it.';
          name.appendChild(tag);
          const val = document.createElement('span');
          val.className = 'set-value';
          val.textContent = field.labels[value] !== undefined ? field.labels[value] : value;
          row.appendChild(val);
        }

        return row;
      }));
      // Tuning stays, as a row with the settings it belongs to. The prose that
      // used to sit under them explained that instrument settings live on the
      // instrument, which the panel already says by being the instrument's
      // settings (Daniel, 2026-08-12).
      const tuning = document.createElement('div');
      tuning.className = 'set-row';
      const tName = document.createElement('span');
      tName.className = 'set-name';
      tName.textContent = 'Tuning';
      const tVal = document.createElement('span');
      tVal.className = 'set-value';
      tVal.textContent = `${g.tun} Hz`;
      tuning.append(tName, tVal);
      rows.appendChild(tuning);
      rows.appendChild(soundsRow());
      const foot = settingsPanel.querySelector('.settings-foot');
      foot.textContent = '';
      foot.hidden = true;
    };

    const setSettingsOpen = async (open) => {
      settingsPanel.hidden = !open;
      settingsBtn.classList.toggle('open', open);
      if (!open) return;
      const g = await window.sevenAPI.midi.globals();
      if (g.ok) return renderSettings(g);
      // These are the INSTRUMENT's settings, so there is nothing to show
      // without one — but the gear stays put and says so, rather than
      // disappearing and leaving you hunting for it.
      // The globals need an instrument; the expansion catalogue does not, and
      // this is exactly when someone is deciding which to download.
      settingsPanel.querySelector('.settings-rows').replaceChildren(soundsRow());
      const foot = settingsPanel.querySelector('.settings-foot');
      foot.hidden = false;
      foot.textContent =
        'Connect to a Seven via USB to access global settings.';
    };
    settingsBtn.addEventListener('click', () => setSettingsOpen(settingsPanel.hidden));
    document.addEventListener('click', (e) => {
      if (!settingsPanel.hidden && !settingsPanel.contains(e.target) &&
          !settingsBtn.contains(e.target)) setSettingsOpen(false);
    });

    const showStatus = (s, error) => {
      const wasConnected = !!(lastStatus && lastStatus.state === 'connected');
      lastStatus = s;
      // The borrow follows the CABLE as well as the view. Arriving connected
      // while the instrument view is already in front is the ordinary case —
      // the app opens there — and without this the first session of every
      // launch ran with Send CC however the player left it.
      if (s.state === 'connected' && !wasConnected && lastTouched === 'device') borrowSendCc();
      // Gone. The borrow is not ours to give back over a cable that is not
      // there; the marker on disk is what puts it back at the next connect.
      if (s.state !== 'connected' && wasConnected) ccBorrowed = false;
      connRow.className = s.state === 'connected' ? 'connected'
        : s.state === 'connecting' ? 'connecting'
        : error ? 'failed' : '';
      if (s.state === 'connected') {
        // "Pronto" — ready, and what an Italian says answering the phone:
        // the instrument has just spoken for the first time. Crumar was built
        // in Castelfidardo; this is the one place the app nods to that.
        // Firmware stays visible beside it — every protocol fact in this
        // project is version-gated, so the version is never decoration.
        // The device's firmware STRING is the whole banner — "CRUMAR Seven
        // v.1.37 Build date: Thu May 12 15:43:17 2022" — which repeats the
        // instrument name we just printed. Show the version; the full string
        // is one hover away, and stays verbatim there (Rule 5 in spirit: the
        // raw is never replaced by the tidied view, only summarised).
        const raw = String(s.firmware || '');
        const version = (/v\.?\s*([\d.]+)/i.exec(raw) || [])[1] || raw;
        connText.innerHTML =
          `Pronto · <span class="conn-name">Crumar Seven</span>` +
          `<span class="conn-fw" title="${esc(raw)}">${esc(version)}</span>`;
        connBtn.textContent = 'Disconnect';
        if (s.soundTable) {
          soundTable = s.soundTable;
          setSoundList(s.soundTable);
        }
        deviceStorage = s.storage || null;
        maybeOfferSendPc(s);
      } else if (s.state === 'connecting') {
        connText.textContent = 'Connecting…';
      } else {
        connText.textContent = error || 'No instrument connected';
        // The failure messages are full sentences and the strip clips them —
        // the tooltip is where the rest of the instruction lives.
        connText.title = error || '';
        connBtn.textContent = 'Connect';
      }
      // After the row's class is updated, so the re-render sees the new state.
      if (s.state !== 'connected') {
        audition.clearLive();
        liveSound = null; // no buffer, nothing for it to describe
        hideToast(); // nothing is in progress once the instrument is gone
      }
      connBtn.disabled = s.state === 'connecting';
      // DISABLED, NOT HIDDEN (Daniel, 18 Nov 2026). It read
      // `backupBtn.hidden = s.state !== 'connected'`.
      //
      // TWO REASONS, and the first is the one that applies to the whole pane.
      // The button lives in #fresh-line now, beside the freshness caveat, so
      // hiding it changed that line's layout between connected and
      // disconnected — the same jumpiness taken out of everything else here.
      // And a control that vanishes cannot teach anyone it exists: somebody
      // who has never connected a Seven sees no mention of backing one up.
      //
      // EVERY OTHER STATE IS UNTOUCHED. The label still swaps to "Cancel
      // backup" and "Cancelling…" while a run is in flight, and the branches
      // that set those are further down and do not look at this line — which
      // is why `disabled` is set here rather than the label: a disabled
      // button mid-run would be a different bug, and a run cannot start
      // without a connection in the first place.
      backupBtn.hidden = false;
      backupBtn.disabled = s.state !== 'connected';
      // The write gate: shown whenever the instrument's parameter table did not
      // match the one this build knows. Backup stays offered — reads are the
      // half that is still safe, and on a unit like this it is the half that
      // matters most.
      const gate = s.writes || { allowed: true, message: '' };
      writeGate.hidden = !!gate.allowed || s.state !== 'connected';
      if (!writeGate.hidden) {
        // Paragraphs, not one block: the banner says what this instrument is,
        // then what that costs, then what would help. Falls back to the
        // one-line message if a build ever hands us no paragraphs.
        const paras = (gate.paragraphs && gate.paragraphs.length)
          ? gate.paragraphs
          : [gate.message];
        writeGateText.textContent = '';
        for (const text of paras) {
          const p = document.createElement('p');
          p.textContent = text;
          writeGateText.appendChild(p);
        }
      }
      // Always offered: a settings gear that vanishes is a settings gear you
      // go looking for. It is the PANEL that reports there is no instrument.
      if (s.state !== 'connected') {
        backupRunning = false;
        soundTable = null;
        deviceStorage = null;
        setSettingsOpen(false);
      }
    };

    // Saves the instrument's own description, reveals the file, and opens the
    // issue page. The button says what happened rather than resetting silently,
    // because the file lands wherever the save dialog was pointed.
    reportBtn.addEventListener('click', async () => {
      reportBtn.disabled = true;
      const was = reportBtn.textContent;
      try {
        const r = await window.sevenAPI.midi.reportInstrument();
        reportBtn.textContent = r.ok ? 'Report saved' : was;
        if (!r.ok && r.error) toast(r.error);
      } catch (err) {
        toast(String(err.message || err));
      } finally {
        reportBtn.disabled = false;
        setTimeout(() => { reportBtn.textContent = was; }, 4000);
      }
    });

    // A patch that names a sound this instrument lacks is exactly when the
    // expansion list is worth reading — so the warning is the way in. Delegated
    // on the document: the badge is rendered as HTML by the renderer and by the
    // library view, and re-rendered constantly.
    document.addEventListener('click', (ev) => {
      const hit = ev.target.closest('.badge-warn, .sound-tag.is-warn, .warn-banner');
      if (!hit) return;
      ev.preventDefault();
      openSoundsModal();
    });

    const fmtElapsed = (ms) => `${Math.round(ms / 1000)}s`;

    // ── THE DURING VIEW ───────────────────────────────────────────────────
    //
    // A full backup is 32 slots and roughly 48 seconds of ~3,600 round trips,
    // and the only feedback used to be one line in the connection row — easy
    // to miss when you are watching the instrument, so the app looked idle for
    // most of a minute. The Seven's own 32 buttons light as the run reaches
    // each slot (Daniel, 2026-11-13).
    //
    // THIS IS NOT THE COMPLETION DIALOG and must never become it. The grid
    // says where the run is; `showBackupDone`'s "Backup completato!" says what
    // it did. Two views, two moments.
    //
    // The runner is untouched. Everything here is derived from the feed it
    // already emits: `backup-progress` fires when slot n STARTS being read, so
    // slot n-1 is the last one finished and n-1 (0-based) is the one in hand.
    let backupModal = null;
    let backupGrid = null;
    let backupClosing = false;
    // WHICH SLOTS THIS RUN HAS REACHED, as slot indices rather than a count
    // (29 Nov 2026). The grid used to be painted from `n - 1` read as a
    // count, which is only the same thing while the run walks 0..31 with no
    // skips — see the note above `paintBackup`. THE RUNNER DID NOT CHANGE for
    // this: the progress event already carries `n`, which is `slot + 1`, so
    // the set is accumulated here from events the renderer was already
    // receiving.
    let backupReached = new Set();
    // The last slot the run STARTED, kept so the final paint can tell an
    // aborted slot from a finished one without counting anything.
    let backupCurrent = null;

    const openBackupProgress = () => {
      backupClosing = false;
      const m = SevenModal.open({
        title: 'Backing up',
        bodyHtml:
          `<div class="bk-grid">${SevenModalPanel.buildGrid(window.sevenAPI.getPanelSvg())}</div>`
          + '<p class="bk-now" role="status"><span class="bk-where">Starting</span>'
          + '<span class="bk-name">Recalling the first preset…</span></p>'
          + '<p class="bk-count">0 of 32</p>',
        // NO AFFIRMATIVE BUTTON. The only answer here is "stop", and the
        // corner X already is it (Daniel, 2026-11-13: "the 'x' in the upper
        // right takes care of that"). So cancelLabel carries the whole
        // meaning — it is the X's accessible name and its tooltip, and the X
        // is now the only visible way to stop a 48-second run. It must never
        // go back to saying "Close".
        confirmLabel: '',
        cancelLabel: 'Cancel backup',
        tone: 'is-backup',
      });
      backupModal = m;
      backupGrid = m.body.querySelector('.bk-grid');
      backupReached = new Set();
      backupCurrent = null;
      SevenModalPanel.paintBackup(backupGrid, { done: backupReached, current: null });

      // EVERY WAY OUT OF THIS DIALOG MEANS THE SAME THING, so they all do it.
      // Escape, the corner X and the backdrop all settle the action as false,
      // and there is only one thing leaving can mean while a run is in flight:
      // stop it. The runner's Cancel is the safe one — it finishes the slot in
      // hand rather than aborting mid-read, and everything already saved stays
      // saved — so there is nothing here worth a second "are you sure".
      //
      // The run finishing closes this dialog itself, which also settles the
      // action; `backupClosing` is what tells the two apart, or every
      // successful backup would end by cancelling itself.
      (async () => {
        await m.action();
        if (backupClosing) return;
        await window.sevenAPI.midi.cancelBackup();
        backupBtn.textContent = 'Cancelling…';
        const where = m.body.querySelector('.bk-where');
        const name = m.body.querySelector('.bk-name');
        if (where) where.textContent = 'Cancelling';
        if (name) name.textContent = 'Finishing the preset it is reading…';
      })();
      return m;
    };

    const showBackupProgress = (ev) => {
      if (!backupModal) return;
      // `ev.n` is `slot + 1`, so this slot is `ev.n - 1`. It joins the reached
      // set AND is the one in hand: a lit button means the run REACHED that
      // slot, which is true the moment the read starts, and the cap says
      // which one is being read. DARK NEVER MEANS DONE.
      backupCurrent = ev.n - 1;
      backupReached.add(backupCurrent);
      SevenModalPanel.paintBackup(backupGrid, {
        done: backupReached, current: backupCurrent,
      });
      const where = backupModal.body.querySelector('.bk-where');
      const name = backupModal.body.querySelector('.bk-name');
      const count = backupModal.body.querySelector('.bk-count');
      if (where) where.textContent = `Bank ${ev.bank} · Preset ${ev.preset}`;
      if (name) name.textContent = ev.name;
      // THE RUNNER'S OWN CLOCK, not a second one ticking beside it. It moves
      // once per slot rather than once per second, which is honest about where
      // the figure comes from; a local ticker would be a second thing claiming
      // to know how long this has taken.
      if (count) count.textContent = `${ev.n} of ${ev.total} · ${fmtElapsed(ev.elapsedMs)}`;
    };

    // ALL 32 LIT, AND LONG ENOUGH TO SEE. The last progress event fires when
    // slot 32 STARTS reading, so the grid is only complete here — and a dialog
    // that closes on the same frame as its last light never showed it
    // (Daniel, 2026-11-13: "In the end, all 32 buttons are lit"). This beat is
    // the end of the during view, not a delay in front of the after view.
    const FINAL_LIGHT_MS = 700;
    const finishBackupProgress = async (ev) => {
      if (!backupModal) return;
      const m = backupModal;
      const grid = backupGrid;
      backupClosing = true;
      backupModal = null;
      backupGrid = null;
      // `ev.slots` is what the runner actually finished. On an abort that is
      // fewer than were lit — the slot in flight was lit and never saved — so
      // its light goes out here. Correct, and the connection row says why.
      //
      // WHICH SLOT GOES DARK IS NOW ANSWERED BY INDEX, NOT BY ARITHMETIC. The
      // two numbers compared here are both COUNTS — how many the runner
      // finished against how many we watched it start — and the thing removed
      // is the slot we know it was on. Nothing indexes a slot by a count.
      //
      // `ev.ok` CANNOT STAND IN FOR THIS, which is why the comparison is
      // worth its three lines: a CANCEL finishes the slot in hand (the
      // runner's Cancel is the safe one) while a 1500ms timeout does not, so
      // "did the last slot finish" is not the same question as "did the run
      // succeed".
      if ((ev.slots || 0) < backupReached.size && backupCurrent != null) {
        backupReached.delete(backupCurrent);
      }
      SevenModalPanel.paintBackup(grid, { done: backupReached, current: null });
      await new Promise((r) => setTimeout(r, FINAL_LIGHT_MS));
      m.close();
    };

    const showBackupDone = async (ev) => {
      backupRunning = false;
      backupBtn.textContent = 'Back up Seven';
      connBtn.disabled = false;
      await finishBackupProgress(ev);
      if (!ev.ok) {
        connText.textContent = `Backup ${ev.slots ? `stopped after ${ev.slots}/32` : 'failed'} — ${ev.error || 'aborted'}`;
        return;
      }
      const where = ev.restored
        ? `returned to Bank ${ev.finalBank} · Preset ${ev.finalPreset}`
        : `Bank ${ev.finalBank} · Preset ${ev.finalPreset} is loaded`;
      const counts = `${ev.unchanged} unchanged, ${ev.created} new`;
      connText.textContent = ev.cancelled
        ? `Backup cancelled at ${ev.slots}/32 — ${counts} · ${where}`
        : `Backed up 32/32 in ${fmtElapsed(ev.durationMs)} — ${counts} · ${where}`;
      // A FINISHED RUN LANDS ON BACKUPS, and the new row arrives there
      // (Daniel, 16 Nov 2026). ALREADY BEING THERE IS NOT A SPECIAL CASE —
      // setView is idempotent, so this is one line rather than a branch, and
      // the arrival happens either way because it is driven by the row's key
      // being new to the list rather than by the tab changing.
      //
      // BEFORE refreshLibrary, so the list renders once with the new run in
      // it rather than rendering the old set and then again — which would
      // show the arrival flare on rows that were already there.
      setView('backups');
      refreshLibrary();
      // Say it plainly, not only in the connection row. A backup is the thing
      // this app exists for, and it finishing deserves more than a line of
      // status text changing behind you (Daniel, 2026-08-13). Cancelled runs
      // get the same shape with the honest number — they DID save what they
      // reached, and that is worth confirming rather than treating as a
      // failure.
      const n = ev.cancelled ? ev.slots : 32;
      SevenModal.confirm({
        title: ev.cancelled ? 'Backup cancelled' : 'Backup completato!',
        // NO DEDUPE COUNTS HERE. "(32 unchanged, 0 new)" sat under this line
        // until 14 Nov 2026, when the person who wrote the app could not read
        // it: "What does (32 unchanged, 0 new) refer to? Do we need it?" A
        // rewording was drafted and he removed the sentence instead — the
        // announcement says the thing he asked for and nothing else. The split
        // still exists where somebody looking for it can find it: the
        // connection row's own line, and the library's dated records.
        bodyHtml:
          `<p class="bk-sum">${n} preset${n === 1 ? '' : 's'} backed up<br>to your computer</p>`,
        confirmLabel: 'Done',
        cancelLabel: 'Close', // the corner X's accessible name, not a button
        tone: 'is-announce',
      });
      // The announcement has been dismissed. A cancelled run does not count:
      // it saved what it reached, which is worth confirming and is not the
      // completed operation the ask is owed to (docs/DONATIONS.md).
      if (!ev.cancelled) await maybeAsk();
    };

    // THE ONE WAY TO READ 32 SLOTS. Extracted from the button's own listener
    // on 16 Nov 2026 so the stale-backup offer can call it rather than
    // growing a second path: the confirm dialog, the session end, the plan,
    // the progress grid and the Cancel state are all here, and a copy of them
    // would be five things to keep in step instead of none.
    async function startBackupRun() {
      // End any live session FIRST, and let its recall land. A backup recalls
      // each slot and reads the edit buffer — so if something is auditioning
      // when the run reaches that slot, the buffer's contents get written down
      // as the preset. That happened on 2026-08-12: Bank 2 Preset 4 was
      // recorded as a bare Clavi Piano while the instrument still held Shapes
      // Clav. The record was wrong, not the Seven, which is the worse failure
      // of the two — a backup that lies is worse than one that refuses.
      if (audition.endSession()) await new Promise((r) => setTimeout(r, 600));
      // Confirm in one of our own modals. The wording comes from the main
      // process, which is the only side that knows whether the panel has told
      // us which preset the Seven is sitting on.
      const plan = await window.sevenAPI.midi.backupPlan();
      if (!plan || !plan.ok) return;
      const go = await SevenModal.confirm({
        title: plan.title,
        bodyHtml: plan.bodyHtml,
        confirmLabel: plan.confirmLabel,
        cancelLabel: 'Cancel',
        tone: 'is-announce',
      });
      if (!go) return;
      const { started } = await window.sevenAPI.midi.backup();
      if (started) {
        backupRunning = true;
        backupBtn.textContent = 'Cancel backup';
        connBtn.disabled = true;
        connText.textContent = 'Backing up… starting';
        openBackupProgress();
      }
    }

    // ---- THE STALE-BACKUP OFFER ------------------------------------------
    //
    // A full read of 32 slots is 45-50 seconds. Far too long to do on every
    // launch, and it is the same operation the "Back up Seven" button
    // already performs — so the app OFFERS it rather than doing it.
    // (It is not in the toolbar any more either: it sits in the freshness
    // line under the Seven tab's rows.)
    //
    // IT NEVER BLOCKS THE BOOT. It is not awaited by anything on the startup
    // path and it appears AFTER the app is up, over a window the player can
    // already use. Declining costs one click and nothing else; accepting runs
    // the ordinary backup, with its own confirm and its own progress grid.
    //
    // ONCE PER SESSION, WHATEVER THE ANSWER. The flag is set before the
    // dialog opens, not after it is answered: set afterwards, a second
    // trigger arriving while the first dialog was still on screen would open
    // a second one. There is no "don't ask again" box — once a session is
    // already the whole rule, and a checkbox would be a second mechanism for
    // a promise the first one keeps (Daniel, 16 Nov 2026).
    let backupOfferMade = false;
    async function maybeOfferStaleBackup() {
      if (backupOfferMade) return false;
      backupOfferMade = true;
      if (backupRunning) return false;
      // A BACKUP NEEDS THE INSTRUMENT. The loader only appears when there is
      // one to read, but a connect can still fail, and offering to back up
      // something that is not answering would be an offer the app cannot
      // keep.
      if (!connRow.classList.contains('connected')) return false;
      // THE THRESHOLD, with a development override. Read at CALL time rather
      // than at startup, so window.__SEVEN_ENV is already there — the harness
      // injects it on did-finish-load, which is long before this fires. (The
      // boot loader's own flag could not use this seam for exactly that
      // reason and goes through preload instead.)
      //
      // It exists because the alternative way to reach this path in a test is
      // to wait two weeks. Absent, the named default stands.
      const envDays = Number((window.__SEVEN_ENV || {}).SEVEN_BACKUP_STALE_DAYS);
      const days = Number.isFinite(envDays) && envDays >= 0
        ? envDays : SevenOtsFreshness.BACKUP_STALE_DAYS;
      if (!SevenOtsFreshness.backupIsStale({ asOf: banksAsOf, now: new Date(), days })) {
        return false;
      }
      // THE NUMBER IS LIVE. Built from the same ago() every dated row in the
      // app uses, so this sentence cannot drift from the one under the slot
      // list — and cannot say "1 days ago", because ago() answers "yesterday"
      // there. At exactly the threshold it reads "2 weeks ago".
      const age = SevenLibraryView.ago(banksAsOf);
      if (!age) return false;
      const go = await SevenModal.confirm({
        title: `Your last backup was ${age}. Back up the Seven now?`,
        confirmLabel: 'Back up now',
        // "Continue", not "Not now" or "Skip": declining is not a deferral,
        // it is carrying on with what you opened the app to do.
        //
        // IT IS THE DENY SLOT, NOT THE CANCEL ONE, and the difference is not
        // cosmetic: `cancelLabel` does not draw a button at all — it names
        // the corner X (modal.js, shell()). Daniel's layout is two buttons
        // side by side, and `denyLabel` is the one that renders a second
        // button. Both resolve false, so the branch below is unchanged.
        // cancelLabel carries the same word so the X means the same thing.
        denyLabel: 'Continue',
        cancelLabel: 'Continue',
        // ENTER MUST NOT START A 50-SECOND READ. Without this, Enter resolves
        // true wherever focus is — and this dialog arrives unbidden, over an
        // app somebody was about to use, which is exactly when a stray
        // keypress happens. Focus starts on the way out instead.
        defaultDeny: true,
        tone: 'is-announce',
      });
      if (go) await startBackupRun();
      return true;
    }

    // NOT AWAITED, which is the never-blocks rule written as code. The boot
    // path dispatches and carries on; whether this opens a dialog, and what
    // the player does with it, cannot hold anything up.
    document.addEventListener('seven-boot-settled', () => { maybeOfferStaleBackup(); });

    backupBtn.addEventListener('click', async () => {
      // CANCELLING STAYS ON THE BUTTON. It is what the button means while a
      // run is going, and nothing else offers it — the stale-backup offer
      // starts runs, it does not stop them.
      if (backupRunning) {
        await window.sevenAPI.midi.cancelBackup();
        backupBtn.textContent = 'Cancelling…';
        return;
      }
      await startBackupRun();
    });

    connBtn.addEventListener('click', async () => {
      const connected = connRow.classList.contains('connected');
      // Disconnecting BY HAND means "leave it alone" — auto-connect stays off
      // until this session asks again, or the app is relaunched. Anything else
      // would fight the user.
      autoConnectSuspended = connected;
      try {
        if (connected) await window.sevenAPI.midi.disconnect();
        else await window.sevenAPI.midi.connect();
      } catch (err) {
        // Message text comes from the layer (already user-facing).
        showStatus({ state: 'disconnected' }, err.message.replace(/^.*Error: /, ''));
      }
    });

    // ---- Auto-connect ------------------------------------------------------
    // Connecting is not passive: it probes for life, reads the sound table and
    // pins the Send PC global (restoring it on disconnect). So this only fires
    // when a Seven is actually on the bus, never speculatively, and it backs
    // off after a failure until the port comes and goes again — a device that
    // refuses to answer should not be poked every three seconds forever.
    let autoConnectSuspended = false;
    let lastPresence = false;
    let failedWhilePresent = false;

    // ---- THE BOOT LOADER ----------------------------------------------------
    //
    // Launching with a Seven attached shows a blank window while the app reads
    // the instrument, and that read is a MEASURED median of 2072ms. The mark
    // warms up like a bulb for exactly as long as the read takes; index.html
    // carries the whole animation and every rule behind it.
    //
    // THIS HALF DOES THREE THINGS AND NOTHING ELSE: show it when a read is
    // about to start, light it when the read lands, and take it away. The
    // timing of the climb is not decided here — that is the point of the
    // design, and a JS timer driving brightness would be the thing it avoids.
    //
    // ONCE PER SESSION. It is a BOOT loader: a reconnect three seconds later,
    // or after a cable is replugged, must not black out an app somebody is
    // already using.
    let bootLoaderUsed = false;
    let bootStatusTimer = null;
    const bootEl = () => document.getElementById('boot-loader');
    const bootMark = () => document.getElementById('boot-mark');
    const bootStatus = () => document.getElementById('boot-status');

    // THE STATUS LINE ONLY APPEARS IF SOMETHING IS WRONG.
    //
    // A normal boot says nothing: the mark warming up already says the app is
    // busy, and a line repeating it is noise in a moment that lasts three
    // seconds. The line is for the case where the warm-up stops being
    // reassuring — a cable half in, the instrument switched off — and then it
    // says what is being waited on.
    //
    // 4000ms, CHOSEN FROM THE MEASUREMENTS AND NOT ROUNDED TO TASTE. Six cold
    // boots with the Seven attached read 2634, 2642, 2958, 2967, 2975 and
    // 3007ms, so the slow end of a NORMAL boot is just over three seconds.
    // 4000 sits a third above that: far enough that a healthy launch never
    // trips it, including on a unit with more expansions installed (the sound
    // table is read per id, so it grows with them) or a machine under load,
    // and close enough that somebody staring at a wrong-looking screen is
    // told within a second or so of starting to wonder.
    //
    // The override is the test seam, the same one the harness uses to hand
    // SEVEN_-prefixed flags to the renderer. Without it the late path could
    // only be reached by breaking a cable by hand.
    // It comes through PRELOAD, not window.__SEVEN_ENV: the harness injects
    // that on did-finish-load, which is after this file has run and — measured
    // — after the loader has already set its timers. Preload is the only seam
    // that runs first.
    const BOOT_STATUS_AFTER_MS = (() => {
      const override = window.sevenAPI.bootStatusAfterMs
        && window.sevenAPI.bootStatusAfterMs();
      return typeof override === 'number' ? override : 4000;
    })();

    function showBootLoader() {
      const el = bootEl();
      const mark = bootMark();
      if (!el || !mark || bootLoaderUsed) return false;
      bootLoaderUsed = true;
      // The same artwork the header inlines. Never an <img>: the paths are
      // `fill="currentColor"` and an <img> is its own document.
      mark.innerHTML = window.sevenAPI.getLogoSvg();
      mark.classList.add('is-warming');
      // Nothing is said yet. If the read runs long the line arrives on its
      // own; the class is what fades it in, so it does not snap on.
      clearTimeout(bootStatusTimer);
      bootStatusTimer = setTimeout(() => {
        const st = bootStatus();
        const m = bootMark();
        // Only while still reading. A landing that beat the timer by a
        // millisecond must not be followed by a line saying it is waiting.
        if (!st || !m || m.classList.contains('is-lit')) return;
        st.textContent = 'Reading the instrument…';
        st.classList.add('is-late');
      }, BOOT_STATUS_AFTER_MS);
      el.hidden = false;
      return true;
    }

    // THE MARK FLIES TO WHERE THE LOGO LIVES AND BECOMES IT.
    //
    // FLIP: the nav logo is already in the DOM behind the overlay, so its
    // final rect is measured and inverted onto the loader's mark, then played
    // back to identity. Both are the same inlined artwork, so nothing is
    // matched by hand. Transform only — width/height/top/left are layout and
    // would leave the compositor.
    //
    // THE HANDOFF IS THE WHOLE PROBLEM. One frame with neither mark visible
    // is a flash; one frame with both is a double image. The guarantee is
    // that the two mutations happen in ONE SYNCHRONOUS BLOCK — the browser
    // cannot paint between two statements in the same task, so revealing the
    // nav ink and hiding the overlay in adjacent lines is the same frame by
    // construction. It is not a timing coincidence and no delay is tuned.
    //
    // The nav ink is hidden for the whole flight rather than at the end, so
    // there is never a moment where both exist on screen.
    function flyBootLoaderToNav() {
      const el = bootEl();
      const mark = bootMark();
      const navInk = document.querySelector('.top-logo .top-logo-ink');
      const navSvg = navInk && navInk.querySelector('svg');
      const markSvg = mark && mark.querySelector('svg');
      const navTab = document.querySelector('.top-logo');

      // THE SAME END STATE EITHER WAY. No nav logo to fly to, or the player
      // asked for less motion: the loader simply goes.
      // Asked of src/view-anim.js, which is the app's one answer to this
      // question — app.js and library-view.js each carried their own copy of
      // the expression until 18 Nov 2026.
      const reduced = SevenViewAnim.reducedMotion();
      const finish = () => {
        if (navInk) navInk.style.visibility = '';   // reveal the nav mark …
        const node = bootEl();
        if (node) { node.hidden = true; node.classList.remove('is-flying'); }  // … and drop the loader, same frame
        if (markSvg) { markSvg.style.transition = ''; markSvg.style.transform = ''; markSvg.style.transformOrigin = ''; }
        if (mark) mark.classList.remove('is-flying', 'to-resting');
        // THE APP IS NOW USABLE. Announced rather than called directly: what
        // listens for it is the stale-backup offer, which lives with the
        // backup code it reuses and not with the loader. An event keeps the
        // loader ignorant of what comes after it, which is why it can be read
        // on its own.
        //
        // Dispatched AFTER the overlay is gone, so anything it opens appears
        // over a window the player can already use — the offer must never be
        // a gate on the boot.
        document.dispatchEvent(new CustomEvent('seven-boot-settled'));
      };
      if (!el || el.hidden) return;
      if (!navSvg || !markSvg || reduced) return finish();

      const from = markSvg.getBoundingClientRect();
      const to = navSvg.getBoundingClientRect();
      if (!from.width || !to.width) return finish();
      const scale = to.width / from.width;

      // The nav logo is lit only while the Seven tab is selected, and the app
      // opens on whichever tab it was left on. Arriving at the wrong
      // brightness and correcting afterwards would be a second movement.
      const lands = navTab && navTab.getAttribute('aria-selected') === 'true';

      navInk.style.visibility = 'hidden';
      markSvg.style.transformOrigin = 'top left';
      void markSvg.offsetWidth;                       // settle the origin before animating
      mark.classList.add('is-flying');
      if (!lands) mark.classList.add('to-resting');
      el.classList.add('is-flying');
      markSvg.style.transform =
        `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${scale})`;

      // transitionend is the signal; the timeout is the guarantee. A dropped
      // transition (a backgrounded window will do it) must not leave the app
      // under a sheet it cannot click.
      let done = false;
      const land = () => { if (done) return; done = true; finish(); };
      markSvg.addEventListener('transitionend', (e) => {
        if (e.propertyName === 'transform') land();
      }, { once: true });
      setTimeout(land, 700);
    }

    // Lands the mark on full and then removes the overlay. Called on BOTH
    // outcomes — a read that fails still has to give the window back, or a
    // failure to connect would leave a bulb warming over a dead app forever.
    function landBootLoader(status) {
      const el = bootEl();
      const mark = bootMark();
      if (!el || el.hidden) return;
      if (mark) mark.classList.add('is-lit');
      // NOTHING IS SAID ON THE WAY OUT. This used to read "Crumar Seven · 27
      // sounds" — which the toolbar already says, better and permanently, as
      // "Pronto · CRUMAR SEVEN 1.37". The loader was repeating it for a
      // fraction of a second before the flight took it away, so there was
      // nothing worth reading in that moment (Daniel, 16 Nov 2026). Nothing
      // replaces it.
      //
      // And the late line is cancelled wherever it is: a read that resolves
      // at 3.9 seconds must not be followed at 4.0 by a line saying it is
      // still waiting.
      clearTimeout(bootStatusTimer);
      const st = bootStatus();
      if (st) { st.textContent = ''; st.classList.remove('is-late'); }
      // Long enough for the landing to be seen as a landing (the mark takes
      // 400ms to reach full), then it flies into the nav.
      setTimeout(flyBootLoaderToNav, 560);
    }

    async function autoConnectTick() {
      if (connRow.classList.contains('connecting')) return;
      const connected = connRow.classList.contains('connected');
      const present = await window.sevenAPI.midi.present();

      // Unplugged while connected. Nothing tells us — MIDI has no hang-up — so
      // the port simply stops existing and the app would otherwise keep saying
      // Pronto to an instrument that left. Drop back to the manual state.
      if (connected && !present) {
        lastPresence = false;
        failedWhilePresent = false;
        try {
          await window.sevenAPI.midi.disconnect();
        } catch { /* already gone; the Send PC marker survives for next launch */ }
        showStatus({ state: 'disconnected' }, 'The Seven was unplugged.');
        return;
      }
      if (connected) return;
      if (autoConnectSuspended) return;
      if (!present) {
        // Unplugged: forget the earlier failure, so replugging tries again.
        lastPresence = false;
        failedWhilePresent = false;
        return;
      }
      const justAppeared = !lastPresence;
      lastPresence = true;
      if (failedWhilePresent && !justAppeared) return;
      // ONLY WHEN THERE IS SOMETHING TO READ. Everything above has already
      // established that: `present` is true, nothing is connected yet, and a
      // connect is about to run. With no instrument this line is never
      // reached, so there is no loader over an empty library.
      const showing = showBootLoader();
      try {
        const status = await window.sevenAPI.midi.connect();
        if (showing) landBootLoader(status);
      } catch (err) {
        if (showing) landBootLoader(null);
        failedWhilePresent = true;
        showStatus({ state: 'disconnected' }, err.message.replace(/^.*Error: /, ''));
      }
    }

    autoConnectTick();
    setInterval(autoConnectTick, 3000);

    // WHETHER THE INSTRUMENT IS THERE CHANGES WHAT THE LIBRARY CAN SAY.
    //
    // "Is this sound installed" is answered from the connected unit's own
    // table, which the STORE learns in the main process on this same event —
    // and nothing re-listed the library when it did. So the view went on
    // holding the list it fetched at startup: connected, with the "Connect
    // your Seven to see which sounds are installed" line still up and not one
    // patch flagged as needing a sound the unit lacks (found in a screenshot
    // an hour after 1.5.1 shipped, 2026-08-23).
    //
    // ON THE TRANSITION, not on every status event. Status arrives repeatedly
    // — the auto-connect tick runs every 3s — and one library.list() is 6.6ms
    // against 54 files, which is exactly the cost the focus handler above
    // refuses to spend on a label.
    //
    // BOTH DIRECTIONS. Disconnecting has to re-list too, or the badges go
    // stale the other way: rows claiming an instrument that is no longer
    // there.
    let wasConnected = null;
    window.sevenAPI.midi.onEvent((ev) => {
      if (ev.type === 'status') {
        const live = ev.state === 'connected';
        if (wasConnected !== null && live !== wasConnected) refreshLibrary();
        wasConnected = live;
      }
      if (ev.type === 'status') showStatus(ev, ev.error);
      else if (ev.type === 'connect-progress') {
        // Only while connecting — a stale progress line must never sit on top
        // of a finished connection.
        if (connRow.classList.contains('connecting')) {
          connText.textContent =
            ev.phase === 'sounds' ? 'Reading sounds…'
              : ev.phase === 'params' ? `Reading parameters… ${ev.done} of ${ev.total}`
                : 'Checking the connection…';
        }
      }
      else if (ev.type === 'backup-progress') {
        // TWO VIEWS OF ONE EVENT, never two claims. The grid is the during
        // view; the connection row is what is still on screen once the dialog
        // goes, and what a screenshot of the window shows. Both are written
        // here from the same `ev`, in the same branch, so they cannot drift —
        // and dropping the connection-row half would leave "Backing up…
        // starting" sitting behind the dialog for the whole run and then
        // jumping straight to a result.
        showBackupProgress(ev);
        connText.textContent =
          `Backing up… ${ev.n}/${ev.total} — Bank ${ev.bank} · Preset ${ev.preset} · ${ev.name} · ${fmtElapsed(ev.elapsedMs)}`;
      } else if (ev.type === 'backup-done') showBackupDone(ev);
      else if (ev.type === 'current-sound') {
        // The device broadcasts this on every sound change. While live it is
        // the buffer telling us what it now holds; otherwise it belongs to a
        // recall, which ends the live session anyway.
        // Ignore it while a load is in flight: the broadcast belongs to the
        // patch being sent, and by the time it arrives the selection may have
        // moved on — which showed the PREVIOUS patch's instrument in the
        // header, one step behind the list (Daniel, 2026-08-12, arrowing
        // through the library).
        // ANSWERS THE APP'S OWN RECALL, if one is outstanding: this is the
        // slot's real sound, read for free from the broadcast the recall
        // produced. Recorded before the live-session logic below, which is
        // about the edit buffer rather than about the slot.
        const forSlot = soundList.find((x) => x.id === ev.soundId);
        if (forSlot && recordSlotSound(forSlot.name)) {
          // renderList(), not a name for a function that never existed. This
          // said renderBanks() from 4a49a4d until 2026-08-21: nothing by that
          // name is defined anywhere, so the call threw a ReferenceError and
          // took the rest of this branch with it — the rows never re-rendered
          // and the header never repainted. Both suites stayed green, because
          // app.js has no unit coverage and the scenario that would have seen
          // it needs an instrument. It was caught by watching the real app
          // with a Seven attached.
          renderList();
          // BOTH labels, not just the header's: with the library open the strip
          // carries its own copy of this sentence.
          refreshAgeLabels();
        }
        if (audition.isLive() && !audition.isBusy()) {
          const found = soundList.find((x) => x.id === ev.soundId);
          const patch = currentPatch();
          if (found && patch && found.name !== patch.soundName) {
            liveSound = found;
            renderDetail();
          } else if (found && patch && found.name === patch.soundName && liveSound) {
            liveSound = null; // back to what the patch names
            renderDetail();
          }
        }
      }
      else if (ev.type === 'transfer-stored') {
        // The instrument's own evidence that the hold landed. It advances the
        // walk exactly where the button would have — one path forward, so the
        // manual answer and the observed one can never disagree.
        if (transferStored) transferStored(ev);
      }
      else if (ev.type === 'panel-cc') {
        // THE EXPRESSION PEDAL'S OWN POSITION (Daniel, 18 Nov 2026).
        //
        // Measured on hardware: the Seven sends CC 11 — the MIDI Expression
        // Controller — as the pedal moves, carrying its RAW position 0..127
        // regardless of exp_mn/exp_mx. The destination parameter is NOT
        // modulated, so there is no read that says what the pedal is doing;
        // this is the only signal there is. See docs/DEVICE.md.
        //
        // IT MARKS THE PEDAL'S OWN RANGE BAR AND NOTHING ELSE. Putting a mark
        // on the DESTINATION parameter's bar would mean interpolating between
        // the range ends, and that interpolation is a model of the
        // instrument's behaviour that cannot be checked from this side of the
        // cable. Here the mark is the pedal's position on a track that is
        // already 0..127, so no inference is made at all.
        if (ev.cc === PEDAL_CC) {
          // THE FIRST MESSAGE IS THE ONE THAT RENDERS. The span is drawn by
          // renderRangeRow, and only when `pedalPos` is not null — so while
          // the position is unknown there is no node, and nothing to move.
          // Suppressing the render on every message (below) therefore left the
          // mark unable to be BORN: measured on hardware 18 Nov 2026, 95
          // messages arrived and no mark was ever drawn.
          //
          // The alternative was building the node here, which would put the
          // mark's markup in two places and let them drift. One render on the
          // transition from unknown keeps it in exactly one.
          const wasUnknown = pedalPos == null;
          pedalPos = ev.value;
          // NOT A RE-RENDER, for every message after the first. A slow sweep
          // is ~140 of them, and rebuilding the detail pane for each would be
          // 140 full renders — and would fight the scroll position the pane
          // works to preserve. The marks are moved in place; the next ordinary
          // render picks the value up from `view`.
          //
          // movePedalMark answers whether the drawing is CORRECT, so the only
          // renders here are the first message of the session and the moments
          // the pedal's assignment has changed out from under the marks.
          if (wasUnknown || !movePedalMark()) renderDetail();
        }
        audition.onPanelCc(ev.cc);
      } else if (ev.type === 'program-change' && !backupRunning) {
        // A recall replaces the edit buffer wholesale, so anything we were
        // holding there is gone. Say so instead of leaving controls that look
        // live but are editing a different preset.
        // A Program Change while live can mean two opposite things: the user
        // recalled a different preset (the buffer is replaced, edits lost), or
        // the user HELD a preset button to store what they just made (the
        // buffer is intact and the edit is now permanent). Announcing loss for
        // both told people their work was gone at the exact moment they saved
        // it. So ask the instrument instead of guessing.
        // The module decides whether this is the echo of a recall the app
        // sent, or the player reaching for the panel. During a transfer every
        // PC is ours, so the question doesn't arise.
        const ours = transferRunning || audition.onProgramChange(ev);
        // Send PC on: panel recalls are slot-identified, so the bank region
        // follows the hardware — but only when it was the HARDWARE. Following
        // our own echo moved the selection out from under a player browsing
        // the library, and the next arrow key then walked the other list.
        if (!ours) {
          deviceSel = { bank: ev.bank - 1, preset: ev.preset - 1 };
          bankIndex = ev.bank - 1;
          setLastTouched('device');
          resetCollapsed();
          renderAll();
        }
      }
      // current-sound events also arrive here (recalls without Send PC give
      // sound identity but not the slot — not enough to move the selection).
    });

    window.sevenAPI.midi.status().then((s) => showStatus(s));
  }

  resetCollapsed();
  renderAll();
})();
