"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Clock3,
  FileText,
  LockKeyhole,
  Settings2,
} from "lucide-react";
import type {
  CustomerAccountView,
  CustomerJourneySummary,
  CustomerNotice,
} from "@insurance/contracts";
import { CustomerError, customerRequest, signInHref } from "./customer-client";

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";

export function Feedback({ message }: { message?: string }) {
  return message ? (
    <p className="customer-error" role="alert">
      {message}
    </p>
  ) : null;
}

export function useCustomerData<T>(path: string, next: string, body = "") {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const forget = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", forget);
    customerRequest<T>(
      path,
      body ? "POST" : "GET",
      body ? JSON.parse(body) : undefined,
    )
      .then((result) => {
        if (active) setData(result);
      })
      .catch((failure: unknown) => {
        if (!active) return;
        if (failure instanceof CustomerError && failure.status === 401) {
          window.location.replace(signInHref(next));
          return;
        }
        setError(messageOf(failure));
      });
    return () => {
      active = false;
      window.removeEventListener("pageshow", forget);
    };
  }, [path, next, body, attempt]);
  return {
    data,
    setData,
    error,
    retry: () => {
      setError("");
      setData(undefined);
      setAttempt((n) => n + 1);
    },
  };
}

export function Loading({
  error,
  retry,
}: {
  error: string;
  retry: () => void;
}) {
  return (
    <section className="detail-panel customer-panel">
      {error ? (
        <>
          <Feedback message={error} />
          <button className="button outline" onClick={retry}>
            Try again
          </button>
        </>
      ) : (
        <p role="status">Loading your private account…</p>
      )}
    </section>
  );
}

export function Heading({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <header className="customer-heading">
      <p className="customer-preview">
        <LockKeyhole size={15} aria-hidden /> Synthetic preview
      </p>
      <h1>{title}</h1>
      <div>{children}</div>
    </header>
  );
}

export function SignIn({ next }: { next: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      await customerRequest("login", "POST", {
        email: fields.get("email"),
        password: fields.get("password"),
      });
      window.location.replace(next);
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }
  return (
    <div className="customer-sign-in">
      <Heading title="Your insurance account">
        <p>Sign in to save a sample journey and pick up where you left off.</p>
      </Heading>
      <section className="detail-panel customer-panel">
        <h2>Customer sign-in</h2>
        <form className="customer-form" onSubmit={submit}>
          <label>
            Demo email
            <input name="email" type="email" autoComplete="username" required />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <Feedback message={error} />
          <button className="button primary" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}{" "}
            <ArrowRight size={18} aria-hidden />
          </button>
        </form>
        <p className="customer-muted">
          Use the synthetic credentials provided by the local workspace owner.
          Ask the owner for a password reset.
        </p>
      </section>
    </div>
  );
}

function AccountNav({ settings = false }: { settings?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    setError("");
    try {
      await customerRequest("logout", "POST", {});
      window.location.replace("/account/sign-in");
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }
  return (
    <nav aria-label="Customer account" className="customer-nav">
      <Link href="/account" aria-current={!settings ? "page" : undefined}>
        Saved journeys
      </Link>
      <Link
        href="/account/settings"
        aria-current={settings ? "page" : undefined}
      >
        <Settings2 size={17} aria-hidden /> Account and privacy
      </Link>
      <button className="button outline" onClick={signOut} disabled={busy}>
        {busy ? "Signing out…" : "Sign out"}
      </button>
      <Feedback message={error} />
    </nav>
  );
}

const formatDate = (date: string) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(date));

function SavedJourney({ journey }: { journey: CustomerJourneySummary }) {
  return (
    <li className="customer-saved">
      <span className="icon-tile mint">
        <FileText size={23} aria-hidden />
      </span>
      <div>
        <h3>{journey.product}</h3>
        <p>{journey.plan}</p>
        <small>
          <Clock3 size={14} aria-hidden /> Updated{" "}
          {formatDate(journey.updatedAt)}
        </small>
      </div>
      <Link className="button outline" href={"/account/journeys/" + journey.id}>
        Resume draft <ArrowRight size={16} aria-hidden />
      </Link>
    </li>
  );
}

