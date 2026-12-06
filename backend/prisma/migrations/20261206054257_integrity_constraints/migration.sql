-- Integrity rules Prisma cannot express declaratively.

-- An approval targets exactly one subject: a tool action OR a draft reply.
ALTER TABLE "approvals"
  ADD CONSTRAINT "approvals_single_target_chk"
  CHECK (num_nonnulls("action_id", "draft_id") = 1);

-- Order line quantities must be positive.
ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_quantity_positive_chk" CHECK ("quantity" > 0);

-- Money and limits can never be negative.
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_total_non_negative_chk" CHECK ("total" >= 0);
ALTER TABLE "tool_catalog"
  ADD CONSTRAINT "tool_catalog_max_amount_non_negative_chk"
  CHECK ("max_amount_inr" IS NULL OR "max_amount_inr" >= 0);
