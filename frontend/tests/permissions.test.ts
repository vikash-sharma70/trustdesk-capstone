import { describe, expect, it } from 'vitest';
import type { Draft, ToolAction } from '../src/api/types';
import {
  canApproveDraft,
  canCancelAction,
  canExecuteAction,
  canReviewAction,
  canSendDraft,
  reviewBlockReason,
} from '../src/lib/permissions';
import { USERS } from './helpers';

const action = (overrides: Partial<ToolAction> = {}) =>
  ({ status: 'approval_required', requested_by: 'user:u-agent', ...overrides }) as ToolAction;
const draft = (overrides: Partial<Draft> = {}) =>
  ({ status: 'generated', should_escalate: false, ...overrides }) as Draft;

describe('UI permission mirrors', () => {
  it('applies the four-eyes rule and the approver roles', () => {
    expect(canReviewAction(USERS.manager, action())).toBe(true);
    expect(canReviewAction(USERS.agent, action())).toBe(false);
    expect(reviewBlockReason(USERS.agent, action())).toMatch(/manager or admin/);
    const own = action({ requested_by: 'user:u-manager' });
    expect(canReviewAction(USERS.manager, own)).toBe(false);
    expect(reviewBlockReason(USERS.manager, own)).toMatch(/Four-eyes/);
    expect(canReviewAction(USERS.admin, own)).toBe(true);
  });

  it('allows execution only after approval (or to retry a failure)', () => {
    expect(canExecuteAction(action())).toBe(false);
    expect(canExecuteAction(action({ status: 'approved' }))).toBe(true);
    expect(canExecuteAction(action({ status: 'failed' }))).toBe(true);
    expect(canExecuteAction(action({ status: 'executed' }))).toBe(false);
  });

  it('lets the requester or a manager cancel open actions', () => {
    expect(canCancelAction(USERS.agent, action())).toBe(true);
    expect(canCancelAction(USERS.agent, action({ requested_by: 'user:someone' }))).toBe(false);
    expect(canCancelAction(USERS.manager, action({ requested_by: 'user:someone' }))).toBe(true);
    expect(canCancelAction(USERS.manager, action({ status: 'executed' }))).toBe(false);
  });

  it('reserves escalated drafts for managers and only sends approved drafts', () => {
    expect(canApproveDraft(USERS.agent, draft())).toBe(true);
    expect(canApproveDraft(USERS.agent, draft({ should_escalate: true }))).toBe(false);
    expect(canApproveDraft(USERS.manager, draft({ should_escalate: true }))).toBe(true);
    expect(canSendDraft(draft())).toBe(false);
    expect(canSendDraft(draft({ status: 'approved' }))).toBe(true);
  });
});
