'use client';

import { MaterialInput } from './material-controls';
import { CircleAlert, Inbox, LoaderCircle } from 'lucide-react';
import { useState } from 'react';

import {
  Button,
  Field,
  PageHeader,
  PreviewSection,
  StatePanel,
  StatusBadge,
  Tabs,
} from './design-system';

export function DesignSystemPreview() {
  const [activeTab, setActiveTab] = useState('overview');

  return (
    <main className="ds-preview" id="main-content">
      <PageHeader
        actions={
          <>
            <Button variant="secondary">Secondary action</Button>
            <Button variant="primary">Primary action</Button>
          </>
        }
        description="A development-only view of the shared operational UI primitives. No patient or clinic data is loaded here."
        eyebrow="Foundation preview"
        title="Clinic reception design system"
      />

      <div className="ds-preview-grid">
        <PreviewSection title="Buttons">
          <div className="ds-preview-row">
            <Button variant="primary">Save changes</Button>
            <Button variant="secondary">Cancel</Button>
            <Button variant="quiet">View details</Button>
            <Button variant="danger">Remove</Button>
            <Button disabled>Pending</Button>
          </div>
        </PreviewSection>

        <PreviewSection title="Statuses">
          <div className="ds-preview-row">
            <StatusBadge>Pending</StatusBadge>
            <StatusBadge tone="success">Confirmed</StatusBadge>
            <StatusBadge tone="warning">Needs attention</StatusBadge>
            <StatusBadge tone="danger">Failed</StatusBadge>
            <StatusBadge tone="info">In progress</StatusBadge>
          </div>
        </PreviewSection>

        <PreviewSection title="Fields">
          <Field
            help="Use the clinic-facing display name."
            htmlFor="preview-clinic-name"
            label="Clinic name"
            required
          >
            <MaterialInput
              id="preview-clinic-name"
              defaultValue="Example Clinic"
            />
          </Field>
          <Field
            error="Enter a valid email address."
            htmlFor="preview-email"
            label="Contact email"
          >
            <MaterialInput
              id="preview-email"
              defaultValue="invalid"
              type="email"
            />
          </Field>
        </PreviewSection>

        <PreviewSection title="Tabs">
          <Tabs
            activeTab={activeTab}
            ariaLabel="Preview record sections"
            items={[
              {
                id: 'overview',
                label: 'Overview',
                panel: 'Summary information remains in the first panel.',
              },
              {
                id: 'activity',
                label: 'Activity',
                panel: 'Recent operational activity appears here.',
              },
              {
                id: 'settings',
                label: 'Settings',
                panel: 'Configuration controls appear here.',
              },
            ]}
            onChange={setActiveTab}
          />
        </PreviewSection>

        <PreviewSection title="Empty state">
          <StatePanel
            action={<Button variant="primary">Create appointment</Button>}
            description="New appointments will appear here after they are created."
            icon={<Inbox aria-hidden="true" size={24} />}
            title="No appointments yet"
          />
        </PreviewSection>

        <PreviewSection title="Error and loading states">
          <StatePanel
            action={<Button variant="secondary">Try again</Button>}
            description="The request did not complete. Existing data has not been changed."
            icon={<CircleAlert aria-hidden="true" size={24} />}
            title="Unable to load this section"
            tone="error"
          />
          <StatePanel
            description="Please wait while the latest clinic information loads."
            icon={<LoaderCircle aria-hidden="true" size={24} />}
            title="Loading clinic information"
            tone="loading"
          />
        </PreviewSection>
      </div>
    </main>
  );
}
