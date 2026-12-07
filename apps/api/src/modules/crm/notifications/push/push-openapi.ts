// OpenAPI registration for P3-02 push subscriptions (owner: Dipanshu; guest folder in MOD-NTF). Any signed-in staff user, own rows.
import {
  PushConfigSchema,
  PushSubscriptionInputSchema,
  PushSubscriptionListSchema,
  PushSubscriptionSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { registerOperation } from '../../../../http/openapi-op';

export function registerPushOpenApi(registry: OpenAPIRegistry): void {
  const tag = 'Notifications';
  registerOperation(registry, {
    method: 'get',
    path: '/v1/me/push-config',
    operationId: 'API-PUSH-001',
    summary:
      'Whether the server sends web push, and the VAPID public key a browser subscribes with (any signed-in staff user)',
    tag,
    response: PushConfigSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/me/push-subscriptions',
    operationId: 'API-PUSH-002',
    summary:
      "The caller's own push subscriptions, newest first; keys are never returned and the endpoint is shown as its host",
    tag,
    response: PushSubscriptionListSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/me/push-subscriptions',
    operationId: 'API-PUSH-003',
    summary:
      'Subscribe this browser to web push (201; 200 when the endpoint was already stored, which moves it to the caller). The caller keeps their newest 10; a tenant at 5,000 gets 429',
    tag,
    body: PushSubscriptionInputSchema,
    response: PushSubscriptionSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'delete',
    path: '/v1/me/push-subscriptions/:id',
    operationId: 'API-PUSH-004',
    summary: "Unsubscribe one of the caller's browsers (204); another user's or tenant's subscription is 404",
    tag,
    status: 204,
  });
}
