-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "model_output" JSONB;

-- AlterTable
ALTER TABLE "draft_replies" ADD COLUMN     "escalation_reason" TEXT;
