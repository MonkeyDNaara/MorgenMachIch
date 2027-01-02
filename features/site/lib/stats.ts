/**
 * The numbers row of "How it's built" (#375). Update these at every docs
 * sync (see CONVENTIONS): rounded down with a "+", so they stay true
 * between updates. Last updated 2027-01-02 (after the limits for dashboard entries, #674).
 */
export const SITE_STATS: { value: string; label: string }[] = [
  { value: "24", label: "epics" },
  { value: "380+", label: "issues" },
  { value: "280+", label: "pull requests" },
  { value: "2700+", label: "tests" },
  { value: "4", label: "time zones in CI" },
];
