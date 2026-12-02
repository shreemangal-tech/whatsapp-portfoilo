'use client';

import { useEffect, useRef, useState } from 'react';
import { MaterialSelect } from '../ui/material-controls';
import { MaterialButton } from '../ui/material-controls';
import { formatClinicDateTime } from '../../lib/clinic-format';
import {
  responseObligationSchema,
  resolvedResponseObligationSchema,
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
  canResolve = false,
  clinicId,
  clinicTimezone,
  messages,
  conversationId,
  token,
  revision,
  onUnauthorized,
}: {
  canResolve?: boolean;
  clinicId: string;
  clinicTimezone: string;
  messages: ConversationMessage[];
  conversationId: string;
  token: string;
  revision: number;
  onUnauthorized: () => void;
}) {
  const panelRef = useRef<HTMLDetailsElement>(null);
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
  const openCount = rows.filter(
    (row) => !['RESOLVED', 'SUPERSEDED'].includes(row.state),
  ).length;
  // Expand when unresolved requests arrive, but never collapse automatically
  // after the owner resolves the last request or refreshes an empty list.
  useEffect(() => {
    if (openCount > 0 && panelRef.current) panelRef.current.open = true;
  }, [openCount]);
  return (
    <details
      ref={panelRef}
      className="inbox-request-tracking"
      aria-label="Customer request tracking"
    >
      <summary className="inbox-obligations-summary">
        <span>Request tracking</span>
        {!loading && !error && openCount > 0 && (
          <span className="inbox-obligations-badge">
            {openCount} open on loaded pages
          </span>
        )}
      </summary>
      <div className="inbox-obligations-body">
        <p className="inbox-obligations-note">
          Delivery confirms that a reply arrived. Review the conversation before
          following up.
        </p>
        {loading && (
          <p className="inbox-obligations-state" role="status">
            Loading requests…
          </p>
        )}
        {error && (
          <p className="inbox-obligations-error" role="alert">
            {error}
          </p>
        )}
        {!loading && !error && rows.length === 0 && (
          <p className="inbox-obligations-state">
            No tracked requests in this conversation.
          </p>
        )}
        {rows.length > 0 && (
          <ul className="inbox-obligations-list">
            {rows.map((row) => {
              const source = messages.find(
                (message) => message.id === row.sourceMessageId,
              );
              const excerpt = source?.textBody?.slice(
                row.startUtf16,
                row.endUtf16,
              );
              return (
                <li className="inbox-obligation-card" key={row.id}>
                  <div className="inbox-obligation-head">
                    <strong>{labels[row.state]}</strong>
                    <span aria-hidden="true"> · </span>
                    <time dateTime={row.createdAt}>
                      {formatClinicDateTime(row.createdAt, clinicTimezone)}
                    </time>
                  </div>
                  <p className="inbox-obligation-excerpt">
                    {excerpt?.trim()
                      ? excerpt
                      : 'Load earlier messages to review the original request.'}
                  </p>
                  {canResolve &&
                    !['RESOLVED', 'SUPERSEDED'].includes(row.state) && (
                      <ResolveRequest
                        rowId={row.id}
                        replies={messages.filter(
                          (message) =>
                            message.direction === 'OUTBOUND' &&
                            message.senderType === 'USER' &&
                            ['DELIVERED', 'READ'].includes(message.status) &&
                            message.createdAt >=
                              (source?.createdAt ?? row.createdAt),
                        )}
                        clinicTimezone={clinicTimezone}
                        onResolve={async (messageId) => {
                          try {
                            await apiRequest(
                              `/conversations/${conversationId}/response-obligations/${row.id}/resolve`,
                              resolvedResponseObligationSchema,
                              {
                                clinicId,
                                token,
                                method: 'POST',
                                body: {
                                  messageId,
                                  confirmsRequestAnswered: true,
                                },
                              },
                            );
                            setCursor('');
                            setReload((value) => value + 1);
                          } catch (failure) {
                            if (
                              failure instanceof ApiRequestError &&
                              failure.status === 401
                            )
                              onUnauthorized();
                            throw failure;
                          }
                        }}
                      />
                    )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="inbox-obligations-actions">
          <MaterialButton
            type="button"
            variant="outlined"
            size="small"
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
              variant="outlined"
              size="small"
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
        </div>
      </div>
    </details>
  );
}

function ResolveRequest({
  rowId,
  replies,
  clinicTimezone,
  onResolve,
}: {
  rowId: string;
  replies: ConversationMessage[];
  clinicTimezone: string;
  onResolve: (messageId: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  if (!replies.length)
    return (
      <p>
        Send a manual reply and wait for delivery before confirming this request
        is answered.
      </p>
    );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (
          pending ||
          !confirmed ||
          !replies.some((reply) => reply.id === selected)
        )
          return;
        setPending(true);
        setError('');
        void onResolve(selected)
          .catch((failure: unknown) => {
            setError(errorMessage(failure));
          })
          .finally(() => {
            setPending(false);
          });
      }}
    >
      <label htmlFor={`request-reply-${rowId}`}>Delivered reply</label>
      <MaterialSelect
        id={`request-reply-${rowId}`}
        value={selected}
        disabled={pending}
        onChange={(event) => {
          setSelected(event.target.value);
          setConfirmed(false);
        }}
      >
        <option value="">Choose a reply</option>
        {replies.map((reply) => (
          <option key={reply.id} value={reply.id}>
            {formatClinicDateTime(reply.createdAt, clinicTimezone)} ·{' '}
            {reply.textBody?.slice(0, 100) ?? 'WhatsApp reply'}
          </option>
        ))}
      </MaterialSelect>
      {selected && (
        <p className="inbox-resolution-reply">
          {replies.find((reply) => reply.id === selected)?.textBody ??
            'Review the delivered message in the conversation.'}
        </p>
      )}
      <label>
        <input
          type="checkbox"
          checked={confirmed}
          disabled={pending}
          onChange={(event) => {
            setConfirmed(event.target.checked);
          }}
        />
        This reply fully answers the request
      </label>
      {error && (
        <p className="inbox-obligations-error" role="alert">
          {error}
        </p>
      )}
      <MaterialButton
        type="submit"
        variant="contained"
        color="primary"
        size="small"
        style={{ transition: 'none' }}
        disabled={
          pending ||
          !confirmed ||
          !replies.some((reply) => reply.id === selected)
        }
      >
        {pending ? 'Confirming…' : 'Confirm answered'}
      </MaterialButton>
    </form>
  );
}
