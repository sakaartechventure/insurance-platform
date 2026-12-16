import { readEnvironment } from "@insurance/config";
import {
  organizationPermissions,
  organizationReadPermission,
  employeePermissions,
  rolePermissions,
  insurerPermissions,
  configurationPermissions,
  foundationPermissions,
} from "@insurance/contracts";
import { PrismaClient } from "@insurance/database";
import { developmentPassword, loginInput } from "@insurance/validation";
import { hashPassword } from "./auth/credentials";

async function createDevelopmentUser() {
  const env = readEnvironment();
  const database = new URL(env.DATABASE_URL);
  if (
    env.NODE_ENV !== "development" ||
    env.PROVIDER_ENVIRONMENT !== "MOCK" ||
    !["localhost", "127.0.0.1"].includes(database.hostname) ||
    !["/insurance_dev", "/insurance_test"].includes(database.pathname)
  ) {
    throw new Error(
      "Development provisioning requires MOCK mode and a local insurance_dev or insurance_test database",
    );
  }

  const credentials = loginInput.parse({
    email: process.env.DEV_USER_EMAIL,
    password: developmentPassword.parse(process.env.DEV_USER_PASSWORD),
  });

  const db = new PrismaClient({ transactionOptions: { timeout: 30_000 } });
  try {
    const digest = await hashPassword(credentials.password);
    const result = await db.$transaction(async (tx) => {
      const manage = process.env.DEV_ORG_MANAGER === "1";
      const employees = process.env.DEV_EMPLOYEE_MANAGER === "1";
      const roles = process.env.DEV_ROLE_MANAGER === "1";
      const insurance = process.env.DEV_INSURANCE_MANAGER === "1";
      const steward = process.env.DEV_MASTER_STEWARD === "1";
      const recoveryApprover = process.env.DEV_RECOVERY_APPROVER === "1";
      const configuration = process.env.DEV_CONFIGURATION_ROLE;
      const foundation = process.env.DEV_FOUNDATION_ROLE;
      if (
        foundation &&
        (!manage || !["operator", "auditor"].includes(foundation))
      )
        throw new Error(
          "Foundation fixtures require a dedicated synthetic organization",
        );
      if (
        configuration &&
        (!manage || !["maker", "reviewer"].includes(configuration))
      )
        throw new Error(
          "Configuration fixtures require a synthetic organization manager",
        );
      const configurationOrg =
        configuration || foundation
          ? process.env.DEV_CONFIGURATION_FIXTURE_ORG
          : undefined;
      if (
        (configuration || foundation) &&
        !/^h3-[a-f0-9]{8}$/.test(configurationOrg ?? "")
      )
        throw new Error(
          "Configuration fixtures require a dedicated synthetic organization",
        );
      if (recoveryApprover && !manage)
        throw new Error(
          "Recovery approver fixtures require local organization access",
        );
      if (steward && (!manage || !insurance))
        throw new Error(
          "Local stewardship requires both organization and insurance fixture flags",
        );
      if (insurance && !manage)
        throw new Error("Insurance provisioning requires DEV_ORG_MANAGER=1");
      if (roles && (!manage || !employees))
        throw new Error(
          "Role provisioning requires both local management flags",
        );
      if (employees && !manage)
        throw new Error("Employee provisioning requires DEV_ORG_MANAGER=1");
      if (manage && !credentials.email.endsWith("@example.invalid"))
        throw new Error(
          "Organization managers must use a synthetic example.invalid address",
        );
      const org = await tx.organization.upsert({
        where: { code: configurationOrg ?? "local-fixture" },
        update: {},
        create: {
          code: configurationOrg ?? "local-fixture",
          name: configuration
            ? "Synthetic presentation organization"
            : "Local development organization",
        },
      });
      const permission = await tx.permission.upsert({
        where: { code: organizationReadPermission },
        update: {},
        create: { code: organizationReadPermission, requiresMfa: false },
      });
      if (permission.requiresMfa)
        throw new Error("The fixture permission requires MFA");
      const codes = [permission.code];
      if (configuration) {
        codes.push(configurationPermissions.read);
        codes.push(
          configuration === "maker"
            ? configurationPermissions.draft
            : configurationPermissions.govern,
        );
      }
      if (foundation === "operator")
        codes.push(
          foundationPermissions.privacyRead,
          foundationPermissions.privacyWrite,
          foundationPermissions.documentRead,
          foundationPermissions.documentWrite,
          foundationPermissions.documentDownload,
          foundationPermissions.documentHold,
        );
      if (foundation === "auditor")
        codes.push(foundationPermissions.auditReview);
      if (manage && foundation !== "auditor") {
        for (const code of [
          ...Object.values(organizationPermissions),
          ...(employees ? Object.values(employeePermissions) : []),
          ...(roles ? Object.values(rolePermissions) : []),
          ...(insurance
            ? [insurerPermissions.read, insurerPermissions.partnershipWrite]
            : []),
        ]) {
          const definition = await tx.permission.upsert({
            where: { code },
            update: {},
            create: {
              code,
              requiresMfa: code === insurerPermissions.partnershipWrite,
            },
          });
          if (
            definition.requiresMfa &&
            code !== insurerPermissions.partnershipWrite
          )
            throw new Error("The fixture permission requires MFA");
          codes.push(code);
        }
      }
      const roleCode =
        (roles
          ? "local-role-administrator"
          : employees
            ? "local-employee-manager"
            : manage
              ? "local-org-manager"
              : "local-reader") +
        (insurance ? "-insurance" : "") +
        (configuration ? "-configuration-" + configuration : "") +
        (foundation ? "-foundation-" + foundation : "");
      const role = await tx.role.upsert({
        where: {
          organizationId_code: { organizationId: org.id, code: roleCode },
        },
        update: {},
        create: {
          organizationId: org.id,
          code: roleCode,
          protected: roles || configuration === "reviewer" || !!foundation,
          name:
            foundation === "auditor"
              ? "Local audit reviewer"
              : manage
                ? "Local organization manager"
                : "Local reader",
          permissions: {
            create: codes.map((permissionCode) => ({ permissionCode })),
          },
        },
      });
      const user = await tx.user.create({
        data: { email: credentials.email, passwordHash: digest },
      });
      if (steward) {
        const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
        await tx.masterStewardGrant.create({
          data: { userId: user.id, expiresAt },
        });
        await tx.auditEvent.create({
          data: {
            targetId: user.id,
            action: "platform.master-steward.local-created",
            details: { expiresAt: expiresAt.toISOString() },
          },
        });
      }
      if (recoveryApprover) {
        const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
        await tx.recoveryAuthority.create({
          data: { userId: user.id, organizationId: org.id, expiresAt },
        });
        await tx.auditEvent.create({
          data: {
            targetId: user.id,
            organizationId: org.id,
            action: "mfa.recovery-authority.local-created",
          },
        });
      }
      await tx.roleGrant.create({
        data: { userId: user.id, roleId: role.id, organizationId: org.id },
      });
      if (manage) {
        await tx.membership.create({
          data: { organizationId: org.id, userId: user.id },
        });
      }
      return org.id;
    });
    console.log(`Development user created. Organization ID: ${result}`);
  } finally {
    await db.$disconnect();
  }
}

void createDevelopmentUser().catch(() => {
  console.error(
    "Development provisioning failed. Check the environment, migration, email, and password (16–128 characters). The email must be new.",
  );
  process.exitCode = 1;
});
