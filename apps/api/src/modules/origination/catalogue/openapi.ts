// OpenAPI registration for origination/catalogue (owner: Dev 3). Swagger groups: MOD-LND Lenders, MOD-PRD Products.
// tools/gen-openapi.ts writes openapi/openapi.yaml.
import {
  LenderPolicyCreateSchema,
  LenderPolicyListQuerySchema,
  LenderPolicyListSchema,
  LenderPolicyPatchSchema,
  LenderPolicySchema,
  LenderPolicyTransitionSchema,
  listResponse,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { registerOperation } from '../../../http/openapi-op';
import { ReasonMapPut } from './reason-map';
import { z, type ZodTypeAny } from 'zod';
import {
  ContactsPut,
  Empanelment,
  EmpanelmentCreate,
  EmpanelmentPatch,
  ExpiringEmpanelment,
  ExpiringEmpanelmentsQuery,
  Lender,
  LenderContact,
  LenderCreate,
  LenderPatch,
  ListQuery,
} from './schemas';
import {
  Product,
  ProductCreate,
  ProductListQuery,
  ProductPatch,
  ProductStatusChange,
  ProductVersion,
  ProductVersionCreate,
} from './products-schemas';

export const tags = [
  {
    name: 'MOD-LND Lenders',
    description:
      'Lender directory, status and empanelments (MOD-LND, SUB-LND.01, .02, .05). Writes need config.manage; a paused lender blocks new cases with 422 LENDER_PAUSED.',
  },
  {
    name: 'MOD-PRD Products',
    description:
      'Loan products and their immutable, effective-dated versions (MOD-PRD, ENT-043, ENT-044). Writes need config.manage. A version never changes after it is created; a change is a new version.',
  },
];

const json = (schema: ZodTypeAny) => ({ 'application/json': { schema } });

export function registerOpenApi(registry: OpenAPIRegistry): void {
  const tag = ['MOD-LND Lenders'];
  const writeHeaders = (idem: boolean, ifMatch: boolean) => [
    ...(idem ? [{ $ref: '#/components/parameters/IdempotencyKey' }] : []),
    ...(ifMatch ? [{ $ref: '#/components/parameters/IfMatch' }] : []),
  ];

  registry.registerPath({
    method: 'post',
    path: '/v1/lenders',
    tags: tag,
    operationId: 'API-LND-001',
    summary: 'Create a lender (config.manage)',
    parameters: writeHeaders(true, false),
    request: { body: { required: true, content: json(LenderCreate) } },
    responses: {
      201: { description: 'Created', content: json(Lender) },
      401: { description: 'UNAUTHENTICATED' },
      403: { description: 'FORBIDDEN' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/lenders',
    tags: tag,
    operationId: 'API-LND-002',
    summary: 'List lenders (any signed-in staff)',
    request: { query: ListQuery as never },
    responses: {
      200: {
        description: 'Page of lenders, each with the number of its ACTIVE empanelments',
        content: json(listResponse(Lender.extend({ activeEmpanelments: z.number().int().min(0) }))),
      },
      401: { description: 'UNAUTHENTICATED' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/lenders/{id}',
    tags: tag,
    operationId: 'API-LND-002-GET',
    summary: 'One lender (any signed-in staff)',
    responses: {
      200: { description: 'Lender', content: json(Lender) },
      404: { description: 'NOT_FOUND' },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/v1/lenders/{id}',
    tags: tag,
    operationId: 'API-LND-003',
    summary: 'Update a lender, including PAUSED or TERMINATED status with a reason (config.manage)',
    parameters: writeHeaders(false, true),
    request: { body: { required: true, content: json(LenderPatch) } },
    responses: {
      200: { description: 'Updated', content: json(Lender) },
      403: { description: 'FORBIDDEN' },
      409: { description: 'VERSION_CONFLICT' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/empanelments/expiring',
    tags: tag,
    operationId: 'API-LND-008',
    summary:
      'F-03: ACTIVE lender agreements ending within withinDays (default 60) of today (India), soonest first, with the days left (any signed-in staff)',
    request: { query: ExpiringEmpanelmentsQuery as never },
    responses: {
      200: { description: 'Agreements ending soon', content: json(listResponse(ExpiringEmpanelment)) },
      401: { description: 'UNAUTHENTICATED' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/v1/lenders/{id}/empanelments',
    tags: tag,
    operationId: 'API-LND-004',
    summary: 'Add an empanelment (DSA code, validity, permitted product categories) (config.manage)',
    parameters: writeHeaders(true, false),
    request: { body: { required: true, content: json(EmpanelmentCreate) } },
    responses: {
      201: { description: 'Created', content: json(Empanelment) },
      403: { description: 'FORBIDDEN' },
      409: { description: 'INVALID_STATE (duplicate DSA code for this lender)' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/v1/empanelments/{id}',
    tags: tag,
    operationId: 'API-LND-005',
    summary: 'Update an empanelment: end date, categories, status (config.manage)',
    parameters: writeHeaders(false, true),
    request: { body: { required: true, content: json(EmpanelmentPatch) } },
    responses: {
      200: { description: 'Updated', content: json(Empanelment) },
      403: { description: 'FORBIDDEN' },
      409: { description: 'VERSION_CONFLICT' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/lenders/{id}/empanelments',
    tags: tag,
    operationId: 'API-LND-004-LIST',
    summary: 'Empanelments of a lender (any signed-in staff). Read-only; for the lender screen.',
    responses: {
      200: { description: 'Empanelments', content: json(listResponse(Empanelment)) },
      404: { description: 'NOT_FOUND' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/lenders/{id}/contacts',
    tags: tag,
    operationId: 'API-LND-006-GET',
    summary: 'Current contacts of a lender (any signed-in staff)',
    responses: {
      200: { description: 'Current contacts', content: json(listResponse(LenderContact)) },
      404: { description: 'NOT_FOUND' },
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/v1/lenders/{id}/contacts',
    tags: tag,
    operationId: 'API-LND-006',
    summary: 'Replace the contact list; previous contacts are kept as history (config.manage)',
    parameters: writeHeaders(false, true),
    request: { body: { required: true, content: json(ContactsPut) } },
    responses: {
      200: { description: 'New contact list', content: json(listResponse(LenderContact)) },
      403: { description: 'FORBIDDEN' },
      409: { description: 'VERSION_CONFLICT' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/v1/lenders/{id}/contacts/{contactId}',
    tags: tag,
    operationId: 'API-LND-006-DEL',
    summary: 'Remove one contact; the row is kept as history (config.manage; If-Match on the lender version)',
    parameters: writeHeaders(false, true),
    responses: {
      200: {
        description: 'Removed',
        content: json(z.object({ removedId: z.string(), lenderVersion: z.number().int() })),
      },
      403: { description: 'FORBIDDEN' },
      404: { description: 'NOT_FOUND' },
      409: { description: 'VERSION_CONFLICT' },
    },
  });

  registerProductOpenApi(registry);
}

function registerProductOpenApi(registry: OpenAPIRegistry): void {
  const tag = ['MOD-PRD Products'];
  const writeHeaders = (idem: boolean, ifMatch: boolean) => [
    ...(idem ? [{ $ref: '#/components/parameters/IdempotencyKey' }] : []),
    ...(ifMatch ? [{ $ref: '#/components/parameters/IfMatch' }] : []),
  ];

  registry.registerPath({
    method: 'post',
    path: '/v1/products',
    tags: tag,
    operationId: 'API-PRD-001',
    summary: 'Create a product under an existing lender (config.manage)',
    parameters: writeHeaders(true, false),
    request: { body: { required: true, content: json(ProductCreate) } },
    responses: {
      201: { description: 'Created', content: json(Product) },
      401: { description: 'UNAUTHENTICATED' },
      403: { description: 'FORBIDDEN' },
      404: { description: 'NOT_FOUND (lender)' },
      409: { description: 'INVALID_STATE (lender terminated)' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/products',
    tags: tag,
    operationId: 'API-PRD-002',
    summary: 'List products (any signed-in staff)',
    request: { query: ProductListQuery as never },
    responses: {
      200: { description: 'Page of products', content: json(listResponse(Product)) },
      401: { description: 'UNAUTHENTICATED' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/products/{id}',
    tags: tag,
    operationId: 'API-PRD-002-GET',
    summary: 'One product (any signed-in staff)',
    responses: {
      200: { description: 'Product', content: json(Product) },
      404: { description: 'NOT_FOUND' },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/v1/products/{id}',
    tags: tag,
    operationId: 'API-PRD-006',
    summary:
      'Edit basic product details: name, category, applicant types, secured, owner, next review (config.manage). Versions are not changed.',
    parameters: writeHeaders(false, true),
    request: { body: { required: true, content: json(ProductPatch) } },
    responses: {
      200: { description: 'Updated', content: json(Product) },
      403: { description: 'FORBIDDEN' },
      404: { description: 'NOT_FOUND' },
      409: { description: 'VERSION_CONFLICT or INVALID_STATE (duplicate name under the lender)' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/v1/products/{id}/status',
    tags: tag,
    operationId: 'API-PRD-005',
    summary: 'Activate or deactivate a product; deactivation needs a reason (config.manage)',
    parameters: writeHeaders(false, true),
    request: { body: { required: true, content: json(ProductStatusChange) } },
    responses: {
      200: { description: 'Updated', content: json(Product) },
      403: { description: 'FORBIDDEN' },
      404: { description: 'NOT_FOUND' },
      409: { description: 'VERSION_CONFLICT or INVALID_TRANSITION' },
      422: { description: 'VALIDATION_ERROR' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/v1/products/{id}/versions',
    tags: tag,
    operationId: 'API-PRD-003',
    summary: 'Add a new terms version; earlier versions it replaces are retired (config.manage)',
    parameters: writeHeaders(true, false),
    request: { body: { required: true, content: json(ProductVersionCreate) } },
    responses: {
      201: { description: 'Created', content: json(ProductVersion) },
      403: { description: 'FORBIDDEN' },
      404: { description: 'NOT_FOUND' },
      422: { description: 'VALIDATION_ERROR (for example, effective date not after the latest version)' },
      409: { description: 'INVALID_STATE (product inactive)' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/products/{id}/versions',
    tags: tag,
    operationId: 'API-PRD-003-LIST',
    summary: 'All versions of a product, newest first (any signed-in staff)',
    responses: {
      200: { description: 'Versions', content: json(listResponse(ProductVersion)) },
      404: { description: 'NOT_FOUND' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/v1/product-versions/{id}',
    tags: tag,
    operationId: 'API-PRD-004',
    summary: 'One version, with isCurrent (any signed-in staff)',
    responses: {
      200: { description: 'Version', content: json(ProductVersion) },
      404: { description: 'NOT_FOUND' },
    },
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lenders/:id/reason-map',
    operationId: 'API-LND-007-GET',
    summary: 'Lender decline wording mapped to normalised decline reason codes',
    tag: 'MOD-LND Lenders',
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/lenders/:id/reason-map',
    operationId: 'API-LND-007',
    summary: 'Replace the lender reason map (config.manage; If-Match on the lender version)',
    tag: 'MOD-LND Lenders',
    body: ReasonMapPut,
    ifMatch: true,
  });
  registerLenderPolicyOpenApi(registry);
}

/** P1-04 lender policy grid (owner: Dipanshu; migration M-120). */
function registerLenderPolicyOpenApi(registry: OpenAPIRegistry): void {
  const tag = 'MOD-LND Lenders';
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-policies',
    operationId: 'API-LND-POL-001',
    summary: 'List lender policy versions (lender_policy.read); filters lenderId, productVersionId, status',
    tag,
    query: LenderPolicyListQuerySchema,
    response: LenderPolicyListSchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/lender-policies/:id',
    operationId: 'API-LND-POL-002',
    summary: 'One lender policy version (lender_policy.read)',
    tag,
    response: LenderPolicySchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lender-policies',
    operationId: 'API-LND-POL-003',
    summary:
      'Create a DRAFT policy version for a lender and one of its product versions (lender_policy.manage)',
    tag,
    body: LenderPolicyCreateSchema,
    response: LenderPolicySchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'patch',
    path: '/v1/lender-policies/:id',
    operationId: 'API-LND-POL-004',
    summary: 'Edit a DRAFT policy version; the caller becomes an editor (lender_policy.manage)',
    tag,
    body: LenderPolicyPatchSchema,
    response: LenderPolicySchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/lender-policies/:id/transitions',
    operationId: 'API-LND-POL-005',
    summary:
      'ACTIVATE a draft (rule.approve, step-up, SOD-01: not by an editor; retires the previous ACTIVE) or RETIRE an active version (lender_policy.manage)',
    tag,
    body: LenderPolicyTransitionSchema,
    response: LenderPolicySchema,
    ifMatch: true,
  });
}
