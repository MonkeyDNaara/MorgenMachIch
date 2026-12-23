"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Search } from "lucide-react";
import { useOpenTodayCount } from "@/features/tasks/hooks/useOpenTodayCount";
import { useModKey } from "@/hooks/useModKey";
import { useCommandPalette } from "@/features/command-palette/components/CommandPaletteProvider";
import LogoMark from "@/components/ui/LogoMark";
import ThemeToggle from "@/features/theme/components/ThemeToggle";
import AccountNavEntry from "@/features/auth/components/AccountNavEntry";
import {
  mainNav,
  NAV_ITEMS,
  TASKS_GROUP,
  isActive,
  isGroup,
  isGroupActive,
  type NavGroup,
  type NavItem,
} from "@/app/(app)/_components/navItems";

function itemClasses(active: boolean, size = "h-10 w-10"): string {
  const base = `${size} flex items-center justify-center gap-3 rounded-xl text-sm outline-none! transition-colors focus-visible:shadow-focus lg:w-full lg:justify-start lg:px-3`;
  return active
    ? `${base} bg-base-300 text-base-content shadow-raised-sm`
    : `${base} text-muted hover:bg-line hover:text-base-content`;
}

function OpenCount({ count }: { count?: number }) {
  if (!count) return null;
  return <span className="hidden font-mono text-meta text-subtle lg:inline">{count}</span>;
}

type NavLinkProps = { item: NavItem; active: boolean; count?: number; nested?: boolean };

function NavLink({ item, active, count, nested = false }: NavLinkProps) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-label={item.name ?? item.label}
      aria-current={active ? "page" : undefined}
      title={item.name ?? item.label}
      className={itemClasses(active, nested ? "h-9 w-9" : undefined)}
    >
      <Icon
        size={nested ? 16 : 18}
        strokeWidth={1.8}
        className={active ? "shrink-0 text-primary" : "shrink-0"}
      />
      <span className="hidden flex-1 lg:inline">{item.label}</span>
      <OpenCount count={count} />
    </Link>
  );
}

/**
 * An expandable entry, Tasks (#568) or Stats (#574): the button only opens and closes the list, it never
 * navigates. The list opens by itself whenever one of its pages is reached and stays as it is
 * otherwise. While it is closed, the button stands in for its pages: it is highlighted on them
 * and, for Tasks, carries the count of Today.
 */
function NavGroupEntry({
  group,
  pathname,
  todayCount,
}: {
  group: NavGroup;
  pathname: string;
  todayCount?: number;
}) {
  const active = isGroupActive(pathname, group);
  const [open, setOpen] = useState(active);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (active) setOpen(true);
  }
  const listId = useId();
  const standsIn = active && !open;
  const Icon = group.icon;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={group.label}
        aria-expanded={open}
        aria-controls={listId}
        aria-current={standsIn ? "true" : undefined}
        title={group.label}
        className={`${itemClasses(standsIn)} cursor-pointer max-lg:gap-px`}
      >
        <Icon
          size={18}
          strokeWidth={1.8}
          className={standsIn ? "shrink-0 text-primary" : "shrink-0"}
        />
        <span className="hidden flex-1 text-left lg:inline">{group.label}</span>
        {!open && <OpenCount count={todayCount} />}
        <ChevronDown
          aria-hidden
          strokeWidth={1.8}
          className={`size-2.5 shrink-0 motion-safe:transition-transform lg:size-4 ${
            open ? "rotate-180 lg:rotate-0" : "lg:-rotate-90"
          }`}
        />
      </button>
      {open && (
        <ul
          id={listId}
          aria-label={group.label}
          className="mt-1 flex flex-col items-center gap-0.5 rounded-box surface-sunken p-0.5 lg:items-stretch lg:bg-transparent lg:p-0 lg:pl-5 lg:shadow-none"
        >
          {group.items.map((item) => (
            <li key={item.href}>
              <NavLink
                nested
                item={item}
                active={isActive(pathname, item.href)}
                count={item === NAV_ITEMS.today ? todayCount : undefined}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * App navigation from md up (#235): a 64 px icon rail at md that grows
 * into a text sidebar at lg — the same markup, labels are just hidden
 * below lg. Below md the BottomTabBar takes over. The task pages sit in
 * the expandable Tasks group (#568), the stats pages in the Stats group (#574); Today shows how many open tasks are
 * due today or overdue. The account entry (#445) sits above Settings.
 * In a low window it scrolls inside itself (#583); the rail hides the scrollbar, which would
 * take the room of the icons. It lies above the page content, so the account menu does too.
 * `isOwner` adds the owner-only entries Learn (#469) and Training (#510).
 */
export default function AppNav({ isOwner = false }: { isOwner?: boolean }) {
  const pathname = usePathname();
  const { openPalette } = useCommandPalette();
  const modKey = useModKey();
  const todayCount = useOpenTodayCount();

  return (
    <nav
      aria-label="Main navigation"
      className="sticky top-0 z-30 hidden h-dvh w-16 shrink-0 scroll-py-5 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto bg-base-200 px-3 py-5 shadow-[inset_-1px_0_0_var(--color-line)] [scrollbar-width:none] *:shrink-0 md:flex lg:w-56 lg:items-stretch lg:[scrollbar-width:thin]"
    >
      <Link
        href="/dashboard"
        aria-label="MorgenMachIch — go to Dashboard"
        className="mb-6 flex items-center gap-2.5 rounded-xl outline-none! focus-visible:shadow-focus lg:px-1"
      >
        <LogoMark />
        <span className="hidden text-base font-bold tracking-tight lg:inline">
          <span className="text-primary">Morgen</span>MachIch
        </span>
      </Link>

      <ul className="flex flex-col items-center gap-1 lg:items-stretch">
        {mainNav(isOwner).map((entry) => (
          <li key={entry.label}>
            {isGroup(entry) ? (
              <NavGroupEntry
                group={entry}
                pathname={pathname}
                todayCount={entry === TASKS_GROUP ? todayCount : undefined}
              />
            ) : (
              <NavLink item={entry} active={isActive(pathname, entry.href)} />
            )}
          </li>
        ))}
      </ul>

      <div className="mt-auto flex flex-col items-center gap-2 lg:items-stretch">
        <button
          type="button"
          onClick={openPalette}
          aria-label="Search"
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+K Control+K"
          title={`Search — ${modKey}K`}
          className="flex h-10 w-10 cursor-pointer items-center justify-center gap-2.5 rounded-xl text-sm text-subtle outline-none! surface-sunken transition-colors hover:text-base-content focus-visible:shadow-focus lg:w-full lg:justify-start lg:px-3"
        >
          <Search size={16} strokeWidth={1.8} className="shrink-0" />
          <span className="hidden flex-1 text-left lg:inline">Search</span>
          <kbd className="hidden font-mono text-meta lg:inline">{modKey}K</kbd>
        </button>
        <ThemeToggle labelFromLg className={`${itemClasses(false)} cursor-pointer`} />
        <NavLink item={NAV_ITEMS.about} active={false} />
        <AccountNavEntry itemClassName={itemClasses(false)} />
        <NavLink item={NAV_ITEMS.settings} active={isActive(pathname, NAV_ITEMS.settings.href)} />
      </div>
    </nav>
  );
}
