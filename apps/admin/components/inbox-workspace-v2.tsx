'use client';

import { MaterialButton, MaterialInput } from './ui/material-controls';
import type { SyntheticEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, RefreshCw, Search, Wifi, WifiOff } from 'lucide-react';

import {
  conversationActionResultSchema,
  conversationAssigneeSchema,
  conversationDetailSchema,
  conversationLiveEventSchema,
  conversationMessageSchema,
  conversationSummarySchema,
  conversationTemplateOptionSchema,
  whatsappConnectionSchema,
  queuedManualMessageSchema,
  type ConversationLiveEvent,
} from '@clinic/contracts';

import {
  apiFetch,
  ApiRequestError,
  apiRequest,
  errorMessage,
} from '../lib/api-client';
import { InboxConversationList } from './inbox/inbox-list';
import { whatsappReady } from '../lib/portfolio-readiness';
import {
  buildInboxQuery,
  earlierMessagesQuery,
  mergeEarlierMessages,
  nextInboxSelection,
  nextLiveRetryDelay,
  type InboxFilter,
} from './inbox/inbox-runtime';
import { InboxObligations } from './inbox/inbox-obligations';
import { InboxConversationThread } from './inbox/inbox-thread';
import type {
  AssigneeState,
  ConversationCollection,
  LiveState,
  PendingInboxAction,
  ThreadState,
} from './inbox/inbox-types';

const MESSAGE_PAGE_SIZE = 200;
const CONVERSATION_PAGE_SIZE = 100;

