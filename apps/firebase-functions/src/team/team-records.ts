import { z } from 'zod';
import { createTeamMemberSchema } from '@clinic/contracts';
import { membershipRecordSchema } from '../identity/identity-record.js';

export const createStaffSchema = z.discriminatedUnion('role', [
  createTeamMemberSchema.options[0].strict(),
  createTeamMemberSchema.options[1].strict(),
  createTeamMemberSchema.options[2].strict(),
]);
export const teamMembershipSchema = membershipRecordSchema.extend({
  createdAt: z.iso.datetime(),
});
export { doctorLinkSchema } from '../identity/doctor-link-record.js';
