'use client';

import {
  MaterialButton,
  MaterialPanel,
} from '../components/ui/material-controls';
export default function ErrorPage({ reset }: Readonly<{ reset: () => void }>) {
  return (
    <main className="shell" id="main-content" tabIndex={-1}>
      <MaterialPanel className="state-panel" role="alert">
        <p className="eyebrow">Application error</p>
        <h1>We could not load clinic operations.</h1>
        <p>
          Try loading this screen again. If you were saving changes, check their
          status before retrying.
        </p>
        <MaterialButton
          className="primary-button"
          onClick={reset}
          type="button"
        >
          Try again
        </MaterialButton>
      </MaterialPanel>
    </main>
  );
}
