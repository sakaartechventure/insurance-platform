"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  configurationPermissions,
  foundationPermissions,
  insurerPermissions,
  type PresentationSettings,
} from "@insurance/contracts";
import {
  Building2,
  GitFork,
  Layers3,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  UserRound,
  ContactRound,
  Shield,
  KeyRound,
  ClipboardList,
  ScanSearch,
  Network,
  UsersRound,
  SlidersHorizontal,
} from "lucide-react";
import {
  useCallback,
  Fragment,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Administration } from "./organization-views";
import { EmployeeWorkspace } from "./employee-views";
import { AccessWorkspace } from "./role-views";
import { InsuranceWorkspace } from "./insurance-views";
import { CatalogWorkspace } from "./catalog-views";
import { ConfigurationWorkspace } from "./configuration-views";
import { DynamicFormsWorkspace } from "./dynamic-forms-workspace";
import { GovernedConfigurationWorkspace } from "./governed-configuration-workspace";
import { FoundationWorkspace } from "./foundation-views";
import { SecuritySettings, type SecuritySession } from "./security-settings";
import {
  request,
  type Api,
  type Capability,
  type Company,
} from "./workspace-api";

const navigation = [
  ["/", "Company profile", Building2],
  ["/branches", "Branches", Network],
  ["/units", "Departments & units", Layers3],
  ["/hierarchy", "Hierarchy", GitFork],
  ["/assignments", "Assignments", UsersRound],
  ["/employees", "Employees", ContactRound],
] as const;
const accessNavigation = [
  ["/roles", "Roles", Shield],
  ["/permissions", "Permission catalog", KeyRound],
  ["/role-assignments", "Role assignments", ClipboardList],
  ["/effective-access", "Effective access", ScanSearch],
] as const;

