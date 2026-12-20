# Growing Partsong: the plan (20 Dec 2026, rewritten after review)

**Aim.** Thousands of choir singers practising with Partsong, not a tidier site for today's 60 regulars. On a phone the store app is the main offer; on a computer the browser is the app.

**The one measure.** Singers who practise in a week. Each step below is judged on whether it moves that number, and on where newcomers fall out.

**Where people are lost today (GoatCounter, 20 Nov–20 Dec 2026, web).**
- About 760 new devices; about 210 read their own score on day one (27%). Only 88 tried the sample.
- A third of first reads go wrong (79 restarted, 12 gave up, 151 fine). The apps read faster and keep reading in the background.
- About a third of first-day users come back for a second day.
- Three in four newcomers come on their own (Google 1,900 visits, ChatGPT about 840); one in four by a shared link, opened about three times per share.

**Rules.**
- Nobody already using Partsong is moved. The web app and its scores stay at their address. The app is offered once.
- Links, files and older apps never break.
- The iPhone work waits for Apple to accept the app; if Apple refuses, iPhones keep the web app.

"(you)" marks the steps that are yours. Storyboards for each way in: docs/storyboards.html.

## 1. Sound first: the newcomer's first screen and the shared-score page

- [ ] Record the baseline first: Search Console impressions and clicks, and the visit → first read rate. (you) Allow reading Search Console.
- [ ] Two or three designs for the newcomer's first screen, as screenshots on a phone, an iPad and a computer. (you) Pick one.
- [ ] The first screen, at `/` in the same page as the app (no move to `/app`), shown when there are no scores and it isn't opened from the home screen:
  - [ ] "Hear a sample, your part louder": plays in the page within seconds, with a part to pick.
  - [ ] On a phone or iPad: "Get the free app" for its store as the main button, "or use it in your browser" underneath. An iPad is told by its touch screen (deviceKind).
  - [ ] On a computer: "Open a PDF" as the main button; the stores mentioned.
  - [ ] Until the App Store id is set: "Use Partsong in your browser" as the iPhone's main button, with "iPhone app coming soon".
  - [ ] Its words are in the page's HTML, for Google and AI answers; structured data says MobileApplication and WebApplication.
- [ ] The shared-score page (`/#s=…`, same address):
  - [ ] The score plays at once, before any question; "Keep it" comes after.
  - [ ] "Get the free app", and "after installing, tap your link again".
  - [ ] In WhatsApp's or Facebook's own browser: "Open in Chrome" or "Open in Safari", with Copy link.
- [ ] The apps' empty first screen says "Sent a score? Tap its link again".
- [ ] Counts: sample heard, store tapped, shared score heard, own part heard within a day (browser or app), back in week two.
- [ ] Checks: drive-rose-systems, drive-try-sample, threads-reload; an old link and an old file still open; a home-screen install opens with its scores as before.
- [ ] Test site, then live. (you) Say push.

## 2. The iPhone and iPad app

- [ ] Now: try whether Apple accepts its association file from GitHub Pages, which can't set file types. If not, find where to serve it from.
- [ ] (you) Apple accepts the first release. Set stores.json appStoreId and appStoreVersion: the badge and the first screen's main button switch.
- [ ] One update, soon after:
  - [ ] Universal Links: Associated Domains ((you) may need ticking on the App ID), the association file matching `/` with `#s=*`, and passing an opened link to the page.
  - [ ] A Paste card on the empty first screen, for scores brought from the browser.
- [ ] Check whether Safari clearing website data has cost iPhone singers their scores (the problem log and reports).
- [ ] (you) Submit the update.

## 3. The offer to people using the browser on a phone

- [ ] One card, once, after a good read (newcomers) or on the home screen (regulars): "Partsong is also an app now. Get the app, and bring your scores." "Not now" ends it for good.
- [ ] Bringing the scores: seal the library into one link (backupLink).
  - [ ] Android: back in Chrome, "Open the app with your scores" is an intent link carrying the sealed link.
  - [ ] iPhone: the app's Paste card (from the §2 update).
  - [ ] Over 200 MB: the backup file.
- [ ] The browser's copy stays; nothing is removed.
- [ ] Counts: offer shown, taken, declined; scores arrived in the app; regulars still practising each week.
- [ ] Test site and APK. (you) Try it on the Pixel, say push, upload to Play.

## 4. Being found in the stores

- [ ] A rating prompt: Play In-App Review and Apple's review request, after a good read and a few practice sessions, never on first use.
- [ ] Store pages: subtitle and keywords ("learn your choir part", "rehearsal tracks", "SATB"), screenshots led by photo → plays your part, a 15–30 s preview video. (you) Upload them.
- [ ] Measure the Play download's size on a phone (the universal build is 177 MB) and trim it if it is large.

## 5. Being found by search and AI answers

- [ ] Repertoire pages for the Easter pieces, linked to public-domain CPDL editions that open ready to play, by mid-January. (you) Choose the pieces.
- [ ] Channel tags on the links we hand out.

## 6. A cheap test of one-to-many channels

- [ ] Draft three or four posts: a choir directors' Facebook group, r/choir, one choral society newsletter, Show HN for the technical story. (you) Approve the wording and post each.
- [ ] Compare arrivals and week-two return by channel before building anything for directors.

## Dropped or parked

- Moving the app to `/app`: it risked home-screen installs and files opened with the web app, for no gain to singers.
- The app-first against browser-first test: about 75 people a group can't tell.
- The clipboard as the main hand-over, QR codes, and the browser's "your scores are in the app" state.
- Naming the score in WhatsApp's preview: impossible, the name is sealed in the link.
- Choir links, an iPhone App Clip: until the counts ask for them.
- Google's install referrer for score keys.
