# FARMA-FRIENDLY local verification report

## Current local mode

- The local URL is http://127.0.0.1:5000/?localTest=1.
- It does not call Firebase App Check, Auth, Firestore, or Storage. Farm profile/tasks stay in browser local storage.
- Crop images are compressed in the browser and sent directly to the local Functions Emulator; they are not persisted in Firebase Storage.
- The backend allows no-token local API requests only when running in the Functions Emulator with the explicit local test header and exact localhost origin. All nonlocal requests still require Firebase Authentication and App Check.
- The app has not been deployed publicly and production enforcement has not been enabled.

## Verified in this workspace

- Existing local Hosting serves the app at port 5000 with HTTP 200; Emulator UI at port 4000 also responds.
- A direct POST to /api/weather with the local-only header returned HTTP 200 and live Open-Meteo data.
- JavaScript syntax checks and firebase.json parsing pass.
- The Gemini and data.gov.in values in functions/.secret.local are placeholders, not API credentials. AI and mandi calls cannot succeed until valid provider keys are entered.
- The local Firebase CLI executable bundled in work/deploy-tools fails before execution. The project-local CLI under .localtools is usable; start-local.ps1 uses it.

## User-facing limits

- Weather forecast can work without provider credentials once the browser grants location permission.
- Voice recognition/playback depends on browser capabilities; generated answers require Gemini.
- Crop analysis requires Gemini.
- Mandi prices require data.gov.in access.
- Free Gemini use has quotas and different data handling terms from paid use. Do not submit sensitive farmer data without checking terms and consent.
- Production Firebase Functions deployment requires Blaze. No public deployment has occurred.

See LOCAL_TESTING_GUIDE.md for local startup and credentials.
