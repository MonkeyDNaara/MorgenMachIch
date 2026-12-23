import {
  Calendar,
  Dumbbell,
  GraduationCap,
  Info,
  LayoutDashboard,
  LayoutList,
  List,
  Settings,
  Sun,
  Tag,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  /** Accessible name and tooltip where `label` alone is not unique, e.g. on the icon rail. */
  name?: string;
  icon: LucideIcon;
};

/** An entry that opens a list of pages instead of leading to one. */
export type NavGroup = {
  label: string;
  icon: LucideIcon;
  items: NavItem[];
};

export type NavEntry = NavItem | NavGroup;

/**
 * Single source of truth for the app's navigation (#235), read by the
 * sidebar/rail (AppNav) and the mobile tab bar (BottomTabBar).
 */
export const NAV_ITEMS = {
  dashboard: { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  today: { href: "/today", label: "Today", icon: Sun },
  tasks: { href: "/tasks", label: "All Tasks", icon: List },
  calendar: { href: "/calendar", label: "Calendar", icon: Calendar },
  labels: { href: "/labels", label: "Labels", icon: Tag },
  statsTasks: { href: "/stats/tasks", label: "Tasks", name: "Tasks stats", icon: LayoutList },
  // Owner only (#574), like Training itself.
  statsTraining: {
    href: "/stats/training",
    label: "Training",
    name: "Training stats",
    icon: Dumbbell,
  },
  // Owner only (#469): the layout decides on the server whether it is listed.
  learn: { href: "/learn", label: "Learn", icon: GraduationCap },
  // Owner only too (#510), the same owner as Learn (decision 12 of #506).
  training: { href: "/training", label: "Training", icon: Dumbbell },
  settings: { href: "/settings", label: "Settings", icon: Settings },
  // The landing page with the project story, the developer and the Impressum (#83).
  // `?landing` keeps returning users from being sent back to /dashboard.
  about: { href: "/?landing", label: "About", icon: Info },
} satisfies Record<string, NavItem>;

/** The task pages behind one "Tasks" entry (#568). The entry only opens and closes, it is no page. */
export const TASKS_GROUP: NavGroup = {
  label: "Tasks",
  icon: LayoutList,
  items: [NAV_ITEMS.today, NAV_ITEMS.tasks, NAV_ITEMS.calendar, NAV_ITEMS.labels],
};

/** The stats pages, one per feature (#574); training stats are listed for the owner only. */
function statsGroup(isOwner: boolean): NavGroup {
  return {
    label: "Stats",
    icon: TrendingUp,
    items: [NAV_ITEMS.statsTasks, ...(isOwner ? [NAV_ITEMS.statsTraining] : [])],
  };
}

/**
 * The sidebar / rail entries in order; About and Settings sit apart at the bottom.
 * Learn (#469) and Training (#510) are listed for the owner only.
 */
export function mainNav(isOwner: boolean): NavEntry[] {
  return [
    NAV_ITEMS.dashboard,
    TASKS_GROUP,
    ...(isOwner ? [NAV_ITEMS.learn, NAV_ITEMS.training] : []),
    statsGroup(isOwner),
  ];
}

/** The mobile tab bar in front of "More". */
export function mobileTabs(isOwner: boolean): NavEntry[] {
  return [
    NAV_ITEMS.dashboard,
    TASKS_GROUP,
    ...(isOwner ? [NAV_ITEMS.training] : []),
    statsGroup(isOwner),
  ];
}

/** The pages in the mobile "More" menu. */
export function mobileMore(isOwner: boolean): NavItem[] {
  return [...(isOwner ? [NAV_ITEMS.learn] : []), NAV_ITEMS.settings, NAV_ITEMS.about];
}

export function isGroup(entry: NavEntry): entry is NavGroup {
  return "items" in entry;
}

export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function isGroupActive(pathname: string, group: NavGroup): boolean {
  return group.items.some((item) => isActive(pathname, item.href));
}
