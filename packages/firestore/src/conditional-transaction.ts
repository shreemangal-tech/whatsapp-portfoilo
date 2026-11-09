import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type {
  DocumentData,
  DocumentReference,
  DocumentSnapshot,
  Firestore,
  Query,
} from 'firebase-admin/firestore';

class ReadConflict extends Error {}
export interface ConditionalTransactionOptions {
  /** Keep the default for ordinary domain operations; larger bounded callers need an ADR. */
  maxOperations?: number;
}
type Mutation =
  | {
      ref: DocumentReference;
      mode: 'create' | 'set' | 'update';
      data: DocumentData;
    }
  | { ref: DocumentReference; mode: 'delete' };

/** Read-version validation followed by ONE atomic conditional Firestore commit.
 * Every read is fenced, including permissions. No process-local mutex.
 * Query phantoms require a gate updated by every writer to that query's domain.
 */
export class ConditionalTransaction {
  private readonly reads = new Map<string, DocumentSnapshot>();
  private readonly mutations = new Map<string, Mutation>();
  private readonly queryGates = new Set<string>();
  private readonly operationLimit: number;
  constructor(
    private readonly db: Firestore,
    options: ConditionalTransactionOptions = {},
  ) {
    this.operationLimit = options.maxOperations ?? 450;
    if (
      !Number.isSafeInteger(this.operationLimit) ||
      this.operationLimit < 1 ||
      this.operationLimit > 1250
    )
      throw new Error('TRANSACTION_OPERATION_LIMIT_INVALID');
  }
  /** Cached domain readers must obey the same read-before-write boundary. */
  assertReadable(): void {
    if (this.mutations.size) throw new Error('TRANSACTION_READ_AFTER_WRITE');
  }
  async get(ref: DocumentReference): Promise<DocumentSnapshot> {
    if (this.mutations.size) throw new Error('TRANSACTION_READ_AFTER_WRITE');
    const cached = this.reads.get(ref.path);
    if (cached !== undefined) return cached;
    const snapshot = await ref.get();
    this.remember(snapshot);
    return snapshot;
  }
  async getAll(...refs: DocumentReference[]): Promise<DocumentSnapshot[]> {
    if (this.mutations.size) throw new Error('TRANSACTION_READ_AFTER_WRITE');
    const missing = refs.filter((ref) => !this.reads.has(ref.path));
    if (missing.length)
      for (const snapshot of await this.db.getAll(...missing))
        this.remember(snapshot);
    return refs.map((ref) => {
      const snapshot = this.reads.get(ref.path);
      if (snapshot === undefined) throw new Error('TRANSACTION_READ_MISSING');
      return snapshot;
    });
  }
  async query(query: Query, gate: DocumentReference) {
    if (this.mutations.size) throw new Error('TRANSACTION_READ_AFTER_WRITE');
    if (!this.reads.has(gate.path)) throw new Error('QUERY_GATE_NOT_READ');
    this.queryGates.add(gate.path);
    const snapshot = await query.get();
    for (const document of snapshot.docs) this.remember(document);
    return snapshot;
  }
  /** Entire query payload is protected by a gate changed by EVERY field writer.
   * Unlike query(), result documents are not individually added to the commit.
   * Only use for domains with a complete gate-writer invariant (ADR034).
   */
  async gatedSnapshot(query: Query, gate: DocumentReference) {
    if (this.mutations.size) throw new Error('TRANSACTION_READ_AFTER_WRITE');
    if (!this.reads.has(gate.path)) throw new Error('QUERY_GATE_NOT_READ');
    this.queryGates.add(gate.path);
    return query.get();
  }
  /** Aggregate counts use the same mandatory writer gate, avoiding an unbounded read set. */
  async count(query: Query, gate: DocumentReference): Promise<number> {
    if (this.mutations.size) throw new Error('TRANSACTION_READ_AFTER_WRITE');
    if (!this.reads.has(gate.path)) throw new Error('QUERY_GATE_NOT_READ');
    this.queryGates.add(gate.path);
    return (await query.count().get()).data().count;
  }
  /** A fresh query may see newer rows than its cached gate/counter. Before
   * surfacing a callback rejection, retry if any observed dependency changed.
   * This only reads: rejected attempts must NEVER publish their staged writes.
   * Successful mutations still use one atomic conditional commit below.
   */
  async readsChanged(): Promise<boolean> {
    const before = [...this.reads.values()];
    if (!before.length) return false;
    const after = new Map(
      (await this.db.getAll(...before.map((doc) => doc.ref))).map((doc) => [
        doc.ref.path,
        doc,
      ]),
    );
    for (const previous of before) {
      const current = after.get(previous.ref.path);
      if (!current) throw new Error('TRANSACTION_READ_MISSING');
      if (current.exists !== previous.exists) return true;
      if (previous.exists) {
        if (!current.updateTime || !previous.updateTime)
          throw new Error('TRANSACTION_VERSION_MISSING');
        if (!previous.updateTime.isEqual(current.updateTime)) return true;
      }
    }
    return false;
  }
  create(ref: DocumentReference, data: DocumentData): void {
    this.mutations.set(ref.path, { ref, data, mode: 'create' });
  }
  set(ref: DocumentReference, data: DocumentData): void {
    this.mutations.set(ref.path, { ref, data, mode: 'set' });
  }
  update(ref: DocumentReference, data: DocumentData): void {
    const previous = this.mutations.get(ref.path);
    if (previous !== undefined && previous.mode !== 'delete') {
      this.mutations.set(ref.path, {
        ...previous,
        data: { ...previous.data, ...data },
      });
    } else {
      this.mutations.set(ref.path, { ref, data, mode: 'update' });
    }
  }
  delete(ref: DocumentReference): void {
    this.mutations.set(ref.path, { ref, mode: 'delete' });
  }
  async commit(): Promise<void> {
    if (!this.mutations.size) return;
    for (const gate of this.queryGates)
      if (!this.mutations.has(gate)) throw new Error('QUERY_GATE_NOT_WRITTEN');
    const unread = [...this.mutations.values()]
      .filter((m) => !this.reads.has(m.ref.path))
      .map((m) => m.ref);
    if (unread.length)
      for (const snapshot of await this.db.getAll(...unread))
        this.remember(snapshot);
    if (this.reads.size > this.operationLimit)
      throw new Error('TRANSACTION_TOO_LARGE');
    const batch = this.db.batch();
    const fence = randomUUID();
    let operations = 0;
    for (const snapshot of this.reads.values()) {
      operations += 1;
      const mutation = this.mutations.get(snapshot.ref.path);
      const version = snapshot.updateTime;
      if (snapshot.exists && version === undefined)
        throw new Error('TRANSACTION_VERSION_MISSING');
      const precondition =
        version === undefined ? { exists: false } : { lastUpdateTime: version };
      if (mutation === undefined) {
        if (version !== undefined)
          batch.update(snapshot.ref, { _commitFence: fence }, precondition);
        else batch.delete(snapshot.ref, precondition);
      } else if (mutation.mode === 'delete') {
        batch.delete(mutation.ref, precondition);
      } else if (mutation.mode === 'create' || !snapshot.exists) {
        if (mutation.mode === 'update' && !snapshot.exists)
          throw new Error('TRANSACTION_DOCUMENT_NOT_FOUND');
        batch.create(mutation.ref, mutation.data);
      } else if (mutation.mode === 'set') {
        operations += 1;
        batch.delete(mutation.ref, precondition);
        batch.create(mutation.ref, mutation.data);
      } else {
        batch.update(mutation.ref, mutation.data, precondition);
      }
    }
    if (operations > this.operationLimit)
      throw new Error('TRANSACTION_TOO_LARGE');
    await batch.commit();
  }
  private remember(snapshot: DocumentSnapshot): void {
    const old = this.reads.get(snapshot.ref.path);
    if (
      old !== undefined &&
      (old.exists !== snapshot.exists ||
        (old.updateTime !== undefined &&
          !old.updateTime.isEqual(snapshot.updateTime ?? old.updateTime)))
    )
      throw new ReadConflict();
    this.reads.set(snapshot.ref.path, snapshot);
  }
}
export async function conditionalTransaction<T>(
  db: Firestore,
  callback: (tx: ConditionalTransaction) => Promise<T>,
  options: ConditionalTransactionOptions = {},
): Promise<T> {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const tx = new ConditionalTransaction(db, options);
    let callbackCompleted = false;
    try {
      const result = await callback(tx);
      callbackCompleted = true;
      await tx.commit();
      return result;
    } catch (error: unknown) {
      let conflict =
        error instanceof ReadConflict ||
        (typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          [6, 9, 10].includes(Number(error.code)));
      if (!conflict && !callbackCompleted) conflict = await tx.readsChanged();
      if (!conflict) throw error;
      if (attempt === 63) throw new Error('FIRESTORE_CONTENTION_EXHAUSTED');
      await setTimeout(
        Math.random() * Math.min(2_000, 20 * 2 ** Math.min(attempt, 7)),
      );
    }
  }
  throw new Error('FIRESTORE_CONTENTION_EXHAUSTED');
}
