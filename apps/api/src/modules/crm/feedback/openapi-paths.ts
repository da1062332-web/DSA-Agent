// OpenAPI paths for crm/feedback (task F-07; owner Prathamesh, built by Bhushan), registered by src/openapi.ts. Every operation here has an
// isolation case naming its operationId (tests/isolation/cases/feedback.spec.ts).
import {
  FeedbackReportQuerySchema,
  FeedbackReportSchema,
  FeedbackReviewItemSchema,
  FeedbackSettingsSchema,
  ListFeedbackReviewsQuerySchema,
  PublicFeedbackViewSchema,
  ReviewFeedbackSchema,
  SubmitFeedbackSchema,
  UpdateFeedbackSettingsSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';
import { registerOperation } from '../../../http/openapi-op';

const tag = 'MOD-FBK Customer feedback';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'get',
    path: '/v1/feedback/settings',
    operationId: 'FBK-GET-FEEDBACK-SETTINGS',
    summary:
      'GET /v1/feedback/settings (the switch, the delay after disbursement and the link address; config.manage)',
    tag,
    response: FeedbackSettingsSchema,
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/feedback/settings',
    operationId: 'FBK-PUT-FEEDBACK-SETTINGS',
    summary: 'PUT /v1/feedback/settings (change them; config.manage)',
    tag,
    body: UpdateFeedbackSettingsSchema,
    response: FeedbackSettingsSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/feedback/report',
    operationId: 'FBK-GET-FEEDBACK-REPORT',
    summary:
      'GET /v1/feedback/report (score distribution by branch, RM, lender or month; report.read, branch scope)',
    tag,
    query: FeedbackReportQuerySchema,
    response: FeedbackReportSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/feedback-reviews',
    operationId: 'FBK-GET-FEEDBACK-REVIEWS',
    summary:
      'GET /v1/feedback-reviews (low scores with a comment, by review state; report.read, branch scope)',
    tag,
    query: ListFeedbackReviewsQuerySchema,
    response: z.object({
      data: z.array(FeedbackReviewItemSchema),
      meta: z.object({ nextCursor: z.string().nullable(), limit: z.number() }),
    }),
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/feedback-reviews/:id',
    operationId: 'FBK-POST-FEEDBACK-REVIEWS-BY-ID',
    summary:
      'POST /v1/feedback-reviews/{id} (raise a low score as a complaint, or dismiss it; complaint.create)',
    tag,
    body: ReviewFeedbackSchema,
    response: FeedbackReviewItemSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/public/v1/feedback/:token',
    operationId: 'FBK-GET-PUBLIC-FEEDBACK',
    summary: 'GET /public/v1/feedback/{token} (the DSA name and the question while the link is open)',
    tag,
    response: PublicFeedbackViewSchema,
    public: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/feedback/:token',
    operationId: 'FBK-POST-PUBLIC-FEEDBACK',
    summary:
      'POST /public/v1/feedback/{token} (the customer answer: a score from 0 to 10 and an optional comment; single use)',
    tag,
    body: SubmitFeedbackSchema,
    response: z.object({ status: z.literal('RECEIVED') }),
    status: 201,
    public: true,
  });
}
