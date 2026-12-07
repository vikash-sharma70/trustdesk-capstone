-- Phase 3: tool-action request hashing and policy record, draft review lifecycle.

-- Draft review lifecycle (edit / approve / reject / send).
ALTER TABLE "draft_replies" ADD COLUMN     "edited_at" TIMESTAMPTZ(3),
ADD COLUMN     "edited_by" TEXT,
ADD COLUMN     "original_body" TEXT,
ADD COLUMN     "sent_at" TIMESTAMPTZ(3),
ADD COLUMN     "sent_by" TEXT;

-- Tool actions: request fingerprint (idempotency conflict detection) and policy verdict.
-- Added with a temporary default so the migration also applies to non-empty tables.
ALTER TABLE "tool_action_requests" ADD COLUMN     "policy_check" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "request_hash" CHAR(64) NOT NULL DEFAULT '';
ALTER TABLE "tool_action_requests" ALTER COLUMN "request_hash" DROP DEFAULT;

-- State integrity that must hold regardless of application code.
ALTER TABLE "tool_action_requests"
  ADD CONSTRAINT "tool_action_requests_executed_at_chk"
  CHECK ("status" <> 'executed' OR "executed_at" IS NOT NULL);

ALTER TABLE "draft_replies"
  ADD CONSTRAINT "draft_replies_sent_at_chk"
  CHECK ("status" <> 'sent' OR ("sent_at" IS NOT NULL AND "sent_by" IS NOT NULL));
