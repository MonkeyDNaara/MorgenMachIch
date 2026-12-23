"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ellipsis, Search, type LucideIcon } from "lucide-react";
import { useDismiss } from "@/hooks/useDismiss";
import { useCommandPalette } from "@/features/command-palette/components/CommandPaletteProvider";
import { useOpenTodayCount } from "@/features/tasks/hooks/useOpenTodayCount";
import {
  NAV_ITEMS,
  TASKS_GROUP,
  isActive,
  isGroup,
  isGroupActive,
  mobileMore,
  mobileTabs,
  type NavItem,
} from "@/app/(app)/_components/navItems";
import ThemeToggle from "@/features/theme/components/ThemeToggle";
import AccountMoreItems from "@/features/auth/components/AccountMoreItems";

const tabClasses =
  "flex min-h-11 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl text-[11px] outline-none! transition-colors focus-visible:shadow-focus";

const menuItemClasses =
  "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-field px-3 py-2.5 text-left text-sm outline-none! transition-colors hover:bg-line focus-visible:bg-line";

type TabMenuProps = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** One of the pages in the menu is the current one. */
  active: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the menu sits above the bar. */
  position: string;
  children: ReactNode;
};

/**
 * A tab that opens a small menu above the bar — plain React state with useDismiss (Escape
 * or an outside tap closes it, focus returns to the tab).
 */
function TabMenu({
  id,
  label,
  icon: Icon,
  active,
  open,
  onOpenChange,
  position,
  children,
}: TabMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useDismiss(open, () => onOpenChange(false), [menuRef, buttonRef], buttonRef);

  return (
    <li className="flex flex-1">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-controls={id}
        aria-current={active ? "true" : undefined}
        className={`${tabClasses} ${active || open ? "text-base-content" : "text-subtle"}`}
      >
        <Icon size={20} strokeWidth={1.8} className={active ? "text-primary" : undefined} />
        {label}
      </button>
      {open && (
        <div
          ref={menuRef}
          id={id}
          className={`absolute bottom-full mb-2 w-56 rounded-box border border-line-strong bg-base-300 p-1 shadow-overlay ${position}`}
        >
          {children}
        </div>
      )}
    </li>
  );
}

/**
 * Mobile navigation below md (#235, #568): a bar fixed to the bottom with
 * Dashboard, Tasks, Training (owner only), Stats and More. Tasks opens a menu
 * with Today and its open-task count, All Tasks, Calendar and Labels; Stats one with a page
 * per feature (#574, Training for the owner only); More one with
 * Learn (owner only), Settings, About (#83), Search, the theme toggle (#266)
 * and the account (sign in / sign out, #445). Only one of them is open at a time.
 */
export default function BottomTabBar({ isOwner = false }: { isOwner?: boolean }) {
  const pathname = usePathname();
  const { openPalette } = useCommandPalette();
  const todayCount = useOpenTodayCount();
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const close = () => setOpenMenu(null);
  const moreItems = mobileMore(isOwner);

  const menuLink = (item: NavItem) => {
    const active = isActive(pathname, item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={close}
        aria-current={active ? "page" : undefined}
        className={`${menuItemClasses} ${active ? "bg-line" : ""}`}
      >
        <item.icon size={16} strokeWidth={1.8} className={active ? "text-primary" : undefined} />
        <span className="flex-1">{item.label}</span>
        {item === NAV_ITEMS.today && !!todayCount && (
          <>
            <span aria-hidden className="font-mono text-meta text-subtle">
              {todayCount}
            </span>
            <span className="sr-only">{`, ${todayCount} open`}</span>
          </>
        )}
      </Link>
    );
  };

  return (
    <nav
      aria-label="Main navigation"
      className="fixed inset-x-0 bottom-0 z-40 bg-base-200 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-bar md:hidden"
    >
      <ul className="flex items-stretch gap-1">
        {mobileTabs(isOwner).map((entry) => {
          if (isGroup(entry)) {
            const id = `${entry.label.toLowerCase()}-menu`;
            return (
              <TabMenu
                key={entry.label}
                id={id}
                label={entry.label}
                icon={entry.icon}
                active={isGroupActive(pathname, entry)}
                open={openMenu === id}
                onOpenChange={(open) => setOpenMenu(open ? id : null)}
                position={entry === TASKS_GROUP ? "left-11" : "right-2"}
              >
                {entry.items.map(menuLink)}
              </TabMenu>
            );
          }
          const active = isActive(pathname, entry.href);
          return (
            <li key={entry.label} className="flex flex-1">
              <Link
                href={entry.href}
                aria-current={active ? "page" : undefined}
                className={`${tabClasses} ${active ? "text-base-content" : "text-subtle"}`}
              >
                <entry.icon
                  size={20}
                  strokeWidth={1.8}
                  className={active ? "text-primary" : undefined}
                />
                {entry.label}
              </Link>
            </li>
          );
        })}
        <TabMenu
          id="more-menu"
          label="More"
          icon={Ellipsis}
          active={moreItems.some((item) => isActive(pathname, item.href))}
          open={openMenu === "more-menu"}
          onOpenChange={(open) => setOpenMenu(open ? "more-menu" : null)}
          position="right-2"
        >
          {moreItems.map(menuLink)}
          <button
            type="button"
            onClick={() => {
              close();
              openPalette();
            }}
            className={menuItemClasses}
          >
            <Search size={16} strokeWidth={1.8} />
            Search
          </button>
          <ThemeToggle onToggle={close} className={menuItemClasses} />
          <div aria-hidden className="mx-2 my-1 h-px bg-line-strong" />
          <AccountMoreItems itemClassName={menuItemClasses} onDone={close} />
        </TabMenu>
      </ul>
    </nav>
  );
}