export function InboxWorkspace({
  canWrite = true,
  clinicId,
  clinicTimezone,
  initialConversationId = '',
  initialNeedsReply = false,
  portfolio = false,
  onOpenSettings,
  onUnauthorized,
  token,
}: {
  canWrite?: boolean;
  clinicId: string;
  clinicTimezone: string;
  initialConversationId?: string;
  initialNeedsReply?: boolean;
  portfolio?: boolean;
  onOpenSettings?: () => void;
  onUnauthorized: () => void;
  token: string;
}) {
  const [collection, setCollection] = useState<ConversationCollection>({
    status: 'loading',
  });
  const [thread, setThread] = useState<ThreadState>({ status: 'idle' });
  const [assignees, setAssignees] = useState<AssigneeState>({
    assignees: [],
    status: 'loading',
  });
  const [selectedId, setSelectedId] = useState(initialConversationId);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(
    initialConversationId !== '',
  );
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InboxFilter>(
    initialNeedsReply ? 'needs_staff' : 'all',
  );
  const [listReload, setListReload] = useState(0);
  const [threadReload, setThreadReload] = useState(0);
  const [assigneeReload, setAssigneeReload] = useState(0);
  const [liveState, setLiveState] = useState<LiveState>('connecting');
  const [reply, setReply] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingInboxAction>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [loadingMoreConversations, setLoadingMoreConversations] =
    useState(false);
  const [actionError, setActionError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [connectionReady, setConnectionReady] = useState<boolean | null>(null);
  const selectedIdRef = useRef(selectedId);
  const selectedClinicIdRef = useRef(clinicId);
  const loadMoreRequestRef = useRef(0);

  useEffect(() => {
    if (!portfolio || clinicId === '') {
      setConnectionReady(null);
      return;
    }
    const controller = new AbortController();
    void apiRequest(
      '/whatsapp/connection',
      whatsappConnectionSchema.nullable(),
      {
        clinicId,
        signal: controller.signal,
        token,
      },
    )
      .then((connection) => {
        if (!controller.signal.aborted)
          setConnectionReady(whatsappReady(connection));
      })
      .catch(() => {
        if (!controller.signal.aborted) setConnectionReady(null);
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, portfolio, token, listReload]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    setReply('');
    setActionError('');
    setLoadingEarlier(false);
  }, [selectedId]);

  useEffect(() => {
    if (selectedClinicIdRef.current === clinicId) return;
    selectedClinicIdRef.current = clinicId;
    setSelectedId('');
    setMobileThreadOpen(false);
  }, [clinicId]);

  useEffect(() => {
    if (initialConversationId !== '') {
      setSelectedId(initialConversationId);
      setMobileThreadOpen(true);
    }
  }, [initialConversationId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [searchInput]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  const query = useMemo(
    () => buildInboxQuery(search, filter),
    [filter, search],
  );
  const queryRef = useRef(query);

  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    if (clinicId === '') return;
    const controller = new AbortController();
    loadMoreRequestRef.current += 1;
    setLoadingMoreConversations(false);
    setCollection((current) =>
      current.status === 'ready' ? current : { status: 'loading' },
    );
    const listQuery = new URLSearchParams(query);
    listQuery.set('limit', String(CONVERSATION_PAGE_SIZE));
    void apiRequest(
      `/conversations?${listQuery.toString()}`,
      conversationSummarySchema.array(),
      { clinicId, signal: controller.signal, token },
    )
      .then((conversations) => {
        setCollection({
          conversations,
          hasMore: conversations.length === CONVERSATION_PAGE_SIZE,
          status: 'ready',
        });
        setSelectedId((current) => nextInboxSelection(current, conversations));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setCollection({ message: errorMessage(error), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, listReload, onUnauthorized, query, token]);

  useEffect(() => {
    if (portfolio || clinicId === '') return;
    const controller = new AbortController();
    setAssignees((current) => ({
      assignees: current.assignees,
      status: 'loading',
    }));
    void apiRequest(
      '/conversations/assignees',
      conversationAssigneeSchema.array(),
      { clinicId, signal: controller.signal, token },
    )
      .then((items) => {
        setAssignees({ assignees: items, status: 'ready' });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setAssignees({
          assignees: [],
          message: errorMessage(error),
          status: 'error',
        });
      });
    return () => {
      controller.abort();
    };
  }, [assigneeReload, clinicId, onUnauthorized, portfolio, token]);

  useEffect(() => {
    if (selectedId === '') {
      setThread({ status: 'idle' });
      return;
    }
    const controller = new AbortController();
    setThread((current) =>
      current.status === 'ready' && current.detail.id === selectedId
        ? current
        : { status: 'loading' },
    );
    const access = { clinicId, signal: controller.signal, token };
    void Promise.all([
      apiRequest(
        `/conversations/${selectedId}`,
        conversationDetailSchema,
        access,
      ),
      apiRequest(
        `/conversations/${selectedId}/messages?limit=${String(MESSAGE_PAGE_SIZE)}`,
        conversationMessageSchema.array(),
        access,
      ),
    ])
      .then(([detail, messages]) => {
        setThread((current) => {
          const sameConversation =
            current.status === 'ready' && current.detail.id === detail.id;
          const freshIds = new Set(messages.map(({ id }) => id));
          const retainedEarlier = sameConversation
            ? current.messages.filter(({ id }) => !freshIds.has(id))
            : [];
          return {
            detail,
            hasEarlierMessages:
              sameConversation && retainedEarlier.length > 0
                ? current.hasEarlierMessages
                : messages.length === MESSAGE_PAGE_SIZE,
            messages: [...retainedEarlier, ...messages],
            status: 'ready',
            templates: sameConversation ? current.templates : [],
            templateStatus: 'loading',
          };
        });
        if (canWrite && detail.unreadCount > 0)
          void markConversationRead(detail.id);

        void apiRequest(
          `/conversations/${detail.id}/templates`,
          conversationTemplateOptionSchema.array(),
          access,
        )
          .then((templates) => {
            setThread((current) =>
              current.status === 'ready' && current.detail.id === detail.id
                ? { ...current, templates, templateStatus: 'ready' }
                : current,
            );
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) return;
            if (error instanceof ApiRequestError && error.status === 401) {
              onUnauthorized();
              return;
            }
            setThread((current) =>
              current.status === 'ready' && current.detail.id === detail.id
                ? { ...current, templateStatus: 'error' }
                : current,
            );
          });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setThread({ message: errorMessage(error), status: 'error' });
      });
    return () => {
      controller.abort();
    };
  }, [canWrite, clinicId, onUnauthorized, selectedId, threadReload, token]);

  useEffect(() => {
    if (clinicId === '') return;
    const lifecycle = { disposed: false };
    const isDisposed = (): boolean => lifecycle.disposed;
    let activeController: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshList = false;
    let refreshThread = false;
    let retryAttempt = 0;

    function scheduleRefresh(event: ConversationLiveEvent): void {
      refreshList = true;
      if (
        event.conversationId === undefined ||
        event.conversationId === selectedIdRef.current
      ) {
        refreshThread = true;
      }
      if (refreshTimer !== undefined) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        if (refreshList) setListReload((value) => value + 1);
        if (refreshThread) setThreadReload((value) => value + 1);
        refreshList = false;
        refreshThread = false;
      }, 200);
    }

    async function connect(): Promise<void> {
      if (isDisposed()) return;
      activeController = new AbortController();
      setLiveState(retryAttempt === 0 ? 'connecting' : 'retrying');
      try {
        const response = await apiFetch('/conversations/events', {
          accept: 'text/event-stream',
          clinicId,
          signal: activeController.signal,
          token,
        });
        if (response.status === 401) {
          onUnauthorized();
          return;
        }
        if (!response.ok || response.body === null) {
          throw new Error('LIVE_UNAVAILABLE');
        }
        if (isDisposed()) return;
        if (retryAttempt > 0) {
          setListReload((value) => value + 1);
          setThreadReload((value) => value + 1);
        }
        retryAttempt = 0;
        setLiveState('live');
        await consumeEventStream(response.body, scheduleRefresh);
      } catch (error: unknown) {
        if (
          isDisposed() ||
          (error instanceof DOMException && error.name === 'AbortError')
        ) {
          return;
        }
      }
      if (isDisposed()) return;
      setLiveState('retrying');
      const delay = nextLiveRetryDelay(retryAttempt);
      retryAttempt += 1;
      retryTimer = setTimeout(() => void connect(), delay);
    }

    void connect();
    return () => {
      lifecycle.disposed = true;
      activeController?.abort();
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      if (refreshTimer !== undefined) clearTimeout(refreshTimer);
    };
  }, [clinicId, onUnauthorized, token]);

  async function markConversationRead(conversationId: string): Promise<void> {
    try {
      await apiRequest(
        `/conversations/${conversationId}/read`,
        conversationActionResultSchema,
        { clinicId, method: 'POST', token },
      );
      setCollection((current) =>
        current.status !== 'ready'
          ? current
          : {
              ...current,
              conversations: current.conversations.map((conversation) =>
                conversation.id === conversationId
                  ? { ...conversation, unreadCount: 0 }
                  : conversation,
              ),
            },
      );
      setThread((current) =>
        current.status !== 'ready' || current.detail.id !== conversationId
          ? current
          : {
              ...current,
              detail: { ...current.detail, unreadCount: 0 },
            },
      );
    } catch (error: unknown) {
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setActionError(
        'This conversation opened, but its unread status could not be updated. Refresh and try again.',
      );
    }
  }

  async function loadEarlierMessages(): Promise<void> {
    if (
      thread.status !== 'ready' ||
      !thread.hasEarlierMessages ||
      thread.messages.length === 0 ||
      loadingEarlier
    ) {
      return;
    }
    const conversationId = thread.detail.id;
    const earlierQuery = earlierMessagesQuery(
      thread.messages,
      MESSAGE_PAGE_SIZE,
    );
    if (earlierQuery === null) return;
    setLoadingEarlier(true);
    setActionError('');
    try {
      const older = await apiRequest(
        `/conversations/${conversationId}/messages?${earlierQuery}`,
        conversationMessageSchema.array(),
        { clinicId, token },
      );
      setThread((current) => {
        if (
          current.status !== 'ready' ||
          current.detail.id !== conversationId
        ) {
          return current;
        }
        return {
          ...current,
          hasEarlierMessages: older.length === MESSAGE_PAGE_SIZE,
          messages: mergeEarlierMessages(current.messages, older),
        };
      });
    } catch (error: unknown) {
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setActionError('Earlier messages could not be loaded. Try again.');
    } finally {
      setLoadingEarlier(false);
    }
  }

  async function mutateConversation(
    path: string,
    action: Exclude<PendingInboxAction, 'reply' | 'template' | null>,
    body?: unknown,
  ): Promise<void> {
    if (!canWrite) return;
    setPendingAction(action);
    setActionError('');
    try {
      await apiRequest(path, conversationActionResultSchema, {
        ...(body === undefined ? {} : { body }),
        clinicId,
        method: 'POST',
        token,
      });
      setListReload((value) => value + 1);
      setThreadReload((value) => value + 1);
    } catch (error: unknown) {
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setActionError(friendlyActionError(error));
    } finally {
      setPendingAction(null);
    }
  }

  async function loadMoreConversations(): Promise<void> {
    if (
      collection.status !== 'ready' ||
      !collection.hasMore ||
      loadingMoreConversations
    ) {
      return;
    }
    const cursor = collection.conversations.at(-1)?.id;
    if (cursor === undefined) return;

    const requestId = loadMoreRequestRef.current + 1;
    loadMoreRequestRef.current = requestId;
    const requestQuery = query;
    const listQuery = new URLSearchParams(requestQuery);
    listQuery.set('cursor', cursor);
    listQuery.set('limit', String(CONVERSATION_PAGE_SIZE));
    setLoadingMoreConversations(true);
    try {
      const next = await apiRequest(
        `/conversations?${listQuery.toString()}`,
        conversationSummarySchema.array(),
        { clinicId, token },
      );
      if (
        requestId !== loadMoreRequestRef.current ||
        requestQuery !== queryRef.current
      ) {
        return;
      }
      setCollection((current) => {
        if (current.status !== 'ready') return current;
        const existingIds = new Set(current.conversations.map(({ id }) => id));
        return {
          conversations: [
            ...current.conversations,
            ...next.filter(({ id }) => !existingIds.has(id)),
          ],
          hasMore: next.length === CONVERSATION_PAGE_SIZE,
          status: 'ready',
        };
      });
    } catch (error: unknown) {
      if (requestId !== loadMoreRequestRef.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorized();
      } else {
        setActionError(
          `More conversations could not be loaded: ${errorMessage(error)}`,
        );
      }
    } finally {
      if (requestId === loadMoreRequestRef.current) {
        setLoadingMoreConversations(false);
      }
    }
  }

  async function sendReply(
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!canWrite || selectedId === '' || reply.trim() === '') return;
    setPendingAction('reply');
    setActionError('');
    try {
      await apiRequest(
        `/conversations/${selectedId}/messages`,
        queuedManualMessageSchema,
        {
          body: { text: reply.trim() },
          clinicId,
          method: 'POST',
          token,
        },
      );
      setReply('');
      setListReload((value) => value + 1);
      setThreadReload((value) => value + 1);
    } catch (error: unknown) {
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setActionError(friendlyActionError(error));
    } finally {
      setPendingAction(null);
    }
  }

  async function sendTemplate(
    templateId: string,
    customerConsentConfirmed?: boolean,
  ): Promise<boolean> {
    if (!canWrite || selectedId === '' || templateId === '') return false;
    setPendingAction('template');
    setActionError('');
    try {
      await apiRequest(
        `/conversations/${selectedId}/template-messages`,
        queuedManualMessageSchema,
        {
          body: {
            templateId,
            ...(portfolio ? { customerConsentConfirmed } : {}),
          },
          clinicId,
          method: 'POST',
          token,
        },
      );
      setListReload((value) => value + 1);
      setThreadReload((value) => value + 1);
      return true;
    } catch (error: unknown) {
      if (error instanceof ApiRequestError && error.status === 401) {
        onUnauthorized();
        return false;
      }
      setActionError(friendlyActionError(error));
      return false;
    } finally {
      setPendingAction(null);
    }
  }

  function showAllConversations(): void {
    setSearchInput('');
    setSearch('');
    setFilter('all');
  }

  const currentViewIsFiltered = filter !== 'all' || search !== '';
  const selectedOutsideCurrentView =
    selectedId !== '' &&
    currentViewIsFiltered &&
    collection.status === 'ready' &&
    !collection.conversations.some(({ id }) => id === selectedId);

  return (
    <div
      className={`workspace-content inbox-page inbox-v2-page inbox-v3-page${
        mobileThreadOpen ? ' mobile-thread-open' : ''
      }`}
    >
      <section className="inbox-v3-topbar" aria-label="Inbox controls">
        <div className="inbox-v3-title">
          <h1>Inbox</h1>
          <span>WhatsApp</span>
        </div>
        <label className="inbox-v2-search clinic-field-frame">
          <Search aria-hidden="true" size={17} />
          <span className="sr-only">Search conversations</span>
          <MaterialInput
            onChange={(event) => {
              setSearchInput(event.target.value);
            }}
            placeholder={
              portfolio
                ? 'Search name or WhatsApp number'
                : 'Search patient name or WhatsApp number'
            }
            value={searchInput}
          />
        </label>
        <div className="inbox-v2-filter-tabs" aria-label="Conversation view">
          <FilterButton
            active={filter === 'all'}
            label="All"
            onClick={() => {
              setFilter('all');
            }}
          />
          <FilterButton
            active={filter === 'needs_staff'}
            label="Needs reply"
            onClick={() => {
              setFilter('needs_staff');
            }}
          />
          <FilterButton
            active={filter === 'bot_active'}
            label={portfolio ? 'Automatic mode' : 'Bot active'}
            onClick={() => {
              setFilter('bot_active');
            }}
          />
        </div>
        <div className="inbox-v3-status-actions">
          <span
            className={`inbox-v3-live live-${liveState}`}
            title={
              liveState === 'live'
                ? 'Inbox live updates are connected (not WhatsApp or AI health)'
                : liveState === 'connecting'
                  ? 'Connecting live updates'
                  : 'Reconnecting live updates'
            }
          >
            {liveState === 'live' ? (
              <Wifi aria-hidden="true" size={15} />
            ) : (
              <WifiOff aria-hidden="true" size={15} />
            )}
            <span>
              {liveState === 'live'
                ? 'Live updates'
                : liveState === 'connecting'
                  ? 'Connecting updates'
                  : 'Reconnecting updates'}
            </span>
          </span>
          <MaterialButton
            aria-label="Refresh Inbox"
            className="inbox-v3-icon-button"
            onClick={() => {
              setListReload((value) => value + 1);
              setThreadReload((value) => value + 1);
              setAssigneeReload((value) => value + 1);
            }}
            title="Refresh Inbox"
            type="button"
          >
            <RefreshCw aria-hidden="true" size={16} />
          </MaterialButton>
        </div>
      </section>

      {liveState === 'retrying' && (
        <div className="inbox-v2-live-warning" role="status">
          <CircleAlert aria-hidden="true" size={15} />
          Live updates are reconnecting. Refresh if you need the newest messages
          now.
        </div>
      )}

      <section
        className={`inbox-v2-layout${mobileThreadOpen ? ' thread-open' : ''}`}
        aria-label="WhatsApp inbox"
      >
        <InboxConversationList
          collection={collection}
          connectionReady={connectionReady}
          {...(onOpenSettings ? { onOpenSettings } : {})}
          loadingMore={loadingMoreConversations}
          nowMs={nowMs}
          onLoadMore={() => void loadMoreConversations()}
          onSelect={(conversationId) => {
            setSelectedId(conversationId);
            setMobileThreadOpen(true);
          }}
          onShowAll={showAllConversations}
          portfolio={portfolio}
          selectedId={selectedId}
          viewFiltered={currentViewIsFiltered}
        />
        <InboxConversationThread
          obligationPanel={
            portfolio && selectedId ? (
              <InboxObligations
                canResolve={canWrite}
                key={`${clinicId}:${selectedId}`}
                clinicId={clinicId}
                clinicTimezone={clinicTimezone}
                messages={thread.status === 'ready' ? thread.messages : []}
                conversationId={selectedId}
                token={token}
                revision={threadReload}
                onUnauthorized={onUnauthorized}
              />
            ) : undefined
          }
          canWrite={canWrite}
          actionError={actionError}
          assignees={assignees}
          clinicTimezone={clinicTimezone}
          portfolio={portfolio}
          loadingEarlier={loadingEarlier}
          nowMs={nowMs}
          onBack={() => {
            setMobileThreadOpen(false);
          }}
          onAssign={(userId) =>
            void mutateConversation(
              `/conversations/${selectedId}/assign`,
              'assign',
              { userId },
            )
          }
          onLoadEarlier={loadEarlierMessages}
          onModeChange={(nextMode) =>
            void mutateConversation(
              `/conversations/${selectedId}/${
                nextMode === 'HUMAN' ? 'handoff' : 'resume-bot'
              }`,
              'mode',
            )
          }
          onReply={(event) => {
            void sendReply(event);
          }}
          onShowAll={showAllConversations}
          onTemplateSend={sendTemplate}
          outsideCurrentView={selectedOutsideCurrentView}
          pendingAction={pendingAction}
          reply={reply}
          setReply={setReply}
          thread={thread}
        />
      </section>
    </div>
  );
}

function FilterButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <MaterialButton
      aria-pressed={active}
      className={active ? 'active' : ''}
      onClick={onClick}
      type="button"
    >
      {label}
    </MaterialButton>
  );
}

