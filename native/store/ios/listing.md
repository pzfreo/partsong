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
Partsong needs no account or sign-in.

To try it without any sheet music: open the app and tap Try a sample score. It opens a three-page choir score. Tap Read music, wait for it to read the notes, then tap Play. Tap Part 1 to choose another part.

To try it with a photo: tap Scan music, then Take photo, and photograph a page of printed choir music. The camera is used only for this.

The music is read on the device. Sharing a score makes an encrypted copy that opens only with its link. Anyone who receives a score can report it to us from the score itself, and we remove it.

The app carries on reading in the background with a continued processing task (iOS 26 or later), which shows its progress.

Contact: Paul Fremantle, bugs@partsong.app
