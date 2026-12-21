import Link from "next/link";
import { HERO, SITE_LINKS } from "@/features/site/lib/content";

/** The two ways in (#85): a new account (primary, #554) and signing in. */
export default function CallToActions({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap gap-3 ${className}`}>
      <Link
        href={SITE_LINKS.signUp}
        className="btn btn-primary cursor-pointer rounded-full px-5 shadow-gloss"
      >
        {HERO.signUpCta}
      </Link>
      <Link
        href={SITE_LINKS.app}
        className="btn cursor-pointer rounded-full border-line-strong px-5 surface-raised"
      >
        {HERO.appCta}
      </Link>
    </div>
  );
}
