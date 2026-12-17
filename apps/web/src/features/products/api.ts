import { apiFetch } from '../../api/client';
import type {
  CreateProductInput,
  CreateProductVersionInput,
  LoanProduct,
  ProductStatus,
  ProductVersion,
} from './types';

export interface ListProductsResponse {
  data: LoanProduct[];
  meta: {
    nextCursor: string | null;
    limit: number;
  };
}

export async function fetchProducts(params?: {
  lenderId?: string;
  category?: string;
  status?: string;
  cursor?: string;
  limit?: number;
}): Promise<ListProductsResponse> {
  return apiFetch<ListProductsResponse>('/v1/products', {
    query: {
      lenderId: params?.lenderId,
      category: params?.category,
      status: params?.status,
      cursor: params?.cursor,
      limit: params?.limit,
    },
  });
}

export async function fetchProductById(id: string): Promise<LoanProduct> {
  return apiFetch<LoanProduct>(`/v1/products/${id}`);
}

export async function fetchProductVersions(productId: string): Promise<{ data: ProductVersion[] }> {
  return apiFetch<{ data: ProductVersion[] }>(`/v1/products/${productId}/versions`);
}

/**
 * The body POST /v1/products/{id}/versions takes (ProductVersionCreate, strict): amounts as decimal strings, tenure in months, the effective
 * time as an ISO date-time. Manual test report 2026-12-02, LND-04 / DEF-10: the screens sent numbers, tenureMin/tenureMax and a geoRules
 * object, so every request was refused with UNRECOGNIZED_KEYS.
 */
const PLAIN_NUMBER = /^\d+(?:\.\d+)?$/;
const PLAIN_RANGE = /^(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)$/i;

/** Formats bare numeric interest rates (e.g. "20" -> "20% p.a.", "8.5 - 11" -> "8.5% - 11% p.a."); leaves custom text unchanged. */
export function formatRateText(raw?: string): string | undefined {
  const t = raw?.trim();
  if (!t) return undefined;
  if (PLAIN_NUMBER.test(t)) return `${t}% p.a.`;
  const range = PLAIN_RANGE.exec(t);
  if (range) return `${range[1]}% - ${range[2]}% p.a.`;
  return t;
}

/** Formats bare numeric processing fees (e.g. "2" -> "2%", "1500" -> "₹1500"); leaves custom text unchanged. */
export function formatFeeText(raw?: string): string | undefined {
  const t = raw?.trim();
  if (!t) return undefined;
  if (PLAIN_NUMBER.test(t)) return Number(t) <= 100 ? `${t}%` : `₹${t}`;
  return t;
}

export function toVersionBody(
  input: CreateProductVersionInput | CreateProductInput,
): Record<string, unknown> {
  const effectiveFrom = 'effectiveFrom' in input ? input.effectiveFrom : undefined;
  const documentProfileId = 'documentProfileId' in input ? input.documentProfileId : undefined;
  const illustrativeRateText = formatRateText(input.illustrativeRateText);
  const feeText = formatFeeText(input.feeText);
  return {
    amountMin: Number(input.amountMin).toFixed(2),
    amountMax: Number(input.amountMax).toFixed(2),
    currency: 'INR',
    tenureMinMonths: Number(input.tenureMin),
    tenureMaxMonths: Number(input.tenureMax),
    ...(illustrativeRateText ? { illustrativeRateText } : {}),
    ...(feeText ? { feeText } : {}),
    ...(documentProfileId ? { documentProfileId } : {}),
    ...(effectiveFrom ? { effectiveFrom: toIsoDateTime(effectiveFrom) } : {}),
  };
}

/** A date (YYYY-MM-DD, taken as the start of that day in UTC) or a date-time, as an ISO 8601 UTC date-time. */
export function toIsoDateTime(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : new Date(value).toISOString();
}

/** Extracts field-level details from ApiError without requiring callers/mocks to expose errorText. */
function describeVersionError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const details = (err as { details?: Array<{ field?: string; issue?: string }> }).details;
  if (!Array.isArray(details) || details.length === 0) return err.message;
  const fields = details.filter((d) => d.field && d.issue).map((d) => `${d.field}: ${d.issue}`);
  return fields.length ? `${err.message} (${fields.join(', ')})` : err.message;
}

/**
 * Creates a product and its first terms version: the product (POST /v1/products takes the product fields only), then version 1. If the
 * terms are refused the product stays without terms, and the error says so.
 */
export async function createProduct(input: CreateProductInput): Promise<LoanProduct> {
  const product = await apiFetch<LoanProduct>('/v1/products', {
    method: 'POST',
    body: {
      lenderId: input.lenderId,
      name: input.name,
      category: input.category,
      applicantTypes: input.applicantTypes,
      secured: input.secured,
      ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}),
    },
  });
  try {
    await apiFetch<ProductVersion>(`/v1/products/${product.id}/versions`, {
      method: 'POST',
      body: toVersionBody(input),
    });
  } catch (err) {
    const why = describeVersionError(err);
    throw new Error(
      `The product was created, but its terms were refused: ${why} Open the product and add a version.`,
    );
  }
  return product;
}

export async function createProductVersion(
  productId: string,
  input: CreateProductVersionInput,
): Promise<ProductVersion> {
  return apiFetch<ProductVersion>(`/v1/products/${productId}/versions`, {
    method: 'POST',
    body: toVersionBody(input),
  });
}

export async function getProductVersion(versionId: string): Promise<ProductVersion> {
  return apiFetch<ProductVersion>(`/v1/product-versions/${versionId}`);
}

/** API-PRD-005: needs If-Match (the product version), and a reason to deactivate. */
export async function updateProductStatus(
  productId: string,
  status: ProductStatus,
  version?: number,
  reason?: string,
): Promise<{ id: string; status: ProductStatus }> {
  return apiFetch<{ id: string; status: ProductStatus }>(`/v1/products/${productId}/status`, {
    method: 'POST',
    ...(version !== undefined ? { version } : {}),
    body: reason ? { status, reason } : { status },
  });
}
