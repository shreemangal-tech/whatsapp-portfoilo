import { Injectable } from '@nestjs/common';
import { bookingReady } from '@clinic/scheduling';

import type { EffectiveBookingCandidate } from './effective-booking-policy.service.js';

@Injectable()
export class EffectiveBookingReadinessService {
  isReady(candidate: EffectiveBookingCandidate, now: Date): boolean {
    return bookingReady(
      { ...candidate, durationMinutes: candidate.terms.durationMinutes },
      now,
    );
  }

  filterReady(
    candidates: readonly EffectiveBookingCandidate[],
    now: Date,
  ): EffectiveBookingCandidate[] {
    return candidates.filter((candidate) => this.isReady(candidate, now));
  }
}
