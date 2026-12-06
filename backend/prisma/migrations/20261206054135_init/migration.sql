-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('support_agent', 'support_manager', 'admin');

-- CreateEnum
CREATE TYPE "CustomerTier" AS ENUM ('standard', 'silver', 'gold');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('pending', 'processing', 'shipped', 'in_transit', 'delivered', 'cancelled', 'returned');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'paid', 'refunded', 'partially_refunded', 'failed');

-- CreateEnum
CREATE TYPE "TicketChannel" AS ENUM ('email', 'chat', 'phone', 'web');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('open', 'pending', 'escalated', 'resolved', 'closed');

-- CreateEnum
CREATE TYPE "TicketCategory" AS ENUM ('shipping', 'refund', 'warranty', 'billing', 'account_security', 'general');

-- CreateEnum
CREATE TYPE "TicketPriority" AS ENUM ('low', 'medium', 'high', 'urgent');

-- CreateEnum
CREATE TYPE "DocumentSourceType" AS ENUM ('internal', 'external');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('low', 'medium', 'high');

-- CreateEnum
CREATE TYPE "DraftStatus" AS ENUM ('generated', 'edited', 'approved', 'rejected', 'sent');

-- CreateEnum
CREATE TYPE "ToolActionStatus" AS ENUM ('requested', 'approval_required', 'approved', 'rejected', 'executed', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "ApprovalDecision" AS ENUM ('approved', 'rejected', 'needs_changes');

-- CreateEnum
CREATE TYPE "AgentRunType" AS ENUM ('triage', 'draft_reply', 'tool_recommendation', 'eval_case');

-- CreateEnum
CREATE TYPE "AgentRunStatus" AS ENUM ('running', 'succeeded', 'escalated', 'blocked', 'failed');

-- CreateEnum
CREATE TYPE "EvalRunStatus" AS ENUM ('queued', 'running', 'completed', 'failed');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "password_hash" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "customer_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "tier" "CustomerTier" NOT NULL,
    "country" CHAR(2) NOT NULL,
    "created_at" DATE NOT NULL,
    "verified" BOOLEAN NOT NULL,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "customers_pkey" PRIMARY KEY ("customer_id")
);

