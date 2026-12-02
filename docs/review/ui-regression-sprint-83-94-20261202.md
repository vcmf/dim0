# Jazz workspace restoration — sprint #83–94

Base: main 6d4f09ee. Original visual reference: DIM 0 1bf00bae.
CodeGraph was used to trace the existing catalogue/sidebar, canvas, document
upload, chat history and shared Jazz/MCP service call paths. This change
restores presentation on those paths, rather than reinstating the legacy
backend, auth or mutation pipeline.

## Scope

| Issue | Implementation |
| --- | --- |
| #83 | Dedicated scroll region for the catalogue; canvas viewport unchanged. |
| #84 | Reuse the original catalogue sections and card frame with local registry and authorized Jazz directory adapters. |
| #85 | Restore workspace sidebar primitives on Jazz catalogue, board and settings routes, with Jazz account/logout and responsive overlay. |
| #86 | Share the original breadcrumb renderer with Jazz folder/page metadata; version-checked node rename, read-only viewer. Reserve toolbar space. |
| #87 | Authenticated, layer-scoped transient presence, cursor updates, expiry, explicit leave, membership checks and reconnect status. |
| #88 | Both native composers use the same validated active_page context, or board scope when no surface is open. |
| #89 | Notify preserves answer Markdown without another model call; Mapify/Schemify validate a bounded plan, create canonical notes and links and use the shared layout service. Below-content placement uses authoritative folder bounds at commit. |
| #90 | Shared original five-section navigation; show actual service availability, no simulated search/code or OCR capability. |
| #91 | Persist new message timestamps; localize unknown legacy timestamps rather than inventing dates. |
| #92 | Localized accessible replacement dialog; cancel/Escape do not change document version. |
| #93 | Complete canvas hydration and live snapshots beyond 500 entities; integrity scans no longer truncate. External MCP/native assistant entity lists use the same paginated service. |
| #94 | Transactional turn merge by message ID avoids replacing a transcript with an older tab's copy. |

## Contracts and boundaries

- `list_canvas_entities` now returns `{board_id, entities, next_offset}`.
  Default page size 100, max 500, ordered by canonical ID. Follow next_offset
  until null; concurrent insert/delete can shift offsets. Full canonical canvas
  snapshot and SSE remain complete for hydration. Tested with 501 entities,
  not a claim of unbounded board scalability.
- `arrange_notes` retains its existing default center-preserving behavior.
  Optional `placement: "below_content"` places a selected cluster beneath
  the other nodes of its folder; shared preview/commit and idempotent identity.
- Presence is a single-instance, visible-tab pilot with 12-second expiry,
  not a distributed presence relay or persistent activity log. No production
  entitlement or security gate is changed.
- Answer transformation uses real versioned board operations; generated
  diagram plans are bounded and validated before writes. A later write can
  fail after earlier writes succeeded; the UI reports possible partial
  results. No real LLM provider credential was used for local acceptance.
- General settings, provider fields and supported document capabilities are
  usable. Deferred services are explicitly unavailable. Full upstream
  visual parity, arbitrary scale and multi-instance presence are not claimed.

## Rehearsal

Use the existing disposable native browser harness:
```sh
cd integrations/patchboard
pnpm test:native:ui-regressions
# MacBook installed Helium variant:
pnpm --filter @patchboard/web exec node test/native-persistent-text-catalog-proof.mjs --ui-regressions --helium
```

The helper checks the ten primary issue scenarios, access revocation,
and RU 430 px settings/document Escape. It compares actual MCP readback
with the native response actions and checks new cluster placement.
The separate native assistant parity and typed QA tests remain in CI.
Server tests exercise 501 entities, authorization, presence expiration,
layout preview/commit and request identity. Chat repository tests exercise
independent concurrently saved turns. The tests use isolated synthetic
accounts/stores and scripted model transport; no production board data.

## Local acceptance record

- Full frontend run: 1803/1803 (185 files), before the final narrow
  toolbar/cluster-placement refinement. Final targeted typecheck, lint,
  production build and canvas/layout server tests passed after refinement.
- Existing native/MCP rehearsal: 20/20 default operations; typed QA: 4/4.
  Scripted model transport, real authorized Jazz and MCP writes/readback.
- Final Helium rehearsal: 12/12, including non-overlapping breadcrumb/
  toolbar and successive diagram clusters, RU Escape and revoked directory.
- Initial test-harness selector failures were corrected and re-run.
  Hosted checks and live external model inference are separate acceptance.
