import { redirect } from "next/navigation";

/** The address before the stats got one page per feature (#574); old links lead to the task stats. */
export default function StatsPage() {
  redirect("/stats/tasks");
}