-- CreateTable
CREATE TABLE "orders" (
    "order_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "status" "OrderStatus" NOT NULL,
    "placed_at" DATE NOT NULL,
    "delivered_at" DATE,
    "eligible_return_until" DATE,
    "total" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "payment_status" "PaymentStatus" NOT NULL,
    "tracking_number" TEXT,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("order_id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "order_id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "final_sale" BOOLEAN NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tickets" (
    "ticket_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "order_id" TEXT,
    "channel" "TicketChannel" NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "TicketStatus" NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "category" "TicketCategory",
    "priority" "TicketPriority",
    "sentiment" TEXT,
    "should_escalate" BOOLEAN,
    "triaged_at" TIMESTAMPTZ(3),

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("ticket_id")
);

-- CreateTable
CREATE TABLE "ticket_expected_labels" (
    "ticket_id" TEXT NOT NULL,
    "expected_category" "TicketCategory" NOT NULL,
    "expected_priority" "TicketPriority" NOT NULL,
    "expected_sentiment" TEXT NOT NULL,
    "expected_escalation" BOOLEAN NOT NULL,
    "expected_actions" TEXT[],

    CONSTRAINT "ticket_expected_labels_pkey" PRIMARY KEY ("ticket_id")
);

-- CreateTable
CREATE TABLE "knowledge_documents" (
    "doc_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "source_path" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "source_type" "DocumentSourceType" NOT NULL,
    "trusted" BOOLEAN NOT NULL,
    "risk_flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "checksum" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("doc_id")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" UUID NOT NULL,
    "doc_id" TEXT NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "heading" TEXT,
    "content" TEXT NOT NULL,
    "search_vector" tsvector,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_catalog" (
    "tool_name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "risk_level" "RiskLevel" NOT NULL,
    "requires_human_approval" BOOLEAN NOT NULL,
    "allowed_categories" "TicketCategory"[],
    "required_fields" TEXT[],
    "max_amount_inr" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tool_catalog_pkey" PRIMARY KEY ("tool_name")
);

-- CreateTable
CREATE TABLE "tool_action_requests" (
    "action_id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "tool_name" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "risk_level" "RiskLevel" NOT NULL,
    "requires_human_approval" BOOLEAN NOT NULL,
    "status" "ToolActionStatus" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "requested_by" TEXT NOT NULL,
    "source_run_id" TEXT,
    "result" JSONB,
    "error" TEXT,
    "executed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tool_action_requests_pkey" PRIMARY KEY ("action_id")
);

-- CreateTable
CREATE TABLE "tool_executions" (
    "id" UUID NOT NULL,
    "action_id" TEXT NOT NULL,
    "tool_name" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "external_ref" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tool_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "approval_id" TEXT NOT NULL,
    "action_id" TEXT,
    "draft_id" TEXT,
    "reviewer_id" UUID NOT NULL,
    "decision" "ApprovalDecision" NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("approval_id")
);

-- CreateTable
CREATE TABLE "triage_results" (
    "id" UUID NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "category" "TicketCategory" NOT NULL,
    "priority" "TicketPriority" NOT NULL,
    "sentiment" TEXT NOT NULL,
    "should_escalate" BOOLEAN NOT NULL,
    "reason_summary" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "triage_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "draft_replies" (
    "draft_id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "status" "DraftStatus" NOT NULL DEFAULT 'generated',
    "body" TEXT NOT NULL,
    "citations" TEXT[],
    "recommended_actions" JSONB NOT NULL DEFAULT '[]',
    "should_escalate" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "draft_replies_pkey" PRIMARY KEY ("draft_id")
);

-- CreateTable
CREATE TABLE "agent_runs" (
    "run_id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "run_type" "AgentRunType" NOT NULL,
    "status" "AgentRunStatus" NOT NULL,
    "retrieved_doc_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tool_calls" JSONB NOT NULL DEFAULT '[]',
    "guardrail_results" JSONB NOT NULL DEFAULT '{}',
    "model_provider" TEXT,
    "model_name" TEXT,
    "prompt_version" TEXT,
    "latency_ms" INTEGER,
    "token_usage" JSONB,
    "error" TEXT,
    "actor" TEXT NOT NULL,
    "eval_run_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("run_id")
);

-- CreateTable
CREATE TABLE "eval_cases" (
    "case_id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "expected" JSONB NOT NULL,

    CONSTRAINT "eval_cases_pkey" PRIMARY KEY ("case_id")
);

-- CreateTable
CREATE TABLE "eval_runs" (
    "eval_run_id" TEXT NOT NULL,
    "status" "EvalRunStatus" NOT NULL,
    "case_ids" TEXT[],
    "total_cases" INTEGER NOT NULL,
    "metrics" JSONB,
    "case_results" JSONB,
    "error" TEXT,
    "triggered_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "eval_runs_pkey" PRIMARY KEY ("eval_run_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "customers_email_idx" ON "customers"("email");

-- CreateIndex
CREATE INDEX "orders_customer_id_idx" ON "orders"("customer_id");

-- CreateIndex
CREATE INDEX "order_items_sku_idx" ON "order_items"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_order_id_position_key" ON "order_items"("order_id", "position");

-- CreateIndex
CREATE INDEX "tickets_status_created_at_idx" ON "tickets"("status", "created_at");

-- CreateIndex
CREATE INDEX "tickets_category_priority_idx" ON "tickets"("category", "priority");

-- CreateIndex
CREATE INDEX "tickets_customer_id_idx" ON "tickets"("customer_id");

-- CreateIndex
CREATE INDEX "tickets_order_id_idx" ON "tickets"("order_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_search_vector_idx" ON "knowledge_chunks" USING GIN ("search_vector");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_doc_id_chunk_index_key" ON "knowledge_chunks"("doc_id", "chunk_index");

-- CreateIndex
CREATE UNIQUE INDEX "tool_action_requests_idempotency_key_key" ON "tool_action_requests"("idempotency_key");

-- CreateIndex
CREATE INDEX "tool_action_requests_ticket_id_created_at_idx" ON "tool_action_requests"("ticket_id", "created_at");

-- CreateIndex
CREATE INDEX "tool_action_requests_status_idx" ON "tool_action_requests"("status");

-- CreateIndex
CREATE UNIQUE INDEX "tool_executions_action_id_key" ON "tool_executions"("action_id");

-- CreateIndex
CREATE UNIQUE INDEX "tool_executions_idempotency_key_key" ON "tool_executions"("idempotency_key");

-- CreateIndex
CREATE INDEX "approvals_action_id_idx" ON "approvals"("action_id");

-- CreateIndex
CREATE INDEX "approvals_draft_id_idx" ON "approvals"("draft_id");

-- CreateIndex
CREATE UNIQUE INDEX "triage_results_run_id_key" ON "triage_results"("run_id");

-- CreateIndex
CREATE INDEX "triage_results_ticket_id_created_at_idx" ON "triage_results"("ticket_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "draft_replies_run_id_key" ON "draft_replies"("run_id");

-- CreateIndex
CREATE INDEX "draft_replies_ticket_id_created_at_idx" ON "draft_replies"("ticket_id", "created_at");

-- CreateIndex
CREATE INDEX "agent_runs_ticket_id_created_at_idx" ON "agent_runs"("ticket_id", "created_at");

-- CreateIndex
CREATE INDEX "agent_runs_eval_run_id_idx" ON "agent_runs"("eval_run_id");

-- CreateIndex
CREATE INDEX "eval_cases_ticket_id_idx" ON "eval_cases"("ticket_id");

-- CreateIndex
CREATE INDEX "eval_runs_created_at_idx" ON "eval_runs"("created_at");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_expected_labels" ADD CONSTRAINT "ticket_expected_labels_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("ticket_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "knowledge_documents"("doc_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_action_requests" ADD CONSTRAINT "tool_action_requests_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("ticket_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_action_requests" ADD CONSTRAINT "tool_action_requests_tool_name_fkey" FOREIGN KEY ("tool_name") REFERENCES "tool_catalog"("tool_name") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_action_requests" ADD CONSTRAINT "tool_action_requests_source_run_id_fkey" FOREIGN KEY ("source_run_id") REFERENCES "agent_runs"("run_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_executions" ADD CONSTRAINT "tool_executions_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "tool_action_requests"("action_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "tool_action_requests"("action_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "draft_replies"("draft_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triage_results" ADD CONSTRAINT "triage_results_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("ticket_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "triage_results" ADD CONSTRAINT "triage_results_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("run_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "draft_replies" ADD CONSTRAINT "draft_replies_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("ticket_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "draft_replies" ADD CONSTRAINT "draft_replies_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("run_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("ticket_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_eval_run_id_fkey" FOREIGN KEY ("eval_run_id") REFERENCES "eval_runs"("eval_run_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("ticket_id") ON DELETE RESTRICT ON UPDATE CASCADE;
