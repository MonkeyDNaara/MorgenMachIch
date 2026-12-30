"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

type CreateLabelLinkProps = {
  /** Closes the form this link sits in, then runs `then`; may ask about unsaved changes first. */
  leave: (then: () => void) => void;
};

/**
 * "create one" in the task and series forms, when there are no labels yet. The drawer lies over
 * every page, so it has to close or the labels page opens hidden behind it (#626). Opening the
 * link in a new tab leaves the form alone: `onNavigate` only runs for a change of this page.
 */
export default function CreateLabelLink({ leave }: CreateLabelLinkProps) {
  const router = useRouter();
  return (
    <Link
      href="/labels"
      onNavigate={(event) => {
        event.preventDefault();
        leave(() => router.push("/labels"));
      }}
      className="text-accent hover:underline"
    >
      create one
    </Link>
  );
}
