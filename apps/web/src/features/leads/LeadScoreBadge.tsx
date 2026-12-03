// The lead score (task P4-02, owner: Bhushan): a 0-100 badge; hovering it lists every reason with its points.
import { Box, Chip, Tooltip } from '@mui/material';
import type { LeadResource } from './types';

export type ScoreTone = 'success' | 'warning' | 'default';

/** 70 and above is a hot lead, 40 to 69 warm, below 40 cold. */
export function scoreTone(score: number): ScoreTone {
  return score >= 70 ? 'success' : score >= 40 ? 'warning' : 'default';
}

/** "+15 Source: Facebook", "-10 Not reached after 3 calls". */
export function scoreReasonLines(reasons: LeadResource['scoreReasons']): string[] {
  return (reasons ?? []).map((r) => `${r.points >= 0 ? '+' : ''}${r.points} ${r.label}`);
}

export function LeadScoreBadge({ lead }: { lead: Pick<LeadResource, 'id' | 'score' | 'scoreReasons'> }) {
  if (lead.score === null || lead.score === undefined) {
    return (
      <Box
        component="span"
        sx={{ color: 'text.disabled', fontSize: 13 }}
        data-testid={`leads.score.${lead.id}`}
      >
        —
      </Box>
    );
  }
  const lines = scoreReasonLines(lead.scoreReasons);
  return (
    <Tooltip
      arrow
      title={
        <Box sx={{ py: 0.5 }}>
          <Box sx={{ fontWeight: 700, mb: 0.5 }}>Score {lead.score} of 100</Box>
          {lines.map((l) => (
            <Box key={l}>{l}</Box>
          ))}
        </Box>
      }
    >
      <Chip
        label={lead.score}
        size="small"
        color={scoreTone(lead.score)}
        variant={scoreTone(lead.score) === 'default' ? 'outlined' : 'filled'}
        aria-label={`Score ${lead.score} of 100. ${lines.join('. ')}`}
        data-testid={`leads.score.${lead.id}`}
        sx={{ fontWeight: 700, minWidth: 40 }}
      />
    </Tooltip>
  );
}
