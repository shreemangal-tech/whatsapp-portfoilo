'use client';

import { useEffect, useState, type SyntheticEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { z } from 'zod';
import {
  portfolioDayPlanLimit,
  portfolioDayPlanResultSchema,
  portfolioTaskSchema,
  type PortfolioTask,
} from '@clinic/contracts';
import {
  ApiRequestError,
  apiRequest,
  errorMessage,
} from '../../lib/api-client';
import { MaterialButton, MaterialInput } from '../ui/material-controls';
import { SkeletonList } from './portfolio-dashboard-ui';

const tasksSchema = portfolioTaskSchema.array();
const deletedSchema = z.object({ deleted: z.literal(true) });

interface TaskAccess {
  clinicId: string;
  token: string;
  onUnauthorized: () => void;
}

export function PortfolioDayTasks({
  today,
  ...access
}: TaskAccess & { today: string }) {
  const [day, setDay] = useState(today);

  return (
    <section
      className="portfolio-dash-panel portfolio-day-tasks"
      aria-labelledby="portfolio-day-heading"
    >
      <div className="portfolio-dash-panel-head">
        <div>
          <h2 id="portfolio-day-heading">My day</h2>
          <p>Private tasks and plans for your day.</p>
        </div>
        <label>
          <span>Task date</span>
          <MaterialInput
            type="date"
            value={day}
            required
            onChange={(event) => {
              if (event.target.value) setDay(event.target.value);
            }}
          />
        </label>
      </div>
      <DayTaskList key={day} day={day} {...access} />
    </section>
  );
}

function DayTaskList({
  day,
  clinicId,
  token,
  onUnauthorized,
}: TaskAccess & { day: string }) {
  const [tasks, setTasks] = useState<PortfolioTask[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState('');
  const [organizeWithAi, setOrganizeWithAi] = useState(true);
  const [notice, setNotice] = useState('');
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest(
      `/business/current/tasks?day=${encodeURIComponent(day)}`,
      tasksSchema,
      {
        clinicId,
        token,
        signal: controller.signal,
      },
    )
      .then((items) => {
        if (!controller.signal.aborted) setTasks(items);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiRequestError && reason.status === 401)
          onUnauthorized();
        setError(errorMessage(reason));
        setFailed(true);
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, day, onUnauthorized, reload, token]);

  function cancelEdit() {
    setEditing(null);
    setTitle('');
    setTime('');
  }

  async function mutate(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 401)
        onUnauthorized();
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  function replaceTask(task: PortfolioTask) {
    setTasks((current) => [
      ...(current ?? []).filter(({ id }) => id !== task.id),
      task,
    ]);
  }

  async function save(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (tasks === null || (editing ? !title.trim() : !notes.trim())) return;
    setNotice('');
    if (!editing) {
      await mutate(async () => {
        const result = await apiRequest(
          '/business/current/tasks/plan',
          portfolioDayPlanResultSchema,
          {
            clinicId,
            token,
            method: 'POST',
            body: { day, notes: notes.trim(), organizeWithAi },
          },
        );
        setTasks((current) => [...(current ?? []), ...result.tasks]);
        setNotes('');
        setNotice(
          organizeWithAi && !result.usedAi
            ? 'Plan saved without AI.'
            : 'Plan saved.',
        );
      });
      return;
    }
    await mutate(async () => {
      const fields = { title: title.trim(), localTime: time || null };
      const task = await apiRequest(
        `/business/current/tasks/${editing}`,
        portfolioTaskSchema,
        {
          clinicId,
          token,
          method: 'PATCH',
          body: fields,
        },
      );
      replaceTask(task);
      cancelEdit();
    });
  }

  const ordered = [...(tasks ?? [])].sort((a, b) =>
    (a.localTime ?? '24:00').localeCompare(b.localTime ?? '24:00'),
  );
  const completedCount = ordered.filter((item) => item.completed).length;
  const completionPct =
    ordered.length > 0
      ? Math.round((completedCount / ordered.length) * 100)
      : 0;

  return (
    <>
      {tasks !== null && ordered.length > 0 && (
        <div className="portfolio-day-progress" aria-label="Task progress">
          <div className="portfolio-day-progress-meta">
            <span>
              {completedCount} of {ordered.length} completed
            </span>
            <strong>{completionPct}%</strong>
          </div>
          <div className="portfolio-day-progress-track" aria-hidden="true">
            <span
              className="portfolio-day-progress-fill"
              style={{ width: `${String(completionPct)}%` }}
            />
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {failed ? (
        <MaterialButton
          type="button"
          variant="outlined"
          onClick={() => {
            setFailed(false);
            setError('');
            setReload((count) => count + 1);
          }}
        >
          Retry tasks
        </MaterialButton>
      ) : tasks === null ? (
        <SkeletonList label="tasks" rows={2} />
      ) : (
        <>
          <form
            className={editing ? 'portfolio-task-form' : 'portfolio-plan-form'}
            onSubmit={(event) => {
              void save(event);
            }}
          >
            {editing ? (
              <>
                <label>
                  <span>Task</span>
                  <MaterialInput
                    placeholder="What do you need to do?"
                    required
                    maxLength={240}
                    value={title}
                    disabled={busy}
                    onChange={(event) => {
                      setTitle(event.target.value);
                    }}
                  />
                </label>
                <label>
                  <span>Time (optional)</span>
                  <MaterialInput
                    type="time"
                    value={time}
                    disabled={busy}
                    onChange={(event) => {
                      setTime(event.target.value);
                    }}
                  />
                </label>
              </>
            ) : (
              <>
                <label htmlFor="portfolio-day-plan">Day plan</label>
                <textarea
                  id="portfolio-day-plan"
                  required
                  maxLength={portfolioDayPlanLimit}
                  rows={4}
                  value={notes}
                  disabled={busy}
                  aria-describedby="portfolio-day-plan-help"
                  onChange={(event) => {
                    setNotes(event.target.value);
                  }}
                />
                <label className="portfolio-plan-ai">
                  <input
                    type="checkbox"
                    checked={organizeWithAi}
                    disabled={busy}
                    onChange={(event) => {
                      setOrganizeWithAi(event.target.checked);
                    }}
                  />
                  <Sparkles size={15} aria-hidden="true" />
                  <span>Organize with AI</span>
                </label>
                <p id="portfolio-day-plan-help">
                  Enter your tasks and any times. With AI enabled, your notes
                  are sent to OpenRouter to organize them.
                </p>
              </>
            )}
            <MaterialButton
              type="submit"
              variant="contained"
              disabled={busy || !(editing ? title : notes).trim()}
            >
              {busy ? 'Saving…' : editing ? 'Save task' : 'Save plan'}
            </MaterialButton>
            {editing && (
              <MaterialButton
                type="button"
                disabled={busy}
                onClick={cancelEdit}
              >
                Cancel
              </MaterialButton>
            )}
          </form>
          {notice && <p role="status">{notice}</p>}
          {ordered.length === 0 && (
            <p className="portfolio-dash-empty">No tasks for this day.</p>
          )}
          {ordered.length > 0 && (
            <ul className="portfolio-task-list">
              {ordered.map((task) => (
                <li key={task.id}>
                  <label
                    className={task.completed ? 'task-complete' : undefined}
                  >
                    <input
                      type="checkbox"
                      checked={task.completed}
                      disabled={busy}
                      onChange={(event) => {
                        const completed = event.target.checked;
                        void mutate(async () => {
                          const saved = await apiRequest(
                            `/business/current/tasks/${task.id}`,
                            portfolioTaskSchema,
                            {
                              clinicId,
                              token,
                              method: 'PATCH',
                              body: { completed },
                            },
                          );
                          replaceTask(saved);
                        });
                      }}
                    />
                    <span>
                      {task.localTime && (
                        <time dateTime={task.localTime}>
                          {task.localTime} ·{' '}
                        </time>
                      )}
                      {task.title}
                    </span>
                  </label>
                  <div>
                    <MaterialButton
                      size="small"
                      type="button"
                      disabled={busy}
                      aria-label={`Edit ${task.title}`}
                      onClick={() => {
                        setEditing(task.id);
                        setTitle(task.title);
                        setTime(task.localTime ?? '');
                      }}
                    >
                      Edit
                    </MaterialButton>
                    <MaterialButton
                      size="small"
                      type="button"
                      disabled={busy}
                      aria-label={`Remove ${task.title}`}
                      onClick={() => {
                        void mutate(async () => {
                          await apiRequest(
                            `/business/current/tasks/${task.id}`,
                            deletedSchema,
                            { clinicId, token, method: 'DELETE' },
                          );
                          setTasks(
                            (current) =>
                              current?.filter(({ id }) => id !== task.id) ?? [],
                          );
                          if (editing === task.id) cancelEdit();
                        });
                      }}
                    >
                      Remove
                    </MaterialButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
