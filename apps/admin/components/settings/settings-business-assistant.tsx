'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BookOpenText,
  CircleHelp,
  LoaderCircle,
  MessageCircleMore,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  businessAssistantConfigSchema,
  businessAssistantItemLimit,
  updateBusinessAssistantConfigSchema,
  businessAssistantPreviewResponseSchema,
  type BusinessAssistantPreviewResponse,
  type BusinessAssistantConfig,
  type BusinessAssistantItem,
  type UpdateBusinessAssistantConfig,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import { MaterialButton } from '../ui/material-controls';
import {
  SettingsCard,
  SettingsField,
  SettingsForm,
  SettingsSectionHeader,
} from './settings-ui';
import styles from './settings-business-assistant.module.css';

type DraftItem = Omit<BusinessAssistantItem, 'keywords'> & {
  keywordsText: string;
};
type Draft = Omit<UpdateBusinessAssistantConfig, 'items' | 'aiEnabled'> & {
  aiEnabled: boolean;
  items: DraftItem[];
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
    welcomeText: saved.welcomeText,
    fallbackText: saved.fallbackText,
    items: saved.items.map((item) => ({
      ...item,
      keywordsText: item.keywords.join(', '),
    })),
  };
}

function normalize(draft: Draft): UpdateBusinessAssistantConfig {
  return {
    aiEnabled: draft.aiEnabled,
    welcomeText: draft.welcomeText.trim(),
    fallbackText: draft.fallbackText.trim(),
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
  const resetPreview = () => {
    previewAbort.current?.abort();
    setPreviewState({ status: 'idle' });
  };
  const updateDraft = (patch: Partial<Draft>) => {
    resetPreview();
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
      <p className="text-sm text-slate-600" role="status">
        Saved answer config updated:{' '}
        {new Intl.DateTimeFormat('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(saved.updatedAt))}
        . Edits remain private until you publish.
      </p>
      <SettingsSectionHeader
        eyebrow="Your business, your answers"
        title="Questions & replies"
        description="Add answers to common questions. Enable AI to answer questions in different words or combine several published facts in one reply."
      />
      <SettingsForm
        dirty={dirty}
        error={validationError}
        saveLabel="Publish answers"
        cleanLabel="Saved answers are up to date. Delivery requires an active WhatsApp connection."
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
                  : 'textarea[maxlength="500"]';
              const elements = document.querySelectorAll<
                HTMLInputElement | HTMLTextAreaElement
              >(selector);
              elements[index]?.focus();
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
          title="AI replies"
          description={
            saved.aiAvailable
              ? 'AI answers customer questions using your published information. The current question and relevant facts are sent to OpenRouter. Questions it cannot answer go to you.'
              : 'AI replies are unavailable. Ask your platform administrator to set up OpenRouter.'
          }
        >
          <label>
            <input
              type="checkbox"
              checked={draft.aiEnabled}
              disabled={!saved.aiAvailable && !draft.aiEnabled}
              onChange={(event) => {
                updateDraft({ aiEnabled: event.target.checked });
              }}
            />
            Enable AI replies
          </label>
        </SettingsCard>
        <div className={styles.introGrid}>
          <SettingsCard
            title="Welcome & unknown questions"
            description="Friendly text that works for every industry."
          >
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
                  Never pretend to know an answer. Customer messages stay
                  visible in Inbox for personal replies.
                </small>
                {/our team can reply here/i.test(draft.fallbackText) && (
                  <MaterialButton
                    type="button"
                    variant="outlined"
                    onClick={() => {
                      updateDraft({
                        fallbackText:
                          'Thanks for your question. Your message has been received. The business owner can reply here.',
                      });
                    }}
                  >
                    Use single-owner wording
                  </MaterialButton>
                )}
              </label>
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

        <SettingsCard
          title="Try a customer question"
          description="Test the current draft before publishing. No WhatsApp message is sent and no booking is made."
        >
          <div className={styles.testArea}>
            <label className={styles.testField}>
              <span>Customer question</span>
              <input
                type="text"
                value={previewQuestion}
                maxLength={400}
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
                previewQuestion.trim().length < 3 ||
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
                    },
                    signal: controller.signal,
                  },
                )
                  .then((result) => {
                    if (!controller.signal.aborted)
                      setPreviewState({ status: 'ready', result });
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
                      : 'No answer found — owner follow-up'}
              </strong>
              <p>{previewState.result.reply}</p>
            </div>
          )}
          {previewState.status === 'error' && (
            <p className={styles.testError} role="alert">
              {previewState.message}
            </p>
          )}
          <p className={styles.testNote}>
            This tests your draft and public business information. If AI is
            enabled, the question and business facts go to the configured
            provider. Booking actions and WhatsApp delivery are not simulated.
          </p>
        </SettingsCard>
        <div className={styles.questionsHead}>
          <div>
            <p className="section-kicker">Knowledge & custom options</p>
            <h3>
              Customer questions{' '}
              <span>
                ({draft.items.length}/{businessAssistantItemLimit})
              </span>
            </h3>
            <p>
              Add an answer, optional keywords, and choose whether it appears as
              a numbered menu option.
            </p>
          </div>
          <MaterialButton
            type="button"
            variant="outlined"
            disabled={draft.items.length >= businessAssistantItemLimit}
            onClick={() => {
              updateDraft({
                items: [
                  ...draft.items,
                  {
                    id: crypto.randomUUID(),
                    question: '',
                    answer: '',
                    keywordsText: '',
                    enabled: true,
                    showInMenu: false,
                  },
                ],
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
              <SettingsCard
                key={item.id}
                title={`Question ${String(index + 1)}`}
              >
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
              </SettingsCard>
            ))}
          </div>
        )}
        <div className={styles.note}>
          <BookOpenText size={18} aria-hidden="true" />
          <span>
            {menuItems.length}/8 custom menu options selected in this draft.
            Enabled answers can match typed questions after publishing; delivery
            requires WhatsApp connection and activated replies. Only publish
            information you are comfortable sharing with every customer.
          </span>
        </div>
      </SettingsForm>
    </section>
  );
}
