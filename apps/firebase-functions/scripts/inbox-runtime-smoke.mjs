import assert from 'node:assert/strict';
import {
  conversationDetailSchema,
  conversationMessageSchema,
  conversationSummarySchema,
} from '@clinic/contracts';

export async function inboxRuntimeSmoke(root, headers, call, id, userId) {
  const path = '/api/v1/conversations/' + id;
  const list = await call('/api/v1/conversations');
  assert.ok(list.some((row) => conversationSummarySchema.parse(row).id === id));
  const detail = conversationDetailSchema.parse(await call(path));
  assert.equal(detail.id, id);
  const messages = await call(path + '/messages');
  assert.ok(messages.length > 0);
  messages.forEach((row) => conversationMessageSchema.parse(row));
  assert.ok(
    messages.every((row) => !Object.hasOwn(row, 'providerPayloadJson')),
  );
  assert.ok(
    messages.some(
      (row) => row.direction === 'OUTBOUND' && row.status === 'READ',
    ),
  );
  const assignees = await call('/api/v1/conversations/assignees');
  assert.ok(assignees.some((row) => row.id === userId));
  assert.equal(
    (await call(path + '/assign', 'POST', { userId }, 201)).assignedUserId,
    userId,
  );
  const controller = new globalThis.AbortController();
  try {
    const response = await globalThis.fetch(
      root + '/api/v1/conversations/events',
      {
        headers,
        signal: globalThis.AbortSignal.any([
          controller.signal,
          globalThis.AbortSignal.timeout(10000),
        ]),
      },
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const reader = response.body.getReader(),
      decoder = new globalThis.TextDecoder();
    let initial = '';
    while (!initial.includes('CONVERSATION_UPDATED')) {
      const chunk = await reader.read();
      assert.ok(!chunk.done, 'Initial Inbox invalidation');
      initial += decoder.decode(chunk.value);
    }
    assert.ok(initial.includes('CONNECTED'));
    await call(path + '/read', 'POST', {}, 201);
    assert.equal((await call(path)).unreadCount, 0);
    let update = '';
    while (!update.includes('CONVERSATION_UPDATED')) {
      const chunk = await reader.read();
      assert.ok(!chunk.done, 'Inbox invalidation after unread mutation');
      update += decoder.decode(chunk.value);
    }
    assert.ok(!update.includes(detail.patient.whatsappE164));
    await reader.cancel();
  } finally {
    controller.abort();
  }
}
