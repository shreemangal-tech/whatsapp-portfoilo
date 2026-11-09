import {
  MaterialPanel,
  MaterialRouteLink,
} from '../components/ui/material-controls';

export default function NotFound() {
  return (
    <main className="shell" id="main-content" tabIndex={-1}>
      <MaterialPanel className="state-panel">
        <p className="eyebrow">404</p>
        <h1>This screen does not exist.</h1>
        <MaterialRouteLink className="primary-button" href="/">
          Return home
        </MaterialRouteLink>
      </MaterialPanel>
    </main>
  );
}
