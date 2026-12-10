"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ellipsis, Search } from "lucide-react";
import { useDismiss } from "@/hooks/useDismiss";
import { useCommandPalette } from "@/features/command-palette/components/CommandPaletteProvider";
import { NAV_ITEMS, OWNER_NAV, isActive, type NavItem } from "@/app/(app)/_components/navItems";
import ThemeToggle from "@/features/theme/components/ThemeToggle";
import AccountMoreItems from "@/features/auth/components/AccountMoreItems";

const TABS: NavItem[] = [NAV_ITEMS.dashboard, NAV_ITEMS.today, NAV_ITEMS.tasks, NAV_ITEMS.calendar];
const MORE_ITEMS: NavItem[] = [
  NAV_ITEMS.stats,
  NAV_ITEMS.labels,
  NAV_ITEMS.settings,
  NAV_ITEMS.about,
];
/** The owner-only entries (Learn #469, Training #510) go directly under Stats. */
const OWNER_MORE_ITEMS: NavItem[] = [NAV_ITEMS.stats, ...OWNER_NAV, ...MORE_ITEMS.slice(1)];

const tabClasses =
  "flex min-h-11 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl text-[11px] outline-none! transition-colors focus-visible:shadow-focus";

const menuItemClasses =
  "flex w-full cursor-pointer items-center gap-3 rounded-field px-3 py-2.5 text-left text-sm outline-none! transition-colors hover:bg-line focus-visible:bg-line";

/**
 * Mobile navigation below md (#235): a bar fixed to the bottom with
 * Dashboard, Today, Tasks, Calendar and More. More opens a small menu above
 * the bar with Stats, Labels, Settings, About (#83), Search, the theme toggle (#266)
 * and the account (sign in / sign out, #445) —
 * plain React state with useDismiss (Escape or an outside click closes
 * it, focus returns to the More button). More counts as active on /stats, /labels, /settings and (owner only) /learn and /training.
 */
export default function BottomTabBar({ isOwner = false }: { isOwner?: boolean }) {
  const pathname = usePathname();
  const { openPalette } = useCommandPalette();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const moreItems = isOwner ? OWNER_MORE_ITEMS : MORE_ITEMS;
  const moreActive = moreItems.some((item) => isActive(pathname, item.href));

  useDismiss(menuOpen, () => setMenuOpen(false), [menuRef, moreRef], moreRef);

  return (
    <nav
      aria-label="Main navigation"
      className="fixed inset-x-0 bottom-0 z-40 bg-base-200 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-bar md:hidden"
    >
      {menuOpen && (
        <div
          ref={menuRef}
          id="more-menu"
          className="absolute right-2 bottom-full mb-2 w-56 rounded-box border border-line-strong bg-base-300 p-1 shadow-overlay"
        >
          {moreItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              aria-current={isActive(pathname, item.href) ? "page" : undefined}
              className={menuItemClasses}
            >
              <item.icon size={16} strokeWidth={1.8} />
              {item.label}
            </Link>
          ))}
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              openPalette();
            }}
            className={menuItemClasses}
          >
            <Search size={16} strokeWidth={1.8} />
            Search
          </button>
          <ThemeToggle onToggle={() => setMenuOpen(false)} className={menuItemClasses} />
          <div aria-hidden className="mx-2 my-1 h-px bg-line-strong" />
          <AccountMoreItems itemClassName={menuItemClasses} onDone={() => setMenuOpen(false)} />
        </div>
      )}

      <ul className="flex items-stretch gap-1">
        {TABS.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href} className="flex flex-1">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`${tabClasses} ${active ? "text-base-content" : "text-subtle"}`}
              >
                <item.icon
                  size={20}
                  strokeWidth={1.8}
                  className={active ? "text-primary" : undefined}
                />
                {item.label}
              </Link>
            </li>
          );
        })}
        <li className="flex flex-1">
          <button
            ref={moreRef}
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-controls="more-menu"
            className={`${tabClasses} ${moreActive || menuOpen ? "text-base-content" : "text-subtle"}`}
          >
            <Ellipsis
              size={20}
              strokeWidth={1.8}
              className={moreActive ? "text-primary" : undefined}
            />
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}
