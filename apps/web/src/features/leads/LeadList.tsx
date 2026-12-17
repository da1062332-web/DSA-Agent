import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Chip, Container, FormControl, InputLabel, MenuItem, Select } from '@mui/material';
import { UserPicker } from '../admin/components';
import { Can } from '../../shell/Can';
import { fetchLeads } from './api';
import { LeadScoreBadge } from './LeadScoreBadge';
import { duplicateFlagLabel, moneyLabel, productLabel, sentenceCase } from './lead-labels';
import type { LeadResource } from './types';
import { PageHeader, FilterToolbar, DataTable, StatusBadge, type ColumnDef } from '../../ui';
import { NotSet } from '../../ui/NotSet';
import { UserName, displayMobile } from '../../shell/display';
import { LEAD_PAGES, NewForYouBadge, NewLeadsStrip } from '../notifications/NewForYou';
import { useUnreadNoticesByRecord } from '../notifications/unread-notices';

export function LeadList() {
  const [stateFilter, setStateFilter] = useState<string>('');
  const [ownerFilter, setOwnerFilter] = useState<string>('');
  const [appliedState, setAppliedState] = useState<string>('');
  const [appliedOwner, setAppliedOwner] = useState<string>('');
  // P4-02: newest first (default) or the best score first.
  const [sort, setSort] = useState<'-createdAt' | '-score'>('-createdAt');
  const [appliedSort, setAppliedSort] = useState<'-createdAt' | '-score'>('-createdAt');
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);

  // The leads the person has been told about and not yet opened: marked in the list, named in the strip on top.
  const unreadByLead = useUnreadNoticesByRecord('/leads', LEAD_PAGES);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['leads', appliedState, appliedOwner, appliedSort, cursor],
    queryFn: () =>
      fetchLeads({
        state: appliedState || undefined,
        ownerUserId: appliedOwner || undefined,
        sort: appliedSort === '-score' ? '-score' : undefined,
        cursor,
        limit: 15,
      }),
  });

  const handleFilterApply = () => {
    setAppliedState(stateFilter);
    setAppliedOwner(ownerFilter);
    setAppliedSort(sort);
    setCursor(undefined);
    setCursorHistory([]);
  };

  const handleFilterReset = () => {
    setStateFilter('');
    setOwnerFilter('');
    setAppliedState('');
    setAppliedOwner('');
    setSort('-createdAt');
    setAppliedSort('-createdAt');
    setCursor(undefined);
    setCursorHistory([]);
  };

  const handleNextPage = () => {
    if (data?.meta?.nextCursor) {
      setCursorHistory((prev) => [...prev, cursor || '']);
      setCursor(data.meta.nextCursor);
    }
  };

  const handlePrevPage = () => {
    if (cursorHistory.length > 0) {
      const prev = cursorHistory[cursorHistory.length - 1];
      setCursorHistory((h) => h.slice(0, -1));
      setCursor(prev || undefined);
    }
  };

  const columns: ColumnDef<LeadResource>[] = [
    {
      id: 'fullName',
      header: 'Name',
      accessor: (lead) => (
        <Box>
          <Box component="span" sx={{ fontWeight: 600, color: 'text.primary' }}>
            {lead.fullName}
          </Box>
          <NewForYouBadge notice={unreadByLead.get(lead.id)} testId={`leads.new.${lead.id}`} />
          {lead.duplicateFlag !== 'NONE' && (
            <Chip
              label={duplicateFlagLabel(lead.duplicateFlag)}
              size="small"
              color="warning"
              variant="outlined"
              sx={{ ml: 1, height: 18, fontSize: '0.675rem' }}
            />
          )}
          {/* The masked mobile sits under the name instead of in its own column, so the table fits without a sideways scroll. */}
          <Box
            sx={{ fontSize: '0.75rem', color: 'text.secondary', whiteSpace: 'nowrap', mt: 0.25 }}
            data-testid={`leads.mobile.${lead.id}`}
          >
            {displayMobile(lead.mobileMasked)}
          </Box>
        </Box>
      ),
    },
    {
      // P4-02: 0-100; hover for the reasons.
      id: 'score',
      header: 'Score',
      accessor: (lead) => <LeadScoreBadge lead={lead} />,
    },
    {
      id: 'productCategory',
      header: 'Product',
      // The short code keeps the column narrow; the full name shows on hover.
      accessor: (lead) => <span title={productLabel(lead.productCategory)}>{lead.productCategory}</span>,
    },
    {
      id: 'indicativeAmount',
      header: 'Amount',
      accessor: (lead) => {
        const amount = moneyLabel(lead.indicativeAmount);
        return amount ? <Box sx={{ whiteSpace: 'nowrap' }}>{amount}</Box> : <NotSet />;
      },
    },
    {
      id: 'state',
      header: 'State',
      // The badge's colour comes from the state code; its words are the ones the filter and the lead page use ("Converted", not
      // "CONVERTED"; final re-test 2026-12-03, LEAD-10).
      accessor: (lead) => <StatusBadge status={lead.state} label={sentenceCase(lead.state)} />,
    },
    {
      id: 'priority',
      header: 'Priority',
      accessor: (lead) => (
        <StatusBadge
          status={lead.priority === 'HIGH' ? 'error' : lead.priority === 'LOW' ? 'neutral' : 'warning'}
          label={sentenceCase(lead.priority)}
          variant="outlined"
        />
      ),
    },
    {
      // TC-LEAD-WF2-012: the owner is shown in the list, not only through the filter.
      id: 'owner',
      header: 'Owner',
      accessor: (lead) => (
        <UserName id={lead.ownerUserId} fallback={lead.ownerQueueId ? 'Team queue' : 'Unassigned'} />
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (lead) => (
        <Button
          size="small"
          variant="outlined"
          color="info"
          component={RouterLink}
          to={`/leads/${lead.id}`}
          data-testid={`leads.view.${lead.id}`}
          sx={{
            whiteSpace: 'nowrap',
            py: 0.25,
            px: 1.5,
            fontSize: 12,
            borderRadius: 1.5,
            textTransform: 'none',
            fontWeight: 600,
          }}
        >
          View
        </Button>
      ),
    },
  ];

  return (
    <Container maxWidth={false} disableGutters>
      <PageHeader
        title="Leads"
        subtitle="Manage, qualify, and convert loan enquiry leads"
        actions={
          <>
            <Can action="lead.merge">
              <Button
                variant="outlined"
                component={RouterLink}
                to="/leads/duplicates"
                data-testid="leads.duplicates-button"
                sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 600 }}
              >
                Duplicate reviews
              </Button>
            </Can>
            <Can action="lead.create">
              <Button
                variant="contained"
                color="primary"
                component={RouterLink}
                to="/leads/new"
                data-testid="leads.create-button"
                sx={{ borderRadius: 2, textTransform: 'none', fontWeight: 700 }}
              >
                Create Lead
              </Button>
            </Can>
          </>
        }
      />

      <NewLeadsStrip />

      <FilterToolbar
        onApply={handleFilterApply}
        onReset={handleFilterReset}
        applyTestId="leads.filter.apply"
        filters={
          <>
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <InputLabel id="lead-state-filter-label">State</InputLabel>
              <Select
                labelId="lead-state-filter-label"
                value={stateFilter}
                label="State"
                onChange={(e) => setStateFilter(e.target.value)}
                data-testid="leads.filter.state"
                sx={{ borderRadius: 2 }}
              >
                <MenuItem value="">
                  <em>All States</em>
                </MenuItem>
                <MenuItem value="NEW">{sentenceCase('NEW')}</MenuItem>
                <MenuItem value="CONTACT_ATTEMPTED">{sentenceCase('CONTACT_ATTEMPTED')}</MenuItem>
                <MenuItem value="IN_PROGRESS">{sentenceCase('IN_PROGRESS')}</MenuItem>
                <MenuItem value="QUALIFIED">{sentenceCase('QUALIFIED')}</MenuItem>
                <MenuItem value="CONVERTED">{sentenceCase('CONVERTED')}</MenuItem>
                <MenuItem value="DISQUALIFIED">{sentenceCase('DISQUALIFIED')}</MenuItem>
                <MenuItem value="NOT_CONTACTABLE">{sentenceCase('NOT_CONTACTABLE')}</MenuItem>
              </Select>
            </FormControl>

            <FormControl size="small" sx={{ minWidth: 170 }}>
              <InputLabel id="lead-sort-label">Order</InputLabel>
              <Select
                labelId="lead-sort-label"
                value={sort}
                label="Order"
                onChange={(e) => setSort(e.target.value as '-createdAt' | '-score')}
                data-testid="leads.filter.sort"
                sx={{ borderRadius: 2 }}
              >
                <MenuItem value="-createdAt">Newest first</MenuItem>
                <MenuItem value="-score">Best score first</MenuItem>
              </Select>
            </FormControl>

            <Box sx={{ minWidth: 220 }}>
              <UserPicker
                multiple={false}
                size="small"
                label="Owner / Staff"
                placeholder="All owners or search..."
                value={ownerFilter || null}
                onChange={(id) => setOwnerFilter(id ?? '')}
                testId="leads.filter.owner"
                freeSolo
              />
            </Box>
          </>
        }
      />

      <DataTable<LeadResource>
        columns={columns}
        data={data?.data ?? []}
        keyExtractor={(lead) => lead.id}
        isLoading={isLoading}
        isError={isError}
        error={error}
        onRetry={refetch}
        emptyTitle="No leads found."
        emptyDescription="There are no leads matching your active filters."
        dataTestId="leads.table"
        pagination={{
          hasNextPage: Boolean(data?.meta?.nextCursor),
          hasPrevPage: cursorHistory.length > 0,
          onNext: handleNextPage,
          onPrev: handlePrevPage,
          nextTestId: 'leads.pagination.next',
        }}
      />
    </Container>
  );
}
