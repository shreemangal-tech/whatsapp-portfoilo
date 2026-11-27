'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CircleHelp,
  LoaderCircle,
  MessageCircleMore,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  approvedRecoveryCopySchema,
  businessAssistantConfigSchema,
  businessAssistantItemLimit,
  defaultBusinessAssistantText,
  updateBusinessAssistantConfigSchema,
  businessAssistantPreviewResponseSchema,
  type ApprovedRecoveryCopy,
  type BusinessAssistantPreviewResponse,
  type BusinessAssistantConfig,
  type BusinessAssistantItem,
  type UpdateBusinessAssistantConfig,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import { MaterialButton } from '../ui/material-controls';
import { SettingsCard, SettingsField, SettingsForm } from './settings-ui';
import styles from './settings-business-assistant.module.css';

type DraftItem = Omit<BusinessAssistantItem, 'keywords'> & {
  keywordsText: string;
};
type Draft = Omit<
  UpdateBusinessAssistantConfig,
  'items' | 'aiEnabled' | 'responseTargetMinutes'
> & {
  responseTargetMinutes: string;
  aiEnabled: boolean;
  items: DraftItem[];
};
const previewIntentLabels: Record<
  NonNullable<BusinessAssistantPreviewResponse['intent']>,
  string
> = {
  WELCOME: 'Welcome menu',
  BOOK: 'Booking',
  MY_BOOKINGS: 'Manage an existing booking',
  INQUIRY: 'Start an inquiry',
  SERVICES: 'Services',
  BUSINESS_INFO: 'Business information',
  TALK_TO_OWNER: 'Talk to the owner',
  CUSTOM: 'Saved question',
  UNKNOWN: 'Open question',
};

type PreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; result: BusinessAssistantPreviewResponse };

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; saved: BusinessAssistantConfig; draft: Draft };

function asDraft(saved: BusinessAssistantConfig): Draft {
  return {
    aiEnabled: saved.aiEnabled ?? false,
    leadAnalysisEnabled: saved.leadAnalysisEnabled ?? false,
    handoffEmailEnabled: saved.handoffEmailEnabled ?? false,
    welcomeText: saved.welcomeText,
    fallbackText: saved.fallbackText,
    businessInstructions: saved.businessInstructions ?? '',
    responseTargetMinutes:
      saved.responseTargetMinutes == null
        ? ''
        : String(saved.responseTargetMinutes),
    items: saved.items.map((item) => ({
      ...item,
      keywordsText: item.keywords.join(', '),
    })),
  };
}

function normalize(draft: Draft): UpdateBusinessAssistantConfig {
  return {
    aiEnabled: draft.aiEnabled,
    leadAnalysisEnabled: draft.leadAnalysisEnabled ?? false,
    handoffEmailEnabled: draft.handoffEmailEnabled ?? false,
    welcomeText: draft.welcomeText.trim(),
    fallbackText: draft.fallbackText.trim(),
    businessInstructions: (draft.businessInstructions ?? '').trim(),
    responseTargetMinutes: draft.responseTargetMinutes.trim()
      ? Number(draft.responseTargetMinutes)
      : null,
    items: draft.items.map(({ keywordsText, ...item }) => ({
      ...item,
      question: item.question.trim(),
      answer: item.answer.trim(),
      keywords: keywordsText
        .split(/[,;\n]/)
        .map((word) => word.trim())
        .filter(Boolean),
    })),
  };
}

