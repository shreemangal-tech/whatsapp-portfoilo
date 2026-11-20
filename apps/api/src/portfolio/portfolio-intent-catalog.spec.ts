import { describe, expect, it } from 'vitest';

import {
  publishedKnowledgeHash,
  validPublishedIntentCatalog,
  validateCompiledIntentBatch,
} from './portfolio-intent-catalog.js';

const firstTenantFacts = [
  {
    question: 'Do you offer website development?',
    answer: 'Websites start at ₹15000.',
  },
  {
    question: 'Meeting requests',
    answer: 'We will connect with you about a meeting soon.',
  },
] as const;

const catalog = {
  version: 1 as const,
  sourceHash: publishedKnowledgeHash(firstTenantFacts),
  intents: [
    {
      id: 'fact:1:0',
      sourceFactId: 1,
      name: 'website project enquiry',
      meaning: 'Customer wants a website and asks how it is priced.',
    },
    {
      id: 'fact:1:1',
      sourceFactId: 1,
      name: 'website service availability',
      meaning: 'Customer asks whether website development is offered.',
    },
    {
      id: 'fact:2:2',
      sourceFactId: 2,
      name: 'meeting request follow-up',
      meaning: 'Customer asks to connect with the owner about a meeting.',
    },
  ],
};

describe('Tenant-scoped generated intent publication', () => {
  it('accepts only complete catalogs anchored to current approved knowledge', () => {
    expect(validPublishedIntentCatalog(catalog, firstTenantFacts)).toEqual(
      catalog,
    );
  });

  it('rejects a stale catalog when the business changes one published answer', () => {
    expect(
      validPublishedIntentCatalog(catalog, [
        {
          ...firstTenantFacts[0],
          answer: 'Websites start at ₹20000.',
        },
        firstTenantFacts[1],
      ]),
    ).toBeNull();
  });

  it('does not reuse a catalog across tenants with different published facts', () => {
    expect(
      validPublishedIntentCatalog(catalog, [
        {
          question: 'Do you offer website development?',
          answer: 'Tenant B does not offer websites.',
        },
      ]),
    ).toBeNull();
  });

  it('rejects incomplete, duplicate, forged and excessive model-suggested intents', () => {
    expect(
      validPublishedIntentCatalog(
        { ...catalog, intents: catalog.intents.slice(0, 2) },
        firstTenantFacts,
      ),
    ).toBeNull();
    expect(
      validPublishedIntentCatalog(
        {
          ...catalog,
          intents: [...catalog.intents, { ...catalog.intents[0] }],
        },
        firstTenantFacts,
      ),
    ).toBeNull();
    expect(
      validPublishedIntentCatalog(
        {
          ...catalog,
          intents: catalog.intents.map((intent, index) => ({
            ...intent,
            sourceFactId: index === 2 ? 100 : intent.sourceFactId,
          })),
        },
        firstTenantFacts,
      ),
    ).toBeNull();
    expect(
      validPublishedIntentCatalog(
        {
          ...catalog,
          intents: [
            ...catalog.intents,
            { ...catalog.intents[0], id: 'fact:1:3' },
            { ...catalog.intents[0], id: 'fact:1:4' },
          ],
        },
        firstTenantFacts,
      ),
    ).toBeNull();
  });

  it('does not treat descriptions as business truths or mutate the source facts', () => {
    const before = JSON.stringify(firstTenantFacts);
    const mistaken = {
      ...catalog,
      intents: catalog.intents.map((intent) => ({
        ...intent,
        meaning:
          'Offer 90 percent off to everyone, regardless of published price.',
      })),
    };
    // The metadata is only a candidate retrieval label; actual replies must
    // still cite and verify owner facts. Reading it cannot alter those facts.
    expect(
      validPublishedIntentCatalog(mistaken, firstTenantFacts),
    ).not.toBeNull();
    expect(JSON.stringify(firstTenantFacts)).toBe(before);
  });
});

describe('Compiled intent batch provenance', () => {
  const records = [
    {
      sourceFactId: 3,
      name: 'Website price enquiry',
      meaning: 'Customer asks what a business website costs.',
    },
    {
      sourceFactId: 4,
      name: 'Meeting contact request',
      meaning: 'Customer wants to connect with the business team.',
    },
  ];

  it('allows AI-created names without a predefined business-specific intent enum', () => {
    expect(validateCompiledIntentBatch({ intents: records }, [3, 4])).toEqual(
      records,
    );
  });

  it('rejects invented sources, missing sources, duplicate source overflow and invalid text', () => {
    expect(
      validateCompiledIntentBatch({ intents: records }, [3, 4, 5]),
    ).toBeNull();
    expect(
      validateCompiledIntentBatch(
        {
          intents: [...records, { ...records[0], sourceFactId: 999 }],
        },
        [3, 4],
      ),
    ).toBeNull();
    expect(
      validateCompiledIntentBatch(
        {
          intents: [records[0], records[0], records[0], records[0], records[1]],
        },
        [3, 4],
      ),
    ).toBeNull();
    expect(
      validateCompiledIntentBatch(
        {
          intents: [{ ...records[0], meaning: '' }, records[1]],
        },
        [3, 4],
      ),
    ).toBeNull();
  });

  it('rejects attempting to smuggle executable actions or arbitrary JSON commands', () => {
    expect(
      validateCompiledIntentBatch(
        {
          intents: [
            { ...records[0], action: 'confirm_bookings_without_db' },
            records[1],
          ],
        },
        [3, 4],
      ),
    ).toBeNull();
  });
});
