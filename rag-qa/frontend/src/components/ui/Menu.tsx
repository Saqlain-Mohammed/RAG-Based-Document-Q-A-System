import { useEffect, useRef, useState, type ReactNode } from 'react';
import { joinClasses } from '@/lib/format';
import './Menu.css';

export interface MenuProps {
  /** The control that opens the menu. Receives no props — wire your own label. */
  trigger: ReactNode;
  children: ReactNode;
  align?: 'start' | 'end';
  label: string;
}

/**
 * Dropdown menu.
 *
 * Exists so secondary controls (account, status, preferences) collapse behind
 * one affordance instead of each claiming permanent header space. Handles the
 * parts a bare `<div>` would not: Escape to close, click-outside to dismiss,
 * focus returned to the trigger, and `aria-expanded` so the state is announced.
 */
export function Menu({ trigger, children, align = 'end', label }: MenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="menu" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="menu__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger}
      </button>

      {open ? (
        <div
          className={joinClasses('menu__panel', `menu__panel--${align}`)}
          role="menu"
          // Any activation inside closes the menu, which is what a menu should
          // do — otherwise every item has to remember to close it itself.
          onClick={() => setOpen(false)}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

export interface MenuItemProps {
  children: ReactNode;
  onClick?: () => void;
  icon?: ReactNode;
  danger?: boolean;
  /** Renders a non-interactive row — for status readouts inside the menu. */
  readOnly?: boolean;
}

export function MenuItem({ children, onClick, icon, danger, readOnly }: MenuItemProps) {
  if (readOnly) {
    return (
      <div className="menu__item menu__item--readonly">
        {icon ? <span className="menu__icon">{icon}</span> : null}
        <span className="menu__label">{children}</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      role="menuitem"
      className={joinClasses('menu__item', danger && 'menu__item--danger')}
      onClick={onClick}
    >
      {icon ? <span className="menu__icon">{icon}</span> : null}
      <span className="menu__label">{children}</span>
    </button>
  );
}

export function MenuDivider() {
  return <div className="menu__divider" role="separator" />;
}
