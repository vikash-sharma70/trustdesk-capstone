import type { Draft, ToolAction, User } from '../api/types';

/**
 * UI mirrors of the server's authorisation rules, used only to hide or disable controls.
 * The API enforces every rule itself; these keep the UI from offering doomed actions.
 */

export const isApprover = (user: User) => user.role === 'support_manager' || user.role === 'admin';
export const isAdmin = (user: User) => user.role === 'admin';

/** Actor string the API stores in `requested_by` / `edited_by`. */
export const actorOf = (user: User) => `user:${user.id}`;

export function canReviewAction(user: User, action: ToolAction): boolean {
  // Four-eyes rule: never your own request.
  return (
    isApprover(user) &&
    action.status === 'approval_required' &&
    action.requested_by !== actorOf(user)
  );
}

export function reviewBlockReason(user: User, action: ToolAction): string | null {
  if (action.status !== 'approval_required') return null;
  if (!isApprover(user)) return 'Needs approval by a support manager or admin.';
  if (action.requested_by === actorOf(user)) return 'Four-eyes rule: you requested this action.';
  return null;
}

export function canExecuteAction(action: ToolAction): boolean {
  return action.status === 'approved' || action.status === 'failed';
}

export function canCancelAction(user: User, action: ToolAction): boolean {
  const open = ['approval_required', 'approved', 'failed'].includes(action.status);
  return open && (isApprover(user) || action.requested_by === actorOf(user));
}

export function canEditDraft(draft: Draft): boolean {
  return ['generated', 'edited', 'approved'].includes(draft.status);
}

export function canApproveDraft(user: User, draft: Draft): boolean {
  if (!['generated', 'edited'].includes(draft.status)) return false;
  return !draft.should_escalate || isApprover(user);
}

export function canRejectDraft(draft: Draft): boolean {
  return ['generated', 'edited', 'approved'].includes(draft.status);
}

export function canSendDraft(draft: Draft): boolean {
  return draft.status === 'approved';
}
