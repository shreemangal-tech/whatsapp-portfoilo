'use client';

import { useEffect, useState } from 'react';
import { BookOpenText, CircleHelp, LoaderCircle, MessageCircleMore, Plus, Trash2 } from 'lucide-react';
import {
  businessAssistantConfigSchema,
  updateBusinessAssistantConfigSchema,
  type BusinessAssistantConfig,
  type BusinessAssistantItem,
  type UpdateBusinessAssistantConfig,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../../lib/api-client';
import { MaterialButton } from '../ui/material-controls';
import { SettingsCard, SettingsField, SettingsForm, SettingsSectionHeader } from './settings-ui';
import styles from './settings-business-assistant.module.css';

type DraftItem = Omit<BusinessAssistantItem, 'keywords'> & { keywordsText: string };
type Draft = Omit<UpdateBusinessAssistantConfig, 'items'> & { items: DraftItem[] };
type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; saved: BusinessAssistantConfig; draft: Draft };

function asDraft(saved: BusinessAssistantConfig): Draft {
  return {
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
    welcomeText: draft.welcomeText.trim(),
    fallbackText: draft.fallbackText.trim(),
    items: draft.items.map(({ keywordsText, ...item }) => ({
      ...item,
      question: item.question.trim(),
      answer: item.answer.trim(),
      keywords: keywordsText.split(/[,;\n]/).map((word) => word.trim()).filter(Boolean),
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

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest('/business/current/assistant', businessAssistantConfigSchema, {
      clinicId, token, signal: controller.signal,
    }).then((saved) => {
      if (!controller.signal.aborted) setState({ status: 'ready', saved, draft: asDraft(saved) });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setState({ status: 'error', message: errorMessage(reason) });
    });
    return () => controller.abort();
  }, [clinicId, revision, token]);

  if (state.status === 'loading') {
    return <div role="status" className={styles.loading}><LoaderCircle size={19} aria-hidden="true" /> Loading your replies…</div>;
  }
  if (state.status === 'error') {
    return <SettingsCard title="Questions & replies unavailable">
      <p role="alert">{state.message}</p>
      <MaterialButton type="button" variant="outlined" onClick={() => {
        setState({ status: 'loading' }); setRevision((value) => value + 1);
      }}>Try again</MaterialButton>
    </SettingsCard>;
  }

  const { saved, draft } = state;
  const updateDraft = (patch: Partial<Draft>) => {
    setState((previous) => previous.status === 'ready'
      ? { ...previous, draft: { ...previous.draft, ...patch } } : previous);
  };
  const updateItem = (id: string, patch: Partial<DraftItem>) => {
    updateDraft({ items: draft.items.map((item) => item.id === id ? { ...item, ...patch } : item) });
  };
  const normalized = normalize(draft);
  const dirty = JSON.stringify(normalized) !== JSON.stringify(normalize(asDraft(saved)));
  const parsed = updateBusinessAssistantConfigSchema.safeParse(normalized);
  const validationError = !parsed.success && dirty ? (parsed.error.issues[0]?.message ?? null) : null;
  const menuItems = draft.items.filter((item) => item.enabled && item.showInMenu);

  return (
    <section className={styles.root} aria-labelledby="business-answers-title">
      <SettingsSectionHeader
        eyebrow="Your business, your answers"
        title="Questions & replies"
        description="Add what customers ask you most. WhatsApp can answer matching questions automatically, and every other message remains in your inbox. No AI subscription needed."
      />
      <SettingsForm
        dirty={dirty}
        error={validationError}
        saveLabel="Publish answers"
        onReset={() => updateDraft(asDraft(saved))}
        onSubmit={async () => {
          if (!parsed.success) return;
          const result = await apiRequest('/business/current/assistant', businessAssistantConfigSchema, {
            clinicId, token, method: 'PUT', body: parsed.data,
          });
          setState({ status: 'ready', saved: result, draft: asDraft(result) });
          onSaved();
        }}
      >
        <div className={styles.introGrid}>
          <SettingsCard title="Welcome & unknown questions" description="Friendly text that works for every industry.">
            <div className={styles.fields}>
              <label className="settings-v2-field">
                <span>Welcome message</span>
                <textarea rows={3} maxLength={500} value={draft.welcomeText} onChange={(event) => updateDraft({ welcomeText: event.target.value })} />
                <small>Shown when someone sends Hi or MENU. The business name and menu are added automatically.</small>
              </label>
              <label className="settings-v2-field">
                <span>When no answer matches</span>
                <textarea rows={3} maxLength={500} value={draft.fallbackText} onChange={(event) => updateDraft({ fallbackText: event.target.value })} />
                <small>Never pretend to know an answer. Customer messages stay visible in Inbox for personal replies.</small>
              </label>
            </div>
          </SettingsCard>
          <aside className={styles.preview} aria-label="WhatsApp preview">
            <div className={styles.previewHeading}><MessageCircleMore size={19} aria-hidden="true" /><strong>WhatsApp preview</strong></div>
            <p>{draft.welcomeText || 'Your welcome message will appear here.'}</p>
            <ol>
              <li>Meetings & timings</li>
              <li>Our services</li>
              <li>Business information</li>
              <li>Talk to owner</li>
              {menuItems.slice(0, 8).map((item) => <li key={item.id}>{item.question || 'New option'}</li>)}
            </ol>
            <small>Customers can also type a question directly. Meetings are only one of the options.</small>
          </aside>
        </div>

        <div className={styles.questionsHead}>
          <div>
            <p className="section-kicker">Knowledge & custom options</p>
            <h3>Customer questions <span>({draft.items.length}/25)</span></h3>
            <p>Add an answer, optional keywords, and choose whether it appears as a numbered menu option.</p>
          </div>
          <MaterialButton type="button" variant="outlined" disabled={draft.items.length >= 25} onClick={() => {
            updateDraft({ items: [...draft.items, {
              id: crypto.randomUUID(), question: '', answer: '', keywordsText: '',
              enabled: true, showInMenu: false,
            }] });
          }}><Plus size={16} aria-hidden="true" /> Add question</MaterialButton>
        </div>

        {draft.items.length === 0 ? (
          <div className={styles.empty}>
            <CircleHelp size={28} aria-hidden="true" />
            <strong>Start with a frequently asked question</strong>
            <p>For example: “What are your opening hours?”, “Do you deliver?”, or “Where are you located?”</p>
          </div>
        ) : (
          <div className={styles.questions}>
            {draft.items.map((item, index) => (
              <SettingsCard key={item.id} title={`Question ${index + 1}`}>
                <div className={styles.questionFields}>
                  <SettingsField required label="Customer question / menu title" maxLength={120}
                    placeholder="What are your opening hours?" value={item.question}
                    onChange={(value) => updateItem(item.id, { question: value })} />
                  <SettingsField label="Alternative phrases (comma separated)" maxLength={650}
                    placeholder="opening hours, business timing, when are you open"
                    value={item.keywordsText} onChange={(value) => updateItem(item.id, { keywordsText: value })}
                    help="Customers can write these phrases naturally. Avoid vague words such as 'yes' or 'hi'." />
                  <label className="settings-v2-field">
                    <span>Reply</span>
                    <textarea rows={3} maxLength={1500} value={item.answer}
                      placeholder="We are open Monday to Friday, 9 AM to 6 PM."
                      onChange={(event) => updateItem(item.id, { answer: event.target.value })} />
                  </label>
                  <div className={styles.questionActions}>
                    <label><input type="checkbox" checked={item.enabled} onChange={(event) => updateItem(item.id, { enabled: event.target.checked })} /> Answer automatically</label>
                    <label><input type="checkbox" checked={item.showInMenu} onChange={(event) => updateItem(item.id, { showInMenu: event.target.checked })} /> Show in menu</label>
                    <MaterialButton type="button" variant="outlined" disabled={index === 0}
                      aria-label={`Move question ${index + 1} up`}
                      onClick={() => {
                        const items = draft.items.filter((entry) => entry.id !== item.id);
                        items.splice(index - 1, 0, item);
                        updateDraft({ items });
                      }}>Move up</MaterialButton>
                    <MaterialButton type="button" variant="outlined" disabled={index === draft.items.length - 1}
                      aria-label={`Move question ${index + 1} down`}
                      onClick={() => {
                        const items = draft.items.filter((entry) => entry.id !== item.id);
                        items.splice(index + 1, 0, item);
                        updateDraft({ items });
                      }}>Move down</MaterialButton>
                    <MaterialButton type="button" variant="outlined" className={styles.removeButton}
                      onClick={() => updateDraft({ items: draft.items.filter((entry) => entry.id !== item.id) })}>
                      <Trash2 size={15} aria-hidden="true" /> Remove
                    </MaterialButton>
                  </div>
                </div>
              </SettingsCard>
            ))}
          </div>
        )}
        <div className={styles.note}><BookOpenText size={18} aria-hidden="true" />
          <span>{menuItems.length}/8 custom menu options are published. Other enabled answers still work when customers type questions. Publish only information you are comfortable sharing with every customer.</span>
        </div>
      </SettingsForm>
    </section>
  );
}