export function Workspace({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [session, setSession] = useState<SecuritySession>();
  const [restoring, setRestoring] = useState(path !== "/activate");
  const sessionVersion = useRef(0);
  const [compact, setCompact] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const brand = process.env.NEXT_PUBLIC_ADMIN_BRAND || "Insurance Platform";
  const employeePath = path === "/employees" || path.startsWith("/employees/");
  const securityPath = path === "/security";
  const configurationPath = path === "/business-configuration";
  const dynamicFormsPath = path === "/business-configuration/forms";
  const crmOperationsPath = path === "/business-configuration/crm-operations";
  const crmAutomationPath = path === "/business-configuration/crm-automation";
  const masterDataPath = path === "/business-configuration/masters";
  const productRequirementsPath = path === "/insurance-product-requirements";
  const foundationPath = path === "/data-protection";
  const insurancePath =
    path === "/insurance-companies" || path.startsWith("/insurance-companies/");
  const catalogPath =
    path === "/insurance-categories" ||
    path === "/insurance-products" ||
    path.startsWith("/insurance-products/");
  const accessPage = accessNavigation.find(([href]) => href === path);
  const pageTitle = crmAutomationPath
    ? "Business automation"
    : crmOperationsPath
      ? "Approvals and work queues"
      : securityPath
        ? "Account security"
        : masterDataPath
          ? "Master data"
          : productRequirementsPath
            ? "Product requirements"
            : foundationPath
              ? "Data protection"
              : dynamicFormsPath
                ? "Forms and Custom Fields"
                : configurationPath
                  ? "Business Configuration"
                  : catalogPath
                    ? path === "/insurance-categories"
                      ? "Insurance categories"
                      : "Insurance products"
                    : insurancePath
                      ? "Insurance companies"
                      : employeePath && path !== "/employees"
                        ? "Employee profile"
                        : (accessPage?.[1] ??
                          navigation.find(([href]) => href === path)?.[1]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [company, setCompany] = useState("");
  const [capabilities, setCapabilities] = useState<Capability[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const unsavedConfiguration = useRef(false);
  const [configurationDirty, setConfigurationDirty] = useState(false);
  const [presentation, setPresentation] = useState<{
    company: string;
    settings: PresentationSettings;
  }>();
  const [presentationRevision, setPresentationRevision] = useState(0);
  const presentationSettings =
    presentation?.company === company ? presentation.settings : undefined;
  const trackConfiguration = useCallback((dirty: boolean) => {
    unsavedConfiguration.current = dirty;
    setConfigurationDirty(dirty);
  }, []);
  const refreshPresentation = useCallback(
    () => setPresentationRevision((value) => value + 1),
    [],
  );
  const confirmDeparture = () =>
    !unsavedConfiguration.current ||
    window.confirm("Discard unsaved configuration changes?");
  const endSession = useCallback((message = "") => {
    sessionVersion.current++;
    setSession(undefined);
    setCompanies([]);
    setCompany("");
    setCapabilities(undefined);
    setError(message);
  }, []);

  const refreshSession = useCallback(async (signal?: AbortSignal) => {
    const version = ++sessionVersion.current;
    const identity = await request<SecuritySession>("/v1/session", { signal });
    const organizations = identity.mfaRequired
      ? []
      : await request<Company[]>("/v1/organizations", { signal });
    if (signal?.aborted || version !== sessionVersion.current) return;
    setSession(identity);
    setCompanies(organizations);
    setCompany((current) =>
      organizations.some(({ id }) => current === id)
        ? current
        : (organizations[0]?.id ?? ""),
    );
    setCapabilities(undefined);
  }, []);

  useEffect(() => {
    if (!restoring) return;
    const controller = new AbortController();
    refreshSession(controller.signal)
      .catch((failure) => {
        if (!controller.signal.aborted && failure.name !== "Unauthorized")
          setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setRestoring(false);
      });
    return () => controller.abort();
  }, [refreshSession, restoring]);
  const api = useCallback<Api>(
    async (endpoint, options) => {
      const version = sessionVersion.current;
      try {
        return await request(endpoint, options);
      } catch (failure) {
        if (
          failure instanceof Error &&
          failure.name === "Unauthorized" &&
          version === sessionVersion.current
        )
          endSession("Your session has ended. Sign in again.");
        throw failure;
      }
    },
    [endSession],
  );
  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(
      () => {
        endSession("Your session has expired. Sign in again.");
      },
      Math.max(0, Date.parse(session.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [endSession, session]);
  useEffect(() => {
    if (!session?.assuranceUntil) return;
    const timer = window.setTimeout(
      () => {
        setSession((current) =>
          current === session
            ? { ...current, assuranceUntil: null, canApproveRecovery: false }
            : current,
        );
      },
      Math.max(0, Date.parse(session.assuranceUntil) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [session]);
  useEffect(() => {
    if (!session || !company) return;
    const controller = new AbortController();
    api<Capability[]>(`/v1/organizations/${company}/capabilities`, {
      signal: controller.signal,
    })
      .then((grants) => {
        if (!controller.signal.aborted) setCapabilities(grants);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [api, company, session]);
  useEffect(() => {
    if (!configurationDirty) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [configurationDirty]);
  useEffect(() => {
    if (
      !session ||
      !company ||
      session.mfaRequired ||
      !capabilities?.some(
        (grant) =>
          !grant.unitId && grant.permissionCode === "organization.read",
      )
    ) {
      setPresentation(undefined);
      return;
    }
    const controller = new AbortController();
    const read = () =>
      api<{ settings: PresentationSettings }>(
        `/v1/organizations/${company}/business-configuration/resolved`,
        { signal: controller.signal },
      )
        .then(({ settings }) => {
          if (!controller.signal.aborted)
            setPresentation({ company, settings });
        })
        .catch(() => {
          if (!controller.signal.aborted) setPresentation(undefined);
        });
    void read();
    window.addEventListener("focus", read);
    return () => {
      controller.abort();
      window.removeEventListener("focus", read);
    };
  }, [api, capabilities, company, path, presentationRevision, session]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    event.currentTarget.reset();
    setError("");
    setBusy(true);
    try {
      await request("/v1/session", {
        method: "POST",
        body: JSON.stringify({
          email: values.get("email"),
          password: values.get("password"),
        }),
      });
      await refreshSession();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (!confirmDeparture()) return;
    setError("");
    setBusy(true);
    try {
      await api("/v1/session/logout", { method: "POST" });
      endSession();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-out failed");
    } finally {
      setBusy(false);
    }
  }

  function sidebar() {
    return (
      <>
        <div className="identity">
          <span className="monogram">
            <Building2 size={19} />
          </span>
          <div>
            <strong>{brand}</strong>
            <small>Administration</small>
          </div>
        </div>
        {session && (
          <nav aria-label="Organization navigation">
            <p>ORGANIZATION</p>
            {navigation
              .filter(
                ([href]) =>
                  !capabilities ||
                  (href === "/"
                    ? capabilities.some(
                        (g) =>
                          g.permissionCode === "organization.profile.read" &&
                          !g.unitId,
                      )
                    : href === "/assignments"
                      ? capabilities.some(
                          (g) =>
                            g.permissionCode ===
                              "organization.assignments.write" && !g.unitId,
                        )
                      : href === "/employees"
                        ? capabilities.some(
                            (g) =>
                              g.permissionCode ===
                                "organization.employees.read" && !g.unitId,
                          )
                        : capabilities.some(
                            (g) =>
                              g.permissionCode === "organization.units.read",
                          )),
              )
              .map(([href, title, Icon]) => (
                <Link
                  key={href}
                  href={href}
                  onClick={() => drawer.current?.close()}
                  aria-current={
                    path === href || (href === "/employees" && employeePath)
                      ? "page"
                      : undefined
                  }
                >
                  <Icon size={17} />
                  <span>{title}</span>
                </Link>
              ))}
          </nav>
        )}
        {session &&
          capabilities?.some(
            (grant) =>
              !grant.unitId &&
              [
                foundationPermissions.privacyRead,
                foundationPermissions.documentRead,
                foundationPermissions.auditReview,
              ].some((permission) => permission === grant.permissionCode),
          ) && (
            <nav aria-label="Data protection navigation">
              <Link
                href="/data-protection"
                aria-current={foundationPath ? "page" : undefined}
                onClick={() => drawer.current?.close()}
              >
                <Shield size={17} />
                <span>Data protection</span>
              </Link>
            </nav>
          )}
        {session &&
          capabilities?.some(
            (grant) =>
              !grant.unitId &&
              grant.permissionCode === configurationPermissions.read,
          ) && (
            <nav aria-label="Configuration navigation">
              <p>CONFIGURATION</p>
              <Link
                href="/business-configuration"
                aria-current={configurationPath ? "page" : undefined}
                onClick={() => drawer.current?.close()}
              >
                <SlidersHorizontal size={17} />
                <span>Business Configuration</span>
              </Link>
              <Link
                href="/business-configuration/crm-operations"
                aria-current={crmOperationsPath ? "page" : undefined}
                onClick={() => drawer.current?.close()}
              >
                <ClipboardList size={17} />
                <span>Approvals and work queues</span>
              </Link>
              <Link
                href="/business-configuration/crm-automation"
                aria-current={crmAutomationPath ? "page" : undefined}
                onClick={() => drawer.current?.close()}
              >
                <SlidersHorizontal size={17} />
                <span>Business automation</span>
              </Link>
            </nav>
          )}
        {session &&
          capabilities?.some(
            (grant) =>
              !grant.unitId && grant.permissionCode === insurerPermissions.read,
          ) && (
            <nav aria-label="Insurance navigation">
              <p>INSURANCE</p>
              <Link
                href="/insurance-companies"
                aria-current={insurancePath ? "page" : undefined}
                onClick={() => drawer.current?.close()}
              >
                <Shield size={17} />
                <span>Insurance companies</span>
              </Link>
              {(
                [
                  ["/insurance-categories", "Insurance categories", Layers3],
                  ["/insurance-products", "Insurance products", ClipboardList],
                ] as const
              ).map(([href, label, Icon]) => (
                <Link
                  key={href}
                  href={href}
                  aria-current={
                    path === href || path.startsWith(href + "/")
                      ? "page"
                      : undefined
                  }
                  onClick={() => drawer.current?.close()}
                >
                  <Icon size={17} />
                  <span>{label}</span>
                </Link>
              ))}
              {companies.some(
                (item) =>
                  item.id === company && /^h3-[a-f0-9]{8}$/.test(item.code),
              ) &&
                capabilities?.some(
                  (grant) =>
                    !grant.unitId &&
                    grant.permissionCode === configurationPermissions.read,
                ) && (
                  <Link
                    href="/insurance-product-requirements"
                    aria-current={productRequirementsPath ? "page" : undefined}
                    onClick={() => drawer.current?.close()}
                  >
                    <ClipboardList size={17} />
                    <span>Product requirements</span>
                  </Link>
                )}
            </nav>
          )}
        {session &&
          capabilities?.some(
            (g) => !g.unitId && g.permissionCode === "organization.roles.read",
          ) && (
            <nav aria-label="Access navigation">
              <p>ACCESS</p>
              {accessNavigation.map(([href, title, Icon]) =>
                href !== "/effective-access" ||
                capabilities.some(
                  (g) =>
                    !g.unitId &&
                    g.permissionCode === "organization.roles.inspect",
                ) ? (
                  <Fragment key={href}>
                    <Link
                      href={href}
                      onClick={() => drawer.current?.close()}
                      aria-current={path === href ? "page" : undefined}
                    >
                      <Icon size={17} />
                      <span>{title}</span>
                    </Link>
                  </Fragment>
                ) : null,
              )}
            </nav>
          )}
      </>
    );
  }

  if (path === "/activate") return children;
  return (
    <div
      className="workspace"
      data-compact={compact}
      onClickCapture={(event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const link = target.closest<HTMLAnchorElement>("a[href]");
        if (link && link.pathname !== path && !confirmDeparture()) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <aside className="sidebar">{sidebar()}</aside>
      <dialog
        className="navigation-drawer sidebar"
        ref={drawer}
        aria-label="Administration navigation"
      >
        <button
          className="button drawer-close"
          onClick={() => drawer.current?.close()}
        >
          Close navigation
        </button>
        {sidebar()}
      </dialog>
      <div className="workspace-body">
        <header className="topbar">
          <div className="top-leading">
            <button
              type="button"
              className="button icon-button desktop-toggle"
              aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!compact}
              onClick={() => setCompact(!compact)}
            >
              {compact ? (
                <PanelLeftOpen size={18} />
              ) : (
                <PanelLeftClose size={18} />
              )}
            </button>
            <button
              type="button"
              className="button icon-button mobile-toggle"
              aria-label="Open navigation"
              onClick={() => drawer.current?.showModal()}
            >
              <Menu size={18} />
            </button>
            <nav className="breadcrumbs" aria-label="Breadcrumb">
              <span>Administration</span>
              {pageTitle && (
                <>
                  <span className="separator" aria-hidden="true">
                    /
                  </span>
                  <strong aria-current="page">{pageTitle}</strong>
                </>
              )}
            </nav>
          </div>
          {session && (
            <div className="top-actions">
              <label className="sr-only" htmlFor="workspace-company">
                Company
              </label>
              <select
                id="workspace-company"
                value={company}
                data-presentation-accent={presentationSettings?.accent}
                onChange={(event) => {
                  if (!confirmDeparture()) return;
                  setCapabilities(undefined);
                  setError("");
                  setCompany(event.target.value);
                }}
              >
                {companies.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.id === company
                      ? (presentationSettings?.displayLabel ?? item.name) +
                        (presentationSettings?.showOrganizationCode
                          ? " (" + item.code + ")"
                          : "")
                      : item.name}
                  </option>
                ))}
              </select>
              <details className="account-menu">
                <summary aria-label="Account menu">
                  <UserRound size={17} />
                </summary>
                <div className="account-popover">
                  <p>{session.email}</p>
                  <Link
                    className="button"
                    href="/security"
                    onClick={(event) =>
                      event.currentTarget
                        .closest("details")
                        ?.removeAttribute("open")
                    }
                  >
                    <KeyRound size={16} /> Account security
                  </Link>
                  <button
                    className="button"
                    onClick={() => void signOut()}
                    disabled={busy}
                  >
                    <LogOut size={16} /> Sign out
                  </button>
                </div>
              </details>
            </div>
          )}
        </header>
        <main className="workspace-main">
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          {restoring ? (
            <p role="status">Checking your session…</p>
          ) : !session ? (
            <>
              <h1>Business administration</h1>
              <p className="subtitle">
                Manage company profiles, branches, and reporting relationships.
              </p>
              <section className="panel signin">
                <h2>Sign in</h2>
                <form onSubmit={signIn} className="stack">
                  <label>
                    Email
                    <input
                      name="email"
                      type="email"
                      required
                      autoComplete="username"
                    />
                  </label>
                  <label>
                    Password
                    <input
                      name="password"
                      type="password"
                      required
                      autoComplete="current-password"
                    />
                  </label>
                  <button className="button primary" disabled={busy}>
                    {busy ? "Signing in…" : "Sign in"}
                  </button>
                </form>
              </section>
              {children}
            </>
          ) : securityPath || session.mfaRequired ? (
            <SecuritySettings
              session={session}
              api={api}
              refresh={refreshSession}
              endSession={endSession}
            />
          ) : !company ? (
            <p className="notice">Your account has no organization access.</p>
          ) : !capabilities ? (
            !error && <p role="status">Loading organization access…</p>
          ) : foundationPath ? (
            <FoundationWorkspace
              key={company}
              api={api}
              company={company}
              capabilities={capabilities}
            />
          ) : dynamicFormsPath ? (
            <DynamicFormsWorkspace
              key={company}
              api={api}
              company={company}
              capabilities={capabilities}
              userId={session.userId}
              onDirty={trackConfiguration}
            />
          ) : masterDataPath ||
            productRequirementsPath ||
            crmOperationsPath ||
            crmAutomationPath ? (
            <GovernedConfigurationWorkspace
              key={company + path}
              api={api}
              company={company}
              capabilities={capabilities}
              userId={session.userId}
              onDirty={trackConfiguration}
              kind={
                crmAutomationPath
                  ? "automation"
                  : crmOperationsPath
                    ? "operations"
                    : masterDataPath
                      ? "master"
                      : "product"
              }
            />
          ) : configurationPath ? (
            <ConfigurationWorkspace
              key={company}
              api={api}
              company={company}
              capabilities={capabilities}
              userId={session.userId}
              current={presentationSettings}
              onDirty={trackConfiguration}
              onPublished={refreshPresentation}
            />
          ) : catalogPath ? (
            <div className="insurance-workspace catalog-workspace">
              <CatalogWorkspace
                key={company + path}
                api={api}
                company={company}
                path={path}
                capabilities={capabilities}
              />
            </div>
          ) : insurancePath ? (
            <div className="insurance-workspace">
              <InsuranceWorkspace
                key={company + path}
                api={api}
                company={company}
                path={path}
                capabilities={capabilities}
              />
            </div>
          ) : accessPage ? (
            <AccessWorkspace
              key={company + path}
              api={api}
              company={company}
              path={path}
              capabilities={capabilities}
            />
          ) : employeePath ? (
            <EmployeeWorkspace
              key={company + path}
              api={api}
              company={company}
              capabilities={capabilities}
              id={path.split("/")[2]}
            />
          ) : (
            <Administration
              key={company + path}
              path={path}
              company={company}
              api={api}
              capabilities={capabilities}
            />
          )}
        </main>
      </div>
    </div>
  );
}
