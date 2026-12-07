import { useState } from 'react';
import { Button, Modal } from './ui';

/** Small dialog asking for a review reason (required for rejections). */
export function ReasonModal({
  title,
  confirmLabel,
  required,
  danger = false,
  busy = false,
  onSubmit,
  onClose,
}: {
  title: string;
  confirmLabel: string;
  required: boolean;
  danger?: boolean;
  busy?: boolean;
  onSubmit: (reason: string | undefined) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  const invalid = required ? trimmed.length < 3 : trimmed.length > 0 && trimmed.length < 3;
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            busy={busy}
            disabled={invalid}
            onClick={() => onSubmit(trimmed || undefined)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <label>
        Reason {required ? '(required, at least 3 characters)' : '(optional)'}
        <textarea
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          autoFocus
          maxLength={1000}
        />
      </label>
    </Modal>
  );
}
