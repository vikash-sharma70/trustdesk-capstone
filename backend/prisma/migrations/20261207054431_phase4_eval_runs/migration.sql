-- AlterEnum
ALTER TYPE "EvalRunStatus" ADD VALUE 'cancelled';

-- AlterTable
ALTER TABLE "eval_runs" ADD COLUMN     "judge" TEXT NOT NULL DEFAULT 'rules',
ADD COLUMN     "model_name" TEXT,
ADD COLUMN     "model_provider" TEXT;

-- CreateIndex
CREATE INDEX "eval_runs_status_idx" ON "eval_runs"("status");

-- Only the two judge modes are valid.
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_judge_chk" CHECK ("judge" IN ('rules', 'llm'));