export function Dashboard() {
  const state = useCustomerData<CustomerAccountView>("account", "/account");
  if (!state.data) return <Loading {...state} />;
  const account = state.data;
  return (
    <>
      <Heading title={`Welcome, ${account.displayName}`}>
        <p>Manage your private insurance journeys and account preferences.</p>
        <Link className="button primary" href="/insurance/motor">
          Start a journey <ArrowRight size={18} aria-hidden />
        </Link>
      </Heading>
      <AccountNav />
      <section
        className="detail-panel customer-panel"
        aria-labelledby="saved-title"
      >
        <h2 id="saved-title">Saved insurance journeys</h2>
        {account.journeyCount ? (
          <>
            <p>
              {account.journeyCount > account.journeys.length
                ? "Showing the 50 most recently updated drafts."
                : "Most recently updated first."}
            </p>
            <ul className="customer-list">
              {account.journeys.map((journey) => (
                <SavedJourney key={journey.id} journey={journey} />
              ))}
            </ul>
          </>
        ) : (
          <div className="customer-empty">
            <FileText size={30} aria-hidden />
            <h3>No saved journeys yet</h3>
            <p>Choose a sample Motor plan to create your first draft.</p>
            <Link className="text-action" href="/insurance/motor">
              Explore Motor plans <ArrowRight size={16} aria-hidden />
            </Link>
          </div>
        )}
      </section>
    </>
  );
}

export function Settings() {
  const state = useCustomerData<CustomerAccountView>(
    "account",
    "/account/settings",
  );
  const [pendingChoice, setPendingChoice] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  if (!state.data) return <Loading {...state} />;
  const account = state.data;
  async function toggle(enabled: boolean, notice: CustomerNotice) {
    setPendingChoice(enabled);
    setError("");
    try {
      const saved = await customerRequest<{ optionalUpdates: boolean }>(
        "preferences",
        "PATCH",
        {
          enabled,
          noticeVersion: notice.version,
        },
      );
      state.setData({ ...account, optionalUpdates: saved.optionalUpdates });
      state.setData(await customerRequest<CustomerAccountView>("account"));
    } catch (failure) {
      if (failure instanceof CustomerError && failure.status === 401) {
        window.location.replace(signInHref("/account/settings"));
        return;
      }
      setError(messageOf(failure));
    } finally {
      setPendingChoice(null);
    }
  }
  return (
    <>
      <Heading title="Account and privacy">
        <p>View your contact, privacy and session details.</p>
      </Heading>
      <AccountNav settings />
      <div className="detail-grid customer-settings">
        <section className="detail-panel customer-panel">
          <h2>Profile and contact</h2>
          <dl>
            <dt>Account holder</dt>
            <dd>{account.displayName}</dd>
            <dt>Email</dt>
            <dd>
              {account.email} ·{" "}
              {account.emailVerified ? "Verified" : "Unverified"}
            </dd>
            <dt>Mobile</dt>
            <dd>
              {account.mobileVerified ? "Verified" : "No verified mobile"}
            </dd>
          </dl>
        </section>
        <section className="detail-panel customer-panel">
          <h2>Account security</h2>
          <dl>
            <dt>Session started</dt>
            <dd>{formatDate(account.security.signedInAt)}</dd>
            <dt>Latest expiry</dt>
            <dd>{formatDate(account.security.expiresAt)}</dd>
          </dl>
          <p>Ask the local workspace owner to recover a synthetic account.</p>
        </section>
        <section className="detail-panel customer-panel">
          <h2>Privacy notice</h2>
          <p>
            {account.notice?.text ??
              "No privacy notice is currently published."}
          </p>
          <h3>Communication preferences</h3>
          {account.notice && (
            <label className="customer-check">
              <input
                type="checkbox"
                checked={pendingChoice ?? account.optionalUpdates}
                disabled={pendingChoice !== null}
                onChange={(event) => {
                  if (account.notice)
                    void toggle(event.target.checked, account.notice);
                }}
              />
              Allow optional updates in this preview
            </label>
          )}
          {pendingChoice !== null && <p role="status">Saving preference...</p>}
          <p className="customer-muted">
            This preview records your choice. Message delivery is unavailable.
          </p>
          <Feedback message={error} />
        </section>
        <section className="detail-panel customer-panel">
          <h2>Consent history</h2>
          {account.history.length ? (
            <ul className="customer-history">
              {account.history.map((row) => (
                <li key={row.id}>
                  <strong>
                    {row.purpose === "private-draft"
                      ? "Private draft"
                      : "Optional updates"}
                  </strong>
                  <span>
                    {row.decision === "GRANTED" ? "Accepted" : "Withdrawn"} ·{" "}
                    {formatDate(row.recordedAt)}
                  </span>
                  <small>Notice {row.noticeVersion}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p>There are no recorded choices yet.</p>
          )}
        </section>
      </div>
    </>
  );
}
