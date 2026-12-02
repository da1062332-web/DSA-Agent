import { z } from 'zod';

export const AttendanceStatusSchema = z.enum(['PRESENT', 'HALF_DAY', 'ON_LEAVE', 'ABSENT']);
export type AttendanceStatus = z.infer<typeof AttendanceStatusSchema>;

/**
 * P3-04. Where the check-in happened, when its owner agreed to share it.
 *
 * `locationConsent` is sent by the client and is the only thing that lets a coordinate be stored: the database
 * refuses a coordinate without a consent timestamp (`attendance_location_consent_check`, migration 0142), and the
 * service refuses to write one even if the browser supplied coordinates anyway. Coordinates are optional on their
 * own too, because a field RM in a basement gets no fix and must still be able to check in.
 */
export const CheckInLocationSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    /** The browser's own accuracy radius in metres. A fix with no accuracy is a fix nobody can weigh. */
    accuracyM: z.number().positive().max(99_999).optional(),
  })
  .strict();
export type CheckInLocation = z.infer<typeof CheckInLocationSchema>;

export const CheckInInputSchema = z.object({
  notes: z.string().max(500).optional(),
  /** True only when the staff member agreed, in this session, to share where they are. */
  locationConsent: z.boolean().optional(),
  location: CheckInLocationSchema.optional(),
});
export type CheckInInput = z.infer<typeof CheckInInputSchema>;

export const CheckOutInputSchema = z.object({
  notes: z.string().max(500).optional(),
});
export type CheckOutInput = z.infer<typeof CheckOutInputSchema>;

export interface AttendanceRecord {
  id: string;
  tenantId: string;
  userId: string;
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  status: AttendanceStatus;
  notes: string | null;
  correctionOf: string | null;
  approvedBy: string | null;
  lockVersion: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  userName?: string;
  /** P3-04. Null unless the staff member consented and the browser produced a fix. */
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  locationConsentAt: string | null;
}
