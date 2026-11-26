'use client';

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { ArrowUpRight, Sparkles, type LucideIcon } from 'lucide-react';

export type MetricTone = 'green' | 'amber' | 'blue' | 'purple';

/** Smoothly counts numeric KPI transitions while respecting reduced-motion settings. */
export function AnimatedCount({ value }: { value: number | null }) {
  const [displayed, setDisplayed] = useState<number | null>(value);
  const previousRef = useRef<number>(value ?? 0);

  useEffect(() => {
    if (value === null) {
      setDisplayed(null);
      return;
    }
    if (
      typeof window === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      previousRef.current = value;
      setDisplayed(value);
      return;
    }
    const startValue = previousRef.current;
    const targetValue = value;
    if (startValue === targetValue) {
      setDisplayed(targetValue);
      return;
    }
    const durationMs = 380;
    let frameId = 0;
    const startTime = performance.now();

    function step(now: number) {
      const progress = Math.min((now - startTime) / durationMs, 1);
      const eased = 1 - (1 - progress) ** 3;
      const next = Math.round(startValue + (targetValue - startValue) * eased);
      setDisplayed(next);
      if (progress < 1) {
        frameId = window.requestAnimationFrame(step);
      } else {
        previousRef.current = targetValue;
      }
    }

    frameId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(frameId);
      previousRef.current = targetValue;
    };
  }, [value]);

  return (
    <strong className="portfolio-dash-metric-value">
      {displayed === null ? '—' : displayed.toLocaleString()}
    </strong>
  );
}

/** Tracks local cursor coordinates on pointer-capable devices for subtle radial border lighting. */
export function useSpotlightPointer() {
  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse') return;
    const target = event.currentTarget;
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    target.style.setProperty(
      '--spot-x',
      `${String(Math.round(event.clientX - rect.left))}px`,
    );
    target.style.setProperty(
      '--spot-y',
      `${String(Math.round(event.clientY - rect.top))}px`,
    );
  }

  return handlePointerMove;
}

/** Tactile KPI card with magnetic pointer glow, animated counter, and proportional indicator bar. */
export function InteractiveMetricCard({
  title,
  actionLabel,
  value,
  caption,
  icon: Icon,
  tone,
  index,
  barRatio,
  onClick,
}: {
  title: string;
  actionLabel: string;
  value: number | null;
  caption: string;
  icon: LucideIcon;
  tone: MetricTone;
  index: number;
  barRatio: number;
  onClick?: (() => void) | undefined;
}) {
  const onPointerMove = useSpotlightPointer();
  const clampedRatio = Math.max(0, Math.min(100, Math.round(barRatio * 100)));
  const cardStyle = {
    '--stagger-index': index,
    '--metric-fill': `${String(clampedRatio)}%`,
  } as CSSProperties;

  const content = (
    <>
      <div className="portfolio-dash-metric-top">
        <span className={`portfolio-dash-metric-icon ${tone}`}>
          <Icon size={19} aria-hidden="true" />
        </span>
        {onClick && (
          <span className="portfolio-dash-metric-arrow-wrap" aria-hidden="true">
            <ArrowUpRight className="portfolio-dash-metric-arrow" size={16} />
          </span>
        )}
      </div>
      <span className="portfolio-dash-metric-name">{title}</span>
      <AnimatedCount value={value} />
      <span className="portfolio-dash-metric-caption">{caption}</span>
      <span className="portfolio-dash-metric-meter" aria-hidden="true">
        <span className={`portfolio-dash-metric-meter-fill ${tone}`} />
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        style={cardStyle}
        className={`portfolio-dash-metric clickable tone-${tone}`}
        onPointerMove={onPointerMove}
        onClick={onClick}
        aria-label={`${title}: ${String(value ?? 'unavailable')}. ${actionLabel}`}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      style={cardStyle}
      className={`portfolio-dash-metric tone-${tone}`}
      onPointerMove={onPointerMove}
    >
      {content}
    </div>
  );
}

/** Interactive SVG circular gauge for real operational setup readiness. */
export function ReadinessRing({
  readyCount,
  totalCount,
}: {
  readyCount: number;
  totalCount: number;
}) {
  const safeTotal = Math.max(1, totalCount);
  const ratio = Math.max(0, Math.min(1, readyCount / safeTotal));
  const percentage = Math.round(ratio * 100);
  const radius = 20;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - ratio);

  return (
    <div
      className="portfolio-readiness-gauge"
      role="img"
      aria-label={`${String(readyCount)} of ${String(totalCount)} readiness checks completed (${String(percentage)}%)`}
    >
      <svg viewBox="0 0 52 52" width="48" height="48" aria-hidden="true">
        <circle
          className="portfolio-readiness-track"
          cx="26"
          cy="26"
          r={radius}
          fill="none"
          strokeWidth="4.5"
        />
        <circle
          className="portfolio-readiness-arc"
          cx="26"
          cy="26"
          r={radius}
          fill="none"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 26 26)"
        />
      </svg>
      <span className="portfolio-readiness-percent">{percentage}%</span>
    </div>
  );
}

