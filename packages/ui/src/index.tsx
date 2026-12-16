import type { ReactNode } from "react";
import { cn } from "./lib/utils";

export { buttonVariants } from "./components/button";

export function Shell({
  label,
  title,
  description,
  icon,
  children,
  nav,
  className,
}: {
  label: string;
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
  nav?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("min-h-screen bg-background text-foreground", className)}
    >
      <header className="border-b border-[var(--line)] bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-3 px-6 py-4">
          <span className="flex items-center gap-2 font-semibold">
            <span className="text-[var(--accent)]" aria-hidden="true">
              {icon}
            </span>
            {label}
          </span>
          {nav}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12 sm:py-20">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 max-w-xl leading-relaxed text-[var(--muted)]">
          {description}
        </p>
        <section
          aria-labelledby="development-status"
          className="mt-8 max-w-xl border-t border-[var(--line)] pt-5"
        >
          <h2 id="development-status" className="font-semibold">
            Development status
          </h2>
          <div className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
            {children}
          </div>
        </section>
      </main>
    </div>
  );
}
