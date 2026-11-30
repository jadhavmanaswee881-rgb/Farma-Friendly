# FARMA-FRIENDLY

Mobile-first farming companion. Local testing runs without Firebase billing and without enabling App Check. Existing UI is retained.

## Current implementation

- Farmer assistant: browser speech input/output plus a text-question option; Gemini handles the farming response when a valid server-side key is configured.
- Crop diagnosis: compresses a selected image in the browser and sends it directly to the backend for Gemini Vision. No Firebase Storage upload or bucket is used.
- Weather: consent-based location, Open-Meteo current weather and 3-day forecast. Gemini advice is optional.
- Market prices: current AGMARKNET records from data.gov.in, with net-return arithmetic based on entered costs.
- Production mode: Firebase Authentication, Firestore sync, Firebase App Check and server-side Functions.
- Local test mode: browser-local profile/tasks and a localhost-only Functions Emulator gate; no Firebase Auth, Firestore, Storage, or App Check requests.

## Recent usability improvements

- Added a text-based farming question path so the assistant is usable even when browser speech recognition is unavailable.
- The language selector now updates the document language and is passed to weather advice as well as the assistant.
- Improved crop-photo type validation and market quantity/cost validation.
- Clarified local-only profile storage versus cloud synchronization.

## Run project checks

With Node.js 22 or later installed, run:

    npm run check

This checks JavaScript syntax, Firebase/manifest JSON, and that JavaScript DOM selectors refer to existing HTML IDs. It does not replace live API/emulator testing.

## Start free local test mode

See [LOCAL_TESTING_GUIDE.md](LOCAL_TESTING_GUIDE.md). It installs the required local development packages on first run, starts Firebase Hosting and Functions emulators, and then you open:

`http://127.0.0.1:5000/?localTest=1`

The mode is gated to that local origin and emulator process; it cannot be activated on a public hostname. Profile/task data is local to the browser and does not cloud-sync.

## Provider credentials

The ignored `functions/.secret.local` file currently contains placeholder values. Replace them with valid server-only credentials to enable all external services:

- `GEMINI_API_KEY`: needed for generated voice answers, crop image analysis, and optional weather farming advice.
- `DATA_GOV_IN_API_KEY`: needed for official mandi price lookup.

Open-Meteo weather forecasts do not need an API key. Speech recognition and speech output depend on browser support. Gemini's free tier is quota-limited and Google may use free-tier prompts to improve products; do not submit personal or sensitive farmer data unless the provider terms and user consent allow it.

## Cost and deployment status

- No Firebase Blaze upgrade is required to run local emulators.
- Cloud Storage is no longer in the crop diagnosis path.
- Deploying Firebase Cloud Functions requires Blaze. Therefore a public Firebase-hosted app with these server-side AI/market endpoints cannot be deployed on Spark alone. The app has not been publicly deployed.
- Free API keys/quotas do not guarantee availability or unlimited use.

## Security boundaries

Local-only requests bypass Firebase Auth/App Check only when the Functions Emulator environment flag, local-test header, and exact localhost origin all match. Outside that case the backend requires a valid Firebase ID token and App Check token. Provider secrets belong in Functions secrets, never in browser code.

## Project files

- `app.js`: current UI behavior, local mode, Firebase production client, browser speech, image compression, and API calls.
- `functions/index.js`: authenticated production endpoints and the gated emulator-only path.
- `firebase-config.js`: public Firebase Web app config. The reCAPTCHA Enterprise site key remains unconfigured for production.
- `firebase.json`: Hosting rewrite, headers, Functions, and Firestore rules configuration.
- `firestore.rules`: per-user cloud data access rules.
- `functions/.secret.local`: local API secrets; ignored by git.
