/**
 * SaaS privado multi-tenant: el registro público está deshabilitado.
 *
 * Las cuentas solo se crean server-side mediante `runInternalSignup`:
 * - Aceptación de enlaces de invitación de un solo uso emitidos por Super Admin.
 * - Alta de miembros del equipo desde Ajustes → Equipo por el propietario de su organización.
 * - Bootstrap inicial del Super Admin (`scripts/bootstrap-super-admin.ts`).
 */
export async function isPublicSignupAllowed(): Promise<boolean> {
  return false;
}
