# Android 0.3.51 · Kira notebooks

Open Kira or Explore and choose Notebooks. Create a notebook, add study material and select the sources to use. Chat and Studio share this selection. Regular Kira chat, voice input, study actions, subscriptions and history remain available.

## Storage and processing

- Native notebooks use per-user and per-institution AES encryption with the key in SecureStore. The application verifies each replacement before removing the previous copy. These are local notebooks. Uninstalling or clearing app data removes them. The web version keeps notebooks in memory for the session.
- PDF and photo imports use the existing private upload pipeline. Photos require a Kira transcription request. PDF text is the existing reader’s output, which can contain selected excerpts. DOCX paragraph text and XLSX cell values are extracted on Android. Formulas are never evaluated. Notes and text imports stay local until used.
- Kira receives selected excerpts and recent context for matching source selections. Up to 12 sources can be selected per request. Service history and upload retention remain separate from notebook deletion. No database migration or new remote service is required.
- Audio uses the saved narration and an installed Android English voice. Playable files live in the app cache while open. The transcript remains available without the engine.
- Native changes require an Android rebuild with the existing Expo config plugin. The direct-install build reuses the 0.3.50 shell with rebuilt study classes, manifest, configuration and Hermes bundle.

## Device verification

Check live provider responses, PDF scans, photo transcription, audio with and without an offline voice, and restoration after a cold restart. Exercise both themes and reduced motion. Restore the previous mobile revision to roll back the screens without modifying the database.