async function consumeEventStream(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: ConversationLiveEvent) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    buffer = buffer.replaceAll('\r\n', '\n');
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';
    for (const chunk of chunks) {
      const data = chunk
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data) continue;
      try {
        const parsed = conversationLiveEventSchema.safeParse(
          JSON.parse(data),
        );
        if (parsed.success) onEvent(parsed.data);
      } catch {
        // Heartbeats and malformed frames are intentionally ignored.
      }
    }
  }
}

function friendlyActionError(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return errorMessage(error);

  if (error.status === 409) {
    if (error.message.includes('24-hour WhatsApp reply window')) {
      return 'The normal reply window just closed. Choose an approved starting message instead.';
    }
    if (error.message.includes('HUMAN mode')) {
      return 'Staff reply mode changed. Refresh the conversation and try again.';
    }
    if (error.message.includes('WhatsApp is not ready')) {
      return 'WhatsApp is not ready for this workspace. Check WhatsApp settings before trying again.';
    }
    return 'This conversation changed while you were working. Refresh and try again.';
  }

  if (error.status === 404 && error.message.includes('template')) {
    return 'That starting message is no longer available. Refresh and choose another message.';
  }

  if (error.status === 503) {
    return 'The message could not be queued for delivery. Refresh the conversation before trying again.';
  }

  return error.message;
}
