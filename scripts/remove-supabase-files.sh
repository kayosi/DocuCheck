#!/usr/bin/env bash
# Phase 25: deletes the files that were removed when Supabase was taken out.
# A zip unzipped over the project cannot delete files, so run this once from the project root:
#   bash scripts/remove-supabase-files.sh
set -u
FILES=(
  render.yaml
  vitest.db.config.ts
  docs/HOSTING-FIREBASE.md
  src/lib/supabase/admin.ts
  src/lib/supabase/server.ts
  src/lib/supabase/proxy.ts
  src/lib/supabase/database.types.ts
  src/lib/backend.ts
  src/features/auth/components/phone-code-form.tsx
  src/features/auth/recovery.ts
  src/features/auth/recovery-token.ts
  src/features/auth/errors.ts
  src/features/chat/uploads.ts
  src/features/homework/uploads.ts
  src/features/reports/uploads.ts
  src/features/documents/storage.ts
  src/features/documents/upload-key.ts
  tests/unit/recovery-token.test.ts
  tests/unit/no-supabase-actions.test.ts
  tests/unit/no-supabase-queries.test.ts
  tests/unit/supabase-sweep.test.ts
  tests/unit/storage-errors.test.ts
  tests/unit/server-actions.test.ts
  tests/unit/uploads.test.ts
  tests/unit/job-documents.test.ts
  src/app/icon.svg
)
for f in "${FILES[@]}"; do [ -e "$f" ] && rm -v "$f"; done
rm -rv src/lib/supabase tests/db 2>/dev/null
echo "Done. Now run: npm install && npm run files:update"
