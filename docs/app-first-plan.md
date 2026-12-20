# App-first on phones: the plan (20 Dec 2026)

**Aim.** On a phone, Partsong is the app from the store, with one library per phone. The website is how people find it. On a computer, the website stays the full app.

**What it rests on (GoatCounter, 20 Nov–20 Dec 2026).**
- About three in four newcomers start with their own music; one in four comes by a shared link.
- A share is opened about three times: small groups, not whole choirs.
- iPhone users rarely add web apps to the home screen; they expect the App Store.
- Directors are unproven.

**Order.** Android first; the iPhone once Apple has accepted the app. Each phase works on its own, and nothing breaks links, files or older apps.

"(you)" marks the steps that are yours.

## 1. The website: a landing page, and the app at /app

- [ ] Two or three landing-page designs, shown as screenshots on a phone and a computer. (you) Pick one.
- [ ] The app's page becomes `app.html`, served at `/app`. Its files stay where they are, so script and model addresses don't change.
  - [ ] Service worker: precache list and routes.
  - [ ] Manifest: `start_url`.
  - [ ] The page's canonical address.
  - [ ] Internal links.
  - [ ] The tests that open `/`.
- [ ] A new `index.html`, the landing page.
  - [ ] What Partsong does in one line, the short video and screenshots.
  - [ ] On a phone: "Get the free app" for that phone's store, with "or try it in your browser" underneath.
  - [ ] On a computer: "Open Partsong" and a QR code to get it on your phone.
  - [ ] iPads get the iPhone version (the App Store listing includes iPad). iPad Safari presents itself as a Mac, so tell an iPad by its touch screen, as app.js's deviceKind does.
- [ ] The landing page passes on what belongs to the app:
  - [ ] opened as an installed web app (standalone) → `/app`
  - [ ] `#import=`, `#receive` and `#reports=` → `/app`, with the same `#…`
- [ ] The share doorway: `/#s=…` links keep their address, so links already sent still work and older Android apps still open them.
  - [ ] It shows the score's name, "listen in your browser", and "get the app, the score comes with you".
- [ ] The doorway in WhatsApp's or Facebook's own browser says "Open in Chrome" or "Open in Safari", with Copy link, as the in-app note does now.
- [ ] A shared link's preview in WhatsApp shows the score's name, matching the doorway.
- [ ] QR codes on computers: "Get it on your phone" on the landing page, and on a score received there.
- [ ] Topic pages, get-partsong.html and `stores.mjs`:
  - [ ] Open Partsong → the store on phones, `/app` on computers.
  - [ ] Store lines go on the new pages.
  - [ ] get-partsong.html mostly folds into the landing page.
- [ ] The page's structured data says both MobileApplication and WebApplication. Update the sitemap and llms.txt.
- [ ] Checks:
  - [ ] drive-rose-systems, drive-try-sample, threads-reload
  - [ ] an old `#s=` link and an old file still open
  - [ ] a home-screen install lands in the app with its library
  - [ ] the Android app opens a tapped link
- [ ] On the test site, then the live site. (you) Say push.
- [ ] Resubmit the sitemap in Search Console and Bing. (you) Give permission.

## 2. Moving to the app (Android)

- [ ] Web, on Android: offer the app after the first good read, and when a shared score is added.
  - [ ] One tap: seal the library into one link (backupLink), copy it, open Play.
- [ ] App: a Paste card on the empty first screen. It takes the link or the code, using the same reading as Copy all your scores.
- [ ] Web, once moved: "Your scores are in the app".
  - [ ] Later links and files go to the app with an Android `intent:` link, falling back to Play.
- [ ] Copy all your scores shows the sealed link as a QR code too, so a computer's scores reach the phone with one scan.
- [ ] Counts: move offered, move made, pasted in the app, opened in the app.
- [ ] Checks: on the emulator end to end; Paste with the link and with the code; a too-big library offers the backup file.
- [ ] Test site and APK. (you) Try it on the Pixel.
- [ ] Release:
  - [ ] Push. (you)
  - [ ] Upload to Play. (you)
  - [ ] Set stores.json playVersion.

## 3. Test app-first against browser-first (Android)

- [ ] New Android phone visitors are split at random, 50/50, kept per device: app-first landing or browser-first.
- [ ] Each group's Play links carry their group as a UTM campaign, so Play Console shows installs by group. It carries no score keys.
- [ ] What's compared: store taps, installs (Play Console), browser first reads, and the app's first reads, over about a month (about 150 newcomers).
- [ ] (you) Decide: app-first for all, or keep browser-first.

## 4. iPhone (once Apple has accepted the app)

- [ ] (you) Apple accepts the first release. Set stores.json appStoreId and appStoreVersion; the badge and Safari's banner turn on.
- [ ] Universal Links:
  - [ ] Associated Domains in the app. (you) It may need ticking on the App ID.
  - [ ] `apple-app-site-association` on partsong.app, matching `/` with `#s=*`.
  - [ ] The app passes an opened link to its page, as Android's MainActivity does.
- [ ] Paste card on iPhone (the paste prompt).
- [ ] The first App Store release has no Universal Links: the doorway's "Open in the app" copies the link, and the app's Paste card takes it.
- [ ] Moving to the app and app-first, switched on for iPhones by stores.json.
- [ ] (you) Submit the App Store update.

## 5. Growing through the stores

- [ ] A rating prompt: Play In-App Review and Apple's review request. Shown after a good read and a few practice sessions, never on first use.
- [ ] Store pages: subtitle and keywords ("learn your choir part", "rehearsal tracks", "SATB"), screenshots led by photo → plays your part, and a 15–30 s preview video. (you) Upload them.
- [ ] Repertoire pages for the Easter pieces, linked to public-domain CPDL editions, by mid-January. (you) Choose the pieces.
- [ ] Channel tags on the links we hand out: App Store `ct=` and Play `utm_`.

Storyboards for each way in: docs/storyboards.html.

## Parked

- Choir links (a shared choir folder): until the data shows directors matter.
- iPhone App Clip: unless the counts show people getting lost between the store and the app.
- Google's install referrer: it would show score keys to Google.
