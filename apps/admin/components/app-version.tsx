import { formatAppRelease, runningAppRelease } from '../lib/app-version';

export function AppVersion({
  className = '',
  release = runningAppRelease,
}: {
  className?: string;
  release?: string | null;
}) {
  const build = formatAppRelease(release ?? undefined);

  return (
    <div
      role="group"
      aria-label={`Running app build: ${build ?? 'unavailable'}`}
      className={`app-version ${className}`.trim()}
    >
      <span>Running build</span>
      {build === null ? <span>Unavailable</span> : <code>{build}</code>}
    </div>
  );
}
