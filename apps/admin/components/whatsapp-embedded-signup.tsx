'use client';

import { MaterialPanel } from './ui/material-controls';
import { MaterialButton } from './ui/material-controls';
import {
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  embeddedSignupSessionSchema,
  whatsappConnectionSchema,
  type PlatformClinic,
} from '@clinic/contracts';

import { apiRequest, errorMessage } from '../lib/api-client';
import {
  embeddedSignupErrorMessage,
  isEmbeddedSignupSessionFresh,
  prepareEmbeddedSignup,
  runEmbeddedSignup,
  type PreparedEmbeddedSignup,
} from '../lib/meta-embedded-signup';

type SignupPhase = 'idle' | 'preparing' | 'opening' | 'connecting';

export function WhatsAppEmbeddedSignup({
  clinic,
  businessOwner = false,
  portfolio = false,
  onStatusRefresh,
  token,
}: {
  clinic: Pick<PlatformClinic, 'id' | 'whatsappStatus'>;
  businessOwner?: boolean;
  portfolio?: boolean;
  onStatusRefresh: () => void;
  token: string;
}) {
  const [phase, setPhase] = useState<SignupPhase>('idle');
  const [error, setError] = useState('');
  const [configurationBlocked, setConfigurationBlocked] = useState(false);
  const [notice, setNotice] = useState('');
  const [prepared, setPrepared] = useState<PreparedEmbeddedSignup | null>(null);
  const attemptRef = useRef<AbortController | null>(null);
  const preparationRef = useRef<AbortController | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const currentClinicIdRef = useRef(clinic.id);
  currentClinicIdRef.current = clinic.id;

  useEffect(() => {
    setConfigurationBlocked(false);
    if (
      clinic.whatsappStatus === 'CONNECTED' ||
      clinic.whatsappStatus === 'PENDING'
    ) {
      setPrepared(null);
      setPhase('idle');
      setError('');
      setNotice('');
      return;
    }
    const controller = new AbortController();
    preparationRef.current?.abort();
    preparationRef.current = controller;
    setPrepared(null);
    setPhase('preparing');
    setError('');
    setNotice('');
    void prepare(clinic.id, token, controller);
    return () => {
      controller.abort();
      attemptRef.current?.abort();
      attemptRef.current = null;
    };
  }, [businessOwner, clinic.id, clinic.whatsappStatus, token]);

  async function prepare(
    clinicId: string,
    accessToken: string,
    controller: AbortController,
  ): Promise<void> {
    try {
      const session = await apiRequest(
        businessOwner
          ? '/whatsapp/connection/signup-session'
          : `/platform/clinics/${clinicId}/whatsapp/signup-session`,
        embeddedSignupSessionSchema,
        {
          method: 'POST',
          signal: controller.signal,
          token: accessToken,
          ...(businessOwner ? { clinicId } : {}),
        },
      );
      assertCurrentAttempt(clinicId, currentClinicIdRef.current, controller);
      const nextPrepared = await prepareEmbeddedSignup(session);
      assertCurrentAttempt(clinicId, currentClinicIdRef.current, controller);
      setPrepared(nextPrepared);
      setPhase('idle');
      const refreshIn = Math.max(
        0,
        new Date(session.expiresAt).getTime() - Date.now() - 15_000,
      );
      window.setTimeout(() => {
        if (preparationRef.current !== controller || controller.signal.aborted)
          return;
        const refreshController = new AbortController();
        controller.abort();
        preparationRef.current = refreshController;
        setPrepared(null);
        setPhase('preparing');
        void prepare(clinicId, accessToken, refreshController);
      }, refreshIn);
    } catch (reason: unknown) {
      if (controller.signal.aborted) return;
      setPrepared(null);
      setPhase('idle');
      const clientMessage = embeddedSignupErrorMessage(reason);
      const message = clientMessage ?? errorMessage(reason);
      const blocked =
        /not configured for this platform|meta.assets.missing|embedded signup.*not configured/i.test(
          message,
        );
      setConfigurationBlocked(blocked);
      setError(
        blocked
          ? businessOwner
            ? 'WhatsApp provider setup is incomplete. Please contact your service provider to finish configuration.'
            : 'Platform Meta Embedded Signup configuration is incomplete. Configure the Meta app, signup configuration, and callback settings before trying again.'
          : message,
      );
    }
  }

  function start(): void {
    if (configurationBlocked) return;
    const clinicId = clinic.id;
    const currentPrepared = prepared;
    if (
      currentPrepared === null ||
      !isEmbeddedSignupSessionFresh(currentPrepared.session, 0)
    ) {
      const preparation = new AbortController();
      preparationRef.current?.abort();
      preparationRef.current = preparation;
      setPrepared(null);
      setPhase('preparing');
      void prepare(clinicId, token, preparation);
      return;
    }
    const controller = new AbortController();
    preparationRef.current?.abort();
    preparationRef.current = null;
    attemptRef.current?.abort();
    attemptRef.current = controller;
    setPrepared(null);
    setPhase('opening');
    setError('');
    setConfigurationBlocked(false);
    setNotice('');
    // runEmbeddedSignup invokes FB.login synchronously before returning.
    const resultPromise = runEmbeddedSignup(currentPrepared, {
      signal: controller.signal,
    });
    void resultPromise
      .then(async (result) => {
        try {
          assertCurrentAttempt(
            clinicId,
            currentClinicIdRef.current,
            controller,
          );
          setPhase('connecting');
          const connection = await apiRequest(
            businessOwner
              ? '/whatsapp/connection/complete-signup'
              : `/platform/clinics/${clinicId}/whatsapp/complete-signup`,
            whatsappConnectionSchema,
            {
              body: {
                code: result.code,
                phoneNumberId: result.phoneNumberId,
                state: currentPrepared.session.state,
                wabaId: result.wabaId,
              },
              ...(businessOwner ? { clinicId } : {}),
              method: 'POST',
              signal: controller.signal,
              token,
            },
          );
          assertCurrentAttempt(
            clinicId,
            currentClinicIdRef.current,
            controller,
          );
          setNotice(
            connection.connectionStatus === 'CONNECTED'
              ? 'WhatsApp connected.'
              : 'WhatsApp setup is still pending. Refresh the status after the callback is verified.',
          );
          onStatusRefresh();
        } catch (reason: unknown) {
          if (controller.signal.aborted) return;
          const clientMessage = embeddedSignupErrorMessage(reason);
          setError(clientMessage ?? errorMessage(reason));
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        const clientMessage = embeddedSignupErrorMessage(reason);
        setError(clientMessage ?? errorMessage(reason));
      })
      .finally(() => {
        if (attemptRef.current === controller) {
          attemptRef.current = null;
          const preparation = new AbortController();
          preparationRef.current?.abort();
          preparationRef.current = preparation;
          setPhase('preparing');
          void prepare(clinicId, token, preparation);
          window.setTimeout(() => buttonRef.current?.focus(), 0);
        }
      });
  }

  const connected = clinic.whatsappStatus === 'CONNECTED';
  const pending = clinic.whatsappStatus === 'PENDING';
  const busy = phase !== 'idle';
  const actionLabel =
    clinic.whatsappStatus === 'ERROR'
      ? 'Reconnect WhatsApp'
      : clinic.whatsappStatus === 'DISABLED'
        ? 'Restart WhatsApp setup'
        : 'Connect WhatsApp';
  const phaseLabel =
    phase === 'preparing'
      ? 'Preparing WhatsApp setup…'
      : phase === 'opening'
        ? 'Opening Meta setup…'
        : 'Connecting WhatsApp…';

  return (
    <MaterialPanel className="clinic-detail-section whatsapp-connect-panel">
      <div className="clinic-detail-section-heading">
        <div>
          <span className="detail-icon">
            {connected ? (
              <CheckCircle2 aria-hidden="true" size={20} />
            ) : (
              <CircleAlert aria-hidden="true" size={20} />
            )}
          </span>
          <div>
            <h2>WhatsApp connection</h2>
            <p>
              {connected
                ? businessOwner || portfolio
                  ? 'WhatsApp is connected for this business.'
                  : 'WhatsApp is connected for this clinic.'
                : pending
                  ? 'Meta setup has started but is not connected yet.'
                  : `Connect this ${businessOwner || portfolio ? 'business' : 'clinic'} securely through Meta.`}
            </p>
          </div>
        </div>
        {!connected && !pending && (
          <MaterialButton
            variant="contained"
            color="primary"
            className="primary-action-button"
            disabled={busy || configurationBlocked}
            onClick={start}
            ref={buttonRef}
            type="button"
          >
            {busy && (
              <LoaderCircle aria-hidden="true" className="spin" size={17} />
            )}
            {busy
              ? phaseLabel
              : configurationBlocked
                ? 'Provider setup needed'
                : prepared === null
                  ? 'Try again'
                  : actionLabel}
          </MaterialButton>
        )}
        {pending && (
          <MaterialButton
            variant="outlined"
            color="secondary"
            className="secondary-action-button"
            onClick={onStatusRefresh}
            ref={buttonRef}
            type="button"
          >
            <RefreshCw aria-hidden="true" size={16} />
            Refresh status
          </MaterialButton>
        )}
      </div>
      <div aria-live="polite" aria-atomic="true">
        {error !== '' && (
          <div className="inline-error" role="alert">
            <CircleAlert aria-hidden="true" size={17} /> {error}
          </div>
        )}
        {configurationBlocked && (
          <p className="settings-v2-notice attention" role="status">
            {businessOwner
              ? 'Ask your platform provider to resolve this before retrying. You can return to this page later.'
              : 'Admin action: verify Meta App ID, Embedded Signup Config ID, callback URL and webhook configuration. Reload after fixing the platform configuration.'}
          </p>
        )}
        {notice !== '' && <div className="success-banner">{notice}</div>}
      </div>
    </MaterialPanel>
  );
}

function assertCurrentAttempt(
  attemptClinicId: string,
  currentClinicId: string,
  controller: AbortController,
): void {
  if (controller.signal.aborted || attemptClinicId !== currentClinicId) {
    controller.abort();
    throw new DOMException('The selected clinic changed.', 'AbortError');
  }
}
