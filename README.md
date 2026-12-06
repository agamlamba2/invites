# Christmas Party invite 🎄

One-page invite for the 26 Dec 2026 Christmas party (7 Smith Street, Epping NSW): party countdown, RSVP (yes / maybe / no), a "who's coming" list for guests who've RSVP'd,
wish-list modal (2–3 gifts, $30 or less, with links), automatic Secret Santa draw after RSVPs close on 10 Dec,
Google Maps preview and travel details.

Static site (`index.html`, `styles.css`, `app.js`, `config.js`) hosted on **GitHub Pages**.
GitHub Pages can't store data, so RSVPs go to a free **Google Sheet + Apps Script** backend (`apps-script/Code.gs`).

## Backend setup (≈5 minutes)

1. Create a new Google Sheet (e.g. "Xmas Party RSVPs").
2. **Extensions → Apps Script**. Delete the default code and paste in `apps-script/Code.gs`. Save.
3. **Deploy → New deployment → type: Web app**. Execute as **Me**, who has access: **Anyone**. Deploy and authorise.
4. Copy the **Web app URL** and paste it into `config.js` as `API_URL`. Commit and push.
5. In the Apps Script editor, select `installDrawTrigger` and press **Run** once. This schedules the Secret Santa draw for just after the 10 Dec deadline.
   (The draw also happens automatically the first time anyone checks their match after the deadline.)

Until `API_URL` is set, the site runs in **preview mode** (data stays in the visitor's own browser, with a yellow banner).

You'll see everyone's RSVP, mobile and wish list in the `People` sheet, and the assignments in `Draw` (don't peek if you're playing!).

## How it works

- Everyone who RSVPs (yes, maybe or no) **and** submits a wish list is entered into the pool.
- After 10 Dec 23:59 (Sydney), one random loop is drawn: each person gives to the next, so nobody gets themselves and everyone gives and receives exactly once.
- After finishing, each guest gets a private link (`?me=<token>`), saved on their device. Anyone on a new device can use "Look yourself up" (name + email).

## Updating the backend later

If `apps-script/Code.gs` changes: paste the new code over the old in Apps Script, save, then
**Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. The web-app URL stays the same.

## Secret Santa details

- Guests either add 2–3 gift ideas (with links, $30 or less) or choose **Dealer's Choice** (the gift giver picks a surprise).
- After 10 Dec the guest pulls a lever and a lotto-style reel spins to their match, then shows that person's ideas (or the Dealer's Choice note).
- Preview the reel any time with `?preview=reveal` on the site URL (sample names only, nothing is saved).
- "Share this invite" copies (or opens the phone share sheet with) a ready-made message containing the how-it-works steps and the link.

## Edit details

Dates, deadline and price cap live in `config.js` (and `DEADLINE`/`MAX_PRICE` at the top of `Code.gs`).
Address text is in `index.html` — search for "7 Smith Street".
