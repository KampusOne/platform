# Publishing and Kira in KampusOne 0.3.61

## Publishing

The profile combines the existing resumable feed outbox with replies, polls, questions, opportunities, sports updates, stories, events, products, tutoring and course materials. The app can continue working across screens. Two queued tasks run at once. Private drafts use the existing encrypted store or stay in memory. Account changes abort active work and remove waiting items. A retry uses the same request identifiers. Only a server receipt produces a success notice.

The task queue lives in the app process. Android can suspend it while backgrounded. A force stop requires reopening the saved draft where available. Device notifications require permission. Inspect the profile for a failed upload and retry with the same account.

## Private inference

The Worker is the only API that the app contacts for private inference. Follow [the voice and OCR setup](2026-12-19-kira-inference.md) for PaddleOCR and Pocket TTS. The authenticated adapter also accepts text at `POST /v1/chat` and uses [Ollama chat](https://docs.ollama.com/api/chat) on the same host. It accepts up to 48,000 bytes for chat. Configure the reverse proxy to enforce that limit, 10,000 bytes for speech and 11,186,000 for OCR. Restrict the origin to the Worker and omit request bodies and Authorization headers from logs.

Install a local Ollama model suited to the host. One supported example is `qwen3:4b`. Keep Ollama bound to loopback at port 11434 with cloud features disabled. Run a warmup query before enabling requests. The model name is chosen by the host operator. Neither a client nor a conversation can select a new model or a network destination.

```sh
ollama pull qwen3:4b
export KIRA_OLLAMA_MODEL=qwen3:4b
export KIRA_OLLAMA_ENABLED=true
cd server/inference
KIRA_TEST_LOCAL_CHAT=true python -m unittest test_local_chat
```

The private adapter and Worker require the same random `KIRA_INFERENCE_SECRET` through secure configuration. Set `KIRA_INFERENCE_URL` to the private HTTPS origin. Start the private FastAPI process behind the reverse proxy. Enable the Worker switches independently after smoke tests. Keep inference configuration in Worker secrets so the existing Wrangler configuration retains it across deploys. Use `KIRA_OLLAMA_ENABLED=false` to stop private text calls. Normal text generation falls through to the configured provider on timeout. A failed model check must leave its switch disabled.

Campus catalogue results come from authorized, published in-stock listings and course resources. Budget filtering uses the active customer price policy. When pricing cannot be verified the results omit the price and exclude those listings from budget searches. No model response places an order or makes a payment.

## Release checks

Run the TypeScript checks in mobile, server, portal and packages/contracts. Rebuild the route inventory after changes. Exercise the queue on a slow connection, including concurrent submissions, editing a fresh draft after leaving, and switching accounts before a receipt. Validate calls using the [private pilot checklist](2026-12-19-voice-pilot.md). Neither a successful build nor a mocked adapter response verifies phone, payment or live model behavior.
