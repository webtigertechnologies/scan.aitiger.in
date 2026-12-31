# AITIGER for Android

A small Android app that shows the live site full screen and joins it to the phone. The pages come from the site, so a released change to the site is in the app at once. A new APK is needed only when something in this folder changes.

What the app adds to the site:

- its own icon, start screen and full screen, with the phone's bars in the page's colours, light or dark
- a choice of camera or gallery wherever the site asks for a photo
- "Save to phone" opens the contact in the phone's Contacts app; PDFs open; exports go to Downloads
- selfies go to the phone's share sheet, and the QR code to Downloads
- calls, email, WhatsApp and other sites open in their own apps
- the phone's Back button, and a page with "Try again" when there is no internet

It asks for no permission except the internet. The camera is the phone's own camera app.

Google, Microsoft and Facebook refuse sign-in inside an app, so connecting those accounts is done in Chrome or on a computer. The app says so.

## Build

Needs JDK 17 or newer and the Android SDK (platform 36), with `ANDROID_HOME` set.

    ./gradlew assembleRelease -Psigning=/path/to/signing.properties   # APK to install on a phone
    ./gradlew bundleRelease -Psigning=/path/to/signing.properties     # AAB to upload to Google Play
    ./gradlew assembleDebug -PappUrl=http://localhost:3000            # test build of a local copy; first: adb reverse tcp:3000 tcp:3000

The results are in `app/build/outputs`. Without `-Psigning` the release is unsigned.

Raise `versionCode` in `app/build.gradle` for every version that leaves this computer. Phones and Google Play refuse a number that is not higher.

## The signing key

`signing.properties` holds `storeFile`, `storePassword`, `keyAlias` and `keyPassword`, and lies beside the key file. **Neither goes in this repository, which is public.** A phone installs an update only when it is signed with the same key as the version it has.

The app's permanent name is `in.aitiger.app`. It cannot change after the first release on Google Play.
