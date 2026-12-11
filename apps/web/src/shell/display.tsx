// apps/web/src/shell/display.tsx — Reusable human-friendly name components.
// Records are shown by name, never by ID. An ID that cannot be resolved to a name shows the standard "Not set" placeholder.
import React from 'react';
import { Box, Link, Skeleton, Tooltip, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api/client';
import { useOptionalAuth } from '../auth/AuthProvider';
import { useMe, hasPermission, moduleEnabled } from '../api/useMe';
import type {
  BranchItem,
  UserItem,
  ConnectorItem,
  LeadItem,
  ApplicationItem,
  CustomerItem,
  LenderItem,
  ProductItem,
} from './selectors';
import { NotSet } from '../ui/NotSet';
import { applicationNumber } from '../features/applications/loan-file';
import {
  freeTextNoS3,
  maskEmail as sharedMaskEmail,
  maskMobile as sharedMaskMobile,
  maskPan as sharedMaskPan,
} from '@dsa/contracts';

// ---------------------------------------------------------------------------
// Identity masks (task P1-01, checklist 4.4). Every screen that shows a PAN, a mobile or an e-mail goes through these, so no screen
// formats them itself. The rules are the shared ones in @dsa/contracts, the same as the API's list masks.
// A value the API has already masked is shown as it is, so nothing is masked twice. A value that still carries a raw PAN or a raw
// mobile is masked even when it also has a star, so a typed `*` cannot pass a real identity number through.
// ---------------------------------------------------------------------------
function alreadyMasked(value: string): boolean {
  // A raw PAN or a run of six or more digits is still identity data, whatever else the text holds.
  if (freeTextNoS3(value) || /\d{6,}/.test(value)) return false;
  // Masked e-mails use stars (j***e@domain); masked mobiles and PANs use stars or the XXXXXX placeholder.
  if (value.includes('@')) return /\*{3,}/.test(value);
  return /\*{3,}|X{4,}/i.test(value);
}

/** A PAN as ABCDE****F. Text that is not a 10-character PAN shows as four stars, never as the typed text. */
export function displayPan(value: string | null | undefined): string | null {
  if (!value) return null;
  if (alreadyMasked(value)) return value;
  const cleaned = value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return cleaned.length === 10 ? sharedMaskPan(cleaned) : '****';
}

/** A mobile as +91 ****** 3210. Spaces and punctuation in the value are ignored. */
export function displayMobile(value: string | null | undefined): string | null {
  if (!value) return null;
  if (alreadyMasked(value)) return value;
  return sharedMaskMobile(value.replace(/[^0-9+]/g, '')) ?? null;
}

/** An e-mail as j***e@example.com. */
export function displayEmail(value: string | null | undefined): string | null {
  if (!value) return null;
  if (alreadyMasked(value)) return value;
  return sharedMaskEmail(value.trim()) ?? null;
}

/** A contact that is either an e-mail or a mobile, masked by its shape. */
export function displayContact(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.includes('@') ? displayEmail(value) : displayMobile(value);
}

/** Resilient lookup hook caching entity collections for name resolution */
function useDisplayLookup<T>(
  path: string,
  query?: Record<string, string | number | undefined>,
  enabled = true,
) {
  return useQuery({
    queryKey: [path, query],
    queryFn: async () => {
      try {
        const res = await apiFetch<any>(path, { query: { limit: 100, ...query } });
        if (Array.isArray(res)) return res as T[];
        if (Array.isArray(res?.items)) return res.items as T[];
        if (Array.isArray(res?.data)) return res.data as T[];
        return [] as T[];
      } catch {
        return [] as T[];
      }
    },
    staleTime: 5 * 60_000, // 5 min cache
    enabled,
    retry: false,
  });
}

/**
 * May this user read the list a name comes from? Outside a signed-in app (a spec) yes; inside, only with the code. A user without it
 * is not sent to a list the API refuses with 403 (role audit 2026-12-09, OP-07), and gets no link to a page that would refuse them.
 */
function useCanReadList(code: string): boolean {
  const session = useOptionalAuth()?.session;
  const me = useMe().data;
  return session ? hasPermission(me, code) : true;
}

// ---------------------------------------------------------------------------
// Lookup Hooks (return a name, or null when the record is unknown)
// ---------------------------------------------------------------------------
export function useBranchName(id: string | null | undefined): string | null {
  const { data: branches = [] } = useDisplayLookup<BranchItem>('/v1/branches');
  if (!id) return null;
  return branches.find((b) => b.id === id)?.name ?? null;
}

export function useUserName(id: string | null | undefined): string | null {
  const session = useOptionalAuth()?.session;
  const me = useMe().data;
  const canManageUser = session ? hasPermission(me, 'user.manage') : false;

  const { data: users = [], isLoading } = useDisplayLookup<UserItem>('/v1/users');
  const match = id ? users.find((u) => u.id === id) : null;

  const { data: singleUser } = useQuery({
    queryKey: ['/v1/users', id],
    queryFn: async () => {
      try {
        const res = await apiFetch<any>(`/v1/users/${id}`);
        return (res?.displayName || res?.fullName || res?.name || res?.email || null) as string | null;
      } catch {
        return null;
      }
    },
    // A system actor (SYSTEM:..., a job or migration) is not a user record: it is never looked up (role test 2026-12-09, O-09).
    enabled: Boolean(id && !isSystemActor(id) && !match && !isLoading && (canManageUser || id === me?.id)),
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (!id) return null;
  if (isSystemActor(id)) return 'System';
  if (match) return match.displayName || match.fullName || (match as any).name || match.email || null;
  return singleUser ?? null;
}

/** An actor id written by the system rather than a person: `SYSTEM:...` (jobs, migrations, resets). */
export const isSystemActor = (id: string): boolean => id.startsWith('SYSTEM:') || id === 'SYSTEM';

export function useConnectorName(id: string | null | undefined): string | null {
  const { data: connectors = [] } = useDisplayLookup<ConnectorItem>('/v1/connectors', undefined, Boolean(id));
  if (!id) return null;
  const match = connectors.find((c) => c.id === id);
  if (!match) return null;
  const displayName = match.tradeName || match.legalName || match.contactName || match.fullName || null;
  const firm = match.firmName || match.tradeName;
  if (!displayName) return null;
  return firm && firm !== displayName ? `${displayName} (${firm})` : displayName;
}

export function useLenderName(id: string | null | undefined): string | null {
  const { data: lenders = [] } = useDisplayLookup<LenderItem>('/v1/lenders', undefined, Boolean(id));
  if (!id) return null;
  return lenders.find((l) => l.id === id)?.name ?? null;
}

export function useCustomerName(id: string | null | undefined): string | null {
  const session = useOptionalAuth()?.session;
  const me = useMe().data;
  const canReadCustomer = session ? hasPermission(me, 'customer.read') : true;

  const { data: customers = [], isLoading } = useDisplayLookup<CustomerItem>(
    '/v1/customers',
    undefined,
    canReadCustomer,
  );
  const match = id && canReadCustomer ? customers.find((c) => c.id === id) : null;

  const { data: singleCustomer } = useQuery({
    queryKey: ['/v1/customers', id],
    queryFn: async () => {
      try {
        const res = await apiFetch<any>(`/v1/customers/${id}`);
        return (res?.fullName || res?.data?.fullName || res?.name || null) as string | null;
      } catch {
        return null;
      }
    },
    enabled: Boolean(canReadCustomer && id && !match && !isLoading),
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (!id) return null;
  return match ? match.fullName : (singleCustomer ?? null);
}

export function useLeadName(id: string | null | undefined): string | null {
  const canRead = useCanReadList('lead.read');
  const { data: leads = [] } = useDisplayLookup<LeadItem>('/v1/leads', undefined, canRead);
  if (!id) return null;
  const match = leads.find((l) => l.id === id);
  return match ? `${match.fullName} (${match.productCategory})` : null;
}

export function useProductName(id: string | null | undefined): string | null {
  const { data: products = [] } = useDisplayLookup<ProductItem>('/v1/products');
  if (!id) return null;
  return products.find((p) => p.id === id)?.name ?? null;
}

// ---------------------------------------------------------------------------
// Shared rendering
// ---------------------------------------------------------------------------
interface DisplayProps {
  id: string | null | undefined;
  fallback?: React.ReactNode;
  typographyProps?: any;
  sx?: any;
}

const linkSx = { fontWeight: 600 };

/** Renders a resolved name, a link to the record's detail page when asked, or the fallback when there is no name. */
function NameText({
  name,
  fallback,
  to,
  typographyProps,
  sx,
}: {
  name: string | null | undefined;
  fallback: React.ReactNode;
  to?: string;
  typographyProps?: any;
  sx?: any;
}) {
  if (!name) return <>{fallback}</>;
  if (to) {
    return (
      <Link component={RouterLink} to={to} underline="hover" color="primary.main" sx={{ ...linkSx, ...sx }}>
        {name}
      </Link>
    );
  }
  return (
    <Typography component="span" variant="body2" {...typographyProps} sx={{ display: 'inline', ...sx }}>
      {name}
    </Typography>
  );
}

function LoadingName({ width }: { width: number }) {
  return <Skeleton width={width} height={20} sx={{ display: 'inline-block' }} />;
}

// ---------------------------------------------------------------------------
// 1. BranchName
// ---------------------------------------------------------------------------
export function BranchName({ id, fallback = <NotSet />, typographyProps, sx }: DisplayProps) {
  const { data: branches = [], isLoading } = useDisplayLookup<BranchItem>('/v1/branches');
  if (!id) return <>{fallback}</>;
  if (isLoading && branches.length === 0) return <LoadingName width={100} />;
  const name = branches.find((b) => b.id === id)?.name ?? null;
  return <NameText name={name} fallback={fallback} typographyProps={typographyProps} sx={sx} />;
}

// ---------------------------------------------------------------------------
// 2. UserName
// ---------------------------------------------------------------------------
export function UserName({ id, fallback = 'Unassigned', typographyProps, sx }: DisplayProps) {
  const name = useUserName(id);
  const { isLoading } = useDisplayLookup<UserItem>('/v1/users');
  if (!id) return <>{fallback}</>;
  if (isLoading && !name) return <LoadingName width={90} />;
  return <NameText name={name} fallback={fallback} typographyProps={typographyProps} sx={sx} />;
}

// ---------------------------------------------------------------------------
// 3. ConnectorName
// ---------------------------------------------------------------------------
export function ConnectorName({
  id,
  fallback = 'Direct / Organic',
  showFirm = true,
  typographyProps,
  sx,
}: DisplayProps & { showFirm?: boolean }) {
  // With connectors switched off for the tenant (MOD-CON) the API refuses the lookup, so none is made.
  const connectorsOn = moduleEnabled(useMe().data, 'MOD-CON');
  const { data: connectors = [], isLoading } = useDisplayLookup<ConnectorItem>(
    '/v1/connectors',
    undefined,
    Boolean(id) && connectorsOn,
  );
  if (!id || !connectorsOn) return <>{fallback}</>;
  if (isLoading && connectors.length === 0) return <LoadingName width={110} />;
  const match = connectors.find((c) => c.id === id);
  let name: string | null = null;
  if (match) {
    const displayName = match.tradeName || match.legalName || match.contactName || match.fullName || null;
    const firm = match.firmName || match.tradeName;
    if (displayName)
      name = showFirm && firm && firm !== displayName ? `${displayName} (${firm})` : displayName;
  }
  return <NameText name={name} fallback={fallback} typographyProps={typographyProps} sx={sx} />;
}

// ---------------------------------------------------------------------------
// 4. LenderName
// ---------------------------------------------------------------------------
export function LenderName({ id, fallback = <NotSet />, typographyProps, sx }: DisplayProps) {
  const { data: lenders = [], isLoading } = useDisplayLookup<LenderItem>(
    '/v1/lenders',
    undefined,
    Boolean(id),
  );
  if (!id) return <>{fallback}</>;
  if (isLoading && lenders.length === 0) return <LoadingName width={90} />;
  const name = lenders.find((l) => l.id === id)?.name ?? null;
  return <NameText name={name} fallback={fallback} typographyProps={typographyProps} sx={sx} />;
}

// ---------------------------------------------------------------------------
// 5. CustomerName
// ---------------------------------------------------------------------------
export function CustomerName({
  id,
  fallback = <NotSet />,
  linkToProfile = false,
  typographyProps,
  sx,
}: DisplayProps & { linkToProfile?: boolean }) {
  const session = useOptionalAuth()?.session;
  const me = useMe().data;
  const canReadCustomer = session ? hasPermission(me, 'customer.read') : false;

  const { isLoading } = useDisplayLookup<CustomerItem>(
    '/v1/customers',
    undefined,
    Boolean(canReadCustomer && id),
  );
  const name = useCustomerName(id);
  if (!id) return <>{fallback}</>;
  if (canReadCustomer && isLoading && !name) return <LoadingName width={100} />;
  return (
    <NameText
      name={name}
      fallback={fallback}
      to={linkToProfile && canReadCustomer ? `/customers/${id}` : undefined}
      typographyProps={typographyProps}
      sx={sx}
    />
  );
}

// ---------------------------------------------------------------------------
// 6. LeadName
// ---------------------------------------------------------------------------
export function LeadName({
  id,
  fallback = <NotSet />,
  linkToLead = false,
  showCategory = true,
  typographyProps,
  sx,
}: DisplayProps & { linkToLead?: boolean; showCategory?: boolean }) {
  const canRead = useCanReadList('lead.read');
  const { data: leads = [], isLoading } = useDisplayLookup<LeadItem>('/v1/leads', undefined, canRead);
  if (!id) return <>{fallback}</>;
  if (canRead && isLoading && leads.length === 0) return <LoadingName width={110} />;
  const match = leads.find((l) => l.id === id);
  const name = match
    ? showCategory && match.productCategory
      ? `${match.fullName} (${match.productCategory})`
      : match.fullName
    : null;
  return (
    <NameText
      name={name}
      fallback={fallback}
      to={linkToLead && canRead ? `/leads/${id}` : undefined}
      typographyProps={typographyProps}
      sx={sx}
    />
  );
}

// ---------------------------------------------------------------------------
// 7. ApplicationName
// ---------------------------------------------------------------------------
function formatAppAmount(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'number') return val.toLocaleString('en-IN');
  if (typeof val === 'string') {
    const num = Number(val);
    return isNaN(num) ? val : num.toLocaleString('en-IN');
  }
  if (typeof val === 'object' && val !== null && 'amount' in val) {
    const num = Number((val as any).amount);
    return isNaN(num) ? String((val as any).amount) : num.toLocaleString('en-IN');
  }
  return null;
}

export function ApplicationName({
  id,
  fallback = <NotSet />,
  linkToApp = false,
  showIdTooltip = true,
  compact = false,
  typographyProps,
  sx,
}: DisplayProps & { linkToApp?: boolean; compact?: boolean; showIdTooltip?: boolean }) {
  const canRead = useCanReadList('application.read');
  const { data: apps = [], isLoading } = useDisplayLookup<ApplicationItem>('/v1/applications', undefined, canRead);
  if (!id) return <>{fallback}</>;
  if (canRead && isLoading && apps.length === 0) return <LoadingName width={120} />;
  // Without application.read the number still shows, but not as a link to a page that would refuse the user.
  const appLink = linkToApp && canRead;
  const match = apps.find((a) => a.id === id);
  // The number the loan file shows (APP-XXXXXXXX), so a complaint, a task and the file name the application alike (re-test 4 2026-12-03).
  const appIdDisplay = applicationNumber(id);
  const amt = match ? formatAppAmount(match.requestedAmount) : null;
  const subtitle = match ? [match.productCategory, amt ? `₹${amt}` : null].filter(Boolean).join(' • ') : null;

  if (compact) {
    const text = subtitle ? `${appIdDisplay} (${subtitle})` : appIdDisplay;
    return (
      <Tooltip title={`Application ID: ${id}`} arrow placement="top">
        <span>
          <NameText
            name={text}
            fallback={fallback}
            to={appLink ? `/applications/${id}` : undefined}
            typographyProps={typographyProps}
            sx={sx}
          />
        </span>
      </Tooltip>
    );
  }

  const content = (
    <Box
      sx={{
        display: 'inline-flex',
        flexDirection: 'column',
        verticalAlign: 'middle',
        textAlign: 'inherit',
        ...sx,
      }}
    >
      <Typography
        component="span"
        variant="body2"
        fontWeight={600}
        color={appLink ? 'primary.main' : 'text.primary'}
        {...typographyProps}
      >
        {appIdDisplay}
      </Typography>
      {subtitle && (
        <Typography
          component="span"
          variant="caption"
          color="text.secondary"
          sx={{ fontWeight: 500, fontSize: '0.75rem', lineHeight: 1.25 }}
        >
          {subtitle}
        </Typography>
      )}
    </Box>
  );

  if (appLink) {
    return (
      <Tooltip title={`Application ID: ${id}`} arrow placement="top">
        <Link
          component={RouterLink}
          to={`/applications/${id}`}
          underline="hover"
          sx={{ display: 'inline-block', textDecoration: 'none' }}
        >
          {content}
        </Link>
      </Tooltip>
    );
  }

  return (
    <Tooltip title={`Application ID: ${id}`} arrow placement="top">
      {content}
    </Tooltip>
  );
}

// ---------------------------------------------------------------------------
// 8. ProductName
// ---------------------------------------------------------------------------
export function ProductName({ id, fallback = <NotSet />, typographyProps, sx }: DisplayProps) {
  const { data: products = [], isLoading } = useDisplayLookup<ProductItem>('/v1/products');
  if (!id) return <>{fallback}</>;
  if (isLoading && products.length === 0) return <LoadingName width={100} />;
  const name = products.find((p) => p.id === id)?.name ?? null;
  return <NameText name={name} fallback={fallback} typographyProps={typographyProps} sx={sx} />;
}
