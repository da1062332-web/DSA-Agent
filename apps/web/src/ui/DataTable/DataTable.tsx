import React from 'react';
import {
  Box,
  Button,
  Card,
  CircularProgress,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { EmptyState } from '../AsyncContainer/EmptyState';
import { ErrorState } from '../AsyncContainer/ErrorState';

/** A cell with nothing to show: empty, null, or a dash placeholder from a render function. */
const isBlankCell = (value: React.ReactNode): boolean =>
  value === null || value === undefined || value === '' || value === '—' || value === '-';

export interface ColumnDef<T> {
  id: string;
  header?: React.ReactNode;
  label?: React.ReactNode;
  accessor?: (row: T) => React.ReactNode;
  render?: (row: T) => React.ReactNode;
  width?: string | number;
  align?: 'left' | 'center' | 'right';
  /**
   * Clickable data cell: shown in the primary (navy) link colour. In a table with onRowClick the first column
   * is a link by default; set false to keep a column as plain text.
   */
  link?: boolean;
}

export type Column<T> = ColumnDef<T>;

/** Navy, underlined-on-hover text for a clickable data cell. Buttons keep their own style. */
export function CellLink({ children }: { children: React.ReactNode }) {
  return (
    <Box
      component="span"
      sx={{
        color: 'primary.main',
        fontWeight: 600,
        cursor: 'pointer',
        '&:hover': { textDecoration: 'underline' },
      }}
    >
      {children}
    </Box>
  );
}

/**
 * Phone layout: which columns hold a row's buttons. They go at the foot of the card, without a label. A column counts when its id
 * says so (actions, action, actions-col…) or when it has no header text.
 */
export function isActionColumn<T>(col: ColumnDef<T>): boolean {
  const header = col.header ?? col.label;
  return /^actions?($|[-_])/i.test(col.id) || header === undefined || header === null || header === '';
}

/** One row as a phone card: label and value per column, the action columns at the foot. */
export function DataCard<T>({
  row,
  columns,
  onClick,
}: {
  row: T;
  columns: ColumnDef<T>[];
  onClick?: () => void;
}) {
  const cell = (col: ColumnDef<T>) =>
    col.accessor
      ? col.accessor(row)
      : col.render
        ? col.render(row)
        : (row as unknown as Record<string, React.ReactNode>)[col.id];
  const fields = columns.filter((c) => !isActionColumn(c));
  const actions = columns.filter((c) => isActionColumn(c)).map((c) => ({ id: c.id, content: cell(c) }));
  const shownActions = actions.filter((a) => !isBlankCell(a.content));
  return (
    <Box
      onClick={onClick}
      data-testid="datatable.card"
      sx={{
        px: 2,
        py: 1.5,
        borderBottom: '1px solid',
        borderColor: 'grey.100',
        cursor: onClick ? 'pointer' : 'default',
        '&:last-of-type': { borderBottom: 0 },
      }}
    >
      {fields.map((col, idx) => {
        const content = cell(col);
        const isLink = col.link ?? (Boolean(onClick) && idx === 0);
        return (
          <Box
            key={col.id}
            sx={{
              display: 'flex',
              gap: 1.5,
              alignItems: 'baseline',
              justifyContent: 'space-between',
              py: 0.5,
            }}
          >
            <Typography
              component="span"
              sx={{
                color: 'grey.500',
                fontWeight: 600,
                fontSize: '0.6875rem',
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                flexShrink: 0,
                maxWidth: '45%',
              }}
            >
              {col.header ?? col.label}
            </Typography>
            <Box sx={{ fontSize: '0.875rem', textAlign: 'right', minWidth: 0, overflowWrap: 'anywhere' }}>
              {isBlankCell(content) ? (
                <Typography
                  component="span"
                  variant="body2"
                  sx={{ color: 'text.disabled', fontStyle: 'italic' }}
                >
                  Not set
                </Typography>
              ) : isLink ? (
                <CellLink>{content}</CellLink>
              ) : (
                content
              )}
            </Box>
          </Box>
        );
      })}
      {shownActions.length > 0 && (
        <Box
          // A button press inside the card must not also open the row.
          onClick={(e) => e.stopPropagation()}
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 1,
            justifyContent: 'flex-end',
            pt: 1,
            '& .MuiStack-root, & > .MuiBox-root': { flexWrap: 'wrap', rowGap: 1 },
          }}
        >
          {shownActions.map((a) => (
            <React.Fragment key={a.id}>{a.content}</React.Fragment>
          ))}
        </Box>
      )}
    </Box>
  );
}

export interface DataTableProps<T> {
  columns: ColumnDef<T>[];
  data: T[];
  keyExtractor?: (item: T, idx?: number) => string | number;
  isLoading?: boolean;
  loading?: boolean;
  isError?: boolean;
  error?: string | Error | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyMessage?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  pagination?: {
    page?: number;
    totalPages?: number;
    hasNextPage?: boolean;
    hasPrevPage?: boolean;
    onNext: () => void;
    onPrev: () => void;
    nextTestId?: string;
    prevTestId?: string;
  };
  onRowClick?: (item: T) => void;
  dataTestId?: string;
  elevation?: number;
}

