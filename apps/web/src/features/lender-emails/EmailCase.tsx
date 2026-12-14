// F-05: whose loan file a banking partner's email is about, and choosing it when the email could not be matched by its reference.
// Everything is read through the existing case, application and customer endpoints, so a person sees only what those already allow.
import { Autocomplete, Box, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { LENDER_EMAIL_STATUSES, VALID_LENDER_CASE_TRANSITIONS, type LenderEmailStatus } from '@dsa/contracts';
import { applicationLabel, statusWords } from '../../shell/application-label';
import { CustomerName } from '../../shell/display';
import { useLookup, useResource } from '../admin/api';
import { applicationNumber } from '../applications/loan-file';
import { fetchAllLenderCases, fetchLenderCase } from '../lender-cases/api';
import type { LenderCaseResource } from '../lender-cases/types';

interface ApplicationRow {
  id: string;
  customerId: string;
  productCategory: string;
}

/** The customer and application number of a matched case, with the link to the case. A part the person may not read is left out. */
export function EmailCase({ caseId }: { caseId: string }) {
  const found = useQuery({ queryKey: ['lender-case', caseId], queryFn: () => fetchLenderCase(caseId) });
  const applicationId = found.data?.case.applicationId;
  const app = useResource<ApplicationRow>(applicationId ? `/v1/applications/${applicationId}` : null);
  return (
    <Box data-testid={`lenderEmails.case.${caseId}`}>
      {app.data && (
        <CustomerName
          id={app.data.customerId}
          fallback={null}
          typographyProps={{ variant: 'body2', fontWeight: 600 }}
        />
      )}
      {applicationId && (
        <Typography variant="caption" color="text.secondary" display="block" noWrap>
          {applicationNumber(applicationId)}
        </Typography>
      )}
      <RouterLink to={`/lender-cases/${caseId}`}>Open case</RouterLink>
    </Box>
  );
}

/** A case an email can still move: submitted, and not yet approved, rejected or closed. */
export const takesEmails = (c: Pick<LenderCaseResource, 'status'>) =>
  VALID_LENDER_CASE_TRANSITIONS[c.status].some((to) =>
    (LENDER_EMAIL_STATUSES as readonly string[]).includes(to as LenderEmailStatus),
  );

const MAX_PAGES = 5;
export async function fetchCasesOfLender(lenderId: string): Promise<LenderCaseResource[]> {
  const all: LenderCaseResource[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await fetchAllLenderCases({ lenderId, limit: 200, cursor });
    all.push(...res.data);
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return all;
}

/** Choose a case of this banking partner by customer, application number or reference. Falls back to typing the ID if the list fails. */
export function LenderCasePicker({
  lenderId,
  value,
  onChange,
  helperText,
}: {
  lenderId: string;
  value: string;
  onChange: (caseId: string) => void;
  helperText?: string;
}) {
  const cases = useQuery({
    queryKey: ['lender-cases', 'of-lender', lenderId],
    queryFn: () => fetchCasesOfLender(lenderId),
  });
  const apps = useLookup<ApplicationRow>('/v1/applications');
  const customers = useLookup<{ id: string; fullName: string }>('/v1/customers');

  const options = useMemo(
    () => (cases.data ?? []).filter((c) => takesEmails(c) || c.id === value),
    [cases.data, value],
  );
  const labels = useMemo(() => {
    const appById = new Map((apps.data ?? []).map((a) => [a.id, a]));
    const nameById = new Map((customers.data ?? []).map((c) => [c.id, c.fullName]));
    return new Map(
      options.map((c) => {
        const app = appById.get(c.applicationId);
        return [
          c.id,
          applicationLabel(app ?? { id: c.applicationId }, app ? nameById.get(app.customerId) : null),
        ];
      }),
    );
  }, [options, apps.data, customers.data]);

  if (cases.isError) {
    return (
      <TextField
        label="Banking partner case ID"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="lcs_…"
        helperText="The list of cases could not be loaded. Paste the case ID."
        inputProps={{ 'data-testid': 'lenderEmails.accept.caseId' }}
      />
    );
  }

  const details = (c: LenderCaseResource) =>
    [c.lenderReference ? `Their number ${c.lenderReference}` : 'No number yet', statusWords(c.status)].join(
      ' · ',
    );
  return (
    <Autocomplete<LenderCaseResource>
      options={options}
      loading={cases.isPending}
      value={options.find((c) => c.id === value) ?? null}
      onChange={(_e, c) => onChange(c?.id ?? '')}
      getOptionLabel={(c) => labels.get(c.id) ?? c.id}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      filterOptions={(all, { inputValue }) => {
        const typed = inputValue.trim().toLowerCase();
        return all.filter((c) =>
          `${labels.get(c.id) ?? ''} ${c.lenderReference ?? ''} ${c.id}`.toLowerCase().includes(typed),
        );
      }}
      noOptionsText="No open case of this banking partner matches."
      renderOption={(props, c) => (
        <li {...props} key={c.id}>
          <Box>
            <Typography variant="body2" fontWeight={600}>
              {labels.get(c.id)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {details(c)}
            </Typography>
          </Box>
        </li>
      )}
      renderInput={(params) => (
        <TextField
          {...params}
          label="Loan file"
          placeholder="Customer, application or their number"
          helperText={helperText}
          inputProps={{ ...params.inputProps, 'data-testid': 'lenderEmails.accept.caseId' }}
        />
      )}
    />
  );
}
