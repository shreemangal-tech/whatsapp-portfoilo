import { Injectable } from '@nestjs/common';
import { EffectiveBookingTermsResolver as SharedBookingTermsResolver } from '@clinic/scheduling';
export type {
  BookingFeeSource,
  BookingDurationSource,
  EffectiveBookingTerms,
  BookingTermsInput,
} from '@clinic/scheduling';
@Injectable()
export class EffectiveBookingTermsResolver extends SharedBookingTermsResolver {}
