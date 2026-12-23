import {
  Calendar,
  Dumbbell,
  GraduationCap,
  Info,
  LayoutDashboard,
  List,
  Monitor,
  Moon,
  Plus,
  Settings,
  Sun,
  SunDim,
  Tag,
  Terminal,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

/** Icon per command id — kept out of lib/commands so the registry has
 * no UI dependency (#196). Same icons as the nav rail for the pages. */
const COMMAND_ICONS: Record<string, LucideIcon> = {
  "go-dashboard": LayoutDashboard,
  "go-today": Sun,
  "go-tasks": List,
  "go-calendar": Calendar,
  "go-labels": Tag,
  "go-stats": TrendingUp,
  "go-stats-training": TrendingUp,
  "go-learn": GraduationCap,
  "go-training": Dumbbell,
  "go-settings": Settings,
  "go-about": Info,
  "new-task": Plus,
  "theme-system": Monitor,
  "theme-light": SunDim,
  "theme-dark": Moon,
};

export function commandIcon(id: string): LucideIcon {
  return COMMAND_ICONS[id] ?? Terminal;
}
