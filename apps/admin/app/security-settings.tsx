"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { Api } from "./workspace-api";

export type SecuritySession = {
  userId: string;
  email: string;
  expiresAt: string;
  enrolledAt: string | null;
  factorRevoked: boolean;
  assuranceUntil: string | null;
  managementAvailable: boolean;
  mfaRequired: boolean;
  recovery: "pending" | "approved" | null;
  recoveryId: string | null;
  canApproveRecovery: boolean;
};

type Challenge = { id: string; expiresAt: string; secret?: string };
type ActiveSession = {
  id: string;
  current: boolean;
  type: string;
  createdAt: string;
  expiresAt: string;
  idleExpiresAt: string | null;
};
type RecoveryRequest = { id: string; expiresAt: string };

const sessionPath = "/v1/session";
const dateTime = (value: string) => new Date(value).toLocaleString();
const post = (data?: Record<string, string>): RequestInit => ({
  method: "POST",
  ...(data ? { body: JSON.stringify(data) } : {}),
});

export function SecuritySettings({
  session,
  api,
  refresh,
  endSession,
}: {
  session: SecuritySession;
  api: Api;
  refresh: () => Promise<void>;
  endSession: (message?: string) => void;
}) {
  const router = useRouter();
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [requests, setRequests] = useState<RecoveryRequest[]>([]);
  const [challenge, setChallenge] = useState<Challenge>();
  const [codes, setCodes] = useState<string[]>();
  const [recoveryForm, setRecoveryForm] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function act(action: () => Promise<void>) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The security action failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (session.mfaRequired) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    api<ActiveSession[]>(sessionPath + "/sessions", options)
      .then(setSessions)
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    if (session.canApproveRecovery) {
      api<RecoveryRequest[]>(sessionPath + "/recovery", options)
        .then(setRequests)
        .catch((failure) => {
          if (!controller.signal.aborted) setError(failure.message);
        });
    }
    return () => controller.abort();
  }, [api, session]);

  function submit(field: string, action: (value: string) => Promise<void>) {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const value = String(new FormData(event.currentTarget).get(field) ?? "");
      event.currentTarget.reset();
      void act(() => action(value));
    };
  }

  const canEnroll =
    session.managementAvailable &&
    !session.factorRevoked &&
    (!session.enrolledAt ||
      !!session.assuranceUntil ||
      session.recovery === "approved");

  return (
    <div className="security-settings stack">
      <h1>
        {session.mfaRequired && !session.recovery
          ? "Verify your authenticator"
          : "Account security"}
      </h1>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {codes && (
        <section className="panel stack">
          <h2>Save your recovery codes</h2>
          <p>
            Keep these single-use codes somewhere private. They are shown once.
          </p>
          <details>
            <summary>Show recovery codes</summary>
            <ul className="recovery-codes">
              {codes.map((code) => (
                <li key={code}>
                  <code>{code}</code>
                </li>
              ))}
            </ul>
          </details>
          <button
            className="button"
            type="button"
            onClick={() => setCodes(undefined)}
          >
            Done saving codes
          </button>
        </section>
      )}
      <section className="panel stack">
        <h2>Authenticator app</h2>
        {session.enrolledAt ? (
          <p>Authenticator enrolled {dateTime(session.enrolledAt)}.</p>
        ) : session.factorRevoked ? (
          <p>
            Authenticator revoked. Contact authorized support to restore
            enrollment.
          </p>
        ) : (
          <p>Authenticator is not enrolled.</p>
        )}
        {session.assuranceUntil && (
          <p>
            Privileged verification expires {dateTime(session.assuranceUntil)}.
          </p>
        )}
        {session.enrolledAt && !session.assuranceUntil && !session.recovery && (
          <p>
            Use a current code from your authenticator to verify this session.
          </p>
        )}
        {!session.managementAvailable && (
          <p>Authenticator management is currently unavailable.</p>
        )}
        {session.recovery && (
          <div className="notice stack">
            <p>
              {session.recovery === "pending"
                ? "Recovery awaits independent approval. Keep this session open."
                : "Recovery is approved. Set up a replacement authenticator before the request expires."}
            </p>
            <p className="security-reference">Request {session.recoveryId}</p>
            {session.recovery === "pending" && (
              <button
                className="button"
                disabled={busy}
                onClick={() => void act(refresh)}
              >
                Check approval
              </button>
            )}
          </div>
        )}
        {challenge ? (
          <form
            className="stack"
            onSubmit={submit("code", async (code) => {
              setChallenge(undefined);
              const result = await api<{ recoveryCodes?: string[] }>(
                sessionPath +
                  (challenge.secret ? "/mfa/confirm" : "/mfa/verify"),
                post({ challengeId: challenge.id, code }),
              );
              setCodes(result.recoveryCodes);
              await refresh();
              setMessage("Authenticator verified.");
            })}
          >
            {challenge.secret && (
              <div className="notice stack">
                <p>
                  Add a time-based account in your authenticator app. Enter this
                  setup key for your administration account.
                </p>
                <details>
                  <summary>Show setup key</summary>
                  <code
                    className="security-reference"
                    aria-label="Authenticator setup key"
                  >
                    {challenge.secret}
                  </code>
                </details>
              </div>
            )}
            <label>
              Authenticator code
              <input
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
              />
            </label>
            <div className="security-actions">
              <button className="button primary" disabled={busy}>
                {challenge.secret ? "Confirm authenticator" : "Verify code"}
              </button>
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => setChallenge(undefined)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <>
            {session.enrolledAt &&
              !session.recovery &&
              session.managementAvailable && (
                <button
                  className="button primary"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act(async () =>
                      setChallenge(
                        await api<Challenge>(
                          sessionPath + "/mfa/challenge",
                          post(),
                        ),
                      ),
                    )
                  }
                >
                  Verify with authenticator
                </button>
              )}
            {canEnroll && (
              <form
                className="stack"
                onSubmit={submit("password", async (password) => {
                  setChallenge(
                    await api<Challenge>(
                      sessionPath + "/mfa/enrollment",
                      post({ password }),
                    ),
                  );
                })}
              >
                <label>
                  Current password
                  <input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <button className="button" disabled={busy}>
                  {session.enrolledAt
                    ? "Set up replacement authenticator"
                    : "Set up authenticator"}
                </button>
              </form>
            )}
            {session.mfaRequired &&
              !session.recovery &&
              session.managementAvailable && (
                <>
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => setRecoveryForm(!recoveryForm)}
                  >
                    {recoveryForm
                      ? "Hide recovery form"
                      : "I lost my authenticator"}
                  </button>
                  {recoveryForm && (
                    <form
                      className="stack"
                      onSubmit={submit("code", async (code) => {
                        await api(
                          sessionPath + "/recovery",
                          post({ code: code.trim() }),
                        );
                        await refresh();
                        router.replace("/security");
                      })}
                    >
                      <p>
                        A saved recovery code opens a request for independent
                        approval. Contact authorized support if you cannot
                        submit a request.
                      </p>
                      <label>
                        Recovery code
                        <input
                          name="code"
                          type="password"
                          autoComplete="off"
                          minLength={32}
                          maxLength={32}
                          required
                        />
                      </label>
                      <button className="button" disabled={busy}>
                        Request recovery
                      </button>
                    </form>
                  )}
                </>
              )}
          </>
        )}
      </section>
      {!session.mfaRequired && session.enrolledAt && (
        <section className="panel stack">
          <h2>Recovery codes and factor removal</h2>
          {session.assuranceUntil ? (
            <>
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const result = await api<{ recoveryCodes: string[] }>(
                      sessionPath + "/mfa/recovery-codes",
                      post(),
                    );
                    setCodes(result.recoveryCodes);
                  })
                }
              >
                Replace recovery codes
              </button>
              <details>
                <summary>Revoke authenticator</summary>
                <form
                  className="stack"
                  onSubmit={submit("password", async (password) => {
                    await api(sessionPath + "/mfa/revoke", post({ password }));
                    endSession(
                      "Authenticator revoked and all sessions signed out.",
                    );
                  })}
                >
                  <p>
                    Revoking the authenticator ends all sessions. Restoring
                    enrollment requires authorized support.
                  </p>
                  <label>
                    Confirm current password
                    <input
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      required
                    />
                  </label>
                  <button className="button" disabled={busy}>
                    Revoke and sign out everywhere
                  </button>
                </form>
              </details>
            </>
          ) : (
            <p>
              Verify with your authenticator to replace recovery codes or revoke
              the factor.
            </p>
          )}
        </section>
      )}
      {!session.mfaRequired && (
        <section className="panel stack">
          <h2>Active sessions</h2>
          {sessions.length === 0 ? (
            <p>No active sessions to display.</p>
          ) : (
            <ul className="security-sessions">
              {sessions.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>
                      {item.type}
                      {item.current ? " · This session" : ""}
                    </strong>
                    <p>Signed in {dateTime(item.createdAt)}</p>
                    <p>Expires {dateTime(item.expiresAt)}</p>
                  </div>
                  <button
                    className="button"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await api(
                          sessionPath + "/sessions/" + item.id + "/revoke",
                          post(),
                        );
                        if (item.current) endSession();
                        else {
                          setSessions((current) =>
                            current.filter(({ id }) => id !== item.id),
                          );
                          setMessage("Session signed out.");
                        }
                      })
                    }
                  >
                    {item.current ? "Sign out this session" : "Revoke session"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await api(sessionPath + "/sessions/revoke-all", post());
                endSession("All sessions signed out.");
              })
            }
          >
            Sign out everywhere
          </button>
        </section>
      )}
      {session.canApproveRecovery && (
        <section className="panel stack">
          <h2>Recovery approvals</h2>
          <p>
            Confirm the request reference and verify the requester’s identity
            through your authorized support procedure before approving.
          </p>
          <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() =>
              void act(async () =>
                setRequests(
                  await api<RecoveryRequest[]>(sessionPath + "/recovery"),
                ),
              )
            }
          >
            Refresh recovery requests
          </button>
          {requests.length ? (
            <ul className="security-sessions">
              {requests.map((item) => (
                <li key={item.id}>
                  <div className="security-reference">
                    <strong>{item.id}</strong>
                    <p>Expires {dateTime(item.expiresAt)}</p>
                  </div>
                  <button
                    className="button"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await api(
                          sessionPath + "/recovery/" + item.id + "/approve",
                          post(),
                        );
                        setRequests((current) =>
                          current.filter(({ id }) => id !== item.id),
                        );
                        setMessage("Recovery approved.");
                      })
                    }
                  >
                    Approve recovery
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>No recovery requests await approval.</p>
          )}
        </section>
      )}
    </div>
  );
}
