import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { conditionalTransaction } from '@clinic/firestore';
import type { SecretBox } from '@clinic/security';
import { z } from 'zod';
import {
  credentialMailSchema,
  credentialTokenSchema,
  eligibleOwnerCredential,
  ownerClinicIds,
} from './owner-credentials.service.js';
import { identityKey } from './auth-session.service.js';
import { userRecordSchema } from './identity-record.js';

export interface CredentialMailProvider {
  send(input: {
    email: string;
    name: string;
    token: string;
    purpose: 'activation' | 'reset';
    idempotencyKey: string;
  }): Promise<void>;
}
export class CredentialMailService {
  constructor(
    private readonly db: Firestore,
    private readonly box: SecretBox,
    private readonly provider: CredentialMailProvider,
    private readonly now = () => new Date(),
  ) {}
  async deliver(digest: string): Promise<void> {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('MAIL_JOB_ID_INVALID');
    const ref = this.db.doc(`credentialMail/${digest}`);
    const leaseId = randomUUID();
    const claimed = await conditionalTransaction(this.db, async (tx) => {
      const snapshot = await tx.get(ref);
      const job = credentialMailSchema.safeParse(snapshot.data());
      if (!job.success) {
        if (snapshot.exists)
          tx.update(ref, {
            status: 'FAILED',
            failureCode: 'MAIL_JOB_INVALID',
            ciphertext: null,
          });
        return null;
      }
      if (
        !['PENDING', 'SENDING'].includes(job.data.status) ||
        Date.parse(job.data.nextAttemptAt) > this.now().getTime()
      )
        return null;
      if (
        job.data.leaseUntil !== null &&
        Date.parse(job.data.leaseUntil) > this.now().getTime()
      )
        return null;
      const [tokenDoc, gateDoc, userDoc] = await tx.getAll(
        this.db.doc(`ownerCredentialTokens/${digest}`),
        this.db.doc(`ownerCredentialGates/${job.data.uid}`),
        this.db.doc(`users/${job.data.uid}`),
      );
      const token = credentialTokenSchema.safeParse(tokenDoc?.data());
      const user = userRecordSchema.safeParse(userDoc?.data());
      if (
        !token.success ||
        !user.success ||
        token.data.uid !== job.data.uid ||
        token.data.purpose !== job.data.purpose ||
        token.data.usedAt !== null ||
        Date.parse(token.data.expiresAt) <= this.now().getTime() ||
        gateDoc?.data()?.[job.data.purpose] !== digest ||
        user.data.credentialVersion !== token.data.credentialVersion ||
        user.data.profile.email !== token.data.email
      ) {
        tx.update(ref, {
          status: 'SUPERSEDED',
          ciphertext: null,
          leaseId: null,
          leaseUntil: null,
        });
        return null;
      }
      const owners = await ownerClinicIds(this.db, tx, job.data.uid, user.data);
      if (
        !eligibleOwnerCredential(job.data.purpose, user.data) ||
        owners.length === 0
      ) {
        tx.update(ref, {
          status: 'SUPERSEDED',
          ciphertext: null,
          leaseId: null,
          leaseUntil: null,
        });
        return null;
      }
      const claim = await tx.get(
        this.db.doc(`identityLookup/${identityKey('email', token.data.email)}`),
      );
      if (claim.data()?.uid !== job.data.uid) {
        tx.update(ref, {
          status: 'SUPERSEDED',
          ciphertext: null,
          leaseId: null,
          leaseUntil: null,
        });
        return null;
      }
      if (job.data.attempts >= 5) {
        tx.update(ref, {
          status: 'FAILED',
          ciphertext: null,
          failureCode: 'MAIL_RETRY_EXHAUSTED',
          leaseId: null,
          leaseUntil: null,
        });
        return null;
      }
      tx.update(ref, {
        status: 'SENDING',
        attempts: job.data.attempts + 1,
        leaseId,
        leaseUntil: new Date(this.now().getTime() + 60_000).toISOString(),
        nextAttemptAt: new Date(this.now().getTime() + 60_000).toISOString(),
      });
      return job.data;
    });
    if (claimed === null) return;
    let succeeded = false;
    try {
      const payload = z
        .object({
          email: z.email(),
          name: z.string(),
          token: z.string(),
          purpose: z.enum(['activation', 'reset']),
        })
        .parse(
          JSON.parse(
            this.box.open(claimed.ciphertext ?? '', digest),
          ) as unknown,
        );
      const user = userRecordSchema.parse(
        (await this.db.doc(`users/${claimed.uid}`).get()).data(),
      );
      if (
        payload.email !== user.profile.email ||
        payload.purpose !== claimed.purpose
      )
        throw new Error('STALE_MAIL_PAYLOAD');
      await this.provider.send({
        ...payload,
        idempotencyKey: `owner-${digest}`,
      });
      succeeded = true;
    } catch {
      /* Persist sanitized failure only; provider errors may contain secrets. */
    }
    await conditionalTransaction(this.db, async (tx) => {
      const current = credentialMailSchema.safeParse(
        (await tx.get(ref)).data(),
      );
      if (
        !current.success ||
        current.data.leaseId !== leaseId ||
        current.data.status !== 'SENDING'
      )
        return;
      const exhausted = current.data.attempts >= 5;
      tx.update(ref, {
        status: succeeded ? 'SENT' : exhausted ? 'FAILED' : 'PENDING',
        ciphertext: succeeded || exhausted ? null : current.data.ciphertext,
        leaseId: null,
        leaseUntil: null,
        failureCode: succeeded ? null : 'MAIL_DELIVERY_FAILED',
        attemptedAt: this.now().toISOString(),
        nextAttemptAt: new Date(
          this.now().getTime() +
            Math.min(3600, 30 * 2 ** current.data.attempts) * 1000,
        ).toISOString(),
      });
    });
  }
  async drain(): Promise<void> {
    const jobs = await this.db
      .collection('credentialMail')
      .where('status', 'in', ['PENDING', 'SENDING'])
      .where('nextAttemptAt', '<=', this.now().toISOString())
      .orderBy('nextAttemptAt')
      .limit(50)
      .get();
    for (const job of jobs.docs) await this.deliver(job.id);
  }
}

export class ResendCredentialMailProvider implements CredentialMailProvider {
  constructor(
    private readonly key: string,
    private readonly from: string,
    private readonly adminUrl: string,
  ) {
    const url = new URL(adminUrl);
    if (
      !key.trim() ||
      !from.trim() ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      url.search
    )
      throw new Error('MAIL_CONFIGURATION_INVALID');
  }
  async send(
    input: Parameters<CredentialMailProvider['send']>[0],
  ): Promise<void> {
    const fragment =
      input.purpose === 'activation' ? 'owner-activate' : 'reset-password';
    const url = `${this.adminUrl.replace(/\/$/, '')}/#${fragment}=${encodeURIComponent(input.token)}`;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.key}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': input.idempotencyKey,
      },
      body: JSON.stringify({
        from: this.from,
        to: [input.email],
        subject:
          input.purpose === 'activation'
            ? 'Activate your clinic owner account'
            : 'Reset your clinic owner password',
        text: `Hello ${input.name},\n\n${input.purpose === 'activation' ? 'Verify your email and create your password' : 'Create a new password'}:\n${url}\n\nThis link can be used once.`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error('MAIL_DELIVERY_FAILED');
  }
}
