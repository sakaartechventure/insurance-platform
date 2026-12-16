"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { request } from "../workspace-api";

export default function ActivateEmployee() {
  const secret = useRef("");
  const saving = useRef(false);
  const [available, setAvailable] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (window.location.hash) {
      secret.current = window.location.hash.slice(1);
      window.history.replaceState(null, "", window.location.pathname);
      setAvailable(Boolean(secret.current));
    }
  }, []);
  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (
      password.length < 16 ||
      password.length > 128 ||
      password !== form.get("confirm")
    ) {
      setError("Enter matching passwords of 16–128 characters.");
      return;
    }
    setError("");
    setBusy(true);
    saving.current = true;
    try {
      await request("/v1/employee-invitations/activate", {
        method: "POST",
        body: JSON.stringify({ token: secret.current, password }),
      });
      secret.current = "";
      setDone(true);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Activation failed.",
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="workspace-main">
      <section className="panel signin">
        <h1>Activate employee account</h1>
        {done ? (
          <>
            <p role="status">Your account is active.</p>
            <Link href="/">Continue to sign in</Link>
          </>
        ) : available ? (
          <form className="stack" onSubmit={activate} noValidate>
            <label>
              Password
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                aria-describedby="activation-help"
              />
            </label>
            <small id="activation-help">Use 16 to 128 characters.</small>
            <label>
              Confirm password
              <input
                type="password"
                name="confirm"
                autoComplete="new-password"
              />
            </label>
            {error && (
              <p role="alert" className="notice error">
                {error}
              </p>
            )}
            <button className="button primary" disabled={busy}>
              {busy ? "Activating…" : "Activate account"}
            </button>
          </form>
        ) : (
          <p>Open the activation link from your invitation.</p>
        )}
      </section>
    </main>
  );
}
