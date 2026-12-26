import { apiClient } from '@/lib/apiClient';
import type { AuthMode, Credentials, PrivacyStatus, User } from '@/types';

/**
 * Authentication and privacy settings.
 *
 * The session lives in an httpOnly cookie the browser manages, so there is no
 * token to store or pass around — `getCurrentUser` is how the app discovers
 * whether a session exists.
 */
export const authService = {
  async authenticate(mode: AuthMode, credentials: Credentials): Promise<User> {
    await apiClient.post<Pick<User, 'id' | 'email' | 'display_name'>>(
      `/auth/${mode}`,
      credentials,
      // A failed sign-in is an expected outcome here, not an expired session,
      // so it must not trigger the global logout broadcast.
      { notifyOnUnauthorized: false },
    );
    return authService.getCurrentUser();
  },

  getCurrentUser(): Promise<User> {
    return apiClient.get<User>('/auth/me', undefined, { notifyOnUnauthorized: false });
  },

  async logout(): Promise<void> {
    await apiClient.post('/auth/logout');
  },

  setPrivacyMode(enabled: boolean): Promise<{ privacy_mode: boolean; provider: string | null }> {
    return apiClient.put('/auth/me/privacy-mode', { enabled });
  },

  getPrivacyStatus(): Promise<PrivacyStatus> {
    return apiClient.get<PrivacyStatus>('/privacy/status');
  },

  /** Whether the server has Google OAuth credentials configured at all. */
  googleStatus(): Promise<{ enabled: boolean }> {
    return apiClient.get<{ enabled: boolean }>('/auth/google/status', undefined, {
      notifyOnUnauthorized: false,
    });
  },

  /** Full-page navigation, not a fetch — Google's consent screen has to be a
   *  real top-level browser navigation, not something read into app state. */
  googleLoginUrl(): string {
    return apiClient.url('/auth/google/login');
  },
};
