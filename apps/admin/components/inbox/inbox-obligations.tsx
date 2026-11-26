'use client';

import { useEffect, useState } from 'react';
import { MaterialButton } from '../ui/material-controls';
import { formatClinicDateTime } from '../../lib/clinic-format';
import {
  responseObligationSchema,
  type ResponseObligation,
  type ConversationMessage,
} from '@clinic/contracts';
import {
  apiRequest,
  ApiRequestError,
  errorMessage,
} from '../../lib/api-client';

const labels: Record<ResponseObligation['state'], string> = {
  OPEN: 'Needs an answer',
  PLANNED: 'Reply prepared',
  DISPATCHED: 'Sent; awaiting delivery',
  RESOLVED: 'Delivered',
  CAPTURED_FOR_OWNER: 'Captured for owner',
  DELIVERY_FAILED_NEEDS_RECOVERY: 'Reply failed; needs attention',
  SUPERSEDED: 'Replaced',
};

export function InboxObligations({
  clinicId,
  clinicTimezone,
  messages,
  conversationId,
  token,
  revision,
  onUnauthorized,
}: {
  clinicId: string;
  clinicTimezone: string;
  messages: ConversationMessage[];
  conversationId: string;
  token: string;
  revision: number;
  onUnauthorized: () => void;
}) {
  const [rows, setRows] = useState<ResponseObligation[]>([]);
  const [cursor, setCursor] = useState('');
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hasMore, setHasMore] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void apiRequest(
      `/conversations/${conversationId}/response-obligations?limit=25${cursor}`,
      responseObligationSchema.array(),
      { clinicId, token, signal: controller.signal },
    )
      .then((page) => {
        if (controller.signal.aborted) return;
        setRows((current) =>
          cursor
            ? [
                ...current.filter(
                  (row) => !page.some((item) => item.id === row.id),
                ),
                ...page,
              ]
            : page,
        );
        setHasMore(page.length === 25);
        setLoading(false);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiRequestError && failure.status === 401)
          onUnauthorized();
        setError(
          errorMessage(failure) || 'Request tracking could not be loaded.',
        );
        setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [
    clinicId,
    conversationId,
    token,
    revision,
    cursor,
    reload,
    onUnauthorized,
  ]);
  useEffect(() => {
    setCursor('');
  }, [revision]);
  const last = rows.at(-1);
  return (
    <details
      className="inbox-request-tracking"
      aria-label="Customer request tracking"
    >
      <summary>Request tracking</summary>
      <p>
        Delivery confirms that a reply arrived. Review the conversation before
        following up.
      </p>
      {loading && <p role="status">Loading requests…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && rows.length === 0 && (
        <p>No tracked requests in this conversation.</p>
      )}
      <ul>
        {rows.map((row) => {
          const source = messages.find(
            (message) => message.id === row.sourceMessageId,
          );
          const excerpt = source?.textBody?.slice(row.startUtf16, row.endUtf16);
          return (
            <li key={row.id}>
              <strong>{labels[row.state]}</strong>
              {' · '}
              <time dateTime={row.createdAt}>
                {formatClinicDateTime(row.createdAt, clinicTimezone)}
              </time>
              <p>
                {excerpt?.trim()
                  ? excerpt
                  : 'Load earlier messages to review the original request.'}
              </p>
            </li>
          );
        })}
      </ul>
      <MaterialButton
        type="button"
        disabled={loading}
        onClick={() => {
          setCursor('');
          setReload((value) => value + 1);
        }}
      >
        Refresh requests
      </MaterialButton>
      {hasMore && last && (
        <MaterialButton
          type="button"
          disabled={loading}
          onClick={() => {
            setCursor(
              `&before=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}`,
            );
          }}
        >
          Load earlier requests
        </MaterialButton>
      )}
    </details>
  );
}
