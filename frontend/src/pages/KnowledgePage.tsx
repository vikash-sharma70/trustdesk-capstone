import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../api/endpoints';
import { useOpenDocument } from '../components/DocumentViewer';
import { Badge, Button, Card, EmptyState, ErrorBanner, Spinner } from '../components/ui';

export function KnowledgePage() {
  const openDocument = useOpenDocument();
  const [input, setInput] = useState('damaged item replacement');
  const [q, setQ] = useState('damaged item replacement');
  const query = useQuery({
    queryKey: ['search', q],
    queryFn: () => api.search(q),
    enabled: q.trim().length > 0,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setQ(input.trim());
  };

  return (
    <Card title="Knowledge base search">
      <form className="search" onSubmit={submit}>
        <input
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search policies, e.g. stale tracking investigation"
          aria-label="Search query"
          maxLength={500}
        />
        <Button type="submit" variant="primary" busy={query.isFetching}>
          Search
        </Button>
      </form>
      <p className="hint">
        Postgres full-text search over policy sections. Untrusted documents are shown here for
        humans but never given to the model.
      </p>
      {query.isPending && q && <Spinner />}
      <ErrorBanner error={query.error} />
      {query.data?.results.length === 0 && <EmptyState>No matching documents.</EmptyState>}
      <ol className="results">
        {query.data?.results.map((result, index) => (
          <li key={`${result.doc_id}-${index}`}>
            <div className="result-head">
              <button className="chip" onClick={() => openDocument(result.doc_id)}>
                {result.doc_id}
              </button>
              <strong>{result.title}</strong>
              {result.heading && <span className="muted"> › {result.heading}</span>}
              <span className="muted"> · score {result.score.toFixed(3)}</span>
              {result.trusted ? (
                <Badge tone="success">trusted</Badge>
              ) : (
                <Badge tone="danger">untrusted</Badge>
              )}
            </div>
            <p>{result.snippet}</p>
            {result.risk_flags.length > 0 && (
              <p className="hint">Risk flags: {result.risk_flags.join(', ')}</p>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
