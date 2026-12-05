# src/formats — pattern formats

Parsers and serializers for RLE, CSV and URL-encoded state.

Rules:
- Pure TypeScript: no DOM, no React, no imports from `src/ui/` or `src/render/`. May depend on types from `src/engine/`. Same enforcement as `src/engine/`.
- Every parser has round-trip tests (parse → write → parse).
