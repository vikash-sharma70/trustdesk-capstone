import { useQuery } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api/endpoints';
import { Alert, Badge, ErrorBanner, KeyValue, Modal, Spinner } from './ui';

/** Opens any knowledge document (citation chips, search results) in a modal. */
const DocumentContext = createContext<((docId: string) => void) | null>(null);

export function DocumentViewerProvider({ children }: { children: ReactNode }) {
  const [docId, setDocId] = useState<string | null>(null);
  const open = useCallback((id: string) => setDocId(id), []);
  const value = useMemo(() => open, [open]);
  return (
    <DocumentContext.Provider value={value}>
      {children}
      {docId && <DocumentModal docId={docId} onClose={() => setDocId(null)} />}
    </DocumentContext.Provider>
  );
}

export function useOpenDocument() {
  const open = useContext(DocumentContext);
  if (!open) throw new Error('useOpenDocument must be used inside DocumentViewerProvider');
  return open;
}

/** Clickable citation chip. */
export function CitationChip({ docId }: { docId: string }) {
  const open = useOpenDocument();
  return (
    <button className="chip" onClick={() => open(docId)} title={`Open ${docId}`}>
      {docId}
    </button>
  );
}

function DocumentModal({ docId, onClose }: { docId: string; onClose: () => void }) {
  const query = useQuery({ queryKey: ['document', docId], queryFn: () => api.document(docId) });
  const doc = query.data;
  return (
    <Modal title={doc ? `${doc.doc_id} — ${doc.title}` : docId} onClose={onClose} wide>
      {query.isPending && <Spinner />}
      <ErrorBanner error={query.error} />
      {doc && (
        <>
          {!doc.trusted && (
            <Alert tone="danger">
              Untrusted document ({doc.source_type}): it is never shown to the model or accepted as
              a citation. Risk flags: {doc.risk_flags.join(', ')}
            </Alert>
          )}
          <KeyValue
            items={[
              [
                'Trust',
                <Badge tone={doc.trusted ? 'success' : 'danger'}>
                  {doc.trusted ? 'trusted' : 'untrusted'}
                </Badge>,
              ],
              ['Audience', doc.audience],
              ['Version', doc.version],
              ['Source', <code>{doc.source_path}</code>],
            ]}
          />
          <pre className="document-content">{doc.content}</pre>
        </>
      )}
    </Modal>
  );
}
