// The tenant's reason lists for the lead screens (owner: Bhushan; task P4-01). Retired reasons are included so old leads still show
// theirs; dropdowns offer only active ones (pickableReasons).
import { useQuery } from '@tanstack/react-query';
import { fetchReasonMasters } from './api';

export function useReasonMasters() {
  return useQuery({
    queryKey: ['reason-masters', 'all'],
    queryFn: () => fetchReasonMasters({ includeRetired: true }),
    staleTime: 60_000,
  });
}
