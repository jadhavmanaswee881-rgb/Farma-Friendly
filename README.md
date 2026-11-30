# Farma-Friendly

Local, no-cost preview of the existing farming assistant UI.

## Start locally

The local setup uses the Firebase CLI and Functions dependencies already present on this computer. It does not run npm or download packages.

In PowerShell, run:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File "E:\my FFLI\start-local.ps1"
```

Open `http://127.0.0.1:5000/?localTest=1`. Keep the emulator window running while testing. Profile, tasks, and reports remain in this browser's local storage in this mode.

## Optional provider keys

Edit `functions/.secret.local` and set:

```text
GEMINI_API_KEY=your-key
DATA_GOV_IN_API_KEY=your-key
```

Restart the local emulator after changing the file. Do not commit this file or share its values. Gemini enables assistant answers, image analysis, and optional weather advice. The data.gov.in key enables official mandi prices. Both services have provider limits and terms.

## Working now

- Existing mobile-first UI and the Today, Crop help, Markets, and My farm panels.
- Farm profile and task changes in this browser's local storage.
- GPS weather using Open-Meteo without an API key or Firebase backend.
- Local Functions endpoint routing for AI and market services when the provider keys are configured.

## Not enabled in local-test mode

Firebase Authentication, Google account linking, and Firestore cloud sync are skipped on purpose. Storage is not used by crop diagnosis. Public deployment is not configured here.

A Firebase Cloud Functions production deployment requires the Blaze plan. Keep this project on Spark while staying within a strict zero-spend requirement; a zero-cost public release needs the AI and market backends moved to services that work without Firebase Functions billing.
