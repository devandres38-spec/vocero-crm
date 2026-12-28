/**
 * Bootstrap idempotente del Super Admin inicial (SaaS privado multi-tenant).
 *
 * Uso:
 *   pnpm super-admin:bootstrap -- --email admin@tudominio.com --password "TuPasswordSegura" --name "Super Admin"
 *
 * O con variables de entorno:
 *   SUPER_ADMIN_EMAIL=... SUPER_ADMIN_PASSWORD=... pnpm super-admin:bootstrap
 *
 * Si el correo ya existe en BD, lo promueve a `is_super_admin = true` y reactiva
 * la cuenta si estaba suspendida. Si no existe, lo crea con Better Auth usando
 * `runInternalSignup` (sin crear ninguna organización tenant).
 */
import { sql } from "drizzle-orm";
import { getAuth, runInternalSignup } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { ensureSuperAdminOrganization } from "@/server/admin/tenants";

function readArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  return process.argv[idx + 1]?.trim() || undefined;
}

async function main() {
  const email = (
    readArg("--email") ??
    process.env.SUPER_ADMIN_EMAIL ??
    ""
  )
    .trim()
    .toLowerCase();
  const password = (
    readArg("--password") ??
    process.env.SUPER_ADMIN_PASSWORD ??
    ""
  ).trim();
  const name = (
    readArg("--name") ??
    process.env.SUPER_ADMIN_NAME ??
    "Super Admin"
  ).trim();
  const orgName = (
    readArg("--org-name") ??
    process.env.SUPER_ADMIN_ORG_NAME ??
    "Organización principal"
  ).trim();
  const orgSlug = (
    readArg("--org-slug") ??
    process.env.SUPER_ADMIN_ORG_SLUG ??
    "plataforma"
  ).trim();

  if (!email || !email.includes("@")) {
    console.error(
      "Error: indica el correo con --email o la variable SUPER_ADMIN_EMAIL"
    );
    process.exit(1);
  }

  const db = getDb();
  const [existing] = await db
    .select({ id: schema.user.id, email: schema.user.email })
    .from(schema.user)
    .where(sql`lower(${schema.user.email}) = ${email}`)
    .limit(1);

  if (existing) {
    await db
      .update(schema.user)
      .set({ isSuperAdmin: true, suspendedAt: null, updatedAt: new Date() })
      .where(sql`${schema.user.id} = ${existing.id}`);
    const org = await ensureSuperAdminOrganization(existing.id, {
      name: orgName,
      slug: orgSlug,
    });
    console.log(
      `✓ Super Admin promovido/verificado: ${existing.email} (${existing.id}) · org principal: ${org.name} (${org.slug ?? org.id})`
    );
    process.exit(0);
  }

  if (password.length < 8) {
    console.error(
      "Error: el usuario no existe; indica --password (o SUPER_ADMIN_PASSWORD) de al menos 8 caracteres"
    );
    process.exit(1);
  }

  const auth = getAuth();
  const created = await runInternalSignup(() =>
    auth.api.signUpEmail({
      body: { name, email, password },
    })
  );

  await db
    .update(schema.user)
    .set({ isSuperAdmin: true, suspendedAt: null, updatedAt: new Date() })
    .where(sql`${schema.user.id} = ${created.user.id}`);

  const org = await ensureSuperAdminOrganization(created.user.id, {
    name: orgName,
    slug: orgSlug,
  });

  console.log(
    `✓ Super Admin creado: ${created.user.email} (${created.user.id}) · org principal: ${org.name} (${org.slug ?? org.id})`
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("Error en bootstrap-super-admin:", err);
  process.exit(1);
});
