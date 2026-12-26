import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { AppHeader } from './AppHeader';
import { AppSidebar } from './AppSidebar';
import './AppLayout.css';

/**
 * Shell for every authenticated route.
 *
 * Owns the sidebar's open state because two children need it: the header
 * toggles it and the sidebar reacts. A context would be ceremony for one
 * boolean shared between siblings one level down.
 */
export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const main = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();

  // On mobile the sidebar is a drawer over the content; leaving it open across
  // a navigation would hide the page the user just asked for.
  useEffect(() => setSidebarOpen(false), [pathname]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const desktop = window.matchMedia('(min-width: 901px)');
    const dismiss = () => setSidebarOpen(false);
    const previous = document.activeElement as HTMLElement | null;
    const panel = main.current;
    if (panel) panel.inert = true;
    document.querySelector<HTMLButtonElement>('.sidebar__close')?.focus();
    desktop.addEventListener('change', dismiss);
    return () => {
      desktop.removeEventListener('change', dismiss);
      if (panel) panel.inert = false;
      previous?.focus();
    };
  }, [sidebarOpen]);

  return (
    <div className="app-layout">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <AppSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {sidebarOpen ? (
        <button
          type="button"
          className="app-layout__scrim"
          tabIndex={-1}
          aria-label="Dismiss sidebar"
          onClick={() => setSidebarOpen(false)}
        />
      ) : null}

      <div ref={main} className="app-layout__main">
        <AppHeader onToggleSidebar={() => setSidebarOpen((v) => !v)} />
        <main className="app-layout__content" id="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
