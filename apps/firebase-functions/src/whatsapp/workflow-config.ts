import { WorkflowGrants } from './workflow-grants.js';

/** Separate signing authority; never reuse a provider token or encryption key. */
export function firebaseWorkflowGrants(
  env: NodeJS.ProcessEnv,
  liveProvider: boolean,
) {
  const key = env.FIREBASE_WORKFLOW_SIGNING_KEY;
  if (key === undefined) {
    if (liveProvider) throw new Error('WORKFLOW_SIGNING_KEY_REQUIRED');
    return null;
  }
  if (!/^[a-fA-F0-9]{64}$/.test(key))
    throw new Error('WORKFLOW_SIGNING_KEY_INVALID');
  return new WorkflowGrants(Buffer.from(key, 'hex'));
}
