import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const admin = "http://127.0.0.1:3003";
const crm = "http://127.0.0.1:3002";
const { CRM_DEMO_EMAIL: email, CRM_DEMO_PASSWORD: password } = process.env;
if (!email?.endsWith("@example.invalid") || !password)
  throw new Error(
    "Supply local synthetic CRM_DEMO_EMAIL and CRM_DEMO_PASSWORD",
  );

const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext();
const page = await context.newPage();
try {
  async function signIn(origin, route, header) {
    const anonymous = await context.request.get(origin + "/api/v1/session", {
      headers: { [header]: "1" },
    });
    assert.equal(anonymous.status(), 401);
    await page.goto(origin + route);
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    const response = page.waitForResponse(
      (entry) =>
        entry.url() === origin + "/api/v1/session" &&
        entry.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const login = await response;
    assert.equal(login.status(), 200);
    assert.equal((await login.json()).mfaRequired, false);
  }

  await signIn(admin, "/insurance-companies", "x-admin-browser");
  await expect(
    page.getByRole("heading", { name: "Insurance companies", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Company", { exact: true })).toBeVisible();
  console.log("Admin password sign-in and insurer directory passed");

  await signIn(crm, "/customers", "x-crm-browser");
  await expect(
    page.getByRole("heading", { name: "Customer directory" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Synthetic Avery", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Synthetic Bluewater Ltd", exact: true }),
  ).toBeVisible();

  for (const [name, heading, row] of [
    ["Enquiries", "Enquiry directory", "Synthetic Zara Khan"],
    ["Leads", "Lead directory", "Synthetic Bluewater Ltd"],
    ["Sales pipeline", "Sales pipeline"],
    ["Follow-ups", "Follow-ups", "Review missing details"],
    ["Assignments", "Assignments"],
    ["My Tasks", "My Tasks"],
    ["Team Queues", "Team Queues"],
    ["Approval Inbox", "Approval Inbox"],
    ["Exception Queue", "Exception Queue"],
  ]) {
    await page
      .getByRole("navigation")
      .getByRole("link", { name, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    if (row)
      await expect(page.getByText(row, { exact: true }).first()).toBeVisible();
  }

  const headers = { "x-crm-browser": "1" };
  const api = crm + "/api/v1/crm";
  const organizations = await context.request.get(api + "/organizations", {
    headers,
  });
  assert.equal(organizations.status(), 200);
  const org = (await organizations.json()).find(
    ({ name }) => name === "Synthetic Distribution",
  );
  assert.ok(org);
  const options = await context.request.get(api + "/" + org.id + "/options", {
    headers,
  });
  assert.equal(options.status(), 200);
  assert.deepEqual((await options.json()).assignmentUnits, []);
  const leads = await context.request.get(api + "/" + org.id + "/leads", {
    headers,
  });
  assert.equal(leads.status(), 200);
  const { items } = await leads.json();
  const lead = items.find(({ requirement }) => requirement === "New cover");
  assert.ok(lead);
  const session = await context.request.get(crm + "/api/v1/session", {
    headers,
  });
  assert.equal(session.status(), 200);
  const denied = await context.request.post(
    api + "/" + org.id + "/leads/" + lead.id + "/actions",
    {
      headers: { ...headers, origin: crm },
      data: {
        action: "assign",
        revision: lead.revision,
        unitId: lead.unitId,
        ownerId: lead.ownerId,
      },
    },
  );
  assert.equal(denied.status(), 403);
  assert.match(await denied.text(), /permission/i);

  const cookies = await context.cookies();
  for (const name of ["insurance-admin-local", "insurance-crm-local"]) {
    assert.ok(
      cookies.some(
        (cookie) =>
          cookie.name === name &&
          cookie.httpOnly &&
          cookie.sameSite === "Strict",
      ),
      name,
    );
  }
  console.log(
    "CRM password sign-in, all ten sections, independent cookies and assignment denial passed",
  );
} finally {
  for (const [origin, header] of [
    [admin, "x-admin-browser"],
    [crm, "x-crm-browser"],
  ]) {
    await context.request
      .post(origin + "/api/v1/session/logout", {
        headers: { [header]: "1", origin, "content-type": "application/json" },
      })
      .catch(() => {});
  }
  await browser.close();
}
