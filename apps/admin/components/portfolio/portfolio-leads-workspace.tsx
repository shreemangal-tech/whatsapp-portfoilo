'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  History,
  MessageCircle,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Target,
  UsersRound,
} from 'lucide-react';
import { z } from 'zod';
import {
  apiRequest,
  ApiRequestError,
  errorMessage,
} from '../../lib/api-client';
import styles from './portfolio-leads-workspace.module.css';

const statusSchema = z.enum(['NEW', 'FOLLOW_UP', 'WON', 'LOST']);
const leadSchema = z.object({
  id: z.uuid(),
  customerName: z.string().nullable(),
  customerPhone: z.string(),
  subject: z.string(),
  status: statusSchema,
  notes: z.string(),
  updatedAt: z.iso.datetime(),
  lastMessageAt: z.iso.datetime().nullable(),
  followUpAt: z.iso.datetime().nullable(),
  aiPurpose: z.string().nullable(),
  aiSummary: z.string().nullable(),
  aiNextAction: z.string().nullable(),
  aiUrgency: z.string().nullable(),
  aiConfidence: z.number().nullable(),
  aiAnalyzedAt: z.iso.datetime().nullable(),
  sourceKind: z.string(),
});
const memoryPreviewSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('UNLINKED') }),
  z.object({ status: z.literal('REDACTION_REQUIRED') }),
  z.object({
    status: z.literal('READY'),
    related: z.array(
      z.object({
        id: z.uuid(),
        subject: z.string(),
        status: statusSchema,
        updatedAt: z.iso.datetime(),
      }),
    ),
    facts: z.array(
      z.object({
        id: z.uuid(),
        field: z.string(),
        inquiryId: z.uuid().nullable(),
        text: z.string().nullable(),
        status: z.enum(['ACTIVE', 'CONFLICT']),
        provenance: z.string(),
        observedAt: z.iso.datetime(),
      }),
    ),
    evidence: z.array(
      z.object({
        id: z.uuid(),
        sourceMessageId: z.uuid(),
        startUtf16: z.number().int(),
        endUtf16: z.number().int(),
        observedAt: z.iso.datetime(),
      }),
    ),
    pending: z.number().int().nonnegative(),
    limited: z.boolean(),
  }),
]);
const detailSchema = leadSchema.extend({
  memoryPreview: memoryPreviewSchema.optional(),
  conversationId: z.uuid().nullable(),
  events: z.array(
    z.object({
      id: z.uuid(),
      content: z.string(),
      receivedAt: z.iso.datetime(),
    }),
  ),
  evidence: z.array(
    z.object({
      id: z.uuid(),
      text: z.string(),
      receivedAt: z.iso.datetime(),
    }),
  ),
});
const statsSchema = z.object({
  active: z.number().int().nonnegative(),
  new: z.number().int().nonnegative(),
  followUp: z.number().int().nonnegative(),
  won: z.number().int().nonnegative(),
  lost: z.number().int().nonnegative(),
  due: z.number().int().nonnegative(),
});
type Lead = z.infer<typeof leadSchema>;
type Detail = z.infer<typeof detailSchema>;
type Stats = z.infer<typeof statsSchema>;
type Filter = 'OPEN' | 'NEW' | 'FOLLOW_UP' | 'DUE' | 'CLOSED';
const PAGE_SIZE = 25;
const names: Record<Lead['status'], string> = {
  NEW: 'New',
  FOLLOW_UP: 'Follow-up',
  WON: 'Won',
  LOST: 'Lost',
};

function firstLabel(...values: (string | null)[]): string {
  return (
    values.find((value) => value !== null && value.trim().length > 0) ?? ''
  );
}

function displayDate(value: string | null, timezone: string): string {
  if (!value) return 'Not set';
  return new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}
