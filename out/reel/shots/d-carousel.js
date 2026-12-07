// SHOT D — THE CARD STACK, turned both ways.
//
// The depth stack is the thing this rig exists for: its transition is 0.3s,
// which at 15fps is four frames and reads as teleporting. Under SLOWMO it is
// 1.2s of real capture played back at 60fps, so the cards actually travel.
//
// BOTH DIRECTIONS, because they are not mirrors. Forward sends the front card
// 90% of a card-width out to +40% while the next one shifts 14%; backward
// brings a card in along that SAME corridor — one value, changed 18 Nov, so a
// card returns from exactly where it leaves — onto a front card that barely
// moves. They cross on the way back and they separate on the way out.
//
// OFFLINE IT MARKS ITSELF UNVERIFIED, which is correct and is left alone:
// with no instrument the app will not claim a sound is installed, and the
// faded cards are the app being honest rather than a defect in the shot.
//
// THAT PARAGRAPH IS ABOUT reel.sh, WHICH PASSES SEVEN_NO_DEVICE=1 — and it is
// the reason this script now has two callers rather than one. The homepage
// GIF (homepage-carousel.sh, 6 Dec 2026) runs the SAME script against a
// CONNECTED Seven and deliberately drops that flag, because the unverified
// fade is right for an offline reel and wrong on a page selling the app: a
// prospective owner should see the stack as it looks on their instrument, not
// greyed out. So read the fade above as a property of HOW THE SHOT IS RUN and
// not of the script. Connected, the cards render solid and nothing here
// changes.
//
// WHAT RUNNING CONNECTED COSTS, since nothing else here says it: selecting a
// patch AUDITIONS it, which sends a sound and 110 parameters to the edit
// buffer, and the instrument plays it. Nothing is stored — that needs a
// three-second hold on the panel — and the chevrons below only turn the
// stack, so no 0x46 sound change is sent. A preset recall puts it back.
(async () => {
  // A CONNECTED RUN MEETS MODALS AN OFFLINE ONE NEVER DOES, and the first
  // attempt at the homepage GIF was 141 frames of a dimmed, blocked app:
  // "Your last backup was 3 weeks ago. Back up the Seven now?" sat over
  // everything, the five turns below clicked into a covered UI, and the
  // measured difference between every pair of frames was ZERO. It was not
  // visible in the return value either — `fromCards` dutifully reported the
  // front card five times, because reading a name off a blocked screen still
  // works. Offline this costs nothing: the dialog needs a connection and a
  // stale backup date, so there is nothing to dismiss and this is a no-op.
  //
  // NEVER BY THE AFFIRMATIVE BUTTON. `.seven-modal-ok` here is "Back up now",
  // which starts a 32-slot read of somebody's instrument. The deny slot is
  // the one that carries on with what you opened the app to do, and the
  // corner X means the same thing — so this clicks `.seven-modal-deny`, then
  // `.seven-modal-cancel`, and nothing else, whatever the dialog turns out
  // to be.
  const clearModals = async () => {
    const seen = [];
    for (let i = 0; i < 12; i += 1) {
      const btn = ui.$('.seven-modal-deny') || ui.$('.seven-modal-cancel');
      if (!btn) break;
      const t = ui.$('.seven-modal h2, .seven-modal .seven-modal-title');
      seen.push(t ? t.textContent.trim().slice(0, 60) : '(untitled modal)');
      ui.click(btn, 'dismissing a modal');
      await ui.sleep(240);
    }
    return seen;
  };
  // The reminder arrives once the instrument has answered, which is after the
  // boot loader clears — so give it a moment to appear rather than sweeping an
  // empty screen and carrying on into it.
  await ui.sleep(900);
  const dismissed = await clearModals();

  await ui.selectTab('patches');
  await ui.openLibrary();
  await ui.sleep(380);
  const row = ui.$('#library .lib-row.lib-patch, #library [data-file]');
  if (row) { ui.click(row, 'a patch'); await ui.sleep(900); }

  const car = ui.$('#detail .engine-carousel');
  if (!car) return { shot: 'd-carousel', error: 'no stack on screen' };
  car.scrollIntoView({ block: 'center' });
  await ui.sleep(320);

  // HOVER OPENS THE STACK. At rest it is bare — the two cards behind sit at
  // opacity 0 and the chevrons at 22% — so without this the shot would be of
  // a single card with nothing behind it. A turn opens it too, but the
  // opening itself is worth seeing first.
  const stage = ui.$('#detail .engine-stage') || car;
  // AND AGAIN IMMEDIATELY BEFORE ARMING. Selecting a patch auditions it on a
  // connected instrument, which is its own opportunity for a dialog, and
  // anything still standing here is standing in the first frame.
  dismissed.push(...await clearModals());
  console.log('[reel-arm]');   // setup done — start capturing here
  await ui.sleep(180);
  stage.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  stage.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
  await ui.sleep(320);

  const step = (dir) => ui.$(`#detail .engine-carousel .is-step-${dir}`);
  const turns = [];
  for (const dir of ['next', 'next', 'next', 'prev', 'prev']) {
    const b = step(dir);
    if (!b) continue;
    const front = ui.$('#detail .engine-carousel .car-face.is-front');
    turns.push(front ? front.getAttribute('data-car-name') : null);
    ui.click(b, `turning ${dir}`);
    await ui.sleep(340);
  }

  await ui.sleep(200);
  // THE FRONT CARD AFTER THE TURNS, NOT ONLY BEFORE EACH ONE. `fromCards`
  // alone reported five identical names while the stack was behind a modal
  // and never moved — a value that looks like a reading and cannot fail. If
  // `endedOn` matches where it started, the stack did not turn, and the run
  // says so instead of handing back a GIF of a still picture.
  const end = ui.$('#detail .engine-carousel .car-face.is-front');
  return {
    shot: 'd-carousel',
    fromCards: turns,
    endedOn: end ? end.getAttribute('data-car-name') : null,
    turned: !!(end && turns[0] && end.getAttribute('data-car-name') !== turns[0]),
    dismissed,
  };
})()
