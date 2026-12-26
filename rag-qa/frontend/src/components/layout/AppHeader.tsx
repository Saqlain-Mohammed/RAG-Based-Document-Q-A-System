import { useEffect, useState } from 'react';
import { useAuth, useTheme, useToast } from '@/hooks';
import { healthService } from '@/services';
import { Button, Icon, Menu, MenuDivider, MenuItem } from '@/components/ui';
import { errorMessage } from '@/lib/apiClient';
import type { ProvidersHealth } from '@/types';
import './AppHeader.css';

const THEME_ICON = { light: 'sun', dark: 'moon', system: 'monitor' } as const;
const THEME_LABEL = { light: 'Light', dark: 'Dark', system: 'System' } as const;

/**
 * Application header.
 *
 * Deliberately sparse: a sidebar toggle, the app name, and one account menu.
 * Provider status, Privacy Mode, theme and sign-out used to sit here as
 * separate always-visible controls — nine competing elements above a reading
 * surface. They now live inside the menu, which is where secondary controls
 * belong when the primary task is reading an answer. The current mode (Chat,
 * Facts, ...) is shown by the workspace toggle below this bar, not here.
 */
export function AppHeader({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const { user, signOut, setPrivacyMode } = useAuth();
  const { preference, cycle } = useTheme();
  const { notify } = useToast();
  const [health, setHealth] = useState<ProvidersHealth | null>(null);

  useEffect(() => {
    let cancelled = false;
    healthService
      .providers()
      .then((result) => !cancelled && setHealth(result))
      .catch(() => !cancelled && setHealth(null));
    return () => {
      cancelled = true;
    };
    // Re-check when Privacy Mode flips, since it changes which provider serves.
  }, [user?.privacy_mode]);

  if (!user) return null;

  async function togglePrivacy() {
    const next = !user!.privacy_mode;
    try {
      await setPrivacyMode(next);
      notify(
        next
          ? 'Privacy Mode on — new answers use local Ollama.'
          : 'Privacy Mode off — using the configured provider.',
        next ? 'success' : 'info',
      );
    } catch (err) {
      notify(errorMessage(err, 'Could not change Privacy Mode.'), 'error');
    }
  }

  const localOnly = user.privacy_mode || health?.configured_mode === 'ollama';
  const localReady = Boolean(health?.ollama.reachable && health.ollama.model_installed);
  const providerReady = localOnly ? localReady : Boolean(health?.openrouter.reachable) ||
    (health?.configured_mode === 'auto' && localReady);

  const providerLabel = !health
    ? 'Checking provider…'
    : localOnly
      ? providerReady
        ? `Local · ${health.ollama.model}`
        : 'Local model unavailable'
      : health.openrouter.reachable
        ? 'Online · OpenRouter'
        : providerReady
          ? `Local · ${health.ollama.model}`
          : 'No provider available';

  return (
    <header className="app-header">
      <Button
        variant="icon"
        className="app-header__toggle"
        aria-label="Toggle sidebar"
        onClick={onToggleSidebar}
      >
        <Icon name="sidebar" size={17} />
      </Button>

      <h1 className="app-header__title"><Icon name="view-document" size={21} />RAG Document Q&amp;A</h1>

      <div className="app-header__actions">
        {/* Status is a dot, not a sentence: it only needs attention when wrong. */}
        <span
          className={`app-header__status${providerReady ? ' is-ready' : ''}`}
          title={providerLabel}
        >
          <span className="app-header__dot" aria-hidden="true" />
          <span className="app-header__status-text">{providerLabel}</span>
        </span>

        <Menu
          label="Account and settings"
          trigger={<span className="app-header__avatar">{user.email.charAt(0).toUpperCase()}</span>}
        >
          <MenuItem readOnly>{user.email}</MenuItem>
          <MenuItem readOnly>{providerLabel}</MenuItem>
          <MenuDivider />

          <MenuItem
            icon={<Icon name={user.privacy_mode ? 'lock' : 'unlock'} size={15} />}
            onClick={() => void togglePrivacy()}
          >
            Privacy Mode: {user.privacy_mode ? 'On' : 'Off'}
          </MenuItem>

          <MenuItem icon={<Icon name={THEME_ICON[preference]} size={15} />} onClick={cycle}>
            Theme: {THEME_LABEL[preference]}
          </MenuItem>

          <MenuDivider />
          <MenuItem danger icon={<Icon name="close" size={15} />} onClick={() => void signOut()}>
            Sign out
          </MenuItem>
        </Menu>
      </div>
    </header>
  );
}
