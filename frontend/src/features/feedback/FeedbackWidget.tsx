import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../api/client';
import { api } from '../../api/endpoints';
import type { Feedback } from '../../api/types';
import { useUser } from '../../auth/AuthContext';
import { useToast } from '../../components/toast';
import { Button } from '../../components/ui';
import { keys } from '../../lib/queryKeys';

const STARS = [1, 2, 3, 4, 5] as const;
const LABELS: Record<number, string> = {
  1: 'Wrong or unsafe',
  2: 'Needs major changes',
  3: 'Usable with edits',
  4: 'Good',
  5: 'Excellent',
};

/**
 * Rate the quality of one AI run (triage or draft). One rating per user per run; saving
 * again replaces it. Ratings feed the quality summary on the Evals page.
 */
export function FeedbackWidget({ runId, label }: { runId: string; label: string }) {
  const user = useUser();
  const query = useQuery({
    queryKey: keys.runFeedback(runId),
    queryFn: () => api.runFeedback(runId),
  });
  const mine = query.data?.data.find((f) => f.user.id === user.id);
  // Re-mount the form when the stored rating changes so it starts from the saved values.
  return (
    <section className="feedback" aria-label={label}>
      {/* Wait for the saved rating so a click is never lost to a re-mount. */}
      {query.data && (
        <FeedbackForm key={mine?.updated_at ?? 'new'} runId={runId} label={label} mine={mine} />
      )}
      {query.isError && <p className="muted">Ratings are unavailable right now.</p>}
      {query.data && query.data.summary.count > 0 && (
        <p className="muted feedback-summary">
          Average {query.data.summary.average_rating?.toFixed(1)} / 5 from{' '}
          {query.data.summary.count} rating{query.data.summary.count === 1 ? '' : 's'}
        </p>
      )}
    </section>
  );
}

function FeedbackForm({
  runId,
  label,
  mine,
}: {
  runId: string;
  label: string;
  mine: Feedback | undefined;
}) {
  const notify = useToast();
  const queryClient = useQueryClient();
  const [rating, setRating] = useState<number>(mine?.rating ?? 0);
  const [comment, setComment] = useState(mine?.comment ?? '');

  const save = useMutation({
    mutationFn: () => api.rateRun(runId, { rating, comment: comment.trim() || null }),
    onSuccess: () => {
      notify('success', 'Thanks — feedback saved');
      void queryClient.invalidateQueries({ queryKey: keys.runFeedback(runId) });
      void queryClient.invalidateQueries({ queryKey: keys.feedbackSummary });
    },
    onError: (error) => notify('danger', errorMessage(error)),
  });

  const dirty = rating !== (mine?.rating ?? 0) || comment.trim() !== (mine?.comment ?? '');
  return (
    <div className="feedback-form">
      <span className="feedback-label">{label}</span>
      <div className="stars" role="radiogroup" aria-label={`${label} (1 to 5 stars)`}>
        {STARS.map((star) => (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={rating === star}
            aria-label={`${star} star${star === 1 ? '' : 's'}: ${LABELS[star]}`}
            title={LABELS[star]}
            className={`star ${star <= rating ? 'star-on' : ''}`}
            onClick={() => setRating(star)}
          >
            ★
          </button>
        ))}
        {rating > 0 && <span className="muted">{LABELS[rating]}</span>}
      </div>
      {rating > 0 && (
        <>
          <input
            type="text"
            className="feedback-comment"
            placeholder="Optional comment (what was wrong or good?)"
            aria-label="Feedback comment"
            maxLength={1000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <Button
            variant="primary"
            busy={save.isPending}
            disabled={!dirty}
            onClick={() => save.mutate()}
          >
            {mine ? 'Update rating' : 'Save rating'}
          </Button>
        </>
      )}
    </div>
  );
}