function localInputDate(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function leadInitials(name: string | null, phone: string): string {
  const cleaned = (name ?? '').trim();
  if (cleaned) {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    const first = parts[0]?.[0];
    const second = parts[1]?.[0];
    if (first && second) {
      return `${first}${second}`.toUpperCase();
    }
    return cleaned.slice(0, 2).toUpperCase();
  }
  const digits = phone.replace(/\D/g, '');
  return digits.slice(-2) || 'WA';
}

export function PortfolioLeadsWorkspace({
  clinicId,
  token,
  timezone,
  readOnly,
  onUnauthorized,
  onOpenInbox,
}: {
  clinicId: string;
  token: string;
  timezone: string;
  readOnly: boolean;
  onUnauthorized: () => void;
  onOpenInbox?: ((conversationId?: string) => void) | undefined;
}) {
  const [filter, setFilter] = useState<Filter>('OPEN');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [cursors, setCursors] = useState<{ id: string; updatedAt: string }[]>(
    [],
  );
  const [rows, setRows] = useState<Lead[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [notes, setNotes] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const cursor = cursors.at(-1);
  const refresh = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    // New leads may arrive while the owner works elsewhere in this tab.
    // Keep refresh bounded and avoid polling hidden/background browser tabs.
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 60_000);
    return () => {
      window.clearInterval(interval);
    };
  }, [refresh]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearch(query.trim());
    }, 300);
    return () => {
      window.clearTimeout(id);
    };
  }, [query]);
  useEffect(() => {
    setCursors([]);
  }, [search, filter]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      limit: String(PAGE_SIZE + 1),
      ...(filter === 'DUE'
        ? { group: 'OPEN', dueOnly: 'true' }
        : filter === 'OPEN' || filter === 'CLOSED'
          ? { group: filter }
          : { status: filter }),
      ...(search ? { search } : {}),
      ...(cursor
        ? { beforeUpdatedAt: cursor.updatedAt, beforeId: cursor.id }
        : {}),
    });
    void Promise.all([
      apiRequest(
        '/business/current/inquiries?' + params.toString(),
        leadSchema.array(),
        { clinicId, token, signal: controller.signal },
      ),
      apiRequest('/business/current/inquiries/stats', statsSchema, {
        clinicId,
        token,
        signal: controller.signal,
      }),
    ])
      .then(([data, summary]) => {
        if (controller.signal.aborted) return;
        setRows(data);
        setStats(summary);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401)
          onUnauthorized();
        setError(errorMessage(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [
    clinicId,
    token,
    filter,
    search,
    cursor?.id,
    cursor?.updatedAt,
    revision,
    onUnauthorized,
  ]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    setDetail(null);
    setNotes('');
    setFollowUpAt('');
    setDetailLoading(true);
    setDetailError(null);
    void apiRequest(
      '/business/current/inquiries/' + encodeURIComponent(selectedId),
      detailSchema,
      { clinicId, token, signal: controller.signal },
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setDetail(data);
        setNotes(data.notes);
        setFollowUpAt(localInputDate(data.followUpAt));
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401)
          onUnauthorized();
        setDetailError(errorMessage(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [selectedId, revision, clinicId, token, onUnauthorized]);

  const visible = rows.slice(0, PAGE_SIZE);
  const nextCursor = rows.length > PAGE_SIZE ? visible.at(-1) : null;
  const activeDetail = detail?.id === selectedId ? detail : null;
  const selected =
    activeDetail ?? visible.find((lead) => lead.id === selectedId) ?? null;

  async function save(patch: {
    status?: Lead['status'];
    notes?: string;
    followUpAt?: string | null;
  }) {
    if (!selectedId || !activeDetail || readOnly || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      await apiRequest(
        '/business/current/inquiries/' + encodeURIComponent(selectedId),
        detailSchema,
        { clinicId, token, method: 'PATCH', body: patch },
      );
      setFeedback('Lead saved');
      refresh();
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 401)
        onUnauthorized();
      setFeedback(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  const filters: { id: Filter; text: string }[] = [
    { id: 'OPEN', text: 'Active' },
    { id: 'NEW', text: 'New' },
    { id: 'FOLLOW_UP', text: 'Follow-up' },
    { id: 'DUE', text: 'Due now' },
    { id: 'CLOSED', text: 'Closed' },
  ];
  return (
    <section className={styles.workspace} aria-label="Business leads">
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>Customer intelligence</span>
          <h1>Leads</h1>
          <p>
            See customer requirements and follow-ups without opening every chat.
          </p>
        </div>
        <button type="button" className={styles.secondary} onClick={refresh}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh
        </button>
      </header>
      <div className={styles.metrics} aria-label="Lead summary">
        <button
          type="button"
          className={styles.metricCard}
          aria-pressed={filter === 'OPEN'}
          onClick={() => {
            setFilter('OPEN');
            setSelectedId(null);
          }}
        >
          <span className={styles.metricHead}>
            <small>Active leads</small>
            <span className={styles.metricIcon} aria-hidden="true">
              <UsersRound size={15} />
            </span>
          </span>
          <strong>{stats?.active ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={styles.metricCard}
          data-tone="info"
          aria-pressed={filter === 'NEW'}
          onClick={() => {
            setFilter('NEW');
            setSelectedId(null);
          }}
        >
          <span className={styles.metricHead}>
            <small>New leads</small>
            <span className={styles.metricIcon} aria-hidden="true">
              <Sparkles size={15} />
            </span>
          </span>
          <strong>{stats?.new ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={styles.metricCard}
          data-tone="amber"
          aria-pressed={filter === 'FOLLOW_UP'}
          onClick={() => {
            setFilter('FOLLOW_UP');
            setSelectedId(null);
          }}
        >
          <span className={styles.metricHead}>
            <small>Follow-ups</small>
            <span className={styles.metricIcon} aria-hidden="true">
              <CalendarClock size={15} />
            </span>
          </span>
          <strong>{stats?.followUp ?? '—'}</strong>
        </button>
        <button
          type="button"
          className={styles.metricCard}
          data-tone="rose"
          aria-pressed={filter === 'DUE'}
          onClick={() => {
            setFilter('DUE');
            setSelectedId(null);
          }}
        >
          <span className={styles.metricHead}>
            <small>Due now</small>
            <span className={styles.metricIcon} aria-hidden="true">
              <Clock size={15} />
            </span>
          </span>
          <strong>{stats?.due ?? '—'}</strong>
        </button>
      </div>
      <div className={styles.controls}>
        <label className={styles.search}>
          <Search size={17} aria-hidden="true" />
          <span className={styles.hidden}>Search leads</span>
          <input
            placeholder="Search customer, WhatsApp number or lead purpose"
            value={query}
            maxLength={120}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </label>
        <nav className={styles.filters} aria-label="Lead filters">
          {filters.map((item) => (
            <button
              key={item.id}
              type="button"
              className={filter === item.id ? styles.active : ''}
              aria-current={filter === item.id ? 'true' : undefined}
              onClick={() => {
                setFilter(item.id);
                setSelectedId(null);
              }}
            >
              {item.text}
            </button>
          ))}
        </nav>
      </div>
      <div className={styles.layout}>
        <div className={styles.list}>
          {error && (
            <div role="alert" className={styles.error}>
              Could not load leads: {error}
              <button type="button" onClick={refresh}>
                Retry
              </button>
            </div>
          )}
          {loading && (
            <p className={styles.state} role="status">
              Loading leads…
            </p>
          )}
          {!loading && !error && visible.length === 0 && (
            <div className={styles.empty} role="status">
              <span className={styles.emptyIcon} aria-hidden="true">
                <UsersRound size={24} />
              </span>
              <strong>No leads found</strong>
              <p>Recorded customer requirements will appear here.</p>
            </div>
          )}
          {!loading && !error && visible.length > 0 && (
            <>
              <div className={styles.scroll}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">Customer</th>
                      <th scope="col">Requirement</th>
                      <th scope="col">Status</th>
                      <th scope="col">Last activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((lead) => (
                      <tr
                        key={lead.id}
                        className={
                          selectedId === lead.id ? styles.selected : ''
                        }
                      >
                        <td>
                          <button
                            type="button"
                            className={styles.customer}
                            aria-pressed={selectedId === lead.id}
                            onClick={() => {
                              setSelectedId(lead.id);
                              setFeedback(null);
                            }}
                          >
                            <span className={styles.avatar} aria-hidden="true">
                              {leadInitials(
                                lead.customerName,
                                lead.customerPhone,
                              )}
                            </span>
                            <span>
                              <strong>
                                {firstLabel(
                                  lead.customerName,
                                  'Unknown customer',
                                )}
                              </strong>
                              <small>{lead.customerPhone}</small>
                            </span>
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.requirement}
                            aria-pressed={selectedId === lead.id}
                            onClick={() => {
                              setSelectedId(lead.id);
                              setFeedback(null);
                            }}
                          >
                            <strong>
                              {firstLabel(
                                lead.aiPurpose,
                                lead.subject,
                                'Needs review',
                              )}
                            </strong>
                            <small>
                              {firstLabel(
                                lead.aiSummary,
                                'No verified summary yet',
                              )}
                            </small>
                          </button>
                        </td>
                        <td>
                          <span
                            className={styles.status}
                            data-status={lead.status}
                          >
                            {names[lead.status]}
                          </span>
                        </td>
                        <td>
                          <small>
                            {displayDate(
                              lead.lastMessageAt ?? lead.updatedAt,
                              timezone,
                            )}
                          </small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <footer className={styles.pagination}>
                <span>Page {cursors.length + 1}</span>
                <div>
                  <button
                    type="button"
                    disabled={cursors.length === 0}
                    onClick={() => {
                      setCursors((list) => list.slice(0, -1));
                    }}
                  >
                    <ChevronLeft size={16} /> Previous
                  </button>
                  <button
                    type="button"
                    disabled={!nextCursor}
                    onClick={() => {
                      if (nextCursor)
                        setCursors((list) => [
                          ...list,
                          {
                            id: nextCursor.id,
                            updatedAt: nextCursor.updatedAt,
                          },
                        ]);
                    }}
                  >
                    Next <ChevronRight size={16} />
                  </button>
                </div>
              </footer>
            </>
          )}
        </div>
        <aside className={styles.detail} aria-label="Lead details">
          {!selectedId && (
            <div className={styles.empty}>
              <span className={styles.emptyIcon} aria-hidden="true">
                <UsersRound size={24} />
              </span>
              <strong>Select a lead</strong>
              <p>
                See the conversation summary, next action and private notes.
              </p>
            </div>
          )}
          {selectedId && detailLoading && (
            <p className={styles.state}>Loading details…</p>
          )}
          {selectedId && detailError && (
            <p role="alert" className={styles.error}>
              {detailError}
            </p>
          )}
          {selectedId && !detailLoading && selected && (
            <div className={styles.detailInner}>
              <div className={styles.detailHeader}>
                <div>
                  <small>Lead details</small>
                  <h2>
                    {firstLabel(selected.customerName, selected.customerPhone)}
                  </h2>
                  <p>{selected.customerPhone}</p>
                </div>
                {onOpenInbox && activeDetail?.conversationId && (
                  <button
                    className={styles.secondary}
                    type="button"
                    onClick={() => {
                      onOpenInbox(activeDetail.conversationId ?? undefined);
                    }}
                  >
                    <MessageCircle size={15} /> Inbox <ArrowRight size={14} />
                  </button>
                )}
              </div>
              <div className={styles.section}>
                <h3 className={styles.sectionHeading}>
                  <FileText size={14} aria-hidden="true" /> Customer requirement
                </h3>
                <div className={styles.summaryBox}>
                  <strong>
                    {firstLabel(
                      selected.aiPurpose,
                      selected.subject,
                      'Not verified',
                    )}
                  </strong>
                  <p>
                    {firstLabel(
                      selected.aiSummary,
                      'No verified AI summary is available yet.',
                    )}
                  </p>
                </div>
                {selected.aiConfidence !== null && (
                  <small className={styles.confidencePill}>
                    <Sparkles size={12} aria-hidden="true" />
                    AI confidence: {Math.round(selected.aiConfidence * 100)}%.
                    Verify against chat before acting.
                  </small>
                )}
              </div>
              <div className={styles.section}>
                <h3 className={styles.sectionHeading}>
                  <Target size={14} aria-hidden="true" /> Suggested next action
                </h3>
                <p>
                  {firstLabel(
                    selected.aiNextAction,
                    'Review the customer conversation.',
                  )}
                </p>
                <div className={styles.meta}>
                  <span>
                    <CalendarClock size={14} aria-hidden="true" /> Follow-up:{' '}
                    {displayDate(selected.followUpAt, timezone)}
                  </span>
                  <span>
                    <Clock size={14} aria-hidden="true" /> Last activity:{' '}
                    {displayDate(selected.lastMessageAt, timezone)}
                  </span>
                </div>
              </div>
              {!readOnly && activeDetail && (
                <div className={styles.section}>
                  <h3 className={styles.sectionHeading}>
                    <SlidersHorizontal size={14} aria-hidden="true" /> Manage
                    lead
                  </h3>
                  <label className={styles.field}>
                    Status
                    <select
                      disabled={saving}
                      value={activeDetail.status}
                      onChange={(event) =>
                        void save({
                          status: statusSchema.parse(event.target.value),
                        })
                      }
                    >
                      {Object.entries(names).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.field}>
                    Follow-up (your device time zone)
                    <input
                      type="datetime-local"
                      value={followUpAt}
                      disabled={saving}
                      onChange={(event) => {
                        setFollowUpAt(event.target.value);
                      }}
                    />
                  </label>
                  <label className={styles.field}>
                    Private owner notes
                    <textarea
                      rows={4}
                      maxLength={2000}
                      disabled={saving}
                      value={notes}
                      onChange={(event) => {
                        setNotes(event.target.value);
                      }}
                      placeholder="AI never overwrites your notes."
                    />
                  </label>
                  <button
                    type="button"
                    className={styles.save}
                    disabled={saving}
                    onClick={() => {
                      const date = followUpAt ? new Date(followUpAt) : null;
                      if (date && !Number.isFinite(date.getTime())) {
                        setFeedback('Please enter a valid follow-up date.');
                        return;
                      }
                      void save({
                        notes: notes.trim(),
                        followUpAt: date?.toISOString() ?? null,
                      });
                    }}
                  >
                    <Check size={16} />{' '}
                    {saving ? 'Saving…' : 'Save notes & follow-up'}
                  </button>
                  {feedback && (
                    <p role="status" className={styles.feedback}>
                      {feedback}
                    </p>
                  )}
                </div>
              )}
              {!readOnly && activeDetail?.memoryPreview && (
                <div className={styles.section}>
                  <h3 className={styles.sectionHeading}>
                    <Sparkles size={14} aria-hidden="true" /> Customer memory
                    (preview)
                  </h3>
                  {activeDetail.memoryPreview.status === 'UNLINKED' && (
                    <p>
                      This inquiry does not have a verified customer identity
                      link yet.
                    </p>
                  )}
                  {activeDetail.memoryPreview.status ===
                    'REDACTION_REQUIRED' && (
                    <p>
                      Memory is unavailable while privacy review is required.
                    </p>
                  )}
                  {activeDetail.memoryPreview.status === 'READY' && (
                    <>
                      <p>
                        {activeDetail.memoryPreview.pending} unresolved requests
                        linked to this objective.
                      </p>
                      <h4>Recorded facts</h4>
                      {activeDetail.memoryPreview.facts.length ? (
                        <ol className={styles.events}>
                          {activeDetail.memoryPreview.facts.map((fact) => (
                            <li key={fact.id}>
                              <small>
                                {fact.field} ·{' '}
                                {fact.inquiryId ? 'This objective' : 'Customer'}{' '}
                                · {displayDate(fact.observedAt, timezone)}
                              </small>
                              <p>
                                {fact.text ?? 'Value unavailable'}
                                {fact.status === 'CONFLICT'
                                  ? ' (conflicting evidence)'
                                  : ''}
                              </p>
                              <small>{fact.provenance}</small>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p>No verified memory facts recorded.</p>
                      )}
                      <h4>Other active objectives</h4>
                      {activeDetail.memoryPreview.related.length ? (
                        <ol className={styles.events}>
                          {activeDetail.memoryPreview.related.map((item) => (
                            <li key={item.id}>
                              <button
                                type="button"
                                className={styles.secondary}
                                onClick={() => {
                                  setSelectedId(item.id);
                                  setFeedback(null);
                                }}
                              >
                                {item.subject || 'Untitled inquiry'}
                              </button>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p>No other linked active objectives.</p>
                      )}
                      <p>
                        {activeDetail.memoryPreview.evidence.length} source
                        references shown. Open Inbox to inspect the
                        conversation.
                      </p>
                      {activeDetail.memoryPreview.limited && (
                        <p>Preview is limited; additional records may exist.</p>
                      )}
                      <p>
                        Read-only preview. Corrections and deletion controls are
                        not enabled.
                      </p>
                    </>
                  )}
                </div>
              )}
              {activeDetail?.evidence.length ? (
                <div className={styles.section}>
                  <h3 className={styles.sectionHeading}>
                    <FileText size={14} aria-hidden="true" /> Customer evidence
                    used
                  </h3>
                  <p>
                    These source messages support the AI summary. The model does
                    not decide booking status or customer priority.
                  </p>
                  <ol className={styles.events}>
                    {activeDetail.evidence.map((source) => (
                      <li key={source.id}>
                        <small>
                          {displayDate(source.receivedAt, timezone)}
                        </small>
                        <p>{source.text}</p>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
              <div className={styles.section}>
                <h3 className={styles.sectionHeading}>
                  <History size={14} aria-hidden="true" /> Inquiry history
                </h3>
                {activeDetail?.events.length ? (
                  <ol className={styles.events}>
                    {activeDetail.events.map((event) => (
                      <li key={event.id}>
                        <small>{displayDate(event.receivedAt, timezone)}</small>
                        <p>{event.content}</p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p>Open Inbox to read the conversation history.</p>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
      {readOnly && (
        <p className={styles.readOnly}>
          Read-only: only the business owner can edit lead details.
        </p>
      )}
    </section>
  );
}
