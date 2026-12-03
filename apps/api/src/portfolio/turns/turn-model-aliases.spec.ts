import { describe, expect, it } from 'vitest';
import { TurnModelAliases } from './turn-model-aliases.js';

describe('turn-scoped model reference aliases', () => {
  it('identifies the same selected slot in the workflow and the list the model can act on', () => {
    const aliases = new TurnModelAliases();
    const slot = 'slot:' + 'c'.repeat(32);
    const encoded = aliases.encode({
      workflowText: JSON.stringify({ activeSlotRefs: [slot] }),
      offeredSlots: [{ slotRef: slot }],
    });
    expect(encoded).toEqual({
      workflowText: JSON.stringify({ activeSlotRefs: ['ref_1'] }),
      offeredSlots: [{ slotRef: 'ref_1' }],
    });
    expect(aliases.decode({ slotRef: 'ref_1' })).toEqual({ slotRef: slot });
  });
  it('translates exact structured references and restores only known aliases', () => {
    const aliases = new TurnModelAliases();
    const span = 'a'.repeat(64);
    const read = 'availability:' + 'b'.repeat(64);
    const slot = 'slot:' + 'c'.repeat(32);
    const encoded = aliases.encode({
      spans: [{ id: span, text: 'Check my meeting' }],
      requiredEvidenceBySpan: { [span]: [read] },
      readResults: [{ evidenceId: read, localSlots: [{ slotRef: slot }] }],
    });
    expect(JSON.stringify(encoded)).not.toContain(span);
    expect(JSON.stringify(encoded)).not.toContain(read);
    expect(JSON.stringify(encoded)).not.toContain(slot);
    expect(encoded).toEqual({
      spans: [{ id: 'ref_1', text: 'Check my meeting' }],
      requiredEvidenceBySpan: { ref_1: ['ref_2'] },
      readResults: [
        { evidenceId: 'ref_2', localSlots: [{ slotRef: 'ref_3' }] },
      ],
    });
    expect(
      aliases.decode({
        units: [
          {
            id: 'unit',
            spanIds: ['ref_1'],
            evidenceIds: ['ref_2', 'ref_999'],
            offeredSlotRefs: ['ref_3'],
            text: 'ref_1 is literal customer text',
          },
        ],
      }),
    ).toEqual({
      units: [
        {
          id: 'unit',
          spanIds: [span],
          evidenceIds: [read, 'ref_999'],
          offeredSlotRefs: [slot],
          text: 'ref_1 is literal customer text',
        },
      ],
    });
  });
});
