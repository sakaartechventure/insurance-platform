"use client";

import Link from "next/link";
import { ArrowUpRight, ChevronDown, Menu, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

export type CategoryLink = { href: string; label: string; status?: string };

export function SiteNav({ categories }: { categories: CategoryLink[] }) {
  const path = usePathname();
  const [mobile, setMobile] = useState(false);
  const [directory, setDirectory] = useState(false);
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const categoryToggle = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);

  function close() {
    setDirectory(false);
    setMobile(false);
  }

  useEffect(() => {
    if (!directory && !mobile) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (directory) {
        setDirectory(false);
        categoryToggle.current?.focus();
      } else {
        setMobile(false);
        mobileToggle.current?.focus();
      }
    }
    function dismiss(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !nav.current?.contains(event.target) &&
        !mobileToggle.current?.contains(event.target)
      ) {
        setDirectory(false);
        setMobile(false);
      }
    }
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", dismiss);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", dismiss);
    };
  }, [directory, mobile]);

  return (
    <>
      <button
        ref={mobileToggle}
        className="menu-toggle"
        aria-expanded={mobile}
        aria-controls="site-navigation"
        onClick={() => (mobile ? close() : setMobile(true))}
      >
        {mobile ? <X size={19} /> : <Menu size={19} />}{" "}
        {mobile ? "Close" : "Menu"}
      </button>
      <nav
        ref={nav}
        id="site-navigation"
        className={mobile ? "site-nav open" : "site-nav"}
        aria-label="Customer navigation"
      >
        <div className="nav-disclosure">
          <button
            ref={categoryToggle}
            className="nav-trigger"
            aria-expanded={directory}
            aria-controls="insurance-navigation"
            onClick={() => setDirectory(!directory)}
          >
            Insurance <ChevronDown size={16} aria-hidden />
          </button>
          <div
            className="insurance-navigation"
            id="insurance-navigation"
            hidden={!directory}
          >
            <ul>
              {categories.map(({ href, label, status }) => (
                <li key={href}>
                  <Link href={href} onClick={close}>
                    {label}
                    {status && <small>{status}</small>}
                  </Link>
                </li>
              ))}
            </ul>
            <Link className="nav-all" href="/insurance" onClick={close}>
              Browse all insurance <ArrowUpRight size={16} aria-hidden />
            </Link>
          </div>
        </div>
        <Link
          href="/help"
          aria-current={path === "/help" ? "page" : undefined}
          onClick={close}
        >
          Help & support
        </Link>
        <Link
          href="/account"
          className="account-link"
          aria-current={path === "/account" ? "page" : undefined}
          onClick={close}
        >
          <UserRound size={17} aria-hidden /> Customer account
        </Link>
      </nav>
    </>
  );
}