/** Interactive distribution telemetry bar strictly reflecting live workspace counts. */
export function ActivityMixBar({
  todayMeetings,
  pendingMeetings,
  newInquiries,
  publishedAnswers,
  onSelectToday,
  onSelectPending,
  onSelectInquiries,
}: {
  todayMeetings: number | null;
  pendingMeetings: number | null;
  newInquiries: number | null;
  publishedAnswers: number | null;
  onSelectToday?: (() => void) | undefined;
  onSelectPending?: (() => void) | undefined;
  onSelectInquiries?: (() => void) | undefined;
}) {
  const [focusedSegment, setFocusedSegment] = useState<string | null>(null);
  const items = [
    {
      key: 'today',
      label: 'Confirmed today',
      count: todayMeetings ?? 0,
      tone: 'green' as const,
      action: onSelectToday,
    },
    {
      key: 'pending',
      label: 'Awaiting decision',
      count: pendingMeetings ?? 0,
      tone: 'amber' as const,
      action: onSelectPending,
    },
    {
      key: 'inquiries',
      label: 'Open inquiries',
      count: newInquiries ?? 0,
      tone: 'blue' as const,
      action: onSelectInquiries,
    },
  ];
  const totalWorkload = items.reduce((sum, item) => sum + item.count, 0);
  const allLoaded =
    todayMeetings !== null && pendingMeetings !== null && newInquiries !== null;

  if (!allLoaded) {
    return null;
  }

  return (
    <div
      className="portfolio-telemetry-strip"
      aria-label="Live workload breakdown"
    >
      <div className="portfolio-telemetry-head">
        <span className="portfolio-telemetry-title">
          <Sparkles size={14} aria-hidden="true" />
          Live workload distribution
        </span>
        <span className="portfolio-telemetry-meta">
          {totalWorkload === 0
            ? 'Clear queue across meetings and inquiries'
            : `${String(totalWorkload)} ${totalWorkload === 1 ? 'active item' : 'active items'}${publishedAnswers !== null ? ` · ${String(publishedAnswers)} ${publishedAnswers === 1 ? 'answer' : 'answers'} active` : ''}`}
        </span>
      </div>
      <div className="portfolio-telemetry-bar" aria-hidden="true">
        {totalWorkload === 0 ? (
          <span className="portfolio-telemetry-segment idle" />
        ) : (
          items.map((item) => {
            if (item.count === 0) return null;
            const widthPct = Math.max(
              6,
              Math.round((item.count / totalWorkload) * 100),
            );
            return (
              <span
                key={item.key}
                className={`portfolio-telemetry-segment ${item.tone}${focusedSegment === item.key ? ' is-highlighted' : ''}`}
                style={{ width: `${String(widthPct)}%` }}
              />
            );
          })
        )}
      </div>
      <div className="portfolio-telemetry-legend">
        {items.map((item) => {
          const share =
            totalWorkload > 0
              ? Math.round((item.count / totalWorkload) * 100)
              : 0;
          return (
            <button
              key={item.key}
              type="button"
              className={`portfolio-telemetry-chip${focusedSegment === item.key ? ' active' : ''}`}
              {...(item.action ? { onClick: item.action } : {})}
              onMouseEnter={() => {
                setFocusedSegment(item.key);
              }}
              onMouseLeave={() => {
                setFocusedSegment(null);
              }}
              onFocus={() => {
                setFocusedSegment(item.key);
              }}
              onBlur={() => {
                setFocusedSegment(null);
              }}
            >
              <span className={`portfolio-telemetry-dot ${item.tone}`} />
              <span>{item.label}</span>
              <strong>{item.count}</strong>
              {totalWorkload > 0 && <small>{share}%</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Accessible animated shimmer skeleton card while live data loads. */
export function SkeletonList({
  label,
  rows = 3,
}: {
  label: string;
  rows?: number;
}) {
  return (
    <div className="portfolio-dash-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Loading {label}…</span>
      {Array.from({ length: rows }, (_, idx) => (
        <div
          key={idx}
          className="portfolio-skeleton-row"
          aria-hidden="true"
          style={{ '--stagger-index': idx } as CSSProperties}
        >
          <span className="portfolio-skeleton-avatar" />
          <div className="portfolio-skeleton-lines">
            <span className="portfolio-skeleton-line long" />
            <span className="portfolio-skeleton-line short" />
          </div>
          <span className="portfolio-skeleton-pill" />
        </div>
      ))}
    </div>
  );
}

/** Reveal container applying subtle staggered entry choreography. */
export function MotionPanel({
  children,
  className,
  labelledBy,
  index = 0,
}: {
  children: ReactNode;
  className?: string;
  labelledBy?: string;
  index?: number;
}) {
  return (
    <section
      className={className}
      {...(labelledBy ? { 'aria-labelledby': labelledBy } : {})}
      style={{ '--stagger-index': index } as CSSProperties}
    >
      {children}
    </section>
  );
}