export function SettingsBusinessAssistant({
  access: { clinicId, token },
  onSaved,
}: {
  access: { clinicId: string; token: string };
  onSaved: () => void;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  const previewAbort = useRef<AbortController | null>(null);
  const [attemptedPublish, setAttemptedPublish] = useState(false);
  const [previewQuestion, setPreviewQuestion] = useState('');
  const [inquiryStage, setInquiryStage] =
    useState<BusinessAssistantPreviewResponse['inquiryStage']>();
  const [booking, setBooking] =
    useState<BusinessAssistantPreviewResponse['booking']>();
  const [includeSampleMeeting, setIncludeSampleMeeting] = useState(false);
  const [previewState, setPreviewState] = useState<PreviewState>({
    status: 'idle',
  });

  useEffect(() => () => previewAbort.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest(
      '/business/current/assistant',
      businessAssistantConfigSchema,
      {
        clinicId,
        token,
        signal: controller.signal,
      },
    )
      .then((saved) => {
        if (!controller.signal.aborted)
          setState({ status: 'ready', saved, draft: asDraft(saved) });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setState({ status: 'error', message: errorMessage(reason) });
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, revision, token]);

  const knowledgeIndexing =
    state.status === 'ready' &&
    ['UPDATING', 'RETRYING'].includes(state.saved.intentLearningStatus ?? '');
  useEffect(() => {
    if (!knowledgeIndexing) return;
    const controller = new AbortController();
    const interval = setInterval(() => {
      void apiRequest(
        '/business/current/assistant',
        businessAssistantConfigSchema,
        {
          clinicId,
          token,
          signal: controller.signal,
        },
      )
        .then((saved) => {
          if (controller.signal.aborted) return;
          setState((previous) => {
            if (previous.status !== 'ready') return previous;
            const hasLocalEdits =
              JSON.stringify(normalize(previous.draft)) !==
              JSON.stringify(normalize(asDraft(previous.saved)));
            return {
              status: 'ready',
              saved,
              draft: hasLocalEdits ? previous.draft : asDraft(saved),
            };
          });
        })
        .catch(() => {
          // Temporary refresh outages do not destroy unpublished owner edits.
        });
    }, 15_000);
    return () => {
      clearInterval(interval);
      controller.abort();
    };
  }, [clinicId, knowledgeIndexing, token]);

  if (state.status === 'loading') {
    return (
      <div role="status" className={styles.loading}>
        <LoaderCircle size={19} aria-hidden="true" /> Loading your replies…
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <SettingsCard title="Questions & replies unavailable">
        <p role="alert">{state.message}</p>
        <MaterialButton
          type="button"
          variant="outlined"
          onClick={() => {
            setState({ status: 'loading' });
            setRevision((value) => value + 1);
          }}
        >
          Try again
        </MaterialButton>
      </SettingsCard>
    );
  }

  const { saved, draft } = state;
  const previewContext = inquiryStage !== undefined || booking !== undefined;
  const bookingCompleted =
    previewState.status === 'ready' && previewState.result.bookingCompleted;
  const resetPreview = () => {
    previewAbort.current?.abort();
    setPreviewState({ status: 'idle' });
  };
  const updateDraft = (patch: Partial<Draft>) => {
    resetPreview();
    setInquiryStage(undefined);
    setBooking(undefined);
    setState((previous) =>
      previous.status === 'ready'
        ? { ...previous, draft: { ...previous.draft, ...patch } }
        : previous,
    );
  };
  const updateItem = (id: string, patch: Partial<DraftItem>) => {
    updateDraft({
      items: draft.items.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    });
  };
  const normalized = normalize(draft);
  const dirty =
    JSON.stringify(normalized) !== JSON.stringify(normalize(asDraft(saved)));
  const parsed = updateBusinessAssistantConfigSchema.safeParse(normalized);
  const firstIssue = parsed.success ? null : (parsed.error.issues[0] ?? null);
  const validationError =
    attemptedPublish && dirty && firstIssue
      ? firstIssue.path[0] === 'items' && typeof firstIssue.path[1] === 'number'
        ? `Question ${String(firstIssue.path[1] + 1)}: please complete the question, reply, and keywords correctly.`
        : 'Please check your welcome and fallback messages before publishing.'
      : null;
  const menuItems = draft.items.filter(
    (item) => item.enabled && item.showInMenu,
  );

  return (
    <section className={styles.root} aria-label="Questions & replies">
      <h2 className={styles.title}>Questions &amp; replies</h2>
      <p className={styles.description}>
        Tell AI about your business, add answers if useful, test a reply, then
        publish your changes.
      </p>
      <a className={styles.testLink} href="#business-reply-test">
        Jump to reply tester
      </a>
      <SettingsForm
        dirty={dirty}
        error={validationError}
        saveLabel="Publish answers"
        cleanLabel="Publish to update replies on WhatsApp."
        successLabel="Answers published."
        noValidate
        onReset={() => {
          updateDraft(asDraft(saved));
          setAttemptedPublish(false);
        }}
        onSubmit={async () => {
          if (!parsed.success) {
            setAttemptedPublish(true);
            window.requestAnimationFrame(() => {
              const issue = parsed.error.issues[0];
              const index =
                typeof issue?.path[1] === 'number' ? issue.path[1] : 0;
              const field = issue?.path[2];
              const selector =
                issue?.path[0] === 'items'
                  ? field === 'answer'
                    ? 'textarea[maxlength="1500"]'
                    : 'input[maxlength="120"]'
                  : issue?.path[0] === 'businessInstructions'
                    ? 'textarea[maxlength="5000"]'
                    : 'textarea[maxlength="500"]';
              const elements = document.querySelectorAll<
                HTMLInputElement | HTMLTextAreaElement
              >(selector);
              const target = elements[index];
              const details = target?.closest('details');
              if (details) details.open = true;
              target?.focus();
            });
            return false;
          }
          const result = await apiRequest(
            '/business/current/assistant',
            businessAssistantConfigSchema,
            {
              clinicId,
              token,
              method: 'PUT',
              body: parsed.data,
            },
          );
          setState({ status: 'ready', saved: result, draft: asDraft(result) });
          setAttemptedPublish(false);
          onSaved();
        }}
      >
        <SettingsCard
          title="Teach your AI about your business"
          description="Write your customer-facing rules in everyday language. AI creates intent topics from your published information; you do not need to write keywords or JSON."
        >
          <label className="settings-v2-field">
            <span>Business information and reply instructions</span>
            <textarea
              rows={6}
              maxLength={5000}
              value={draft.businessInstructions ?? ''}
              placeholder={
                'For website enquiries, ask what type of website the customer needs.\nIf someone asks about a meeting, say our team will connect with them soon.\nDiscounts must be confirmed by the owner.'
              }
              onChange={(event) => {
                updateDraft({ businessInstructions: event.target.value });
              }}
            />
          </label>
          <small>
            This text is published to your WhatsApp assistant. Do not include
            private TODOs, passwords, or unapproved customer information.
            Unknown details will be sent to you for confirmation instead of
            being invented by AI.
          </small>
        </SettingsCard>
        <div className={styles.questionsHead}>
          <div>
            <h3>
              Customer questions{' '}
              <span>
                ({draft.items.length}/{businessAssistantItemLimit})
              </span>
            </h3>
            <p>
              Write the question customers ask and the answer they should get.
            </p>
          </div>
          <MaterialButton
            type="button"
            variant="outlined"
            disabled={draft.items.length >= businessAssistantItemLimit}
            onClick={() => {
              const id = crypto.randomUUID();
              updateDraft({
                items: [
                  ...draft.items,
                  {
                    id,
                    question: '',
                    answer: '',
                    keywordsText: '',
                    enabled: true,
                    showInMenu: false,
                  },
                ],
              });
              window.requestAnimationFrame(() => {
                const editor = document.getElementById(`question-${id}`);
                if (editor instanceof HTMLDetailsElement) {
                  editor.open = true;
                  editor.querySelector('input')?.focus();
                }
              });
            }}
          >
            <Plus size={16} aria-hidden="true" /> Add question
          </MaterialButton>
        </div>

        {draft.items.length === 0 ? (
          <div className={styles.empty}>
            <CircleHelp size={28} aria-hidden="true" />
            <strong>Start with a frequently asked question</strong>
            <p>
              For example: “What are your opening hours?”, “Do you deliver?”, or
              “Where are you located?”
            </p>
          </div>
        ) : (
          <div className={styles.questions}>
            {draft.items.map((item, index) => (
              <details
                className={styles.question}
                key={item.id}
                id={`question-${item.id}`}
              >
                <summary>
                  <span>{item.question.trim() || 'New question'}</span>
                  <small>{item.enabled ? 'On' : 'Off'}</small>
                </summary>
                <div className={styles.questionFields}>
                  <SettingsField
                    label="Customer question / menu title"
                    labelNote="Required"
                    maxLength={120}
                    placeholder="What are your opening hours?"
                    value={item.question}
                    onChange={(value) => {
                      updateItem(item.id, { question: value });
                    }}
                    {...(attemptedPublish && item.question.trim().length < 3
                      ? { help: 'Enter a question with at least 3 characters.' }
                      : {})}
                  />
                  <SettingsField
                    label="Alternative phrases (comma separated)"
                    maxLength={650}
                    placeholder="opening hours, business timing, when are you open"
                    value={item.keywordsText}
                    onChange={(value) => {
                      updateItem(item.id, { keywordsText: value });
                    }}
                    help="Customers can write these phrases naturally. Avoid vague words such as 'yes' or 'hi'."
                  />
                  <label className="settings-v2-field">
                    <span>Reply (required)</span>
                    <textarea
                      rows={3}
                      maxLength={1500}
                      value={item.answer}
                      placeholder="Write the exact answer customers should receive."
                      onChange={(event) => {
                        updateItem(item.id, { answer: event.target.value });
                      }}
                    />
                    {attemptedPublish && !item.answer.trim() && (
                      <small role="alert">
                        Write a reply before publishing.
                      </small>
                    )}
                  </label>
                  <div className={styles.questionActions}>
                    <label>
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(event) => {
                          updateItem(item.id, {
                            enabled: event.target.checked,
                          });
                        }}
                      />{' '}
                      Answer automatically
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={item.showInMenu}
                        onChange={(event) => {
                          updateItem(item.id, {
                            showInMenu: event.target.checked,
                          });
                        }}
                      />{' '}
                      Show in menu
                    </label>
                    <MaterialButton
                      type="button"
                      variant="outlined"
                      disabled={index === 0}
                      aria-label={`Move question ${String(index + 1)} up`}
                      onClick={() => {
                        const items = draft.items.filter(
                          (entry) => entry.id !== item.id,
                        );
                        items.splice(index - 1, 0, item);
                        updateDraft({ items });
                      }}
                    >
                      Move up
                    </MaterialButton>
                    <MaterialButton
                      type="button"
                      variant="outlined"
                      disabled={index === draft.items.length - 1}
                      aria-label={`Move question ${String(index + 1)} down`}
                      onClick={() => {
                        const items = draft.items.filter(
                          (entry) => entry.id !== item.id,
                        );
                        items.splice(index + 1, 0, item);
                        updateDraft({ items });
                      }}
                    >
                      Move down
                    </MaterialButton>
                    <MaterialButton
                      type="button"
                      variant="outlined"
                      aria-label={`Remove question ${String(index + 1)}`}
                      className={styles.removeButton}
                      onClick={() => {
                        updateDraft({
                          items: draft.items.filter(
                            (entry) => entry.id !== item.id,
                          ),
                        });
                      }}
                    >
                      <Trash2 size={15} aria-hidden="true" /> Remove
                    </MaterialButton>
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}
        {saved.aiEnabled && (
          <small aria-live="polite">
            {saved.intentLearningStatus === 'READY'
              ? 'AI has indexed your published business knowledge.'
              : saved.intentLearningStatus === 'UPDATING'
                ? 'Your business knowledge is saved. AI is learning the new information in the background; verified FAQs remain available meanwhile.'
                : saved.intentLearningStatus === 'RETRYING'
                  ? 'AI indexing is retrying after a provider or quota issue. Your saved FAQs remain available; no information is lost.'
                  : 'AI knowledge index is not ready. Verified owner answers and owner follow-up remain available.'}
          </small>
        )}
        <SettingsCard
          title="AI replies"
          description={
            saved.aiAvailable
              ? 'Non-greeting replies are generated from your published answers and verified booking state. AI is required for automatic booking conversations; without it, only greetings and exact saved answers can reply automatically.'
              : 'AI is unavailable. Only greetings and exact published answers can reply automatically. Other questions require the business owner to respond from Inbox.'
          }
        >
          <div className={styles.toggleList}>
            <label className={styles.toggleCard}>
              <input
                type="checkbox"
                checked={draft.aiEnabled}
                disabled={!saved.aiAvailable && !draft.aiEnabled}
                onChange={(event) => {
                  updateDraft({
                    aiEnabled: event.target.checked,
                    ...(!event.target.checked
                      ? { leadAnalysisEnabled: false }
                      : {}),
                  });
                }}
              />
              Enable AI replies
            </label>
            <label className={styles.toggleCard}>
              <input
                type="checkbox"
                checked={draft.leadAnalysisEnabled ?? false}
                disabled={!draft.aiEnabled || !saved.aiAvailable}
                onChange={(event) => {
                  updateDraft({ leadAnalysisEnabled: event.target.checked });
                }}
              />
              Automatically detect and summarize leads
            </label>
          </div>
          <div className={styles.hintStack}>
            <small>
              Separate opt-in: adds bounded background AI calls for meaningful
              WhatsApp conversations. Skips greetings, stores evidence, and
              never sends WhatsApp messages or overwrites private owner notes.
              Turn this off any time.
            </small>
            <small>
              Booking updates and reminders require business-configured,
              Meta-approved utility message templates. Without an approved
              template, the owner must follow up manually.
            </small>
          </div>
        </SettingsCard>
        <div
          id="business-reply-test"
          className={styles.testSection}
          tabIndex={-1}
        >
          <SettingsCard
            title="Try a customer question"
            description="Preview a reply using your draft. This does not send a WhatsApp message."
          >
            <div className={styles.testArea}>
              <label className={styles.testField}>
                <span id="business-assistant-preview-label">
                  {previewContext ? 'Customer reply' : 'Customer question'}
                </span>
                <textarea
                  aria-labelledby="business-assistant-preview-label"
                  rows={4}
                  value={previewQuestion}
                  maxLength={4096}
                  disabled={bookingCompleted}
                  placeholder="Type a real customer question"
                  onChange={(event) => {
                    setPreviewQuestion(event.target.value);
                    resetPreview();
                  }}
                />
              </label>
              <MaterialButton
                type="button"
                variant="outlined"
                disabled={
                  !parsed.success ||
                  bookingCompleted === true ||
                  !previewQuestion.trim() ||
                  previewState.status === 'loading'
                }
                onClick={() => {
                  if (!parsed.success) return;
                  previewAbort.current?.abort();
                  const controller = new AbortController();
                  previewAbort.current = controller;
                  setPreviewState({ status: 'loading' });
                  void apiRequest(
                    '/business/current/assistant/preview',
                    businessAssistantPreviewResponseSchema,
                    {
                      clinicId,
                      token,
                      method: 'POST',
                      body: {
                        question: previewQuestion.trim(),
                        draft: parsed.data,
                        ...(inquiryStage ? { inquiryStage } : {}),
                        ...(booking ? { booking } : {}),
                        ...(includeSampleMeeting
                          ? { includeSampleMeeting: true }
                          : {}),
                      },
                      signal: controller.signal,
                    },
                  )
                    .then((result) => {
                      if (!controller.signal.aborted) {
                        setInquiryStage(result.inquiryStage);
                        setBooking(result.booking);
                        if (
                          inquiryStage !== result.inquiryStage ||
                          booking?.stage !== result.booking?.stage
                        )
                          setPreviewQuestion('');
                        setPreviewState({ status: 'ready', result });
                      }
                    })
                    .catch((reason: unknown) => {
                      if (!controller.signal.aborted)
                        setPreviewState({
                          status: 'error',
                          message: errorMessage(reason),
                        });
                    });
                }}
              >
                {previewState.status === 'loading' ? (
                  <LoaderCircle size={17} aria-hidden="true" />
                ) : (
                  <MessageCircleMore size={17} aria-hidden="true" />
                )}
                {previewState.status === 'loading' ? 'Checking…' : 'Test reply'}
              </MaterialButton>
              {(previewContext || bookingCompleted) && (
                <MaterialButton
                  type="button"
                  variant="outlined"
                  onClick={() => {
                    resetPreview();
                    setInquiryStage(undefined);
                    setBooking(undefined);
                    setPreviewQuestion('');
                  }}
                >
                  Restart preview
                </MaterialButton>
              )}
            </div>
            <div className={styles.questionActions}>
              <label>
                <input
                  type="checkbox"
                  checked={includeSampleMeeting}
                  onChange={(event) => {
                    resetPreview();
                    setInquiryStage(undefined);
                    setBooking(undefined);
                    setPreviewQuestion('');
                    setIncludeSampleMeeting(event.target.checked);
                  }}
                />
                Use a sample meeting for MY BOOKINGS
              </label>
            </div>
            {previewState.status === 'ready' && (
              <div className={styles.testResult} role="status">
                <strong>
                  {previewState.result.source === 'SAVED_ANSWER'
                    ? 'Matched a saved answer'
                    : previewState.result.source === 'AI_MATCH'
                      ? 'AI matched your business facts'
                      : previewState.result.source === 'BUILT_IN'
                        ? 'Built-in WhatsApp action'
                        : previewState.result.handoff
                          ? 'No answer found. Routes to the owner.'
                          : 'Fallback reply'}
                </strong>
                {previewState.result.intent && (
                  <small>
                    {previewIntentLabels[previewState.result.intent]}
                  </small>
                )}
                {previewState.result.scenario ===
                  'CUSTOMER_WITHOUT_BOOKINGS' && (
                  <small>Simulated customer with no upcoming meetings</small>
                )}
                {previewState.result.scenario ===
                  'CUSTOMER_WITH_SAMPLE_BOOKING' && (
                  <small>Simulated customer with a sample meeting</small>
                )}
                <p>{previewState.result.reply}</p>
                {previewState.result.bookingCompleted && (
                  <small>Simulated outcome. No real booking changed.</small>
                )}
                {previewState.result.evidence &&
                  previewState.result.evidence.length > 0 && (
                    <>
                      <strong>Evidence used</strong>
                      <ul>
                        {previewState.result.evidence.map(
                          ({ question, answer }, index) => (
                            <li key={String(index)}>
                              <strong>{question}</strong>
                              <span>{answer}</span>
                            </li>
                          ),
                        )}
                      </ul>
                    </>
                  )}
              </div>
            )}
            {previewState.status === 'error' && (
              <p className={styles.testError} role="alert">
                {previewState.message}
              </p>
            )}
          </SettingsCard>
        </div>
        <details className={styles.messageSettings}>
          <summary>Welcome, fallback and response target</summary>
          <div className={styles.introGrid}>
            <SettingsCard>
              <div className={styles.fields}>
                <label className="settings-v2-field">
                  <span>Welcome message</span>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={draft.welcomeText}
                    onChange={(event) => {
                      updateDraft({ welcomeText: event.target.value });
                    }}
                  />
                  <small>
                    Shown when someone sends Hi or MENU. The business name and
                    menu are added automatically.
                  </small>
                </label>
                <label className="settings-v2-field">
                  <span>When no answer matches</span>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={draft.fallbackText}
                    onChange={(event) => {
                      updateDraft({ fallbackText: event.target.value });
                    }}
                  />
                  <small>
                    Write your own business-specific fallback. The example
                    fallback supplied by the application is never sent
                    automatically; unanswered questions remain in the owner's
                    Inbox for a personal reply.
                  </small>
                  {draft.fallbackText ===
                    defaultBusinessAssistantText.fallbackText && (
                    <div role="alert" className={styles.inlineAlert}>
                      <strong>Recovery setup required.</strong> Publish your own
                      recovery message before enabling AI replies. If AI cannot
                      answer, the built-in example will not be sent; review the
                      customer request in Inbox.
                    </div>
                  )}
                </label>
                <label className="settings-v2-field">
                  <span>Owner response target (minutes)</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    max="2147483647"
                    value={draft.responseTargetMinutes}
                    onChange={(event) => {
                      updateDraft({
                        responseTargetMinutes: event.target.value,
                      });
                    }}
                  />
                  <small>
                    Inbox tracks this target until you claim the handoff or
                    queue a reply. Leave blank to track wait time only.
                  </small>
                </label>
                <div>
                  <div className={styles.questionActions}>
                    <label>
                      <input
                        type="checkbox"
                        aria-describedby="handoff-email-help"
                        checked={draft.handoffEmailEnabled ?? false}
                        onChange={(event) => {
                          updateDraft({
                            handoffEmailEnabled: event.target.checked,
                          });
                        }}
                      />
                      Email me when a conversation needs my reply
                    </label>
                  </div>
                  <small id="handoff-email-help">
                    Alerts go to the verified owner email when email delivery is
                    available.
                  </small>
                </div>
              </div>
            </SettingsCard>
            <aside className={styles.preview} aria-label="WhatsApp preview">
              <div className={styles.previewHeading}>
                <MessageCircleMore size={19} aria-hidden="true" />
                <strong>WhatsApp preview</strong>
              </div>
              <p>
                {draft.welcomeText || 'Your welcome message will appear here.'}
              </p>
              {menuItems.length > 0 ? (
                <ol>
                  {menuItems.slice(0, 8).map((item) => (
                    <li key={item.id}>{item.question || 'New option'}</li>
                  ))}
                </ol>
              ) : (
                <p>No custom menu options selected yet.</p>
              )}
              <small>
                Draft preview of your custom options. Built-in business and
                meeting options depend on your saved setup. Publish answers to
                save; WhatsApp must also be connected for delivery.
              </small>
            </aside>
          </div>
        </details>
      </SettingsForm>
      <ApprovedRecoveryApproval
        clinicId={clinicId}
        token={token}
        assistantRevision={saved.updatedAt}
      />
    </section>
  );
}

function ApprovedRecoveryApproval({
  clinicId,
  token,
  assistantRevision,
}: {
  clinicId: string;
  token: string;
  assistantRevision: string;
}) {
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ready'; saved: ApprovedRecoveryCopy }
  >({ status: 'loading' });
  const [text, setText] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void apiRequest(
      '/business/current/assistant/recovery-copy',
      approvedRecoveryCopySchema,
      { clinicId, token, signal: controller.signal },
    )
      .then((saved) => {
        if (controller.signal.aborted) return;
        setState({ status: 'ready', saved });
        setText(saved.text ?? '');
        setEnabled(saved.enabled);
        setConfirmed(false);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: 'error', message: errorMessage(reason) });
        }
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, token, assistantRevision, reload]);

  if (state.status === 'loading') {
    return (
      <SettingsCard title="Approved automated recovery wording">
        <p role="status">Loading approved recovery wording…</p>
      </SettingsCard>
    );
  }
  if (state.status === 'error') {
    return (
      <SettingsCard title="Approved automated recovery wording">
        <p role="alert">{state.message}</p>
        <MaterialButton
          type="button"
          variant="outlined"
          onClick={() => {
            setReload((value) => value + 1);
          }}
        >
          Retry
        </MaterialButton>
      </SettingsCard>
    );
  }
  const { saved } = state;
  if (!saved.configured) {
    return (
      <SettingsCard title="Approved automated recovery wording">
        <p>
          Publish your assistant settings before approving recovery wording.
        </p>
      </SettingsCard>
    );
  }
  const trimmed = text.trim();
  const isDefaultFallback =
    trimmed.replace(/\s+/g, ' ') ===
    defaultBusinessAssistantText.fallbackText.replace(/\s+/g, ' ');
  return (
    <SettingsCard
      title="Approved automated recovery wording"
      description="Explicitly approve exact wording for automated deferral when AI is unavailable or cannot verify an answer. Unresolved customer questions stay tracked in Inbox until answered."
    >
      <form
        className={styles.fields}
        onSubmit={(event) => {
          event.preventDefault();
          if (saving) return;
          if (!trimmed) {
            setError('Write recovery wording before approving it.');
            setFeedback('');
            return;
          }
          if (isDefaultFallback) {
            setError('Write your own recovery wording before approving it.');
            setFeedback('');
            return;
          }
          if (!confirmed) {
            setError('Confirm you approve this exact wording before saving.');
            setFeedback('');
            return;
          }
          setSaving(true);
          setError('');
          setFeedback('');
          void apiRequest(
            '/business/current/assistant/recovery-copy',
            approvedRecoveryCopySchema,
            {
              clinicId,
              token,
              method: 'PUT',
              body: {
                expectedVersion: saved.version,
                enabled,
                text: trimmed,
                approvesExactWording: true,
              },
            },
          )
            .then((updated) => {
              setState({ status: 'ready', saved: updated });
              setText(updated.text ?? '');
              setEnabled(updated.enabled);
              setConfirmed(false);
              setFeedback(
                updated.enabled
                  ? `Approved recovery copy v${String(updated.version)} enabled.`
                  : `Approved recovery copy v${String(updated.version)} saved (disabled).`,
              );
            })
            .catch((reason: unknown) => {
              setError(errorMessage(reason));
            })
            .finally(() => {
              setSaving(false);
            });
        }}
      >
        <p>
          Status:{' '}
          <strong>
            {saved.version === 0
              ? 'Not yet approved'
              : saved.enabled
                ? `Approved v${String(saved.version)} (enabled)`
                : `Approved v${String(saved.version)} (disabled)`}
          </strong>
        </p>
        <label className="settings-v2-field">
          <span>Approved recovery wording</span>
          <textarea
            rows={3}
            maxLength={500}
            disabled={saving}
            value={text}
            placeholder="Write the exact message sent when AI cannot answer automatically."
            onChange={(event) => {
              setText(event.target.value);
              setConfirmed(false);
              setFeedback('');
              setError('');
            }}
          />
        </label>
        <div className={styles.toggleList}>
          <label className={styles.toggleCard}>
            <input
              type="checkbox"
              disabled={saving}
              checked={enabled}
              onChange={(event) => {
                setEnabled(event.target.checked);
                setFeedback('');
              }}
            />{' '}
            Enable approved recovery reply when AI cannot answer
          </label>
          <label className={styles.toggleCard}>
            <input
              type="checkbox"
              disabled={saving}
              checked={confirmed}
              onChange={(event) => {
                setConfirmed(event.target.checked);
                setError('');
              }}
            />{' '}
            I approve this exact wording for automatic recovery
          </label>
        </div>
        {error && (
          <p role="alert" className={styles.inlineError}>
            {error}
          </p>
        )}
        {feedback && (
          <p role="status" className={styles.inlineSuccess}>
            {feedback}
          </p>
        )}
        <div>
          <MaterialButton
            type="submit"
            variant="contained"
            color="primary"
            disabled={saving}
          >
            {saving ? 'Approving…' : 'Approve recovery wording'}
          </MaterialButton>
        </div>
      </form>
    </SettingsCard>
  );
}