export function DataTable<T>({
  columns,
  data,
  keyExtractor,
  isLoading = false,
  loading = false,
  isError = false,
  error,
  onRetry,
  emptyTitle = 'No records found',
  emptyMessage,
  emptyDescription = 'There are no items to display matching the current criteria.',
  emptyAction,
  pagination,
  onRowClick,
  dataTestId,
  elevation = 0,
}: DataTableProps<T>) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const effectiveLoading = isLoading || loading;
  const effectiveEmptyTitle = emptyMessage || emptyTitle;
  const getKey =
    keyExtractor ??
    ((item: any, idx?: number) =>
      item?.id ?? item?.key ?? (idx !== undefined ? `row-${idx}` : JSON.stringify(item)));
  if (isError) {
    return (
      <Box sx={{ my: 2 }}>
        <ErrorState error={error} onRetry={onRetry} />
      </Box>
    );
  }

  return (
    <Card
      elevation={elevation}
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: '10px',
        overflow: 'hidden',
        bgcolor: 'background.paper',
      }}
    >
      {phone ? (
        // Phone: one card per row instead of a table that needs sideways scrolling (mobile-friendly pass).
        <Box data-testid={dataTestId} data-layout="cards">
          {effectiveLoading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <Box
                key={`skeleton-${i}`}
                sx={{ px: 2, py: 1.5, borderBottom: '1px solid', borderColor: 'grey.100' }}
              >
                <Skeleton variant="text" width="70%" height={22} />
                <Skeleton variant="text" width="50%" height={22} />
              </Box>
            ))
          ) : data.length === 0 ? (
            <Box sx={{ py: 5, px: 2 }}>
              <EmptyState
                title={effectiveEmptyTitle}
                description={emptyDescription}
                action={emptyAction}
                compact
              />
            </Box>
          ) : (
            data.map((row, rIdx) => (
              <DataCard
                key={getKey(row, rIdx)}
                row={row}
                columns={columns}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              />
            ))
          )}
        </Box>
      ) : (
        <TableContainer>
          <Table data-testid={dataTestId}>
            <TableHead>
              <TableRow sx={{ bgcolor: 'grey.50' }}>
                {columns.map((col) => (
                  <TableCell
                    key={col.id}
                    align={col.align ?? 'left'}
                    sx={{
                      width: col.width,
                      color: 'grey.500',
                      fontWeight: 600,
                      fontSize: '0.75rem',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                      py: 1.25,
                      borderBottom: '1px solid',
                      borderColor: 'divider',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {col.header ?? col.label}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {effectiveLoading ? (
                // Skeletons
                Array.from({ length: 5 }).map((_, rIdx) => (
                  <TableRow key={`skeleton-${rIdx}`}>
                    {columns.map((col, cIdx) => (
                      <TableCell key={`col-${cIdx}`} align={col.align ?? 'left'}>
                        <Skeleton variant="text" width={col.width ? '80%' : '60%'} height={24} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : data.length === 0 ? (
                // Empty
                <TableRow>
                  <TableCell colSpan={columns.length} align="center" sx={{ py: 6, border: 0 }}>
                    <EmptyState
                      title={effectiveEmptyTitle}
                      description={emptyDescription}
                      action={emptyAction}
                      compact
                    />
                  </TableCell>
                </TableRow>
              ) : (
                // Data Rows
                data.map((row, rIdx) => {
                  const key = getKey(row, rIdx);
                  const isClickable = Boolean(onRowClick);
                  return (
                    <TableRow
                      key={key}
                      hover
                      onClick={isClickable ? () => onRowClick?.(row) : undefined}
                      sx={{
                        cursor: isClickable ? 'pointer' : 'default',
                        transition: 'background-color 0.15s ease',
                        '&:last-child td': { borderBottom: 0 },
                      }}
                    >
                      {columns.map((col, cIdx) => {
                        const content = col.accessor
                          ? col.accessor(row)
                          : col.render
                            ? col.render(row)
                            : (row as any)[col.id];
                        const isLink = col.link ?? (isClickable && cIdx === 0);
                        return (
                          <TableCell
                            key={col.id}
                            align={col.align ?? 'left'}
                            sx={{
                              py: 1.25,
                              fontSize: '0.875rem',
                              borderColor: 'grey.100',
                            }}
                          >
                            {isBlankCell(content) ? (
                              <Typography
                                component="span"
                                variant="body2"
                                sx={{ color: 'text.disabled', fontStyle: 'italic' }}
                              >
                                Not set
                              </Typography>
                            ) : isLink ? (
                              <CellLink>{content}</CellLink>
                            ) : (
                              content
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {pagination && (
        <Box
          sx={{
            p: 1.5,
            px: 2.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid',
            borderColor: 'divider',
            bgcolor: 'grey.50',
            flexWrap: 'wrap',
            gap: 1,
          }}
        >
          <Typography variant="caption" color="text.secondary" fontWeight={500}>
            {pagination.page !== undefined && pagination.totalPages !== undefined
              ? `Page ${pagination.page} of ${pagination.totalPages}`
              : `Showing ${data.length} records`}
          </Typography>

          <Stack direction="row" spacing={1}>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              disabled={pagination.hasPrevPage === false}
              onClick={pagination.onPrev}
              data-testid={pagination.prevTestId}
              sx={{
                borderRadius: 1.5,
                borderColor: 'divider',
                fontSize: 12,
                px: 1.5,
                py: 0.3,
                bgcolor: 'background.paper',
              }}
            >
              Previous
            </Button>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              disabled={pagination.hasNextPage === false}
              onClick={pagination.onNext}
              data-testid={pagination.nextTestId}
              sx={{
                borderRadius: 1.5,
                borderColor: 'divider',
                fontSize: 12,
                px: 1.5,
                py: 0.3,
                bgcolor: 'background.paper',
              }}
            >
              Next
            </Button>
          </Stack>
        </Box>
      )}
    </Card>
  );
}
