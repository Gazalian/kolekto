import { buttonClasses, Illustration } from "@kolekto/ui";
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <Illustration name="not-found" width={240} />
      <h1 className="text-xl font-semibold text-[var(--color-text)]">Page not found</h1>
      <p className="max-w-sm text-sm text-[var(--color-text-muted)]">
        This page does not exist, or you do not have access to it.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Link href="/communities" className={buttonClasses({ variant: "primary" })}>
          Back to your communities
        </Link>
        <Link href="/" className={buttonClasses({ variant: "secondary" })}>
          Go to the home page
        </Link>
      </div>
    </main>
  );
}
