// Shows which record a sidebar dot is about (CMP-NTF.01.1). The dot on "Leads" says a lead is waiting; these mark the lead itself in the
// list, and the strip on top of the Leads list names the ones that are not on the page being shown.
import { Box, Chip, Tooltip } from '@mui/material';
import { useQueries } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import { fetchLeadById } from '../leads/api';
import { useUnreadNoticesByRecord, type UnreadNotice } from './unread-notices';

/** Pages under /leads that are not a lead. */
export const LEAD_PAGES = ['calling-list', 'calls', 'new', 'duplicates'] as const;
/** At most this many names in the strip; the rest are counted. */
export const STRIP_LIMIT = 5;

const DOT = '#DC2626';

/** A small red "New for you" beside a record whose notification has not been read. Nothing when there is none. */
export function NewForYouBadge({ notice, testId }: { notice: UnreadNotice | undefined; testId: string }) {
  if (!notice) return null;
  return (
    <Tooltip title={notice.title ?? 'New for you'} arrow>
      <Chip
        label="New for you"
        size="small"
        data-testid={testId}
        icon={
          <Box
            component="span"
            sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: DOT, ml: '6px !important' }}
          />
        }
        sx={{
          ml: 1,
          height: 18,
          fontSize: '0.675rem',
          fontWeight: 700,
          color: DOT,
          bgcolor: '#FEF2F2',
          border: '1px solid #FECACA',
        }}
      />
    </Tooltip>
  );
}

/** "New for you": the leads waiting to be opened, by name, each a link to the lead. Opening the lead reads its notification. */
export function NewLeadsStrip() {
  const byLead = useUnreadNoticesByRecord('/leads', LEAD_PAGES);
  const ids = [...byLead.keys()];
  const shown = ids.slice(0, STRIP_LIMIT);
  const leads = useQueries({
    queries: shown.map((id) => ({
      queryKey: ['lead', id, 'name'],
      queryFn: () => fetchLeadById(id),
      staleTime: 60_000,
      retry: false,
    })),
  });
  if (ids.length === 0) return null;
  return (
    <Box
      data-testid="leads.new-for-you"
      sx={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 1,
        mb: 2,
        px: 2,
        py: 1.25,
        borderRadius: 2,
        bgcolor: '#FEF2F2',
        border: '1px solid #FECACA',
      }}
    >
      <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: DOT }} />
      <Box component="span" sx={{ fontWeight: 700, fontSize: 13, color: '#991B1B' }}>
        New for you
      </Box>
      <Box component="span" sx={{ fontSize: 13, color: 'text.secondary' }}>
        {ids.length === 1 ? 'A lead was assigned to you:' : `${ids.length} leads were assigned to you:`}
      </Box>
      {shown.map((id, i) => (
        <Chip
          key={id}
          component={RouterLink}
          to={`/leads/${id}`}
          clickable
          size="small"
          label={leads[i]?.data?.lead.fullName ?? 'Open lead'}
          data-testid={`leads.new-for-you.${id}`}
          sx={{ fontWeight: 600 }}
        />
      ))}
      {ids.length > shown.length && (
        <Box component="span" sx={{ fontSize: 13, color: 'text.secondary' }}>
          and {ids.length - shown.length} more
        </Box>
      )}
    </Box>
  );
}
