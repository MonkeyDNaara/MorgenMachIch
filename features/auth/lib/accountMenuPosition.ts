/** Space between the menu and its entry, and at least to the window's edge. */
const GAP = 8;

/**
 * Where the account menu sits in the window (#583): beside the entry in the icon rail, above it
 * in the sidebar. The menu is positioned against the window because the navigation around it
 * scrolls and would cut it off; it is moved so that it always stays inside the window.
 */
export function accountMenuPosition(
  entry: { left: number; right: number; top: number; bottom: number },
  menu: { height: number },
  windowHeight: number,
  side: "beside" | "above",
): { left: number; top: number } {
  const wanted = side === "beside" ? entry.bottom - menu.height : entry.top - GAP - menu.height;
  const lowest = windowHeight - menu.height - GAP;
  return {
    left: side === "beside" ? entry.right + GAP : entry.left,
    top: Math.max(GAP, Math.min(wanted, lowest)),
  };
}
