import { Button } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

export interface ViewButtonProps {
  /** The record's detail page. Give this, or onClick when the record opens in place (a panel or a dialog). */
  to?: string;
  onClick?: () => void;
  /** Button text; "View" by default. */
  label?: string;
  'data-testid'?: string;
}

const sx = {
  py: 0.25,
  px: 1.5,
  fontSize: 12,
  borderRadius: 1.5,
  textTransform: 'none',
  fontWeight: 600,
  whiteSpace: 'nowrap',
} as const;

/**
 * The one way a list row opens its record: a small outlined "View" button in the last column ("Actions", aligned right). The
 * row's name stays plain text, and the row itself does not open on click.
 */
export function ViewButton({ to, onClick, label = 'View', 'data-testid': testId }: ViewButtonProps) {
  if (to) {
    return (
      <Button size="small" variant="outlined" component={RouterLink} to={to} data-testid={testId} sx={sx}>
        {label}
      </Button>
    );
  }
  return (
    <Button size="small" variant="outlined" onClick={onClick} data-testid={testId} sx={sx}>
      {label}
    </Button>
  );
}
