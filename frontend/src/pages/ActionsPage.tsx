import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { api } from '../api/endpoints';
import { ACTION_STATUSES } from '../api/types';
import { useUser } from '../auth/AuthContext';
import { Card, EmptyState, ErrorBanner, Spinner } from '../components/ui';
import { ActionCard } from '../features/actions/ActionCard';
import { humanize } from '../lib/format';
import { isApprover } from '../lib/permissions';
import { keys } from '../lib/queryKeys';

/** All tool actions; managers land on the approval queue. */
export function ActionsPage() {
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? (isApprover(user) ? 'approval_required' : '');
  const filter = { status: status || undefined };
  const query = useQuery({
    queryKey: keys.actions(filter),
    queryFn: () => api.actions({ ...filter, limit: 50 }),
  });

  return (
    <Card
      title={status === 'approval_required' ? 'Approval queue' : 'Tool actions'}
      actions={
        <label className="filter">
          <span>Status</span>
          <select
            value={status}
            onChange={(e) =>
              setParams(e.target.value ? { status: e.target.value } : { status: '' })
            }
          >
            <option value="">All</option>
            {ACTION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        </label>
      }
    >
      {query.isPending && <Spinner />}
      <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      {query.data?.data.length === 0 && <EmptyState>No actions with this status.</EmptyState>}
      <div className="stack">
        {query.data?.data.map((action) => (
          <ActionCard key={action.action_id} action={action} showTicket />
        ))}
      </div>
    </Card>
  );
}
