/**
 * Identity seed.
 *
 * Always ensures ONE platform superadmin exists (idempotent, run-once semantics).
 *
 * Optionally seeds a demo school + realistic persona users when `SEED_DEMO=true`
 * (idempotent upserts). This is used by the nightly Playwright/HTTP smoke jobs,
 * which log in as schooladmin@ / teacher@ / student@ / parent@ / librarian@.
 * It is OFF by default so production stays a clean platform.
 *
 * Run-once semantics for the super admin: safe to run on EVERY boot. If any
 * Super Admin already exists it does nothing (no password reset, no duplicates).
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { seedDemoPersonas } from "../src/lib/demoPersonas";
import { backfillIdentityNumbers } from "../src/services/idNumberService";

const prisma = new PrismaClient();

const DEFAULT_SUPER_ADMIN_EMAIL = "superadmin@yoursms.com";
const DEFAULT_SUPER_ADMIN_PASSWORD = "admin123";

const DEMO_PASSWORD = "admin123";
const DEMO_SCHOOL_SLUG = "demo-school";

async function seedSuperAdmin() {
  const existing = await prisma.user.findFirst({
    where: { role: "SUPER_ADMIN" },
    select: { email: true },
  });
  if (existing) {
    console.log(
      `[identity-seed] Super Admin already exists (${existing.email}); skipping seeding.`
    );
    return;
  }

  const email = (process.env.SUPER_ADMIN_EMAIL || DEFAULT_SUPER_ADMIN_EMAIL)
    .trim()
    .toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD || DEFAULT_SUPER_ADMIN_PASSWORD;
  const usingDefaultPassword = password === DEFAULT_SUPER_ADMIN_PASSWORD;
  const isProduction = process.env.NODE_ENV === "production";

  if (isProduction && usingDefaultPassword) {
    console.warn(
      "[identity-seed] WARNING: SUPER_ADMIN_PASSWORD is not set in production; " +
        `using insecure default. Log in and change the password, or set SUPER_ADMIN_PASSWORD and re-run with RUN_SEED=true.`
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);

  try {
    await prisma.user.create({
      data: {
        email,
        passwordHash,
        name: "Super Admin",
        role: "SUPER_ADMIN",
        platformRole: "OWNER",
        schoolId: null,
      },
    });
  } catch (e: any) {
    // Unique-constraint race (two containers starting at once): the other one won.
    if (e?.code === "P2002") {
      console.log(`[identity-seed] Super Admin already created concurrently; skipping.`);
      return;
    }
    throw e;
  }

  console.log(
    `[identity-seed] Super Admin created (email: ${email}, password: ${
      usingDefaultPassword ? DEFAULT_SUPER_ADMIN_PASSWORD : "<from SUPER_ADMIN_PASSWORD>"
    })`
  );
}

async function seedDemo() {
  if (process.env.SEED_DEMO !== "true") return;

  console.log("[identity-seed] SEED_DEMO=true — seeding demo school + persona users.");
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  const school = await prisma.school.upsert({
    where: { slug: DEMO_SCHOOL_SLUG },
    update: {
      planCode: "ENTERPRISE",
      billingStatus: "COMP",
      contactPhone: "+44 20 8940 2200",
      address: "100 Kew Road, Richmond, London TW9 2PN",
    },
    create: {
      name: "Demo International School",
      slug: DEMO_SCHOOL_SLUG,
      schoolCode: "DEMO123",
      country: "United Kingdom",
      timezone: "Europe/London",
      contactEmail: "info@demoschool.com",
      contactPhone: "+44 20 8940 2200",
      address: "100 Kew Road, Richmond, London TW9 2PN",
      status: "ACTIVE",
      planCode: "ENTERPRISE",
      billingStatus: "COMP",
      onboardingComplete: true,
    },
  });

  const { count } = await seedDemoPersonas(prisma, school.id, passwordHash);

  await backfillIdentityNumbers(school.id);

  console.log(
    `[identity-seed] demo school "${DEMO_SCHOOL_SLUG}" + ${count} realistic persona accounts ready (password: ${DEMO_PASSWORD}).`
  );
}

async function main() {
  await seedSuperAdmin();
  await seedDemo();
}

main()
  .catch((e) => {
    console.error("[identity-seed] failed", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
