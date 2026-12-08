// Feature: feedback — owner: Prathamesh (task F-07, customer feedback; built by Bhushan). The API calls of the feedback screens.
import type {
  FeedbackReport,
  FeedbackReportQuery,
  FeedbackReviewItem,
  FeedbackSettings,
  PublicFeedbackView,
  ReviewFeedbackInput,
  UpdateFeedbackSettingsInput,
} from '@dsa/contracts';
import { apiFetch } from '../../api/client';

export function getFeedbackSettings(): Promise<FeedbackSettings> {
  return apiFetch<FeedbackSettings>('/v1/feedback/settings');
}

export function saveFeedbackSettings(
  version: number,
  input: UpdateFeedbackSettingsInput,
): Promise<FeedbackSettings> {
  return apiFetch<FeedbackSettings>('/v1/feedback/settings', { method: 'PUT', body: input, version });
}

export function getFeedbackReport(q: FeedbackReportQuery): Promise<FeedbackReport> {
  return apiFetch<FeedbackReport>('/v1/feedback/report', {
    query: { groupBy: q.groupBy, from: q.from, to: q.to },
  });
}

export function listFeedbackReviews(
  state: FeedbackReviewItem['reviewState'],
  cursor?: string,
): Promise<{ data: FeedbackReviewItem[]; meta: { nextCursor: string | null; limit: number } }> {
  return apiFetch('/v1/feedback-reviews', { query: { state, cursor, limit: 50 } });
}

export function reviewFeedback(
  item: FeedbackReviewItem,
  input: ReviewFeedbackInput,
): Promise<FeedbackReviewItem> {
  return apiFetch<FeedbackReviewItem>(`/v1/feedback-reviews/${encodeURIComponent(item.id)}`, {
    method: 'POST',
    body: input,
    version: item.version,
  });
}

// ---- the customer's page (no sign-in) ----------------------------------------------------------------------------------------------------

export function getPublicFeedback(token: string): Promise<PublicFeedbackView> {
  return apiFetch<PublicFeedbackView>(`/public/v1/feedback/${encodeURIComponent(token)}`);
}

export function submitPublicFeedback(
  token: string,
  body: { score: number; comment?: string; website?: string },
) {
  return apiFetch<{ status: string }>(`/public/v1/feedback/${encodeURIComponent(token)}`, {
    method: 'POST',
    body,
  });
}

/**
 * Opens a complaint from a low score (the grievance module's own POST /v1/complaints, complaint.create), so the review can name it. The comment
 * becomes the description with the score in front; the customer's application is the complainant.
 */
export function raiseComplaintFrom(
  item: FeedbackReviewItem,
  idempotencyKey: string,
): Promise<{ id: string; ackRef: string }> {
  return apiFetch<{ id: string; ackRef: string }>('/v1/complaints', {
    method: 'POST',
    idempotencyKey,
    body: {
      complainantType: 'APPLICATION',
      complainantId: item.applicationId,
      channel: 'WEB',
      category: 'SERVICE',
      description: `Customer feedback, score ${item.score} of 10: ${item.comment}`,
    },
  });
}
