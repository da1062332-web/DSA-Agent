// apps/web/src/features/workforce/types.ts — Module 26: Workforce Types

export interface AttendanceRecord {
  id: string;
  tenantId: string;
  userId: string;
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  status: string;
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

/** P3-04. What the browser gave us, in the shape the check-in endpoint takes. */
export interface CheckInLocation {
  latitude: number;
  longitude: number;
  accuracyM?: number;
}

export interface CheckInRequest {
  notes?: string;
  locationConsent?: boolean;
  location?: CheckInLocation;
}
