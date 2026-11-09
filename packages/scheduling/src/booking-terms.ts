export type BookingFeeSource =
  'DOCTOR_DEFAULT' | 'DOCTOR_SERVICE_OVERRIDE' | 'SERVICE';

export type BookingDurationSource =
  'DOCTOR_DEFAULT' | 'DOCTOR_SERVICE_OVERRIDE' | 'SERVICE';

export interface EffectiveBookingTerms {
  currency: string;
  durationMinutes: number;
  durationSource: BookingDurationSource;
  feeMinor: number;
  feeSource: BookingFeeSource;
}

export interface BookingTermsInput {
  assignment?: {
    durationOverrideMinutes: number | null;
    feeOverrideMinor: number | null;
    service: {
      durationMinutes: number;
      feeMinor: number | null;
    };
  };
  clinicCurrency: string;
  doctorDefaultDurationMinutes: number;
  doctorDefaultFeeMinor: number;
}

export class EffectiveBookingTermsResolver {
  resolve(input: BookingTermsInput): EffectiveBookingTerms {
    const duration = this.duration(input);
    const fee = this.fee(input);
    return {
      currency: input.clinicCurrency,
      durationMinutes: duration.value,
      durationSource: duration.source,
      feeMinor: fee.value,
      feeSource: fee.source,
    };
  }

  private duration(input: BookingTermsInput): {
    source: BookingDurationSource;
    value: number;
  } {
    if (
      input.assignment?.durationOverrideMinutes !== null &&
      input.assignment !== undefined
    ) {
      return {
        source: 'DOCTOR_SERVICE_OVERRIDE',
        value: input.assignment.durationOverrideMinutes,
      };
    }
    if (input.assignment !== undefined) {
      return {
        source: 'SERVICE',
        value: input.assignment.service.durationMinutes,
      };
    }
    return {
      source: 'DOCTOR_DEFAULT',
      value: input.doctorDefaultDurationMinutes,
    };
  }

  private fee(input: BookingTermsInput): {
    source: BookingFeeSource;
    value: number;
  } {
    if (
      input.assignment?.feeOverrideMinor !== null &&
      input.assignment !== undefined
    ) {
      return {
        source: 'DOCTOR_SERVICE_OVERRIDE',
        value: input.assignment.feeOverrideMinor,
      };
    }
    if (
      input.assignment?.service.feeMinor !== null &&
      input.assignment !== undefined
    ) {
      return { source: 'SERVICE', value: input.assignment.service.feeMinor };
    }
    return {
      source: 'DOCTOR_DEFAULT',
      value: input.doctorDefaultFeeMinor,
    };
  }
}
