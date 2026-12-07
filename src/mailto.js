'use strict';

// Hand a setlist to whatever mail client the person already uses, with the
// message composed and NO recipient — they choose who from their own address
// book and press Send there.
//
// WHAT THIS DELIBERATELY IS NOT: a compose window, a To: field, a stored
// address, or a Send button. A Send button that actually sent would need SMTP
// credentials, and this app stores no credentials of any kind, from any source
// (Rule 6). The mail client is better at all of it and already trusted with it.
//
// Pure, and in its own module, for the same reason as src/setlist-text.js:
// `npm test` globs "test/*.test.js" and never reaches src/app.js, so anything
// that lives there is untested by construction.

// RFC 6068. Two things it asks for that are easy to get wrong:
//
//  - NO RECIPIENT means an empty path — "mailto:?subject=…". Not "mailto://",
//    which is a different (and wrong) URL shape.
//  - LINE BREAKS IN A BODY ARE %0D%0A, not %0A. The formatter emits \n, so
//    they are converted here rather than in the formatter: a setlist on the
//    clipboard should carry the platform-neutral text, and only the URL has
//    this requirement.
//
// encodeURIComponent leaves ! ' ( ) * unescaped, which is legal in a query
// value and survives every client tried; everything else that matters —
// spaces, ampersands, the em dashes the formatter uses for empty slots — is
// escaped.
function buildMailto({ subject, body }) {
  const q = [];
  if (subject) q.push(`subject=${encodeURIComponent(String(subject).replace(/\s+/g, ' ').trim())}`);
  if (body) q.push(`body=${encodeURIComponent(String(body).replace(/\r?\n/g, '\r\n'))}`);
  return `mailto:${q.length ? `?${q.join('&')}` : ''}`;
}

// Open it, and if there is no mail client, DO NOT FAIL SILENTLY.
//
// A mailto: URL with nothing registered to handle it does nothing visible —
// the click looks like it did not work, which is the worst outcome available:
// the person has no message and no text and no idea why. So the fallback puts
// the setlist on the clipboard instead, and says which of the two happened.
// Either way they end up holding the setlist.
//
// Dependencies are injected so this can be tested without Electron; main.js
// passes shell.openExternal and clipboard.writeText.
//
// The result is { ok: true, via } rather than a thrown refusal — both outcomes
// SUCCEEDED, they just succeeded differently, so the caller is choosing a
// sentence rather than handling a failure. (The throwing convention in
// CLAUDE.md is for calls that either do the thing or do not.)
//
// BUT THERE IS A THIRD OUTCOME AND IT IS NOT A FLAVOUR OF SUCCESS. The
// clipboard write is awaited since Electron 44 made it asynchronous, and it
// can reject. When it does, the mail client failed AND the fallback failed:
// the player is holding nothing at all. That used to return
// { ok: true, via: 'clipboard' } — the worst available answer, because it
// tells somebody with no mail app that their setlist is on the clipboard and
// they then paste nothing. It answers { ok: false, via: 'none' } now, and
// carries BOTH reasons: which door was tried first is the useful half when
// neither opened.
async function mailSetlist({ subject, body, openExternal, writeClipboard }) {
  const url = buildMailto({ subject, body });
  try {
    await openExternal(url);
    return { ok: true, via: 'mail' };
  } catch (mailErr) {
    const mailError = String((mailErr && mailErr.message) || mailErr);
    try {
      // Awaited so a rejecting write is caught rather than becoming an
      // unhandled rejection nobody sees. The double in the tests can reject,
      // which is the only way this branch is reachable without Electron.
      await writeClipboard(body);
    } catch (clipErr) {
      return {
        ok: false,
        via: 'none',
        error: String((clipErr && clipErr.message) || clipErr),
        mailError,
      };
    }
    return { ok: true, via: 'clipboard', error: mailError };
  }
}

module.exports = { buildMailto, mailSetlist };
