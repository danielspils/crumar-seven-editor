'use strict';

// Audition mode and live editing: the part of the app that speaks to the edit
// buffer. Lifted out of app.js, where it had grown to a third of the file and
// tangled with bank navigation, because it is the piece with the most rules
// and the most ways to be wrong — every state here was learned from something
// going wrong on the instrument.
//
// The rules, in one place:
//   - a control is live ONLY while the buffer is known to hold the patch on
//     screen, which is true only after an audition and while still connected;
//   - a write stores the value the device ECHOED, never the one requested;
//   - a Program Change means either a recall or a panel store, so the buffer
//     is re-read before deciding which;
//   - the app's own recall echo is not the player reaching for the panel;
//   - nothing here stores anything: the three-second panel hold is the only
//     way onto the instrument, and Save to Computer the only way onto disk.
//
// app.js supplies the selection model and rendering through `deps`; this
// module owns everything about the live session itself.

(function (global) {
  const esc = (v) =>
    String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // deps: { el, getTarget, getPatch, renderDetail, refreshLibrary, getEntries,
  //         undoStack }
  function create(deps) {
    const el = deps.el;
    const toast = (text, opts) => SevenToast.show(text, opts);
    const hideToast = () => SevenToast.hide();

  // {kind, text, file} — a result belongs to the patch it came from, so it is
  // shown only while that patch is still the selected one.
  let auditionNote = null;

  // Which patch the bar acts on. The selection model lives in app.js;
  // this module only asks which file is in front of the user.
  const auditionTarget = () => deps.getTarget();

  // The bar says ONE thing, and only once there is something to say: your
  // changes are not saved, and here is how to keep them.
  //
  // It used to announce a mode — AUDITION MODE, with a chip, a Reset button
  // and a way out. That mode was never a place the player was in; it was the
  // app's own bookkeeping for "the instrument's buffer holds what is on
  // screen", which selecting a patch now guarantees on its own. What is left
  // is the fact the app cannot do for you: storing needs your hands on the
  // panel (Daniel, 2026-08-12).

  function renderAuditionBar(patch, live) {
    const target = auditionTarget();
    if (!target) return '';

    // Two words of text, not two buttons. A filled button sat in a column of
    // 12px labels and read as the loudest thing on the panel, and it was
    // competing for shape with everything else (Daniel, 2026-08-13). These are
    // links: the same size as the lines above them, told apart by colour and
    // weight rather than by chrome.
    //
    // Both are always present, dimmed and inert until there is something to
    // save. The note, when there is one, goes on its own line underneath.
    // NOT on Bank 1. The Seven refuses a store there — the bank is hardware
    // write-protected — so the control offered a walkthrough of a hold that
    // cannot work and then said so in brackets underneath. A control that
    // explains why it will fail should not be a control (Daniel, 2026-08-14).
    //
    // Everything else about Bank 1 stays: the slot loads, its parameters are
    // live, the carousel changes its sound. All of that is the edit buffer,
    // which the instrument allows. Only KEEPING it there is refused, so only
    // the control that offers to keep it goes away.
    const slot = deps.getSlot && deps.getSlot();
    const onFactoryBank = !!slot && slot.bank === 0 && deps.lastTouchedDevice && deps.lastTouchedDevice();

    // ~~A Crumar capture on disk. Editing it in place is refused — it seeds
    // every generated patch of its model — so the way to edit it is offered
    // here, BEFORE any editing, rather than turning up as a copy you did not
    // ask for at save time (Daniel, 2026-08-14).~~
    //
    // `donorEntry` AND `isBackupRecord` AND `savesAsNew` ALL STOOD HERE and
    // went together on 29 Nov 2026, in that order, because each had exactly
    // one consumer and they formed a chain: donorEntry fed isBackupRecord,
    // which fed savesAsNew, which fed the label and `data-save-mode`. Take
    // the label and the attribute and nothing reads any of them.
    //
    // THE DONOR PROTECTION ITSELF IS NOT AFFECTED and must not be thought to
    // be: it lives in `canUpdate()` and in `saveLiveToLibrary`, which refuse
    // a Bank 1 donor on their own lines (see the note at canUpdate — "the
    // donor test is written out even though a Bank 1 patch is ALSO a backup
    // record", so the day the record rule changes the donors do not lose
    // their protection silently). What went from here is only the label's
    // inference about it.
    //
    // ~~ONE CONTROL, THREE CONTEXTS (Daniel, 2026-08-21).~~
    //
    //   ~~ON THE SEVEN   "Save as new patch"  ALWAYS available~~
    //   ~~Backups        "Save as new patch"  when something has drifted~~
    //   ~~Patches        "Save patch"         when something has drifted~~
    //
    // **ONE CONTROL, ONE LABEL, THREE AVAILABILITIES** is the claim now. The
    // contexts still differ in WHEN the button appears — always on the Seven,
    // on drift elsewhere — and no longer in what it says.
    //
    // ~~The label names the DESTINATION, never "save edits": a backup is not
    // written to and cannot be, so a label promising to save into one would be
    // describing something the app refuses to do.~~ The DIALOG names the
    // destination now, which is the whole point of the change: a backup
    // record's chooser offers Save to Patches and nothing else.
    //
    // ON THE SEVEN is always on because there is no file behind a bank slot to
    // compare against. The app knows only what that slot held at the last
    // backup, and the preset may have changed on the instrument since — so it
    // cannot honestly claim the player edited anything, because it does not
    // know what the slot contained. An always-available control claims
    // nothing; a drift marker there would be a guess.
    const onSeven = !!(deps.lastTouchedDevice && deps.lastTouchedDevice());
    // ON THE SEVEN IT IS JUST "Save patch" NOW, and the two destinations are
    // explained inside the modal instead of being compressed into a label.
    // "Save as new patch" is what Daniel could not read in the moment — "What
    // does that mean? I know now but only because I'm working on the software"
    // — because it describes the FILING rather than the choice. The choice is
    // the instrument or the computer, and that question belongs where both
    // answers are visible at once.
    //
    // ~~Elsewhere the label is unchanged: on a backup record "Save as new
    // patch" names the destination correctly and is the whole truth about what
    // the button does, a record never being written to.~~
    //
    // **SUPERSEDED 29 Nov 2026 — IT IS "Save patch" IN EVERY CONTEXT NOW.**
    // The reasoning above was right and is now SPENT, which is a different
    // thing from having been wrong: the long label existed to name the
    // destination back when the dialog behind it did not. It does now. The
    // chooser says "Save to Patches / saves a copy to the Patches tab" in
    // words, with the other destinations beside it, so the button was saying
    // the same thing twice.
    //
    // AND SAYING IT IN A COLUMN TOO NARROW TO SHOW IT. `.save-slot` carries
    // `overflow: hidden`, and in a setlist or on a backup record the engine
    // column's text track cut "Save as new patch" to "Save as new patc"
    // (Daniel, on screen). THE LABEL IS THE WRONG THING TO FIX WITH WIDTH:
    // item 18 settled that geometry four days ago with a measured 104px floor
    // and a picture that yields, and re-opening it for a string would be the
    // wrong lever.
    //
    // The old comment is kept because it is the record of a label doing a
    // dialog's job — worth recognising the next time a control's text starts
    // explaining a destination.
    const saveLabel = 'Save patch';

    const bar = (live, note, kind = '') =>
      `<div class="audition-bar ${live ? 'is-live' : 'is-idle'}">` +
      `<span class="save-actions">` +
      // SHOWN ONLY WHEN THERE IS SOMETHING TO SAVE, and hidden rather than
      // removed: the slot keeps its height either way, so the panel does not
      // jump the instant somebody touches a knob. A control that shoves the
      // layout around on the first edit is worse than one that is always there
      // (Daniel, 2026-08-21).
      //
      // It was DISABLED before, which is not the same thing — a disabled
      // button still drew in full, in the action colour, on a patch nobody had
      // edited. Measured on an unedited backup record: disabled=true,
      // color rgb(79,185,106), opacity 1.
      //
      // `live` is this bar's own argument — whether anything has drifted — so
      // the button follows drift everywhere except ON THE SEVEN, where it is
      // always present because there is no file to compare against.
      // TWO STATES, BOTH CLICKABLE (docs/save-what-you-hear.md §3). Outlined
      // with nothing changed, solid once something has — the button was always
      // reachable on a bank slot, and now it says which of the two it is
      // rather than only appearing when it has something to ask for.
      //
      // Outlined is NOT disabled. Saving an untouched slot to the library is a
      // real thing to want — it is how an unedited factory preset gets pulled
      // into Patches — and it is what this control has always done here.
      // `data-save-mode` STOOD HERE and is gone (29 Nov 2026). It reported
      // `new` or `overwrite` off `savesAsNew`, and it had NO consumer in
      // `src/` at all — the only reader in the repo was
      // save-button-contexts.js, so it was a test-only surface and the test
      // was reading something nothing else read.
      //
      // IT HAD ALSO GONE WRONG. It claimed `overwrite` in Patches, which was
      // an inference the save chooser replaced: from 29 Nov the chooser
      // decides the destination from the door and the origin, and in Patches
      // it can offer a patch overwrite or a copy depending on what is open.
      // An attribute asserting a distinction the app no longer makes is worse
      // than no attribute, because a test can pass on it.
      `<button type="button" id="save-live-btn"` +
      `${onSeven
        ? ` class="${live ? 'is-ready' : 'is-quiet'}"`
        : (live ? '' : ' class="is-hidden" tabindex="-1" aria-hidden="true" disabled')}>` +
      `${saveLabel}</button>` +
      // NO "Send to Seven" HERE, in any context. It is not a link: it moved to
      // the rows, where every other per-patch action already lives.
      `</span>` +
      (note ? `<span class="audition-note ${kind}">${note}</span>` : '') +
      `</div>`;

    // Losing the cable is not the same as walking away from a patch: you did
    // not choose it, so the edits stay and the bar keeps a way to save them.
    const stranded =
      !isConnected() && liveEdit && driftNow() && liveEdit.file === target.file;
    if (stranded) {
      return bar(true, 'The Seven disconnected. These edits are still here — save them to keep them.', 'is-error');
    }
    if (!isConnected()) return bar(false, '');

    const mine = auditionNote && auditionNote.file === target.file;
    const dirty = !!(live && liveEdit && driftNow());
    // A note about what just happened (saved, copied) belongs on the quiet
    // state too — it is news, not an alarm.
    return bar(dirty, mine ? esc(auditionNote.text) : '', mine ? auditionNote.kind : '');
  }

  // ---- Drift: is anything different from what was sent? --------------------
  //
  // Replaces `liveEdit.dirty`, which was set the moment a control was touched
  // and never recomputed — so turning a knob up and back left the save button
  // showing, offering to save an edit that no longer existed. A flag records
  // that something happened; only a comparison says whether anything differs,
  // and differing is what the button is for (src/drift.js, and the tests there
  // pin the restore case specifically).
  const driftNow = () => (liveEdit ? SevenDrift.hasDrift({
    baseline: liveEdit.baseline,
    live: liveEdit.params,
    baselineSound: liveEdit.baselineSound,
    liveSound: liveEdit.liveSoundName || liveEdit.baselineSound,
  }) : false);

  // Which keys actually differ — used to check the buffer survived a recall.
  // This was `liveEdit.touched`, a set of everything the session had written;
  // a comparison is strictly better, because a value written and then put back
  // is not evidence of anything and only wasted one of the eight reads.
  const driftedKeys = () => {
    if (!liveEdit || !liveEdit.baseline) return [];
    return Object.keys(liveEdit.params).filter(
      (k) => Number(liveEdit.params[k]) !== Number(liveEdit.baseline[k])
    );
  };

  // Is there anything to save right now? The panel uses it to decide whether
  // the controls have just come alive and should say so.
  function saveIsActive() {
    const target = auditionTarget();
    if (!target) return false;
    if (!isConnected()) return !!(liveEdit && driftNow() && liveEdit.file === target.file);
    return driftNow();
  }

  // The working copy of a patch that the instrument's edit buffer is known to
  // hold. Set by a successful Audition and ONLY by that: without it, a control
  // would be editing whatever the Seven happens to be playing, which is not
  // what is on screen. Cleared on disconnect and when another patch is chosen.
  const labelFor = (key) => {
    const p = (deps.schema && deps.schema.parameters || []).find((x) => x.key === key);
    return p ? p.label : key;
  };

  let liveEdit = null; // { file, patchIndex, params, dirty }
  // Which slot the Seven was sitting on when this session started. Leaving
  // audition mode is an act in the APP — the instrument goes on playing
  // whatever we last put in its buffer — so a session that ends cleanly puts
  // the instrument back where it found it. Without this you leave audition
  // mode, select something else, and are still hearing the sound you were
  // trying out (Daniel, 2026-08-12: "I'm hearing a CP80 even when I've
  // switched to another patch").
  let cameFrom = null; // { bank, preset }, 0-based, or null if unknown

  const rememberWhereWeWere = () => {
    cameFrom = (deps.getSlot && deps.getSlot()) || null;
  };

  // Put it back. Never when the session is dirty: a recall replaces the edit
  // buffer, and unsaved edits live there.
  const restoreWhereWeWere = () => {
    const back = cameFrom;
    cameFrom = null;
    if (!back || !isConnected()) return;
    // Mark it as OURS before it goes. The Seven echoes the Program Change and
    // the app moves its selection to follow the hardware — which is right when
    // a player presses a panel button, and wrong when the app pressed it. Left
    // unmarked, putting the instrument back yanked the selection to the bank
    // region mid-browse, so the next arrow key moved the wrong list.
    markOurRecall(back.bank * 8 + back.preset);
    window.sevenAPI.midi.recall(back.bank, back.preset);
  };

  const isConnected = () => {
    const row = document.getElementById('connection-row');
    return !!row && row.classList.contains('connected');
  };

  // Live requires BOTH: the buffer holds this patch, and we still have the
  // instrument. Without the second, the controls would keep accepting edits
  // that go nowhere.
  function isLive() {
    const t = auditionTarget();
    return !!(
      liveEdit && t && liveEdit.file === t.file && liveEdit.patchIndex === t.patchIndex &&
      isConnected()
    );
  }

  // Losing the instrument ends the live session, but NOT the working copy when
  // it holds unsaved edits — those values are real, the device confirmed each
  // one, and dropping them silently would lose work. The bar stays visible
  // with a Save button and says the connection is gone.
  function clearLive() {
    stopPanelPoll();
    if (!liveEdit) return;
    if (!driftNow()) liveEdit = null;
    deps.renderDetail();
  }

  // One parameter, one write. The value stored is the one the device ECHOED,
  // never the one requested — if the Seven clamps or refuses, the panel shows
  // what the instrument actually did.
  let sendInFlight = false;
  let pendingSend = null;
  let auditionInFlight = false;

  // WHEN THE WRITE STARTED, so a stuck flag can be told from a busy one.
  //
  // `sendInFlight` is cleared in a `finally`, so an exception cannot strand
  // it. A PROMISE THAT NEVER SETTLES CAN: `finally` never runs, the flag
  // stays true for the life of the page, and every later press is folded
  // silently into `pendingSend`. That is the one mechanism consistent with
  // Daniel's report of pills that neither acted nor said why and came back
  // after a reload — a reload is exactly what clears module state.
  //
  // UNPROVEN AS THE CAUSE. It is reported here as the mechanism this guards,
  // not as a diagnosis, because nothing captured the state while it was
  // happening.
  let sendStartedAt = 0;
  // Generous on purpose. A single setParam round trip measured ~12ms on
  // Daniel's unit (the whole 39-parameter effects chain takes 483ms), so four
  // seconds is hundreds of times the normal cost and cannot fire on a merely
  // slow instrument. It is a floor under "nothing is happening", not a
  // timeout on the write.
  const STUCK_MS = 4000;
  const sendIsStuck = () => sendInFlight && (Date.now() - sendStartedAt) > STUCK_MS;

  async function sendEdit(key, value, opts = {}) {
    if (!isLive()) return;
    if (sendInFlight) { pendingSend = { key, value, opts }; return; } // coalesce a drag
    sendInFlight = true;
    sendStartedAt = Date.now();
    // What the parameter held before this write — the thing an undo puts back.
    // Read before the send, because the send overwrites it.
    const before = liveEdit.params[key];
    try {
      const r = await window.sevenAPI.midi.setParam(key, value);
      // A REPLY THAT IS NOT THERE IS NOT A SUCCESS (18 Nov 2026).
      //
      // This read `r.ok` straight away, so a null or undefined reply threw
      // `Cannot read properties of null`. handleStatePill calls sendEdit
      // WITHOUT await and without a .catch, so that throw became an unhandled
      // rejection: no toast, no note, and — because the throw jumps past it —
      // no deps.renderDetail() either. THE PILL WOULD SIT THERE DOING
      // NOTHING, which is one of the shapes Daniel's inert-pills report could
      // have taken.
      if (!r) {
        auditionNote = {
          kind: 'is-error',
          text: 'The Seven did not answer that change. Try again.',
          file: liveEdit.file,
        };
      } else if (r.ok) {
        // An edit to the instrument's buffer joins the app's one undo stack,
        // so Cmd-Z means the same thing here as it does in the library. Not
        // recorded when the undo IS the caller, or the stack would grow a rung
        // every time you stepped back down it.
        if (!opts.undoing && before != null && before !== r.value && deps.undoStack) {
          deps.undoStack.push(`${labelFor(key)} → ${before}`, async () => {
            await sendEdit(key, before, { undoing: true });
          });
        }
        liveEdit.params[key] = r.value;
        auditionNote = null;
      } else {
        auditionNote = { kind: 'is-error', text: r.error, file: liveEdit.file };
      }
    } finally {
      sendInFlight = false;
    }
    deps.renderDetail();
    if (pendingSend) {
      const next = pendingSend;
      pendingSend = null;
      sendEdit(next.key, next.value, next.opts);
    }
  }

  // Panel moves announce themselves by CC. The CC number says WHICH parameter
  // moved — that mapping is device-verified in the schema — but its value is
  // not interpreted: how a CC value maps onto a parameter's range has never
  // been demonstrated, so the arrival is treated as a notification and the
  // real value is read back over SysEx. Reads are coalesced per parameter, so
  // sweeping a knob costs one read after it settles, not one per CC.
  let ccMap = null;
  const ccTimers = new Map();

  async function onPanelCc(cc) {
    if (!isLive()) return;
    if (!ccMap) ccMap = await window.sevenAPI.midi.ccMap();
    const key = ccMap[cc];
    if (!key) return;
    clearTimeout(ccTimers.get(key));
    ccTimers.set(key, setTimeout(async () => {
      ccTimers.delete(key);
      if (!isLive()) return;
      const r = await window.sevenAPI.midi.readParam(key);
      if (r && r.ok && liveEdit && liveEdit.params[key] !== r.value) {
        liveEdit.params[key] = r.value;
        // Follow the value either way — the panel is the truth about the
        // buffer. But only call it UNSAVED WORK if it was not the recall's own
        // burst describing what it just loaded.
        //
        // THAT SENTENCE WAS HERE FROM THE START AND NOTHING DID IT. settling()
        // was written for exactly this on 2026-08-13, after a recall's 22-CC
        // burst marked a brand-new session dirty before anyone had touched the
        // instrument — and it was defined, set, and never called. This is its
        // caller. Inside the window the reading describes what was just
        // LOADED, so the baseline moves with the working copy and nothing is
        // reported as the player's edit.
        if (settling()) liveEdit.baseline[key] = r.value;
        deps.renderDetail();
      }
    }, 80));
  }

  // WHAT A READING OFF THE INSTRUMENT DOES TO THE WORKING COPY — in one
  // place, because there are now two callers and the rule is subtle enough
  // that two copies of it would drift. The decision itself is in
  // src/drift.js (absorbPanelRead) and is unit-tested there; this is the part
  // that touches `liveEdit`.
  //
  // A VALUE READ FROM THE INSTRUMENT IS NOT AN EDIT. The first reading of a
  // parameter establishes what this session started from — the record the
  // baseline was seeded from was simply out of date — so the baseline moves
  // with it. Without that, one stale parameter in a backup made every visit to
  // that slot report unsaved changes nobody had made (measured on Bank 3
  // Preset 5: zd6_br, record 0, instrument 1).
  //
  // SEEN, whether or not it differed. Marking only on a difference would let a
  // parameter that happened to match at first be absorbed as "first" later,
  // swallowing a real edit.
  function absorbOneRead(key, reading) {
    if (!liveEdit) return false;
    const firstSeen = !liveEdit.panelSeen[key];
    liveEdit.panelSeen[key] = true;
    const verdict = SevenDrift.absorbPanelRead({
      firstSeen,
      // Anything outstanding is the player's: a send that has gone out and not
      // been echoed is a value they asked for.
      editInFlight: sendInFlight || !!pendingSend,
      current: liveEdit.params[key],
      reading,
    });
    if (!verdict.changed) return false;
    liveEdit.params[key] = verdict.param;
    if (verdict.baseline) liveEdit.baseline[key] = verdict.param;
    return true;
  }

  // ---- B7: THE PANEL IS A CACHED VIEW, SO ASK BEFORE A DRAG WRITES ---------
  //
  // THE BUG. A bar writes the pointer's ABSOLUTE position (intentFrom:
  // `pct * max`). When the instrument has moved without the app originating
  // the change, the number on screen is stale — so a player who sees 0 and
  // aims for 32 moves the device from 113 to 32: the opposite direction from
  // what they asked, by 81. Measured 15 Nov 2026 on hardware
  // (test/ui/scenarios/fx2-delay-display.js). It self-corrects on the write
  // that does the damage, which is why three sessions on B5 never caught it.
  //
  // THE FIX, Daniel's call 16 Nov 2026: read THAT ONE PARAMETER at the moment
  // the slider is grabbed, put the true value on screen, and let the drag
  // start from there. One parameter, at the grab — not on hover, not on view
  // entry, not the whole panel. A single read is ~13ms measured
  // (param-read-cost.js, median of 25), which is inside the 100ms a press
  // absorbs; the whole buffer is ~1437ms and would be a stall.
  //
  // NOT A RELATIVE DRAG. That fixes the symptom and adds a new lie — the
  // handle at 0 while the device holds 113, so dragging to the far right
  // stops meaning 127. A control that looks absolute and behaves relative is
  // worse than one that is briefly wrong, and it would cost the deliberate
  // "press anywhere on the track, no handle to hunt for" interaction across
  // every control in the app.
  //
  // A FAILED READ MUST NOT SWALLOW THE GESTURE. If the instrument does not
  // answer inside the budget the drag proceeds on the old behaviour: a rare
  // wrong value beats a control that sometimes does not work because MIDI
  // hiccuped. The timeout is what makes that true — without it a lost reply
  // leaves the press waiting forever.
  const GRAB_READ_MS = 120;

  async function readBeforeDrag(key) {
    if (!isLive()) return false;
    let r = null;
    try {
      r = await Promise.race([
        window.sevenAPI.midi.readParam(key),
        // Resolves null rather than rejecting: a timeout here is not an error,
        // it is the decision to carry on. The abandoned read settles later and
        // is ignored, which is harmless — readParam has no side effect.
        new Promise((res) => { setTimeout(() => res(null), GRAB_READ_MS); }),
      ]);
    } catch {
      return false;                       // the same answer as a timeout
    }
    if (!r || !r.ok || !liveEdit) return false;
    const moved = absorbOneRead(key, r.value);
    if (moved) deps.renderDetail();
    return moved;
  }

  // The six panel-owned Clavi tabs announce nothing (flag=0, cc=-1), so the
  // only way to follow them is to look. While a Clavi patch is live, poll them
  // about once a second — six reads, well inside what the port carries (a
  // backup does ~75 a second). Any other engine polls nothing.
  const PANEL_OWNED = ['zd6_br', 'zd6_tr', 'zd6_md', 'zd6_sf', 'zd6_cd', 'zd6_ab'];
  let panelPoll = null;

  function startPanelPoll() {
    stopPanelPoll();
    panelPoll = setInterval(async () => {
      if (!isLive()) return stopPanelPoll();
      if (!PANEL_OWNED.some((k) => k in liveEdit.params)) return stopPanelPoll();
      let changed = false;
      for (const key of PANEL_OWNED) {
        const r = await window.sevenAPI.midi.readParam(key);
        if (!r || !r.ok || !liveEdit) continue;
        // SEEN, whether or not it differed. Marking only on a difference would
        // let a parameter that happened to match at first be absorbed as
        // "first" later, swallowing a real edit.
        // THE SAME RULE THE GRAB READ USES — absorbOneRead above, which is
        // where the reasoning lives. Two copies of it would drift, and the
        // half that drifted would be the one nobody was looking at.
        if (absorbOneRead(key, r.value)) changed = true;
      }
      // A tab move AFTER that is the PLAYER's edit — it makes the buffer differ
      // from what this session started with, so it counts as unsaved work.
      if (changed) deps.renderDetail();
    }, 1000);
  }

  function stopPanelPoll() {
    clearInterval(panelPoll);
    panelPoll = null;
  }

  // Reads back the parameters this session changed and compares them with the
  // working copy. Still ours -> the buffer survived, so stay live. Changed ->
  // a genuine recall replaced it, so end the session and say so.
  async function checkBufferAfterRecall(ev) {
    const file = liveEdit.file;
    // Prefer the parameters this session changed; with none yet, sample the
    // patch itself. Clearing without checking meant an unexplained Program
    // Change silently ended a session whose buffer was still perfectly intact.
    const changed = driftedKeys();
    const keys = (changed.length ? changed : Object.keys(liveEdit.params)).slice(0, 8);
    if (!keys.length) {
      liveEdit = null;
      deps.renderDetail();
      return;
    }
    let intact = true;
    for (const key of keys) {
      const r = await window.sevenAPI.midi.readParam(key);
      if (!r || !r.ok || r.value !== liveEdit.params[key]) { intact = false; break; }
    }
    if (intact) {
      // Nothing to say. The buffer still holds what is on screen, which is the
      // ordinary state of things now that selecting a patch loads it — and a
      // paragraph explaining that a hold you just performed probably worked is
      // a paragraph about the absence of a problem (Daniel, 2026-08-12).
      auditionNote = null;
    } else {
      const stale = driftNow();
      liveEdit = null;
      auditionNote = {
        kind: 'is-error',
        file,
        text: stale
          ? 'The Seven recalled a different preset — your unsaved edits are gone.'
          : 'The Seven recalled a preset, so audition mode ended.',
      };
    }
    deps.renderDetail();
  }

  // Reaching for a control while not in audition mode IS the request to edit,
  // so it offers the way in rather than explaining why nothing happened. The
  // modal is the door: Start Audition walks through it, the X declines.
  // Guarded against re-entry: the send takes a moment, and until it lands the
  // row is still not live — so a second click on the control (or on another
  // one) used to open a second copy of the same modal.
  let offering = false;
  // Every recall WE issue, until its echo comes back. A list, not one slot:
  // selecting a patch can fire two in a row — one to put the instrument back
  // where the last session started, then one for the slot just chosen — and
  // with room for only the latest, the first echo arrived unrecognised, was
  // read as the player pressing a panel button, and dragged the selection back
  // to the bank it had just left (Daniel, 2026-08-12: "I click Bank 3/button 2
  // and it flips back to Bank 2").
  let ourRecalls = []; // [{ program, until }]

  const markOurRecall = (program) => {
    const now = Date.now();
    ourRecalls = ourRecalls.filter((r) => r.until > now);
    ourRecalls.push({ program, until: now + 2500 });
  };

  const claimOurRecall = (program) => {
    const now = Date.now();
    const i = ourRecalls.findIndex((r) => r.program === program && r.until > now);
    ourRecalls = ourRecalls.filter((r) => r.until > now);
    if (i < 0) return false;
    ourRecalls.splice(i, 1);
    return true;
  };

  async function offerAudition() {
    // EVERY PATH THAT REFUSES TO OPEN A SESSION DROPS THE PENDING MOVE
    // (5 Dec 2026). `applyPendingIntent` already states the rule — "a pending
    // move is a one-shot: if the send fails or the offer is declined, it is
    // dropped rather than lying in wait" — and only the LAST branch of this
    // function was keeping it. The four guards below returned with the intent
    // still set, so a refused reach left a move lying in wait for the next
    // successful entry.
    //
    // IT WAS REACHABLE, AND NOT ONLY BY THE CONTROL THAT SET IT. `app.js`
    // calls `offerAudition()` on its own for a mode dropdown, with no intent
    // of its own to overwrite a stale one. So: press a pill (or a bar) while
    // disconnected and get the toast, plug in, then change a dropdown — and
    // the session would open and fire the earlier flip. A write the player
    // did not ask for, at a moment they were doing something else.
    //
    // Pre-existing for bars and range handles since 2026-08-12; found while
    // adding the pill to the same mechanism, which is what made it worth
    // closing rather than noting.
    //
    // SILENT NO LONGER (Daniel, 18 Nov 2026). Both of these flags are cleared
    // in a `finally`, so only a promise that never settles can strand them —
    // and if one is stranded, every press from then on returned here and did
    // nothing at all, with no way for the player to tell that from a dead
    // control. Whether this is what happened on the instrument is not
    // established; that it CAN happen and would be invisible is.
    if (offering || auditionInFlight) {
      pendingIntent = null;
      toast('Still working on the last thing you asked for');
      return;
    }
    // Already live: this control simply isn't editable — an inert row, or a
    // shape with no live handler yet (the pedal's range pair). Offering to
    // start audition mode here walked the whole entry path and ended up
    // pressing the button that now reads "Reset sound", which asks about
    // discarding the very edits the user was in the middle of making.
    if (isLive()) { pendingIntent = null; return; }
    // No cooldown and no once-per-patch memory: reaching for a control IS the
    // request to edit, so it asks every time. The modal-on-every-touch loop
    // this once guarded against was the recall echo ending live sessions, and
    // that is fixed at the source — suppressing the offer only left someone
    // who dismissed it with controls that did nothing at all.
    if (!isConnected()) {
      pendingIntent = null;
      toast('Connect the Seven to edit sounds');
      return;
    }
    // AND THIS ONE TOO. No target means nothing is selected to make live, and
    // returning in silence left the player pressing a control that could
    // never do anything. It is a real state — the pane can be open with no
    // patch chosen — so it gets a sentence rather than a fix.
    if (!auditionTarget()) {
      pendingIntent = null;
      toast('Choose a patch first — there is nothing to edit yet');
      return;
    }
    offering = true;
    try {
      // No modal on this path. Touching a control is already the request, so
      // asking again only added a step to dismiss — and a modal that can
      // reappear is a modal that can trap you. What the rule is gets taught
      // once by the Audition button, and stated permanently in the bar.
      // No button and no dialog. Reaching for a control is the request; the
      // app makes the buffer match what is on screen and then does what you
      // reached for. There is nothing here for the player to agree to.
      await preview(auditionTarget());
      hideToast();
      if (isLive()) await applyPendingIntent();
      else pendingIntent = null;
    } finally {
      offering = false;
    }
  }

  const rowKeyOf = (el) => {
    const row = el.closest('.param.is-live');
    return row ? { key: row.dataset.key, max: Number(row.dataset.max) } : null;
  };

  // The move that PROMPTED audition mode. Reaching for a control while the
  // patch is not live opens the session — and then the move itself was lost,
  // so you had to make it twice: once to be asked, once to mean it. This
  // remembers what you were reaching for and does it as soon as the session
  // opens (Daniel, 2026-08-12).
  let pendingIntent = null;

  const intentFrom = (e, el) => {
    const row = el.closest('.param');
    if (!row || !row.dataset.key) return null;
    const key = row.dataset.key;
    const setter = el.closest('[data-set]');
    if (setter) return { key, value: Number(setter.dataset.set) };
    // A RANGE HANDLE CARRIES ITS OWN KEY, which is not the row's. Without
    // this the pedal's range opened a session and then dropped the move that
    // asked for it, so you had to drag twice — once to be let in, once to
    // mean it.
    const grip = el.closest('.range-handle[data-range-key]');
    if (grip) {
      const track = grip.closest('.param-rangebar');
      const rMax = Number(track && track.dataset.rangeMax);
      const rRect = track && track.getBoundingClientRect();
      if (!rRect || !rRect.width || !Number.isFinite(rMax)) return null;
      const rPct = Math.max(0, Math.min(1, (e.clientX - rRect.left) / rRect.width));
      return { key: grip.dataset.rangeKey, value: Math.round(rPct * rMax) };
    }
    const bar = el.closest('.param-bar');
    if (bar) {
      const rect = bar.getBoundingClientRect();
      const max = Number(row.dataset.max);
      if (!rect.width || !Number.isFinite(max)) return null;
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      return { key, value: Math.round(pct * max) };
    }
    return null;
  };

  // Called once a session is live. A pending move is a one-shot: if the send
  // fails or the offer is declined, it is dropped rather than lying in wait.
  async function applyPendingIntent() {
    const intent = pendingIntent;
    pendingIntent = null;
    if (!intent || !isLive()) return;
    await sendEdit(intent.key, intent.value);
  }

  // THE EXPRESSION PEDAL'S RANGE: two handles, two parameters, one row.
  //
  // It needs its own handler because every other row carries ONE key, on the
  // row, and rowKeyOf() reads it from there. This row carries two, so a press
  // on the track cannot say which parameter it meant — the key comes off the
  // HANDLE instead (data-range-key).
  //
  // GRAB THE HANDLE YOU PRESSED, not the nearest value. Nearest-wins reads
  // well until the two coincide, and min EQUAL to max is a state Daniel
  // wants reachable — at which point "nearest" is a coin toss and the row
  // becomes unpredictable exactly where it is most delicate. Pressing a
  // handle is unambiguous, and when they overlap the one on top takes it and
  // dragging it away reveals the other.
  //
  // NO CLAMPING BETWEEN THEM. min above max reverses the pedal (manual), and
  // min equal to max leaves it no travel; clamping the handles to each other
  // would delete both states while looking like tidiness.
  el.addEventListener('pointerdown', async (e) => {
    const grip = e.target.closest('.param.is-live .range-handle[data-range-key]');
    if (!grip) return;
    e.preventDefault();
    const key = grip.dataset.rangeKey;
    const track = grip.closest('.param-rangebar');
    const max = Number(track && track.dataset.rangeMax);
    if (!key || !track || !Number.isFinite(max)) return;

    // THE SAME READ-FIRST DISCIPLINE AS THE BARS (B7): ask the instrument what
    // this parameter actually is before writing from what the panel believes.
    let released = false;
    const earlyUp = () => { released = true; };
    window.addEventListener('pointerup', earlyUp, { once: true });
    const corrected = await readBeforeDrag(key);
    window.removeEventListener('pointerup', earlyUp);
    if (!isLive()) return;

    // RE-QUERIED AFTER THE READ. A correction re-renders the detail pane, and
    // the node measured before it is detached — a detached node reports zeros
    // from getBoundingClientRect rather than throwing, which would read as a
    // track that teleported to the origin.
    const liveTrack = corrected
      ? (el.querySelector(`.param.is-live[data-key] .range-handle[data-range-key="${key}"]`)
        || grip).closest('.param-rangebar')
      : track;
    const rect = liveTrack.getBoundingClientRect();
    if (!rect.width) return;

    const valueAt = (clientX) => {
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return Math.round(pct * max);
    };
    let last = null;
    const move = (ev) => {
      const v = valueAt(ev.clientX);
      if (v !== last) { last = v; sendEdit(key, v); }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    move({ clientX: e.clientX });
    if (released) return;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });

  // Bars: press or drag anywhere along the track. Value follows the pointer,
  // rounded to the parameter's own range — no separate handle to hunt for.
  el.addEventListener('pointerdown', async (e) => {
    const idleBar = e.target.closest('.param:not(.is-live) .param-bar');
    if (idleBar) {
      // Remember where on the bar they pressed; the click handler that follows
      // opens the offer.
      pendingIntent = intentFrom(e, idleBar);
      return;
    }
    const bar = e.target.closest('.param.is-live .param-bar');
    if (!bar) return;
    // BEFORE ANY await. preventDefault is only honoured while the event is
    // still being dispatched, so it cannot move below the read.
    e.preventDefault();
    const info = rowKeyOf(bar);
    if (!info) return;
    // The press position, taken now: `e` survives the await but the element
    // may not, and reading it here keeps the two independent.
    const downX = e.clientX;

    // ---- B7: ASK THE INSTRUMENT WHAT THIS PARAMETER ACTUALLY IS ----------
    //
    // ~13ms measured, and the drag proceeds either way (readBeforeDrag).
    //
    // A RELEASE DURING THE READ IS A CLICK, NOT A DRAG. Watched for while the
    // read is in flight, because the move/up listeners cannot be registered
    // until after it — registering them first would let a pointermove land
    // mid-read and write from exactly the stale value this is correcting.
    // Without this watch, a press and release inside 13ms would arm a drag
    // with no gesture left to end it.
    let released = false;
    const earlyUp = () => { released = true; };
    window.addEventListener('pointerup', earlyUp, { once: true });
    const corrected = await readBeforeDrag(info.key);
    window.removeEventListener('pointerup', earlyUp);
    // The session can end while the read is in flight — the cable is one
    // thing Daniel moves between this app and his JUNO-X rig.
    if (!isLive()) return;

    // RE-MEASURED AFTER THE READ, because a correction re-renders the detail
    // pane and the node measured before it is detached — and a detached node
    // reports zeros from getBoundingClientRect rather than throwing, which
    // reads as a bar that teleported to the origin. The geometry is the same
    // either way; what matters is that the box belongs to an element that is
    // still in the document.
    const live = corrected
      ? (el.querySelector(`.param.is-live[data-key="${info.key}"] .param-bar`) || bar)
      : bar;
    const rect = live.getBoundingClientRect();
    if (!rect.width) return;

    const valueAt = (clientX) => {
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return Math.round(pct * info.max);
    };
    let last = null;
    const move = (ev) => {
      const v = valueAt(ev.clientX);
      if (v !== last) { last = v; sendEdit(info.key, v); }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };

    // THE PRESS ITSELF, from a panel that now agrees with the instrument.
    // This is the write B7 is about, and the only thing that changed is what
    // the player could see when they aimed it.
    move({ clientX: downX });
    if (released) return;            // it was a click; there is no drag to arm
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });

  // Switches, choice tabs and segmented selectors all carry their target value.
  el.addEventListener('click', (e) => {
    // Not live yet: any reach for a control offers audition mode.
    const idle = e.target.closest('.param:not(.is-live) [data-set], '
      + '.param:not(.is-live) .param-bar, '
      // The pedal's range handles reach for a session the same way a bar does.
      + '.param:not(.is-live) .range-handle[data-range-key]');
    if (idle) {
      pendingIntent = intentFrom(e, idle);
      offerAudition();
      return;
    }
    const hit = e.target.closest('.param.is-live [data-set]');
    if (!hit) return;
    const info = rowKeyOf(hit);
    if (!info) return;
    const want = Number(hit.dataset.set);
    // Each half of a choice tab carries ITS OWN value, so clicking the lit
    // side asks for the value already in place. Don't spend a write on it —
    // and don't let the silence read as a broken control: the hover styling
    // now marks the side that would actually change something.
    if (liveEdit.params[info.key] === want) return;
    sendEdit(info.key, want);
  });

  el.addEventListener('change', (e) => {
    const sel = e.target.closest('.param.is-live .param-select');
    if (!sel) return;
    const info = rowKeyOf(sel);
    if (info) sendEdit(info.key, Number(sel.value));
  });

  el.addEventListener('click', async (e) => {
    if (e.target.closest('#save-live-btn')) {
      const btn = e.target.closest('#save-live-btn');
      // NOT disabled, and the label does not change to "Saving…". The modal
      // opens instantly and nothing is read until a row is picked, so there is
      // no wait here to narrate — the wait happens inside the dialog, where
      // the dialog says so by going inert.
      btn.blur();
      await openSaveFlow({ fromNav: false });
      deps.renderDetail();
      return;
    }
    // The Audition button is gone. Selecting a patch already makes the
    // instrument play it — a bank slot by recall, a library patch by load — so
    // there is nothing left to press to "enter" anything, and the whole send
    // path that lived here now belongs to preview().
  });

  // SAVE AS NEW: the buffer, as its own patch in Patches.
  //
  // WHAT A SUCCESSFUL SAVE SAYS, for every path that writes a new patch.
  //
  // There were two, and they behaved differently for no decided reason. Saving
  // an edited BACKUP RECORD showed this dialog; "Save as new patch" showed a
  // toast and nothing else. The history is unambiguous: the dialog arrived on
  // 2026-08-14 with a rationale in its commit, and saveLiveAsNewPatch was
  // written a week later in 3333776 — a long, careful commit about labels,
  // live values, provenance and IPC shapes that says NOTHING about what
  // happens after a save succeeds. It shipped with a toast because that was
  // the quick thing, and the asymmetry has been there since its first line.
  // Never deliberate; found by Daniel using it (2026-08-23).
  //
  // IT TAKES YOU THERE FIRST, then confirms. Landing on the new patch is the
  // better half of what the old path did, so it happens BEFORE the dialog
  // opens — which also disposes of the ordering hazard the link was written
  // around ("arriving somewhere you cannot see is not arriving"). The arrival
  // is already made and is still there when the dialog closes.
  //
  // SO THE LINK IS GONE. "Go to your new patch" pointed at where the player
  // now already is.
  //
  // Not awaited, deliberately: the caller carries on — pushing its undo entry,
  // returning to the send flow — while the dialog sits there to be dismissed.
  //
  // IT DOES NOT TAKE YOU THERE WHEN YOU ASKED TO BE SOMEWHERE ELSE (14 Nov
  // 2026). Reached from the navigate-away guard, the player's click is already
  // a request to go to another patch — so arriving at the new file, and then
  // being moved off it again when the guard resolves, is a flash and a second
  // 1.3s send to the instrument for one gesture. The guard's own path says
  // where it saved and lets the navigation happen; the arrival belongs to the
  // Save button, where there is nowhere else the player was heading.
  function announceSaved(file, patchIndex, fallback, { reveal = true } = {}) {
    if (reveal && deps.revealPatch) deps.revealPatch(file, patchIndex);
    // Name the patch that now EXISTS, not the one that was open. Saving a
    // backup record's edit writes a new file, and the dialog used to announce
    // the record's own name — "Bank 1 Preset 4 — Clavi Piano" — for a patch
    // actually called "Clavi Piano copy" (Daniel, 2026-08-14). The slot prefix
    // is stripped by the library's own displayName, so the dialog and the row
    // it lands on agree.
    const entry = deps.getEntries().find(
      (e) => e.file === file && (e.patchIndex || 0) === (patchIndex || 0)
    );
    const view = typeof window !== 'undefined' ? window.SevenLibraryView : null;
    const shownName =
      (view && view.displayName && entry ? view.displayName(entry) : '')
      || (entry && entry.name) || fallback || 'This patch';
    // "Clavi Piano copy": the instrument leads, and the suffix the app added
    // is quieter than the name you would say out loud.
    const copySuffix = /\s(copy(?:\s*\d+)?)$/i.exec(shownName);
    const nameHtml = copySuffix
      ? `${esc(shownName.slice(0, copySuffix.index))} <span class="bk-suffix">${esc(copySuffix[1])}</span>`
      : esc(shownName);
    const saved = SevenModal.open({
      // NAMES THE TAB THE PLAYER CAN GO TO. "Sound saved to computer" said
      // where the bytes went; "Patches" is a place they can actually open.
      title: 'Saved to Patches',
      // NO "Saved as a copy." line under the name. The name directly above it
      // already ends in "copy", so the sentence restated what the reader had
      // just read (Daniel, 2026-08-22) — the same reason the "backup record is
      // unchanged" line went on 2026-08-14. Recorded here because the block
      // that recorded it was the one this helper replaced.
      bodyHtml: `<p class="bk-sum">${nameHtml}</p>`,
      confirmLabel: 'Done',
      cancelLabel: 'Close',
      tone: 'is-announce',
    });
    // Done, Escape, the corner X and the backdrop all just dismiss it.
    saved.action().then(() => saved.close());
  }

  // What is saved is WHAT IS LIVE, not the contents of whatever file is open.
  // That is the whole reason the control exists — you were playing a backup
  // record, or a bank slot with no file behind it at all, and the thing worth
  // keeping is what the instrument is holding. A copy-the-source
  // implementation discards exactly the edits the button was pressed for, and
  // it looks like it worked.
  //
  // Provenance is a NEW patch's: created now, instrument facts from what is
  // connected now, and nothing claimed when nothing is attached
  // (createPatchFromLive in library-store.js).
  // `fromSlot` is { bank, preset }, 1-BASED, when these values were read off a
  // preset on the instrument and the app can honestly say which — see
  // slotProvenance. Null everywhere else, and null is written as nothing
  // rather than as a guess.
  async function saveLiveAsNewPatch(values, { fromSlot = null, reveal = true } = {}) {
    const patch = deps.getPatch();
    if (!patch) return;
    const liveSound = deps.getLiveSound && deps.getLiveSound();
    const soundName = (liveSound && liveSound.name) || patch.soundName || '';
    // WHAT THE INSTRUMENT WAS HOLDING, read by the caller. It used to be
    // `liveEdit.params || patch.params` — the app's own copy, which on the ON
    // THE SEVEN path is the last backup record's values rather than anything
    // read from the buffer. That is the gap this change closes: the slot may
    // have been edited on the panel since, and those edits are exactly what is
    // being heard and asked for.
    const params = values || (liveEdit && liveEdit.params) || patch.params || {};

    const base = String(patch.name || soundName || 'Patch')
      .replace(/^Bank\s*\d+\s*Preset\s*\d+\s*—\s*/, '');
    const suggested = await window.sevenAPI.library.nextPatchName(base);
    // THE HEADING NAMES WHERE IT GOES and the button carries the action.
    // "Save as new patch" over a bare "Save" described the thing without
    // saying where it landed, and this modal is reached from several places
    // where that matters — a backup record, a bank slot with no file behind
    // it, and the send flow's "Save edits to new patch". All three end up in
    // the same place, so the heading can say so (Daniel, 2026-08-23).
    const chosen = await deps.askForName({
      title: 'Save to Patches tab', em: 'Patches', suggested,
      confirmLabel: 'Save as new patch',
    });
    // FALSE, not undefined: a caller that offered this as one of two choices
    // needs to tell "they cancelled the name" from "it saved", so it can put
    // its own question back rather than closing everything (app.js's send).
    if (!chosen) return false;

    let made;
    try {
      made = await window.sevenAPI.library.createFromLive({
        name: chosen,
        soundName,
        sampled: liveSound ? !!liveSound.sampled : undefined,
        params: { ...params },
        fromSlot,
      });
    } catch (err) {
      // The seam throws on a refusal, so this cannot be mistaken for success.
      toast(err.message || 'Could not save that patch');
      return false;
    }
    await deps.refreshLibrary();
    // The live session, if there is one, does NOT follow the new patch: you
    // were playing a record or a slot and you still are. The new patch is a
    // copy of this moment, not a change of what is open.
    //
    // The toast this replaces said the same words and then took itself away.
    // The other save path had a dialog; this one is the same act and now says
    // so the same way.
    if (made && made.file) announceSaved(made.file, made.patchIndex || 0, chosen, { reveal });
    return true;
  }

  // ---- SAVING: ASK THE INSTRUMENT, THEN WRITE ------------------------------
  //
  // WHAT YOU HEAR IS WHAT YOU GET. Daniel, 14 Nov: "What I'm hearing is what I
  // want to save .. so it shouldn't matter if it's partly programmed in the
  // app and partly on the Seven."
  //
  // Save used to write the app's own copy of the patch. That copy is a BELIEF
  // — the values the app sent, plus whatever panel moves it managed to follow
  // — and a belief is not what is sounding. So a save reads the edit buffer
  // off the instrument and writes THAT.
  //
  // Measured at roughly 1.3s, which is why it happens after the player has
  // chosen what they want, never while a dialog is opening and never on the
  // way out of a patch.

  // What the app believes, for when there is nothing to ask.
  function appParams() {
    const patch = deps.getPatch();
    return { ...((liveEdit && liveEdit.params) || (patch && patch.params) || {}) };
  }

  // Returns { params, missing, fromInstrument }, or NULL when the instrument
  // could not be read — in which case the caller must write nothing at all.
  //
  // A partial read is never returned (src/param-read.js). A file holding sixty
  // fresh values and fifty stale ones, saved under a name, is worse than no
  // file: nothing afterwards can tell it from a real one, and Daniel moves the
  // one USB cable between this app and his JUNO-X rig, so losing the
  // instrument mid-read is ordinary rather than exotic.
  // The OFFLINE case is not here: SevenSavePlan.valuesToWrite owns the
  // "nothing to ask, so write what the app has" branch, because that is the
  // decision and this is the wire.
  async function readWhatIsSounding() {
    const r = await window.sevenAPI.midi.readBuffer();
    if (!r || !r.ok) {
      auditionNote = {
        kind: 'is-error',
        file: liveEdit ? liveEdit.file : null,
        text: r && r.error
          ? `Nothing was saved — ${r.error}`
          : 'Nothing was saved — the Seven could not be read.',
      };
      return null;
    }
    const missing = r.missing || [];
    // NAMED, NEVER BACK-FILLED. The read list comes from the instrument's own
    // parameter table, so a unit reporting fewer parameters than the schema
    // carries simply has no value for those keys. Writing the app's copy into
    // them would mix a reading with a belief inside one file, and nothing
    // afterwards could tell which was which — the quiet version of a partial
    // read. Units do differ; that is why the fingerprint exists.
    if (missing.length) {
      auditionNote = {
        kind: 'is-error',
        file: liveEdit ? liveEdit.file : null,
        text: `Your Seven did not report ${missing.length} parameter`
          + `${missing.length === 1 ? '' : 's'}, so they are not in this patch: `
          + `${missing.slice(0, 6).join(', ')}${missing.length > 6 ? '…' : ''}`,
      };
    }
    return { params: r.params, missing, fromInstrument: true };
  }

  // WHICH SLOT THE HOLD WOULD OVERWRITE, or null when the app cannot honestly
  // say. The hold replaces whichever preset the Seven is sitting on — not the
  // one on screen — so a name printed from a stale belief is an instruction to
  // overwrite something the player did not mean. Worse than naming nothing.
  function holdSlot() {
    if (!(deps.slotIsKnown && deps.slotIsKnown())) return null;
    const slot = deps.getSlot && deps.getSlot();
    if (!slot) return null;
    return { bank: slot.bank + 1, preset: slot.preset + 1 };
  }

  // ---- THE SAVE FLOW -------------------------------------------------------
  //
  // ONE BUTTON ON SCREEN, one modal behind it. The two confusable labels —
  // "save to the Seven" and "save as a new patch" — must never both be on
  // screen at once, because Daniel could not tell them apart in the moment:
  // "They're hard to wrap my head around in the moment ... I know now but only
  // because I'm working on the software." Inside the modal they sit next to
  // each other and explain themselves by contrast, which is the one place the
  // pairing helps rather than hurts.
  //
  // Opens INSTANTLY. Nothing is read from the instrument until a row is
  // picked — the 1.3s belongs after the choice, never in front of it.
  //
  // Resolves 'saved', 'leave' (discard and go) or 'stay'.
  async function openSaveFlow({ fromNav = false } = {}) {
    const changed = driftNow();
    const slot = holdSlot();
    // BACK, 29 Nov 2026, with the update row it names — see save-plan.js.
    const target = openEntry();
    // WHICH ROWS, and why, is SevenSavePlan's — injected and unit-tested,
    // because none of it is reachable from a UI scenario without a connected
    // instrument. This half only draws what it is told.
    // ~~TWO ARGUMENTS WENT WITH THE UPDATE ROW on 28 Nov 2026~~ — and came
    // back with it on 29 Nov. The note left here that day said deleting
    // `canUpdate()` would be "a decision about whether an update is ever
    // offered again, not a loose end of this one", and that is exactly the
    // decision Daniel then took the other way after testing the dialog on
    // hardware. The function survived one day with no callers and has one
    // again; LEAVING IT IN PLACE IS WHAT MADE THE REVERSAL A ONE-LINE CHANGE
    // RATHER THAN A REBUILD, which is the record worth keeping here.
    //
    // `fromDevice` IS THE THIRD INPUT AND IS NEW. The guard has to tell an
    // edit made on a bank slot from one made on a backup record, and both are
    // `canUpdate: false` with a live `slot` — see the composition note in
    // save-plan.js for why `slot` cannot answer it.
    //
    // THIS IS THE ONE CORRECT USE OF `lastTouched`. CLAUDE.md's rule is that
    // it must never decide who owns an INPUT EVENT, because nothing on screen
    // updates it. "Which of the two things I have selected am I editing" is
    // the question it is right for, and is the same question the detail panel
    // asks it.
    const rowsHtml = SevenSavePlan.rowsHtml(SevenSavePlan.saveRows({
      changed,
      slot,
      canUpdate: canUpdate(),
      targetName: (target && target.name) || '',
      fromNav,
      fromDevice: !!(deps.lastTouchedDevice && deps.lastTouchedDevice()),
    }));

    // OFFLINE IS NOT A FAILURE, BUT IT IS A DIFFERENT SAVE, and it says so
    // BEFORE the choice rather than after the file exists. With the Seven
    // connected the file records what the instrument is holding; without it,
    // the file records what the app believes — which is the same words,
    // "Save patch", meaning two different things depending on a cable. That
    // is the shape of bug this project keeps finding, so it is named on
    // screen at the moment it applies.
    const offlineNote = isConnected()
      ? ''
      : '<p class="tx-fine">The Seven is not connected, so this saves what the app has — '
        + 'not a reading of the instrument.</p>';

    // A FAILED Send CC BORROW IS SAID HERE, which is what the spec asked for
    // (§5b: "say so once in the save modal and carry on") and not where it was
    // first built. It was a toast at the moment of entering the view — correct
    // information, delivered while nobody was saving anything, and gone three
    // seconds later. It matters at exactly one moment: when a save is about to
    // happen and the button may have sat outlined through a knob move. A failed
    // borrow NEVER blocks a save: the read takes the whole buffer regardless,
    // so this is a note about the button, not about the file.
    const ccNote = (deps.sendCcFailed && deps.sendCcFailed())
      // NO JARGON. "Send CC" is a global on the instrument's menu and a name
      // for a borrow this app does on the quiet; nobody opening a save dialog
      // knows what it is, and a sentence they cannot act on is noise in the
      // one moment they are trying to decide where a sound goes.
      ? '<p class="tx-fine">Knob moves on the Seven may not have shown on '
        + 'screen. Saving reads the instrument either way.</p>'
      : '';

    const modal = SevenModal.open({
      title: fromNav ? 'You have unsaved changes' : 'Save patch',
      bodyHtml: `${rowsHtml}${offlineNote}${ccNote}`,
      // NO AFFIRMATIVE BUTTON: the rows ARE the actions, and a third button
      // competing with them is the thing this dialog exists to avoid.
      confirmLabel: '',
      // Leaving DISCARDS, and from the navigate-away path that has to be a
      // deliberate press rather than something Escape does by accident —
      // discarding is the move you cannot walk back from, so the quiet ways
      // out (Escape, the corner X, the backdrop) all mean STAY.
      //
      // `Discard changes`, SHORTENED FROM `Discard changes and leave` on
      // 28 Nov 2026, with the row sub-heads (Daniel: "It's too much to mull
      // over"). "and leave" described the NAVIGATION that is already under
      // way — this button only appears on the navigate-away path, which is
      // what `fromNav` is — so it was telling the player where the click they
      // just made was taking them. The condition is unchanged: nothing offers
      // to discard from the Save button, where there is nowhere to be going.
      denyLabel: fromNav ? 'Discard changes' : '',
      cancelLabel: fromNav ? 'Stay here' : 'Cancel',
      tone: 'is-save',
    });

    const card = modal.body.closest('.seven-modal');
    let answer = null;
    // WHICH row was picked. That a row click ANSWERS the dialog is modal.js's
    // job, via the data-modal-choice marker save-plan.js puts on every row —
    // this half only records which one, because the destination is ours to know
    // and the dialog's settling is not.
    //
    // THE ORDER IS LOAD-BEARING AND IT IS NOT AN ACCIDENT. This listener is on
    // the CARD; the one that settles is on the overlay, which is the card's
    // ancestor. A click bubbles target -> card -> overlay, so `answer` is
    // always set before the promise resolves. Move either listener to the other
    // element and the dialog settles with `answer` still null, which
    // decideSave reads as 'stay' — a click that closes nothing and saves
    // nothing, the exact bug this pairing replaced.
    card.addEventListener('click', (e) => {
      const row = e.target.closest('[data-sv]');
      if (row) answer = row.dataset.sv;
      else if (e.target.closest('.seven-modal-deny')) answer = 'leave';
    });

    try {
      return await SevenSavePlan.decideSave({
        connected: isConnected(),
        // settles on any click, Escape or the X; `answer` says which
        ask: async () => { await modal.action(); return answer; },
        holdScreen: () => runHoldScreen(modal, slot),
        readBuffer: () => withBufferRead(modal),
        appParams,
        // WHERE THESE VALUES CAME FROM, carried onto a new patch so a copy
        // taken off the instrument does not arrive in a curated library with
        // nothing to explain it (§3). Computed here rather than inside the
        // writer because it is a fact about the view, and `null` everywhere
        // else is the honest answer — see slotProvenance.
        // FROM THE GUARD, THE SAVE DOES NOT CHANGE WHERE YOU ARE GOING. The
        // player's click is already a request to be somewhere else; the save
        // answers the guard, and the navigation it was holding up proceeds.
        // See announceSaved.
        write: (params, { asNew }) => (
          asNew
            ? saveLiveAsNewPatch(params, { fromSlot: slotProvenance(), reveal: !fromNav })
            : saveLiveToLibrary(params, { reveal: !fromNav }).then(() => true)
        ),
      });
    } finally {
      modal.close();
    }
  }

  // The library entry the live session is sitting on, or null.
  function openEntry() {
    const target = auditionTarget();
    if (!target) return null;
    return (deps.getEntries() || []).find(
      (e) => e.file === target.file && (e.patchIndex || 0) === (target.patchIndex || 0)
    ) || null;
  }

  // WHETHER THE OPEN PATCH CAN BE WRITTEN BACK TO — the `update` row's whole
  // precondition. Three ways the answer is no, and each is its own rule rather
  // than a consequence of another:
  //
  //   ON THE SEVEN      there is no file behind a bank slot to write into.
  //   a backup record   a dated account of what the instrument held on the day
  //                     it was captured. Its value is that it does not change
  //                     (Daniel, 2026-08-13).
  //   a Bank 1 donor    every generated patch of that model is seeded from it
  //                     (createPatchFromSound), so editing one in place changes
  //                     patches made from it afterwards with nothing on screen
  //                     connecting the two (Daniel, 2026-08-14).
  //
  // The donor test is written out even though a Bank 1 patch is ALSO a backup
  // record and would be caught by the line above. CLAUDE.md is explicit about
  // why: that is a rule about records which happens to cover donors, and the
  // day it changes the donors lose their protection silently.
  function canUpdate() {
    if (deps.lastTouchedDevice && deps.lastTouchedDevice()) return false;
    const entry = openEntry();
    if (!entry || !entry.origin) return false;
    if (entry.origin.kind === 'backup') return false;
    if (entry.origin.bank === 1) return false;
    return true;
  }

  // WHERE A NEW PATCH'S VALUES CAME FROM, or null when the app cannot honestly
  // say — which is most of the time, and deliberately.
  //
  // It answers only in the ON THE SEVEN view, because that is the one place the
  // thing on screen IS a slot. Saving a copy while editing one of your own
  // patches records nothing: the instrument is sitting on some preset, but the
  // values came from a file, and "from Bank 3 · Preset 5" would be a claim about
  // provenance that is simply untrue.
  //
  // It uses the same gate as naming the slot on screen (holdSlot -> Send PC
  // on). One rule for both: if the app cannot honestly name the slot to the
  // player, it does not write it into a file either, where nothing afterwards
  // could tell a reading from a guess.
  function slotProvenance() {
    if (!(deps.lastTouchedDevice && deps.lastTouchedDevice())) return null;
    return holdSlot();
  }

  // The 1.3s. The dialog goes inert rather than vanishing, so it does not
  // change shape under someone's hand, and a failed read writes NOTHING.
  async function withBufferRead(modal) {
    modal.busy(true);
    try {
      return await readWhatIsSounding();
    } finally {
      modal.busy(false);
    }
  }

  // OVERWRITE -> the hold tutorial, in the same dialog. The markup and the
  // mistaken-press correction come from modal-panel.js, which is also what the
  // transfer walk shows: one instruction, told once.
  //
  // The tick box is the whole protection. Unticked it is a step he will skip
  // in exactly the moment he needs it, so it is TICKED by default — if he
  // walks away without holding the button, the sound is still on his computer.
  async function runHoldScreen(modal, slot) {
    await modal.replace({
      title: 'Hold it on the Seven',
      bodyHtml:
        (slot ? `<p class="tx-step-where">Bank ${esc(slot.bank)} · Preset ${esc(slot.preset)}</p>` : '') +
        SevenModalPanel.buildPanel(window.sevenAPI.getPanelSvg(), { brackets: false }) +
        `<div class="tx-face" data-face="hold">${SevenModalPanel.holdFaceHtml()}</div>` +
        '<label class="sv-check"><input type="checkbox" class="sv-copy" checked>' +
        '<span><b>Also save a copy to Patches</b><br>' +
        'If you walk away without holding the button, the sound is still on your computer.' +
        '</span></label>',
      confirmLabel: 'Done',
      tone: 'is-save',
    });
    const panel = modal.body.querySelector('svg.modal-panel');
    if (panel && slot) {
      SevenModalPanel.setBank(panel, slot.bank);
      SevenModalPanel.setPreset(panel, slot.preset);
      SevenModalPanel.setStage(panel, 'hold');
    }
    const resetHoldLine = SevenModalPanel.wireHoldHint(
      panel, modal.body.querySelector('.tx-hold-line')
    );
    const box = modal.body.querySelector('.sv-copy');
    await modal.action();
    resetHoldLine();
    // THE APP NO LONGER KNOWS WHAT IS IN THAT SLOT — whichever way this screen
    // was left. Done, the corner X, Escape, the backdrop, and the cleared-tick
    // path that leads to Discarding Edits all arrive here, because every one of
    // them settles the same action(). Each leaves the preset in a state the app
    // cannot vouch for: the player was sent to overwrite it and only they can
    // see whether they held the button for three seconds.
    //
    // BEFORE THE TICK BOX IS READ, deliberately. This is about the slot on the
    // instrument; whether a copy is kept on the computer is a different
    // question with a different answer, and tying the two would mean a player
    // who declined the copy kept a stale reading as well.
    //
    // ONLY A SLOT THE APP CANNOT NAME STOPS IT, and that is holdSlot()
    // answering null — Send PC off, so the app never knew which preset the
    // hold would land on. Nothing to forget, and nothing it could honestly
    // guess: see docs/next-1.5.7.md for that limit written down beside this one.
    if (slot && deps.forgetSlot) deps.forgetSlot(slot);
    // Only the ANSWER. Whether a copy is then written, and from what, is
    // SevenSavePlan's — this screen's job is to teach the hold and to carry
    // the tick box.
    const keepCopy = !!(box && box.checked);
    // CLEARING THE BOX IS THE PLAYER TAKING THE KEEPING ON (Daniel, 14 Nov
    // 2026). Nothing is written, so this flow still answers 'stay' — but the
    // next attempt to leave must not ask again: he has been shown the hold and
    // has declined the copy, and re-asking makes that answer unreachable. It
    // was the one route through this dialog that could not resolve the guard.
    //
    // IT LIVES ON `liveEdit`, not beside it. A session-scoped fact stored in a
    // module variable needs clearing in six places (endSession, clearLive,
    // preview, recallOnDevice, beginLiveForTarget, the recall check) and one of
    // them gets forgotten — then declining once disarms the guard for the rest
    // of the run. Hung on the session object, it dies with the session, and
    // there is no clearing code to lose.
    if (!keepCopy && liveEdit) liveEdit.holdDeclined = true;
    return keepCopy;
  }

  // WRITES THESE VALUES INTO THE OPEN PATCH, and only that. Needs no
  // instrument — the values are already here, which is why switching patches
  // never has to cost you the edit itself.
  //
  // `values` is what the instrument was holding, read by the caller — never
  // liveEdit.params. Passing it in rather than reading it here keeps the 1.3s
  // read on the path the player chose, and keeps this function the thing it
  // has always been: the part that writes.
  //
  // IT NO LONGER ASKS ANYTHING (14 Nov 2026). It used to open its own dialog —
  // "write these values into X, or keep it and save them as a separate patch"
  // — so saving one of your own patches met TWO dialogs in a row, which is the
  // confusion this feature exists to remove. That question is now a row in the
  // save modal ("Update X" beside "Save to computer"), where the destinations
  // sit together and explain themselves by contrast. The copy half of it went
  // with the question: "Save to computer" reaches saveLiveAsNewPatch from every
  // view now, so one row means one thing everywhere.
  async function saveLiveToLibrary(values, { reveal = true } = {}) {
    if (!liveEdit) return;
    const entry = deps.getEntries().find(
      (e) => e.file === liveEdit.file && e.patchIndex === liveEdit.patchIndex
    ) || {};
    const previous = { ...(entry.params || {}) };
    const { file, patchIndex } = liveEdit;

    // REFUSED HERE AS WELL AS BY THE ABSENT ROW. canUpdate() keeps the row off
    // the dialog for a backup record or a Bank 1 donor, so this cannot be
    // reached today — and it is checked anyway, because the protection used to
    // live in this function and moving it somewhere else is exactly how a rule
    // gets lost. A record is a dated account of what the instrument held and
    // its value is that it does not change (Daniel, 2026-08-13); a donor seeds
    // every generated patch of its model, so editing it in place changes
    // patches made afterwards with nothing connecting the two (2026-08-14).
    if (entry.origin && (entry.origin.kind === 'backup' || entry.origin.bank === 1)) {
      toast('That one is a record of what the instrument held — save a copy instead');
      return;
    }
    await window.sevenAPI.library.saveParams(file, patchIndex, values);

    // The SOUND goes with the settings. It used not to: audition a Vibraphone
    // onto a Tine patch, save, and the file kept "Tine Piano" over Vibraphone
    // settings — a record of a patch that had never existed (Daniel, raised
    // twice). The params alone were never the patch; the instrument playing
    // them is half of it.
    //
    // Written only when it actually differs, so an ordinary parameter save
    // does not restamp a field it had no opinion about.
    const live = deps.getLiveSound && deps.getLiveSound();
    const previousSound = entry.soundName || null;
    const soundChanged = live && live.name && live.name !== previousSound;
    if (soundChanged) {
      await window.sevenAPI.library.saveSound(file, patchIndex, live.name, !!live.sampled);
    }
    // SAVED: the file now holds what is live, so the baseline moves to meet
    // it and the drift goes away on its own. There is no flag to clear —
    // clearing one was how a restored value stayed "dirty" in the first place.
    //
    // BOTH SIDES move to the values that were written. The working copy is
    // updated too, because what was saved came off the INSTRUMENT and may
    // differ from what the app believed — leaving the app's belief in place
    // would show drift against a file that matches the buffer exactly.
    liveEdit.params = { ...values };
    liveEdit.baseline = { ...values };
    if (live && live.name) liveEdit.baselineSound = live.name;
    // A modal, not a line of status text under the controls. Saving is the
    // one thing in this column with a consequence on disk, and a note that
    // appeared where the hint used to be read as another piece of furniture
    // rather than an answer (Daniel, 2026-08-13). Notes stay for PROBLEMS —
    // a lost cable, a refused write — which is what that line is for.
    auditionNote = null;
    // The library has to be refreshed BEFORE the arrival can work: the row it
    // scrolls to does not exist until the list has been re-read.
    await deps.refreshLibrary();
    // Same dialog as every other path that writes a new patch, and it takes
    // you there first — see announceSaved. This one used to offer a LINK
    // instead of arriving, which is why the ordering comment there mentions
    // it.
    announceSaved(file, patchIndex, (entry && entry.name) || '', { reveal });

    deps.undoStack.push('save to library', async () => {
      await window.sevenAPI.library.saveParams(file, patchIndex, previous);
      // Undo puts the sound back too, or undoing a save would leave the file
      // in the very state this fix exists to prevent.
      if (soundChanged && previousSound) {
        await window.sevenAPI.library.saveSound(
          file, patchIndex, previousSound, !!entry.sampled
        );
      }
      await deps.refreshLibrary();
      deps.renderDetail();
    });
  }

  async function recallOnDevice(bank, preset) {
    if (!isConnected()) return;
    // No save-first prompt: leaving a patch discards, everywhere, by decision
    // (2026-08-12). The bar says so while the edits exist.
    // With Send PC on, the Seven echoes the recall straight back as a Program
    // Change. That echo is ours, not the player reaching for the panel, and
    // treating it as theirs ended live sessions that had only just begun.
    markOurRecall(bank * 8 + preset);
    await window.sevenAPI.midi.recall(bank, preset);
    // The buffer now holds this slot's own preset, which is exactly what the
    // panel is showing — so the session is simply OPEN. There is no mode to
    // enter: selecting a slot on the Seven guarantees the one condition
    // editing requires, and asking the player to confirm that guarantee was
    // the whole of "audition mode" on this side (2026-08-12).
    liveEdit = null;
    beginLiveForTarget();
    deps.renderDetail();
  }

  // Open a session on whatever is selected, from a caller that has just made
  // the buffer match it. The one rule it must not break is the rule the whole
  // module exists for: live means the buffer holds what is on screen.
  // A recall broadcasts 22 panel CCs describing the patch it just loaded. Those
  // are not the player turning anything — but the CC handler cannot tell the
  // difference, so it read each one back, found it differed from the file, and
  // marked the brand-new session dirty before anyone had touched the
  // instrument (Daniel, 2026-08-13; it is also why switch-patch-guard failed
  // intermittently — the race is between the burst and the fresh session).
  //
  // So a session ignores CCs for a moment after it opens. Long enough for a
  // recall's burst to land, short enough that a knob turned straight afterwards
  // still counts.
  const SETTLE_MS = 700;
  let settlingUntil = 0;
  const settling = () => Date.now() < settlingUntil;

  function beginLiveForTarget() {
    const target = auditionTarget();
    const patch = deps.getPatch();
    if (!target || !patch) return false;
    liveEdit = {
      file: target.file,
      patchIndex: target.patchIndex,
      params: { ...(patch.params || {}) },
      // The caller says the buffer already holds this, so this IS what was
      // sent as far as the app can know. beginLive({ params }) overwrites both
      // sides together when it has better information.
      baseline: { ...(patch.params || {}) },
      baselineSound: patch.soundName || null,
      // WHICH PANEL PARAMETERS THIS SESSION HAS HEARD FROM. The first reading
      // of each establishes what the session started from rather than
      // reporting a change — see the poll, and SevenDrift.absorbPanelRead.
      panelSeen: {},
    };
    settlingUntil = Date.now() + SETTLE_MS;
    rememberWhereWeWere();
    startPanelPoll();
    return true;
  }

  // The state pill reflects DEVICE state only — it never flips from a click
  // alone (docs/DESIGN.md). In audition mode it CAN act: the write goes out,
  // and the pill re-renders from the value the instrument echoed back. The
  // TODO this replaces was written before there was a device to talk to; its
  // "No instrument connected" was the only answer available then, and it kept
  // being given after the instrument arrived.
  // A PRESS ALWAYS PRODUCES SOMETHING (Daniel, 18 Nov 2026).
  //
  // REPORTED ON THE INSTRUMENT: clicking ON left it ON, clicking OFF left it
  // OFF, and nothing else appeared — no prompt, no toast, no refusal. The
  // chain was reading real values off the Seven at the time (Vol 127, Pedal
  // Wha-Wha, JCM, Level 91 · Decay 32), so the READ path was fine. A reload
  // cleared it with no code change, which makes it a STATE bug: the pane got
  // into something it could not leave, and it will recur.
  //
  // THE CAUSE IS NOT ESTABLISHED. What is established is that several paths
  // below here can return without saying anything, and a control that neither
  // acts nor says why is the shape this project calls worse than absence. So
  // every silent exit is now audible, whether or not it was the one.
  //
  // NOT BY FLIPPING THE PILL OPTIMISTICALLY. The pill reflects device state
  // and never forks — that rule is deliberate and documented, and faking the
  // state would turn "nothing happened" into "it lied about what happened",
  // which is worse and harder to see.
  function handleStatePill(pill) {
    const key = pill.dataset.switch;
    if (isLive() && key) {
      const current = liveEdit.params[key];
      // A DROPPED PRESS IS SAID OUT LOUD. sendEdit coalesces while a write is
      // in flight — correct for a drag, where the last value wins — but a
      // pill press is a discrete act and silently folding it into
      // `pendingSend` is indistinguishable from a dead control if that flag
      // is ever stuck. The flag can only stick if the IPC never settles,
      // which a `finally` cannot catch.
      if (sendIsStuck()) {
        toast('The Seven is still answering the last change — nothing was sent');
        return;
      }
      sendEdit(key, current === 1 ? 0 : 1); // raw flip; `invert` is a display rule
      return;
    }
    // NOT LIVE: REMEMBER THE FLIP, THEN OPEN THE SESSION.
    //
    // THIS WAS A GAP IN THE 2026-08-12 FIX, not a new problem. That fix —
    // "the move itself was lost, so you had to make it twice: once to be
    // asked, once to mean it" — covered rows, bars and range handles, because
    // `pendingIntent` is only ever assigned by `intentFrom`, from selectors
    // that all require a `.param` ancestor. THE PILL IS NOT IN A `.param`: it
    // lives in `.fx-head` beside the section title, and reaches this function
    // from its own listener in app.js, bypassing those handlers entirely. So
    // the session opened, nothing was replayed, and the press was gone.
    //
    // AND IT WENT WITHOUT A TRACE. `sendEdit` returns early when not live, so
    // nothing was written and NO DRIFT WAS RECORDED — which is why the leave
    // guard stayed silent afterwards and the player had no second signal that
    // anything had been missed (Daniel, 5 Dec 2026: two pills pressed on a
    // fresh load, neither registered as an edit; sliders in the same session
    // were fine, because sliders go through `intentFrom`).
    //
    // THE VALUE COMES FROM WHAT IS RENDERED, NOT FROM THE APP'S BELIEF. At
    // first press there is no session, so `liveEdit.params[key]` does not
    // exist. The pill shows DEVICE state — the rule that makes the pill safe
    // at all — so the opposite of what is on screen is exactly what the
    // player asked for.
    //
    // AND IT IS THE RAW VALUE, for the reason the live branch above states in
    // one line: `invert` is a display rule. `veq_byp` is inverted, 1 meaning
    // the EQ is OFF, and `renderSection` applies that inversion when it picks
    // the `off` class. Deriving the flip from the ON/OFF text or from
    // `aria-pressed` would send the right byte for five sections and the
    // wrong one for the EQ, so the raw value is carried on the pill
    // (`data-switch-value`, renderer.js).
    //
    // `intentFrom` IS DELIBERATELY NOT REUSED. It opens with
    // `el.closest('.param')` and is built around a row that carries one key;
    // widening it to cover a header control would make a narrow function
    // general for a single caller.
    //
    // ONLY "0" AND "1" ARE ACCEPTED, and anything else drops the press rather
    // than guessing: one lost click is better than one wrong write. Every
    // section switch in the schema has max 1, so those are the only two values
    // for which `1 - raw` means anything.
    //
    // MATCHED AS STRINGS, NOT THROUGH `Number()`. `Number('')` is 0, so an
    // empty attribute would have read as a switch that is off and sent a 1 —
    // a write invented out of a missing value. The test for that case was
    // written first and caught it.
    const attr = pill.dataset.switchValue;
    const raw = attr === '0' ? 0 : (attr === '1' ? 1 : null);
    pendingIntent = (key && raw !== null) ? { key, value: 1 - raw } : null;
    offerAudition();
  }

    // Preview a patch by selection — clicking a setlist slot should let you
    // hear it. Coalesced: while one send is in flight the latest request is
    // remembered and sent after, so walking a list does not queue a send per
    // row. Declines with a toast when there are unsaved live edits, rather
    // than silently discarding them.
    let previewQueued = null;

    async function preview(target) {
      if (!isConnected() || !target) return;
      if (liveEdit && driftNow() && liveEdit.file !== target.file) {
        toast('Save or discard your edits before previewing another patch');
        return;
      }
      if (auditionInFlight) {
        previewQueued = target;
        return;
      }
      auditionInFlight = true;
      toast('Loading…', { sticky: true });
      try {
        const r = await window.sevenAPI.midi.audition(target.file, target.patchIndex);
        if (r && r.ok) {
          // BOTH SIDES START AS WHAT WAS SENT — the file's values after
          // clamping, reported by the sender. Seeding the live side from the
          // raw file instead would leave an out-of-range patch differing from
          // its own baseline before anybody touched a control (src/drift.js).
          const sentValues = r.values || { ...(deps.getPatch() || {}).params };
          liveEdit = {
            file: target.file,
            patchIndex: target.patchIndex,
            params: { ...sentValues },
            baseline: { ...sentValues },
            baselineSound: r.soundName || (deps.getPatch() || {}).soundName || null,
            panelSeen: {},
          };
          rememberWhereWeWere();
          startPanelPoll();
        } else if (r) {
          toast(r.error);
        }
      } finally {
        auditionInFlight = false;
        hideToast();
      }
      deps.renderDetail();
      const next = previewQueued;
      previewQueued = null;
      if (next && next.file !== target.file) preview(next);
    }

    return {
      preview,
      isLive,
      // LEAVING A CHANGED PATCH. Call this BEFORE touching any selection
      // state; it resolves true to go ahead and false to stay put.
      //
      // Navigating away discards, and has since 2026-08-12 — deliberately,
      // because a dialog between you and the next patch is a toll on browsing
      // to protect the rare case. That decision deferred a warning "until it
      // bites". It bit: Daniel lost two patches this way on 13 Nov, hunting
      // for a save control while the edits he was looking for went with the
      // click. So the rare case is no longer rare enough.
      //
      // It is still not a toll on browsing: with nothing changed this answers
      // true without drawing anything.
      //
      // AND IT ASKS ONCE. Clearing the hold screen's tick box and pressing
      // Done is the player saying the keeping is his — so the next attempt to
      // leave is TOLD, not asked. Daniel's words and his shape: a title and
      // one button, no question in it.
      //
      // Every way out of this one means go: Okay, Escape, the corner X, the
      // backdrop. It is not the leave guard and must not read as one — the
      // deliberate press this project insists on before a discard has already
      // happened, on the screen before this. Asking a second time is what made
      // "I will keep it on the Seven" an answer the app would not accept.
      async confirmLeave() {
        if (!liveEdit || !driftNow()) return true;
        if (liveEdit.holdDeclined) {
          await SevenModal.confirm({
            // DANIEL'S WORDS, 14 Nov 2026, to be seen running before they are
            // settled. The sentence is the only thing a player cannot work out
            // for themselves in that moment: that discarding costs nothing once
            // the hold is done. The app cannot check it, and says so rather
            // than implying either answer.
            //
            // `body` MUST BE PASSED. SevenModal.confirm does not default it and
            // paragraphs() stringifies what it is handed, so omitting it prints
            // the literal word "undefined" under the heading.
            title: 'Discarding Edits',
            body: "If you've saved to your Seven you're good "
              + "(this app can't tell if you have).",
            confirmLabel: 'Okay',
            cancelLabel: 'Okay',
          });
          return true;
        }
        return (await openSaveFlow({ fromNav: true })) !== 'stay';
      },
      // The working copy, for a caller that is about to do something the
      // instrument will survive and needs to keep the app's belief in step.
      // Returns a COPY: nothing outside may mutate the live state.
      liveParams: () => (liveEdit ? { ...liveEdit.params } : null),
      // Enter the live session for whatever is selected, without the modal or
      // the send — for a caller that has ALREADY put the right thing in the
      // edit buffer and knows it. The one rule this must not break is the one
      // audition exists for: live means the buffer holds what is on screen.
      beginLive(opts) {
        const ok = beginLiveForTarget();
        // Changing the INSTRUMENT is an unsaved change, exactly as moving a
        // parameter is: the buffer no longer matches the stored preset, and
        // keeping it needs the same three-second hold. The bar used to wait
        // for a parameter edit, so a player who had picked a different sound
        // and wanted to keep it was told nothing (Daniel, 2026-08-13).
        //
        // It no longer takes a `dirty` flag for this: the caller passes the
        // sound it put in the buffer, and drift compares that with the sound
        // the file describes. Same answer, derived instead of asserted — and
        // it comes back on its own if the original sound is chosen again.
        // Values the caller has ALREADY put in the buffer — the working copy
        // must agree with the instrument, not with the file. The BASELINE moves
        // with them: these values are what the instrument was given, so they
        // are what drift is measured from. Moving only one side would report
        // an edit nobody made.
        if (ok && opts && opts.params) {
          Object.assign(liveEdit.params, opts.params);
          Object.assign(liveEdit.baseline, opts.params);
        }
        // The sound the buffer now holds. NOT the baseline — the baseline stays
        // whatever the file describes, and these two differing is exactly what
        // makes a sound change count as drift.
        if (ok && opts && opts.soundName) liveEdit.liveSoundName = opts.soundName;
        if (ok) deps.renderDetail();
        return ok;
      },
      // Selecting a different patch is leaving, and leaving DISCARDS. Daniel's
      // call, 2026-08-12, replacing a save-first prompt: the audition bar
      // already says nothing is saved until you save it, and a dialog between
      // you and the next patch is a toll on the common case (browsing) to
      // protect the rare one (browsing away from work you wanted).
      //
      // Two things make that liveable. The note says plainly what just
      // happened — "Left audition mode. Those edits were not saved to the
      // library." — and the instrument is put back where the session found it,
      // so what you hear matches what you are looking at.
      endSession() {
        if (!liveEdit) return false;
        liveEdit = null;
        stopPanelPoll();
        restoreWhereWeWere();
        // No note. It was written when leaving was rare and deliberate; now
        // every click on another patch leaves, and a red line after each one
        // is noise rather than news.
        return true;
      },
      // Is a load on its way to the instrument? The 0x45 it will broadcast
      // belongs to THAT load, not to whatever is selected by the time it
      // lands.
      isBusy: () => auditionInFlight,
      // Unlike isLive(), this asks about the SESSION rather than the selection:
      // is there edited-but-unsaved work in the instrument's buffer right now,
      // whatever the user happens to have clicked on. Anything that recalls a
      // preset for its own reasons has to check this first — a recall replaces
      // the buffer, and only a dirty session has something to lose.
      hasUnsavedEdit: () => driftNow(),
      clearLive,
      renderBar: renderAuditionBar,
      workingParams: () => (liveEdit ? liveEdit.params : null),
      offerAudition,
      handleStatePill,
      onPanelCc,
      recallOnDevice,
      saveLiveToLibrary,
      saveIsActive,
      // Save-as-new, for a caller offering it as a choice. Resolves true when
      // a patch was written, false when the name was cancelled or refused.
      saveAsNew: () => saveLiveAsNewPatch(),
      // Drift ON A NAMED PATCH, rather than "is anything drifted anywhere".
      // Send to Seven can be reached from a row that is not the live one — the
      // context menu — and asking about the wrong patch's edits would offer to
      // save something the player never touched.
      hasUnsavedEditFor: (file, patchIndex = 0) => !!(
        liveEdit && liveEdit.file === file
        && (liveEdit.patchIndex || 0) === (patchIndex || 0) && driftNow()
      ),
      // A Program Change while live is ambiguous — see checkBufferAfterRecall.
      // Returns true when the app caused it, so the caller ignores its echo.
      onProgramChange(ev) {
        if (claimOurRecall(ev.program)) return true;
        if (liveEdit && !auditionInFlight) checkBufferAfterRecall(ev);
        return false;
      },
    };
  }

  global.SevenAudition = { create };
})(window);
