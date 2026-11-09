import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { Argon2PasswordHasher } from '@clinic/security';

async function deleteIdentity(auth, uid) {
  try {
    await auth.deleteUser(uid);
  } catch (error) {
    if (error?.code !== 'auth/user-not-found') throw error;
  }
}

// Real exported HTTP Function, isolated emulator identities, no mail provider.
export async function accountRuntimeSmoke(root, firebase) {
  const db = getFirestore(firebase);
  const auth = getAuth(firebase);
  const uid = randomUUID();
  const clinicId = randomUUID();
  const identifier = `runtime-${uid}`;
  const password = `Temporary-${randomUUID()}`;
  const replacement = `Replacement-${randomUUID()}`;
  const lookup = db.doc(
    'identityLookup/' +
      createHash('sha256')
        .update(JSON.stringify(['loginId', identifier]))
        .digest('hex'),
  );
  const cookie = (response) =>
    (response.headers.get('set-cookie') ?? '').split(';')[0];
  const call = (path, { body, token, refresh, origin } = {}) =>
    globalThis.fetch(root + '/api/v1/auth/' + path, {
      method: path === 'me' ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(refresh ? { Cookie: refresh } : {}),
        ...(origin ? { Origin: origin } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: globalThis.AbortSignal.timeout(25_000),
    });
  try {
    await auth.createUser({ uid });
    const batch = db.batch();
    batch.create(db.doc(`users/${uid}`), {
      profile: {
        id: uid,
        name: 'Synthetic runtime account',
        email: null,
        loginId: identifier,
        platformRole: null,
        mustChangePassword: true,
      },
      status: 'ACTIVE',
      validAfterSeconds: 0,
      credentialVersion: 0,
      passwordHash: await new Argon2PasswordHasher().hash(password),
      emailVerifiedAt: null,
      membershipClinics: [clinicId],
    });
    batch.create(lookup, { uid });
    batch.create(db.doc(`clinics/${clinicId}`), {
      status: 'ACTIVE',
      deletedAt: null,
    });
    batch.create(db.doc(`clinics/${clinicId}/members/${uid}`), {
      id: randomUUID(),
      userId: uid,
      role: 'RECEPTIONIST',
      status: 'ACTIVE',
      overrides: [],
      doctorId: null,
    });
    await batch.commit();

    const first = await call('login', { body: { identifier, password } });
    assert.equal(first.status, 200, 'Actual Function account login');
    const login = await first.json();
    assert.equal(login.user.mustChangePassword, true);
    assert.ok(!JSON.stringify(login).includes(password));
    assert.match(first.headers.get('set-cookie') ?? '', /HttpOnly/);
    assert.match(first.headers.get('set-cookie') ?? '', /SameSite=Strict/);
    const second = await call('login', { body: { identifier, password } });
    assert.equal(second.status, 200);
    const other = await second.json();
    assert.equal((await call('me', { token: login.accessToken })).status, 403);
    assert.equal(
      (
        await call('change-password', {
          token: login.accessToken,
          body: { password: replacement },
        })
      ).status,
      200,
    );
    const me = await call('me', { token: login.accessToken });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).mustChangePassword, false);
    assert.equal((await call('me', { token: other.accessToken })).status, 401);
    assert.equal(
      (await call('refresh', { refresh: cookie(second) })).status,
      401,
    );
    const refreshed = await call('refresh', { refresh: cookie(first) });
    assert.equal(refreshed.status, 200);
    assert.equal(
      (await call('refresh', { refresh: cookie(first) })).status,
      401,
    );
    assert.equal(
      (
        await call('logout', {
          refresh: cookie(refreshed),
          origin: 'https://foreign.example.invalid',
        })
      ).status,
      403,
    );
    const token = (await refreshed.json()).accessToken;
    assert.equal((await call('me', { token })).status, 200);
    assert.equal(
      (await call('logout', { refresh: cookie(refreshed) })).status,
      204,
    );
    assert.equal((await call('me', { token })).status, 401);
    assert.equal(
      (await call('refresh', { refresh: cookie(refreshed) })).status,
      401,
    );
    assert.equal(
      (await call('login', { body: { identifier, password } })).status,
      401,
    );
  } finally {
    const sessions = await db
      .collection('authSessions')
      .where('uid', '==', uid)
      .get();
    for (const session of sessions.docs) await session.ref.delete();
    await db.recursiveDelete(db.doc(`clinics/${clinicId}`));
    await db.doc(`users/${uid}`).delete();
    await lookup.delete();
    await deleteIdentity(auth, uid);
  }
}
