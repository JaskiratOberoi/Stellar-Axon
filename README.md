# Stellar Axon

Hematology review middleware. Axon sits between the analyser and the lab's interfacing software:

```
EDAN H60  ──HL7/MLLP──▶  Axon  ──HL7/MLLP, as the analyser──▶  Stellar Synapse or other interfacing software
                          │
                          └──▶ read-only HTTP API (JSON)
```

- Every result is stored, checked against the review rules, and shown parameter by parameter.
- By default results are forwarded the moment they arrive, byte-for-byte as the analyser sent them. Critical and
  abnormal samples are highlighted for review.
- Settings can hold critical results, or all abnormal results, in Axon until a reviewer releases them.
- A reviewer can change a value. The original is kept with who changed it, when and why, and the forwarded
  message is the analyser's own with only that value replaced.

## Running

```powershell
npm install
npm run dev      # development, with live reload
npm run build    # typecheck and build into out/
npm start        # run the built app
npm test         # parser, rules and end-to-end engine tests
```

Data (settings.json, axon.db) lives in `%APPDATA%\stellar-axon`.

## Setting up a lab

1. **Analyser → Axon.** On the H60 set the LIS transfer mode to MLLP and enter the Axon PC's IP address and
   Axon's analyser port (8999 by default, in Settings).
2. **Axon → interfacing software.** In Settings → Forward to, add the software's host and port. For Stellar
   Synapse on the same PC use `127.0.0.1` and the port of its EDAN H60 instrument (7999 by default); Synapse then
   sees Axon as the analyser.
3. **Check the path.** Connections → Send a test result pushes a made-up H60 result through the real route.

## API

`GET /api/v1/health` (no key), `GET /api/v1/samples?view=&search=&limit=`, `GET /api/v1/samples/{id}`,
`GET /api/v1/samples/by-sample-id/{barcode}`. Send the access key from Settings as `X-Axon-Key` or
`Authorization: Bearer`.

## Layout

- `src/main/core` — everything except the window, with no Electron dependency: `hl7.ts` (MLLP), `edanH60.ts`
  (parser, edited-message writer), `catalog.ts` (parameters and their analyser-independent concepts), `rules.ts`
  (review rules), `store.ts` (SQLite), `inbound.ts`, `forwarder.ts`, `api.ts`, `engine.ts`.
- `src/renderer` — the review interface (React).
- `tests` — `core.test.ts` and `engine.test.ts`.

## Known limits

- The H60 field map comes from the driver notes in Stellar Synapse. How the H60 sends histograms, scattergrams
  and its own suspect messages has not been checked against a live capture; the parser accepts the usual HL7
  shapes for both.
- The rules come from Dr Pradeep Suri's CBC lectures, whose research-marker cut-offs were set on a Mindray
  BC-6800 Plus. The H60's nearest equivalents (LIC, ALY) are different measurements, and the H60 has no
  infected-RBC flag, IPF, Ret-He or Neu-Y, so rules needing those are absent.
- Trends compare with the previous result for the same patient ID. If the analyser sends only a barcode, only
  reruns of the same barcode are linked.
- There are no user accounts: the reviewer's name is typed in, not authenticated.
