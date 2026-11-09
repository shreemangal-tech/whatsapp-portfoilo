'use client';

import { MaterialPanel } from '../ui/material-controls';
import { MaterialButton } from '../ui/material-controls';
import { Component, type ErrorInfo, type ReactNode } from 'react';

export class DoctorPanelErrorBoundary extends Component<
  { children: ReactNode; onClose: () => void },
  { failed: boolean; resetKey: number }
> {
  override state = { failed: false, resetKey: 0 };
  static getDerivedStateFromError(): Partial<{ failed: boolean }> {
    return { failed: true };
  }
  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    /* The global reporter captures uncaught runtime details. */
  }
  override render(): ReactNode {
    if (this.state.failed)
      return (
        <MaterialPanel className="doctor-panel-error-v2" role="alert">
          <h3>Couldn't load working hours.</h3>
          <p>Your saved doctor data is unchanged.</p>
          <div>
            <MaterialButton
              variant="contained"
              color="primary"
              className="primary-action-button"
              type="button"
              onClick={() => {
                this.setState(({ resetKey }) => ({
                  failed: false,
                  resetKey: resetKey + 1,
                }));
              }}
            >
              Try again
            </MaterialButton>
            <MaterialButton
              variant="outlined"
              color="secondary"
              className="secondary-button"
              type="button"
              onClick={this.props.onClose}
            >
              Close
            </MaterialButton>
          </div>
        </MaterialPanel>
      );
    return <div key={this.state.resetKey}>{this.props.children}</div>;
  }
}
