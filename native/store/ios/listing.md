# App Store listing (draft)

For App Store Connect, once Apple has approved the developer account. Character
limits are Apple's; the counts are checked by `python3 native/store/ios/check-listing.py`.

## Name (30)
Partsong: learn a choir part

## Subtitle (30)
Choir sheet music, played back

## Promotional text (170)
Photograph your choir music and hear just your part, with the others softer. Slow it down, loop the hard bars, and practise anywhere. Free, with no account.

## Keywords (100)
score,sing,singer,soprano,alto,tenor,bass,satb,choral,rehearsal,scanner,reader,pdf,musicxml,practice

## Description (4000)
Partsong helps choir singers learn their part.

Photograph your sheet music or open a PDF. Partsong reads the notes, you pick your part, and it plays your line with the other parts softer, while the music follows along on screen.

• Works from photos, PDFs and MusicXML files
• Mark your part on the music, or pick it from a list
• Slow it down, loop the bars you're stuck on, and change the balance
• Send a score or a recording of your part to another singer
• Reads your music on your iPhone or iPad: nothing is uploaded to read it
• Carries on reading while you use other apps (iOS 26 or later)
• Free, with no account and no advertising

Partsong won't read every score perfectly. If something goes wrong, Report a problem sends it to us in one tap.

## What's new in this version (4000)
The first version of Partsong for iPhone and iPad.

## The other fields
- Version: 1.574.0 (the build's; App Store Connect's record started as 1.0). Record made 18 Dec 2026
- Bundle ID: app.partsong.ios (app.partsong is held by a free team since a test build on 15 Dec 2026). SKU: partsong-ios
- Primary category: Music. Secondary: Education
- Price: free, no in-app purchases
- Support URL: https://partsong.app/help.html
- Marketing URL: https://partsong.app
- Privacy policy URL: https://partsong.app/privacy.html
- Copyright: 2026 Betwixt Limited
- Encryption: the app says it uses only exempt encryption (Info.plist), so there's nothing to upload
- Screenshots: `iphone-6.3/` (1206x2622: App Store Connect now asks for 6.1"/6.3" iPhones, made from `iphone/` 1320x2868) and `ipad/` (2064x2752), in number order, without alpha

## App privacy
As `native/app/src-tauri/PrivacyInfo.xcprivacy` and https://partsong.app/privacy.html. None of it is used for tracking.

| Data | Why | Linked to the person |
|---|---|---|
| Product interaction (usage counts) | Analytics | No |
| Coarse location (the country a count comes from) | Analytics | No |
| Other diagnostic data (problem records) | App functionality | No |
| Customer support (a problem report) | App functionality | Yes |
| Photos or videos (the score's pages, with a report, unless unticked) | App functionality | Yes |
| Email address (with a report, optional) | App functionality | Yes |

Shared scores aren't listed: they're encrypted on the phone and only the link opens them.

## Notes for App Review
Also the reply to App Review's Guideline 2.1 "Information Needed" (19 Dec 2026), sent with a screen
recording made on the iPhone SE by `review-demo.js` (how: at the top of that file).

Thank you. The attached screen recording was made on an iPhone SE running iOS 27.3. It starts with launching the app and shows the typical use: opening the sample score, reading the music, playing it, choosing a part, slowing it down, looping bars, sharing the score as a link, opening that link as the person it was sent to would, reporting it, and the Report a problem and Scan music screens. The recording was made with a test script running the app on the device, so taps aren't shown.

1. Screen recording: attached.

2. Purpose and audience: Partsong helps amateur choir singers learn their part. Many singers can't read music well enough to learn a line from the page, and rehearsal time is short. The singer photographs their sheet music or opens a PDF or MusicXML file; Partsong reads the notes on the device and plays the singer's own part with the other parts softer, while the music follows along on screen. Singers can slow it down, loop difficult bars and change the balance. It is for choir members of any age and ability, and for the people who run choirs.

3. Setup: No account, login or setup is needed. To try it without sheet music: open the app, tap Try a sample, tap Read music, wait while the notes are read, then tap Play. Tap Part 1 at the bottom to choose another part. To try it with your own music: tap Scan music, then Take photo, and photograph a page of printed choir music. The camera is used only for this.

4. External services: The music is read on the device by Partsong's own music reader; no server or AI service is involved in reading. The app uses:
- Partsong's link service on Cloudflare, which stores encrypted copies of scores a user chooses to share (only the link can open them), problem reports, and short error records
- GoatCounter, for anonymous usage counts (no cookies or identifiers)
- Telegram, to notify the developer privately when a problem report arrives
- GitHub Pages, which the app asks a few times a day whether a newer version exists

There are no authentication services, payment processors or advertising.

5. Regions: The app works the same way in every region. It is in English.

6. Regulated industry and third-party material: Neither applies. The sample score is Thomas Tallis's "If ye love me", a public-domain work, in an edition from the Choral Public Domain Library shared under its free licence. Users scan music they already hold, and before sharing a score they are asked to confirm they are allowed to share it.

7. In-App Purchase: None. The app is free, with no purchases, subscriptions or advertising.

User-generated content: users can share a score with someone else as a link. Sharing is private and person to person: there is no public feed, browsing or messaging between users. The score is encrypted on the device, opens only with its link, and the link expires after a month. Anyone who receives a score sees "This score was sent to you. If it isn't music, or it's offensive: Report it" and can report it with one tap, as the recording shows; we then remove it. Users can only share content via existing channels to existing contacts (e.g. email, iMessage, WhatsApp, etc). The app does not enable any sharing to new contacts. There is no sharing or messaging between users inside the app.

Contact: Paul Fremantle, paul@partsong.app
