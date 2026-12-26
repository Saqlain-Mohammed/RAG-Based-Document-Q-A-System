import { apiClient } from '@/lib/apiClient';
import type { ProvidersHealth } from '@/types';

/** Provider reachability, so setup problems are diagnosable from the UI. */
export const healthService = {
  providers(): Promise<ProvidersHealth> {
    return apiClient.get<ProvidersHealth>('/health/providers');
  },
};
