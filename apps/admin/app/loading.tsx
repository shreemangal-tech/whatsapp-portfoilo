import Skeleton from '@mui/material/Skeleton';
import { MaterialPanel } from '../components/ui/material-controls';

export default function Loading() {
  return (
    <main
      className="shell"
      id="main-content"
      aria-busy="true"
      aria-live="polite"
      tabIndex={-1}
    >
      <MaterialPanel className="hero">
        <Skeleton
          component="div"
          variant="rounded"
          animation={false}
          className="skeleton skeleton-short"
        />
        <Skeleton
          component="div"
          variant="rounded"
          animation={false}
          className="skeleton skeleton-title"
        />
        <Skeleton
          component="div"
          variant="rounded"
          animation={false}
          className="skeleton skeleton-copy"
        />
        <span className="sr-only">Loading clinic operations…</span>
      </MaterialPanel>
    </main>
  );
}
