"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCargar } from "@/components/use-cargar";
import { COUNTRIES, REGION_PROFILES, type CountryCode } from "@/lib/region";
import { cn } from "@/lib/utils";

type OrgSummary = {
  id: string;
  name: string;
  slug: string | null;
  suspendedAt: string | null;
  createdAt: string;
  counts: {
    members: number;
    contacts: number;
    conversations: number;
    pendingInvitations: number;
  };
};

type OrgDetail = {
  organization: {
    id: string;
    name: string;
    slug: string | null;
    suspendedAt: string | null;
    createdAt: string;
  };
  members: Array<{
    memberId: string;
    userId: string;
    name: string;
    email: string;
    role: string;
    isSuperAdmin: boolean;
    suspendedAt: string | null;
    joinedAt: string;
  }>;
  invitations: Array<{
    id: string;
    email: string;
    role: string;
    status: string;
    expiresAt: string;
    acceptedAt: string | null;
    createdAt: string;
  }>;
};

type GlobalUser = {
  id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  primaryOrganizationId: string | null;
  suspendedAt: string | null;
  createdAt: string;
  memberships: Array<{
    memberId: string;
    organizationId: string;
    organizationName: string;
    organizationSlug: string | null;
    role: string;
    organizationSuspended: boolean;
  }>;
};

type ConfirmAction =
  | { kind: "suspend_org"; org: OrgDetail["organization"] }
  | { kind: "revoke_invite"; id: string; email: string }
  | { kind: "suspend_user"; user: GlobalUser }
  | {
      kind: "remove_member";
      userId: string;
      memberId: string;
      memberName: string;
      orgName: string;
    };

const ROLE_LABEL: Record<string, string> = {
  owner: "Propietario",
  admin: "Administrador",
  member: "Miembro",
};

const INVITE_STATUS_LABEL: Record<string, string> = {
  pending: "Pendiente",
  accepted: "Aceptada",
  expired: "Expirada",
  revoked: "Revocada",
};

const SELECT_CLASS =
  "min-h-11 w-full rounded-md border border-border-strong bg-background px-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm";

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("es", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminDashboard({
  ownOrganizationId,
  currentUserId,
}: {
  ownOrganizationId: string | null;
  currentUserId: string;
}) {
  const [tab, setTab] = useState<"orgs" | "users">("orgs");
  const [orgs, setOrgs] = useState<OrgSummary[]>([]);
  const [users, setUsers] = useState<GlobalUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  // Diálogo de nueva organización
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newCountry, setNewCountry] = useState<CountryCode>("CO");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Detalle de organización seleccionada (en móvil < lg muestra vista detalle)
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [detail, setDetail] = useState<OrgDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Invitación copiable de un solo uso
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"owner" | "admin" | "member">(
    "owner"
  );
  const [inviteHours, setInviteHours] = useState("72");
  const [inviting, setInviting] = useState(false);
  const [generatedLink, setGeneratedLink] = useState<{
    email: string;
    url: string;
    expiresAt: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Acciones con confirmación y concurrencia
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const tabOrgsRef = useRef<HTMLButtonElement>(null);
  const tabUsersRef = useRef<HTMLButtonElement>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [oRes, uRes] = await Promise.all([
      fetch("/api/admin/organizations").catch(() => null),
      fetch("/api/admin/users").catch(() => null),
    ]);
    if (!oRes?.ok || !uRes?.ok) {
      setLoadError(
        "No se pudo cargar el directorio de organizaciones y usuarios."
      );
      setLoading(false);
      return;
    }
    const oData = (await oRes.json()) as { organizations: OrgSummary[] };
    const uData = (await uRes.json()) as { users: GlobalUser[] };
    setOrgs(oData.organizations);
    setUsers(uData.users);
    setSelectedOrgId((prev) =>
      prev && oData.organizations.some((o) => o.id === prev)
        ? prev
        : oData.organizations[0]?.id ?? null
    );
    setLoading(false);
  }, []);

  useCargar(fetchAll);

  const fetchDetail = useCallback(async (orgId: string) => {
    setDetailError(null);
    const res = await fetch(`/api/admin/organizations/${orgId}`).catch(
      () => null
    );
    if (!res?.ok) {
      setDetailError("No se pudo cargar el detalle de la organización.");
      return;
    }
    const data = (await res.json()) as OrgDetail;
    setDetail(data);
  }, []);

  useEffect(() => {
    if (!selectedOrgId) return;
    let cancelled = false;
    fetch(`/api/admin/organizations/${selectedOrgId}`)
      .then((res) => (res.ok ? (res.json() as Promise<OrgDetail>) : null))
      .then((data) => {
        if (cancelled) return;
        if (data) {
          setDetail(data);
          setDetailError(null);
        } else {
          setDetailError("No se pudo cargar el detalle de la organización.");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDetailError("No se pudo cargar el detalle de la organización.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedOrgId]);

  const activeDetail =
    selectedOrgId && detail?.organization.id === selectedOrgId ? detail : null;
  const isDetailLoading = Boolean(selectedOrgId && !activeDetail && !detailError);

  function selectOrg(orgId: string) {
    setMobileShowDetail(true);
    if (orgId === selectedOrgId) {
      if (!activeDetail) void fetchDetail(orgId);
      return;
    }
    setDetailError(null);
    setGeneratedLink(null);
    setSelectedOrgId(orgId);
  }

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    const payload: { name: string; slug?: string; country: CountryCode } = {
      name: newName.trim(),
      country: newCountry,
    };
    const slugTrimmed = newSlug.trim();
    if (slugTrimmed) payload.slug = slugTrimmed;

    const res = await fetch("/api/admin/organizations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    setCreating(false);

    if (!res?.ok) {
      const err = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setCreateError(err?.error?.message ?? "No se pudo crear la organización");
      return;
    }
    const data = (await res.json()) as { organization: { id: string; name: string } };
    setNewName("");
    setNewSlug("");
    setCreateOpen(false);
    setFeedback({
      ok: true,
      text: `Organización «${data.organization.name}» creada.`,
    });
    await fetchAll();
    selectOrg(data.organization.id);
  }

  async function handleToggleOrgSuspended(
    org: OrgDetail["organization"],
    suspended: boolean
  ) {
    setBusyId(org.id);
    setConfirmError(null);
    setFeedback(null);
    const res = await fetch(`/api/admin/organizations/${org.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ suspended }),
    }).catch(() => null);
    setBusyId(null);

    if (!res?.ok) {
      const err = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      const msg = err?.error?.message ?? "No se pudo actualizar la organización";
      if (suspended) setConfirmError(msg);
      else setFeedback({ ok: false, text: msg });
      return;
    }
    setConfirmAction(null);
    setFeedback({
      ok: true,
      text: suspended
        ? `Organización «${org.name}» suspendida y sesiones cerradas.`
        : `Organización «${org.name}» reactivada.`,
    });
    await Promise.all([fetchAll(), fetchDetail(org.id)]);
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOrgId) return;
    setInviting(true);
    setFeedback(null);
    setGeneratedLink(null);
    const res = await fetch(
      `/api/admin/organizations/${selectedOrgId}/invitations`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: inviteEmail.trim(),
          role: inviteRole,
          expiresInHours: Number(inviteHours) || 72,
        }),
      }
    ).catch(() => null);
    setInviting(false);
    if (!res?.ok) {
      const err = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setFeedback({
        ok: false,
        text: err?.error?.message ?? "No se pudo generar el enlace de invitación",
      });
      return;
    }
    const data = (await res.json()) as {
      invitation: { email: string; inviteUrl: string; expiresAt: string };
    };
    setGeneratedLink({
      email: data.invitation.email,
      url: data.invitation.inviteUrl,
      expiresAt: data.invitation.expiresAt,
    });
    setInviteEmail("");
    setCopied(false);
    await Promise.all([fetchAll(), fetchDetail(selectedOrgId)]);
  }

  async function handleRevokeInvite(invitationId: string) {
    setBusyId(invitationId);
    setConfirmError(null);
    const res = await fetch(`/api/admin/invitations/${invitationId}`, {
      method: "DELETE",
    }).catch(() => null);
    setBusyId(null);
    if (!res?.ok) {
      setConfirmError("No se pudo revocar la invitación.");
      return;
    }
    setConfirmAction(null);
    setFeedback({ ok: true, text: "Invitación revocada." });
    if (selectedOrgId) {
      await Promise.all([fetchAll(), fetchDetail(selectedOrgId)]);
    }
  }

  async function handleToggleUserSuspended(user: GlobalUser, suspended: boolean) {
    setBusyId(user.id);
    setConfirmError(null);
    setFeedback(null);
    const res = await fetch(`/api/admin/users/${user.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ suspended }),
    }).catch(() => null);
    setBusyId(null);

    if (!res?.ok) {
      const err = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      const msg = err?.error?.message ?? "No se pudo actualizar el usuario";
      if (suspended) setConfirmError(msg);
      else setFeedback({ ok: false, text: msg });
      return;
    }
    setConfirmAction(null);
    setFeedback({
      ok: true,
      text: suspended
        ? `Usuario ${user.email} suspendido y sesiones revocadas.`
        : `Usuario ${user.email} reactivado.`,
    });
    await fetchAll();
    if (selectedOrgId) await fetchDetail(selectedOrgId);
  }

  async function handleChangeMemberRole(
    userId: string,
    memberId: string,
    role: "owner" | "admin" | "member"
  ) {
    setBusyId(memberId);
    setFeedback(null);
    const res = await fetch(`/api/admin/users/${userId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memberId, role }),
    }).catch(() => null);
    setBusyId(null);
    if (!res?.ok) {
      const err = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setFeedback({
        ok: false,
        text: err?.error?.message ?? "No se pudo cambiar el rol",
      });
      return;
    }
    setFeedback({ ok: true, text: "Rol actualizado." });
    if (selectedOrgId) {
      await Promise.all([fetchAll(), fetchDetail(selectedOrgId)]);
    }
  }

  async function handleRemoveMember(userId: string, memberId: string) {
    setBusyId(memberId);
    setConfirmError(null);
    const res = await fetch(`/api/admin/users/${userId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ removeMemberId: memberId }),
    }).catch(() => null);
    setBusyId(null);
    if (!res?.ok) {
      const err = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setConfirmError(err?.error?.message ?? "No se pudo quitar la membresía");
      return;
    }
    setConfirmAction(null);
    setFeedback({
      ok: true,
      text: "Membresía quitada y sesiones revocadas.",
    });
    await fetchAll();
    if (selectedOrgId) await fetchDetail(selectedOrgId);
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setFeedback({
        ok: false,
        text: "No se pudo copiar automáticamente; selecciona y copia el enlace manualmente.",
      });
    }
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (
      e.key === "ArrowRight" ||
      e.key === "ArrowLeft" ||
      e.key === "Home" ||
      e.key === "End"
    ) {
      e.preventDefault();
      const next =
        e.key === "Home"
          ? "orgs"
          : e.key === "End"
            ? "users"
            : tab === "orgs"
              ? "users"
              : "orgs";
      setTab(next);
      (next === "orgs" ? tabOrgsRef : tabUsersRef).current?.focus();
    }
  }

  const filteredOrgs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orgs;
    return orgs.filter(
      (o) =>
        o.name.toLowerCase().includes(q) ||
        (o.slug ?? "").toLowerCase().includes(q)
    );
  }, [orgs, search]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.memberships.some((m) => m.organizationName.toLowerCase().includes(q))
    );
  }, [users, search]);

  const activeOrgCount = useMemo(
    () => orgs.filter((o) => !o.suspendedAt).length,
    [orgs]
  );

  const confirmDialogConfig = (() => {
    if (!confirmAction) return null;
    switch (confirmAction.kind) {
      case "suspend_org":
        return {
          title: `¿Suspender «${confirmAction.org.name}»?`,
          description:
            "Se cerrarán de inmediato todas las sesiones y conexiones en tiempo real de sus miembros, y se bloquearán su API, webhooks y respuestas automáticas hasta reactivarla.",
          confirmLabel: "Suspender organización",
          onConfirm: () =>
            void handleToggleOrgSuspended(confirmAction.org, true),
        };
      case "revoke_invite":
        return {
          title: `¿Revocar la invitación para ${confirmAction.email}?`,
          description:
            "El enlace compartido dejará de funcionar de inmediato y no podrá volver a utilizarse.",
          confirmLabel: "Revocar invitación",
          onConfirm: () => void handleRevokeInvite(confirmAction.id),
        };
      case "suspend_user":
        return {
          title: `¿Suspender a ${confirmAction.user.email}?`,
          description:
            "Se cerrarán todas sus sesiones activas y no podrá iniciar sesión ni ser re-invitado hasta que la cuenta sea reactivada.",
          confirmLabel: "Suspender usuario",
          onConfirm: () =>
            void handleToggleUserSuspended(confirmAction.user, true),
        };
      case "remove_member":
        return {
          title: `¿Quitar a ${confirmAction.memberName} de «${confirmAction.orgName}»?`,
          description:
            "Perderá acceso de inmediato y se cerrarán sus sesiones activas. Las notas y registros históricos se conservarán.",
          confirmLabel: "Quitar membresía",
          onConfirm: () =>
            void handleRemoveMember(
              confirmAction.userId,
              confirmAction.memberId
            ),
        };
    }
  })();

  return (
    <div className="flex h-full flex-col">
      {/* Encabezado limpio, coherente con SettingsLayout dentro de AppShell */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-6 sm:py-4">
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight">
            Administración de plataforma
          </h1>
          <p className="text-xs text-text-3 tabular-nums">
            {plural(activeOrgCount, "organización activa", "organizaciones activas")} de{" "}
            {orgs.length} · {plural(users.length, "usuario registrado", "usuarios registrados")}
          </p>
        </div>

        <Button
          type="button"
          className="min-h-11 sm:min-h-9"
          onClick={() => {
            setCreateError(null);
            setCreateOpen(true);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden />
          Nueva organización
        </Button>
      </header>

      {/* Barra de pestañas y búsqueda */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 sm:px-6">
        <div
          role="tablist"
          aria-label="Secciones de administración"
          className="inline-flex rounded-lg bg-muted p-1"
        >
          <button
            ref={tabOrgsRef}
            id="tab-orgs"
            type="button"
            role="tab"
            aria-selected={tab === "orgs"}
            aria-controls="panel-orgs"
            tabIndex={tab === "orgs" ? 0 : -1}
            onKeyDown={handleTabKeyDown}
            onClick={() => setTab("orgs")}
            className={cn(
              "inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8",
              tab === "orgs"
                ? "bg-background text-foreground shadow-sm"
                : "text-text-2 hover:text-foreground"
            )}
          >
            <Building2 className="h-4 w-4" aria-hidden />
            <span>Organizaciones</span>
            <span className="text-xs text-text-3 tabular-nums">
              {orgs.length}
            </span>
          </button>
          <button
            ref={tabUsersRef}
            id="tab-users"
            type="button"
            role="tab"
            aria-selected={tab === "users"}
            aria-controls="panel-users"
            tabIndex={tab === "users" ? 0 : -1}
            onKeyDown={handleTabKeyDown}
            onClick={() => setTab("users")}
            className={cn(
              "inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8",
              tab === "users"
                ? "bg-background text-foreground shadow-sm"
                : "text-text-2 hover:text-foreground"
            )}
          >
            <Users className="h-4 w-4" aria-hidden />
            <span>Usuarios</span>
            <span className="text-xs text-text-3 tabular-nums">
              {users.length}
            </span>
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <label htmlFor="admin-search" className="sr-only">
            {tab === "orgs"
              ? "Buscar organización por nombre o slug"
              : "Buscar usuario por nombre, correo u organización"}
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
            aria-hidden
          />
          <Input
            id="admin-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === "orgs"
                ? "Buscar organización o slug…"
                : "Buscar por nombre, correo u org…"
            }
            className="min-h-11 pl-9 text-base sm:min-h-9 sm:text-sm"
          />
        </div>
      </div>

      {/* Cuerpo desplazable */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-6xl space-y-4">
          {feedback && (
            <div
              role={feedback.ok ? "status" : "alert"}
              className={cn(
                "flex items-start gap-2 rounded-lg border px-4 py-3 text-sm",
                feedback.ok
                  ? "border-success-soft bg-success-tint text-success-text"
                  : "border-danger-soft bg-danger-tint text-danger-text"
              )}
            >
              {feedback.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              )}
              <span className="flex-1">{feedback.text}</span>
            </div>
          )}

          {loadError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-soft bg-danger-tint px-4 py-4 text-sm text-danger-text"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
                <span>{loadError}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-10 sm:min-h-8"
                onClick={() => void fetchAll()}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                Reintentar
              </Button>
            </div>
          ) : loading ? (
            <div
              className="grid gap-6 lg:grid-cols-[minmax(280px,360px)_1fr]"
              aria-busy="true"
              aria-live="polite"
            >
              <div className="space-y-2.5">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-20 animate-pulse rounded-lg border bg-muted"
                  />
                ))}
              </div>
              <div className="h-72 animate-pulse rounded-lg border bg-muted" />
            </div>
          ) : tab === "orgs" ? (
            <section
              id="panel-orgs"
              role="tabpanel"
              aria-labelledby="tab-orgs"
              className="grid gap-6 lg:grid-cols-[minmax(280px,360px)_1fr]"
            >
              {/* Columna izquierda: lista de organizaciones */}
              <div
                className={cn(
                  "space-y-2",
                  mobileShowDetail && selectedOrgId ? "hidden lg:block" : "block"
                )}
              >
                <h2 className="text-sm font-semibold text-text-2">
                  Directorio ({filteredOrgs.length})
                </h2>

                {filteredOrgs.length === 0 ? (
                  <div className="space-y-3 rounded-lg border border-dashed p-6 text-center">
                    <p className="text-sm text-text-2">
                      {orgs.length === 0
                        ? "Todavía no hay organizaciones creadas."
                        : "Ninguna organización coincide con tu búsqueda."}
                    </p>
                    {orgs.length === 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setCreateOpen(true)}
                      >
                        <Plus className="h-4 w-4" aria-hidden />
                        Crear primera organización
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setSearch("")}
                      >
                        Limpiar búsqueda
                      </Button>
                    )}
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {filteredOrgs.map((org) => {
                      const active = org.id === selectedOrgId;
                      const isOwn = org.id === ownOrganizationId;
                      return (
                        <li key={org.id}>
                          <button
                            type="button"
                            onClick={() => selectOrg(org.id)}
                            aria-current={active ? "true" : undefined}
                            className={cn(
                              "w-full rounded-lg border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              active
                                ? "border-brand bg-brand-tint"
                                : "border-border bg-card hover:bg-accent"
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-foreground">
                                  {org.name}
                                </p>
                                <p className="truncate font-mono text-xs text-text-3">
                                  {org.slug ?? org.id}
                                </p>
                              </div>
                              <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                                {isOwn && (
                                  <Badge variant="secondary">
                                    Tu organización
                                  </Badge>
                                )}
                                {org.suspendedAt ? (
                                  <Badge variant="destructive">
                                    Suspendida
                                  </Badge>
                                ) : (
                                  <Badge variant="outline">Activa</Badge>
                                )}
                              </div>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-2 tabular-nums">
                              <span>
                                {plural(
                                  org.counts.members,
                                  "miembro",
                                  "miembros"
                                )}
                              </span>
                              <span>
                                {plural(
                                  org.counts.contacts,
                                  "contacto",
                                  "contactos"
                                )}
                              </span>
                              <span>
                                {plural(
                                  org.counts.conversations,
                                  "conversación",
                                  "conversaciones"
                                )}
                              </span>
                              {org.counts.pendingInvitations > 0 && (
                                <span className="font-medium text-brand-text">
                                  {plural(
                                    org.counts.pendingInvitations,
                                    "invitación",
                                    "invitaciones"
                                  )}
                                </span>
                              )}
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Columna derecha: detalle, invitaciones y miembros */}
              <div
                className={cn(
                  "min-w-0 space-y-5",
                  mobileShowDetail && selectedOrgId ? "block" : "hidden lg:block"
                )}
              >
                {selectedOrgId && (
                  <div className="lg:hidden">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="min-h-11 -ml-2 px-2"
                      onClick={() => setMobileShowDetail(false)}
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden />
                      Volver a organizaciones
                    </Button>
                  </div>
                )}

                {isDetailLoading ? (
                  <div
                    className="space-y-4 rounded-lg border p-5"
                    aria-busy="true"
                  >
                    <div className="h-6 w-48 animate-pulse rounded bg-muted" />
                    <div className="h-24 animate-pulse rounded bg-muted" />
                    <div className="h-32 animate-pulse rounded bg-muted" />
                  </div>
                ) : detailError ? (
                  <div
                    role="alert"
                    className="flex items-center justify-between gap-3 rounded-lg border border-danger-soft bg-danger-tint p-4 text-sm text-danger-text"
                  >
                    <span>{detailError}</span>
                    {selectedOrgId && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void fetchDetail(selectedOrgId)}
                      >
                        Reintentar
                      </Button>
                    )}
                  </div>
                ) : !activeDetail ? (
                  <div className="rounded-lg border border-dashed p-8 text-center text-sm text-text-2">
                    Selecciona una organización para gestionar sus invitaciones,
                    miembros y estado de acceso.
                  </div>
                ) : (
                  <div className="space-y-6 rounded-lg border border-border-strong bg-card p-4 sm:p-6">
                    {/* Cabecera de la organización seleccionada */}
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-bold tracking-tight">
                            {activeDetail.organization.name}
                          </h2>
                          {activeDetail.organization.id ===
                            ownOrganizationId && (
                            <Badge variant="secondary">Tu organización</Badge>
                          )}
                          {activeDetail.organization.suspendedAt ? (
                            <Badge variant="destructive">Suspendida</Badge>
                          ) : (
                            <Badge variant="outline">Activa</Badge>
                          )}
                        </div>
                        <p className="text-xs text-text-3">
                          Slug:{" "}
                          <code className="font-mono text-text-2">
                            {activeDetail.organization.slug ??
                              activeDetail.organization.id}
                          </code>{" "}
                          · Creada el{" "}
                          {formatDate(activeDetail.organization.createdAt)}
                        </p>
                      </div>

                      {activeDetail.organization.suspendedAt ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                          disabled={busyId === activeDetail.organization.id}
                          onClick={() =>
                            void handleToggleOrgSuspended(
                              activeDetail.organization,
                              false
                            )
                          }
                        >
                          <UserCheck className="h-4 w-4" aria-hidden />
                          Reactivar organización
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                          disabled={
                            busyId === activeDetail.organization.id ||
                            activeDetail.organization.id === ownOrganizationId
                          }
                          title={
                            activeDetail.organization.id === ownOrganizationId
                              ? "Tu organización principal está protegida contra suspensión"
                              : undefined
                          }
                          onClick={() => {
                            setConfirmError(null);
                            setConfirmAction({
                              kind: "suspend_org",
                              org: activeDetail.organization,
                            });
                          }}
                        >
                          <Ban className="h-4 w-4" aria-hidden />
                          Suspender organización
                        </Button>
                      )}
                    </div>

                    {/* Invitar administrador o miembro */}
                    <section className="space-y-3 border-b pb-6">
                      <div>
                        <h3 className="text-sm font-semibold">
                          Generar enlace de invitación
                        </h3>
                        <p className="text-xs text-text-3">
                          Enlace de un solo uso con expiración para compartir
                          manualmente (sin SMTP). La persona elegirá su propia
                          contraseña.
                        </p>
                      </div>

                      <form
                        onSubmit={handleCreateInvite}
                        className="grid gap-3 sm:grid-cols-12"
                      >
                        <div className="space-y-1.5 sm:col-span-5">
                          <Label htmlFor="invite-email">Correo</Label>
                          <Input
                            id="invite-email"
                            type="email"
                            required
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            placeholder="admin@empresa.com"
                            className="min-h-11 text-base sm:min-h-9 sm:text-sm"
                          />
                        </div>
                        <div className="space-y-1.5 sm:col-span-3">
                          <Label htmlFor="invite-role">Rol</Label>
                          <select
                            id="invite-role"
                            value={inviteRole}
                            onChange={(e) =>
                              setInviteRole(
                                e.target.value as "owner" | "admin" | "member"
                              )
                            }
                            className={SELECT_CLASS}
                          >
                            <option value="owner">Propietario</option>
                            <option value="admin">Administrador</option>
                            <option value="member">Miembro</option>
                          </select>
                        </div>
                        <div className="space-y-1.5 sm:col-span-2">
                          <Label htmlFor="invite-hours">Vigencia</Label>
                          <select
                            id="invite-hours"
                            value={inviteHours}
                            onChange={(e) => setInviteHours(e.target.value)}
                            className={SELECT_CLASS}
                          >
                            <option value="24">24 h</option>
                            <option value="72">72 h</option>
                            <option value="168">7 días</option>
                            <option value="720">30 días</option>
                          </select>
                        </div>
                        <div className="flex items-end sm:col-span-2">
                          <Button
                            type="submit"
                            className="min-h-11 w-full sm:min-h-9"
                            disabled={
                              inviting ||
                              !inviteEmail.trim() ||
                              Boolean(activeDetail.organization.suspendedAt)
                            }
                          >
                            <Link2 className="h-4 w-4" aria-hidden />
                            {inviting ? "Creando…" : "Generar"}
                          </Button>
                        </div>
                      </form>

                      {generatedLink && (
                        <div
                          role="status"
                          className="space-y-2 rounded-lg border border-success-soft bg-success-tint p-3.5 text-sm text-success-text"
                        >
                          <p className="font-semibold">
                            Enlace listo para {generatedLink.email} (se muestra
                            una sola vez)
                          </p>
                          <p className="text-xs opacity-90">
                            Expira el {formatDate(generatedLink.expiresAt)}.
                          </p>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <Input
                              readOnly
                              aria-label="Enlace de invitación generado"
                              value={generatedLink.url}
                              className="min-h-11 bg-background font-mono text-xs text-foreground sm:min-h-9"
                            />
                            <Button
                              type="button"
                              variant="outline"
                              className="min-h-11 shrink-0 bg-background text-foreground sm:min-h-9"
                              onClick={() => void copyLink(generatedLink.url)}
                            >
                              {copied ? (
                                <>
                                  <Check className="h-4 w-4" aria-hidden />
                                  Copiado
                                </>
                              ) : (
                                <>
                                  <Copy className="h-4 w-4" aria-hidden />
                                  Copiar enlace
                                </>
                              )}
                            </Button>
                          </div>
                        </div>
                      )}
                    </section>

                    {/* Invitaciones recientes */}
                    <section className="space-y-2.5 border-b pb-6">
                      <h3 className="text-sm font-semibold">
                        Invitaciones ({activeDetail.invitations.length})
                      </h3>
                      {activeDetail.invitations.length === 0 ? (
                        <p className="text-sm text-text-3">
                          Aún no se han emitido invitaciones para esta
                          organización.
                        </p>
                      ) : (
                        <ul className="divide-y rounded-lg border">
                          {activeDetail.invitations.map((inv) => (
                            <li
                              key={inv.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium">
                                  {inv.email}
                                </p>
                                <p className="text-xs text-text-3">
                                  {ROLE_LABEL[inv.role] ?? inv.role} · Expira{" "}
                                  {formatDate(inv.expiresAt)}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant={
                                    inv.status === "pending"
                                      ? "default"
                                      : inv.status === "accepted"
                                        ? "secondary"
                                        : "outline"
                                  }
                                >
                                  {INVITE_STATUS_LABEL[inv.status] ?? inv.status}
                                </Badge>
                                {inv.status === "pending" && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="min-h-10 sm:min-h-8"
                                    disabled={busyId === inv.id}
                                    onClick={() => {
                                      setConfirmError(null);
                                      setConfirmAction({
                                        kind: "revoke_invite",
                                        id: inv.id,
                                        email: inv.email,
                                      });
                                    }}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                    Revocar
                                  </Button>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    {/* Miembros de la organización */}
                    <section className="space-y-2.5">
                      <h3 className="text-sm font-semibold">
                        Miembros ({activeDetail.members.length})
                      </h3>
                      {activeDetail.members.length === 0 ? (
                        <p className="text-sm text-text-3">
                          Esta organización todavía no tiene miembros activos.
                          Genera un enlace de invitación arriba para incorporar
                          a su administrador.
                        </p>
                      ) : (
                        <ul className="divide-y rounded-lg border">
                          {activeDetail.members.map((m) => {
                            const isProtectedPrimary =
                              m.isSuperAdmin &&
                              activeDetail.organization.id === ownOrganizationId;
                            return (
                              <li
                                key={m.memberId}
                                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 text-sm"
                              >
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="truncate font-medium">
                                      {m.name}
                                    </p>
                                    {m.isSuperAdmin && (
                                      <Badge variant="default">
                                        Super Admin
                                      </Badge>
                                    )}
                                    {m.suspendedAt && (
                                      <Badge variant="destructive">
                                        Suspendido
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="truncate text-xs text-text-3">
                                    {m.email}
                                  </p>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <label
                                    htmlFor={`role-${m.memberId}`}
                                    className="sr-only"
                                  >
                                    Rol de {m.name}
                                  </label>
                                  <select
                                    id={`role-${m.memberId}`}
                                    value={m.role}
                                    disabled={
                                      busyId === m.memberId ||
                                      isProtectedPrimary
                                    }
                                    onChange={(e) =>
                                      void handleChangeMemberRole(
                                        m.userId,
                                        m.memberId,
                                        e.target.value as
                                          | "owner"
                                          | "admin"
                                          | "member"
                                      )
                                    }
                                    className="min-h-10 rounded-md border border-border-strong bg-background px-2.5 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:min-h-8 sm:text-xs"
                                  >
                                    <option value="owner">Propietario</option>
                                    <option value="admin">Administrador</option>
                                    <option value="member">Miembro</option>
                                  </select>

                                  {!isProtectedPrimary && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      className="min-h-10 sm:min-h-8"
                                      disabled={busyId === m.memberId}
                                      onClick={() => {
                                        setConfirmError(null);
                                        setConfirmAction({
                                          kind: "remove_member",
                                          userId: m.userId,
                                          memberId: m.memberId,
                                          memberName: m.name,
                                          orgName:
                                            activeDetail.organization.name,
                                        });
                                      }}
                                    >
                                      Quitar
                                    </Button>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section
              id="panel-users"
              role="tabpanel"
              aria-labelledby="tab-users"
              className="space-y-3"
            >
              <h2 className="text-sm font-semibold text-text-2">
                Usuarios registrados ({filteredUsers.length})
              </h2>

              {filteredUsers.length === 0 ? (
                <div className="space-y-3 rounded-lg border border-dashed p-8 text-center text-sm text-text-2">
                  <p>No hay usuarios que coincidan con tu búsqueda.</p>
                  {search && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSearch("")}
                    >
                      Limpiar búsqueda
                    </Button>
                  )}
                </div>
              ) : (
                <ul className="divide-y rounded-lg border bg-card">
                  {filteredUsers.map((u) => {
                    const isSelfOrAdmin =
                      u.isSuperAdmin || u.id === currentUserId;
                    return (
                      <li
                        key={u.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-sm"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-semibold">
                              {u.name}
                            </span>
                            {u.isSuperAdmin && (
                              <Badge variant="default">Super Admin</Badge>
                            )}
                            {u.suspendedAt && (
                              <Badge variant="destructive">Suspendido</Badge>
                            )}
                          </div>
                          <p className="truncate text-xs text-text-3">
                            {u.email}
                          </p>
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {u.memberships.length === 0 ? (
                              <span className="text-xs text-text-3">
                                Sin organización asignada
                              </span>
                            ) : (
                              u.memberships.map((m) => (
                                <Badge key={m.memberId} variant="outline">
                                  {m.organizationName} ·{" "}
                                  {ROLE_LABEL[m.role] ?? m.role}
                                </Badge>
                              ))
                            )}
                          </div>
                        </div>

                        {!isSelfOrAdmin && (
                          <div className="shrink-0">
                            {u.suspendedAt ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="min-h-11 sm:min-h-9"
                                disabled={busyId === u.id}
                                onClick={() =>
                                  void handleToggleUserSuspended(u, false)
                                }
                              >
                                <UserCheck className="h-4 w-4" aria-hidden />
                                Reactivar
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="min-h-11 sm:min-h-9"
                                disabled={busyId === u.id}
                                onClick={() => {
                                  setConfirmError(null);
                                  setConfirmAction({
                                    kind: "suspend_user",
                                    user: u,
                                  });
                                }}
                              >
                                <Ban className="h-4 w-4" aria-hidden />
                                Suspender
                              </Button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Modal nativo para crear organización */}
      <CreateOrgDialog
        open={createOpen}
        name={newName}
        slug={newSlug}
        country={newCountry}
        busy={creating}
        error={createError}
        onNameChange={setNewName}
        onSlugChange={setNewSlug}
        onCountryChange={setNewCountry}
        onSubmit={handleCreateOrg}
        onClose={() => setCreateOpen(false)}
      />

      {/* Confirmación para acciones destructivas */}
      <ConfirmDialog
        open={confirmDialogConfig !== null}
        title={confirmDialogConfig?.title ?? ""}
        description={confirmDialogConfig?.description ?? ""}
        confirmLabel={confirmDialogConfig?.confirmLabel ?? "Confirmar"}
        busy={busyId !== null}
        error={confirmError}
        onCancel={() => {
          setConfirmError(null);
          setConfirmAction(null);
        }}
        onConfirm={() => confirmDialogConfig?.onConfirm()}
      />
    </div>
  );
}

function CreateOrgDialog({
  open,
  name,
  slug,
  country,
  busy,
  error,
  onNameChange,
  onSlugChange,
  onCountryChange,
  onSubmit,
  onClose,
}: {
  open: boolean;
  name: string;
  slug: string;
  country: CountryCode;
  busy: boolean;
  error: string | null;
  onNameChange: (v: string) => void;
  onSlugChange: (v: string) => void;
  onCountryChange: (v: CountryCode) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const errorId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-border-strong bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-overlay"
    >
      {open && (
        <form onSubmit={onSubmit} className="space-y-4 p-5">
          <div className="space-y-1">
            <h2 id={titleId} className="text-base font-bold tracking-tight">
              Nueva organización
            </h2>
            <p className="text-xs text-text-3">
              Se creará con etapas de pipeline iniciales y datos totalmente
              aislados.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-org-name">Nombre del negocio</Label>
            <Input
              id="new-org-name"
              required
              minLength={2}
              autoFocus
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder="Ej. Clínica Dental Norte"
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={error ? errorId : undefined}
              className="min-h-11 text-base sm:min-h-9 sm:text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-org-country">País / Región</Label>
            <select
              id="new-org-country"
              value={country}
              onChange={(e) => onCountryChange(e.target.value as CountryCode)}
              className={SELECT_CLASS}
            >
              {COUNTRIES.map((code) => {
                const p = REGION_PROFILES[code];
                return (
                  <option key={code} value={code}>
                    {p.name} ({p.currency} · {p.timezone})
                  </option>
                );
              })}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-org-slug">Slug (opcional)</Label>
            <Input
              id="new-org-slug"
              value={slug}
              onChange={(e) => onSlugChange(e.target.value)}
              placeholder="clinica-dental-norte"
              className="min-h-11 font-mono text-base sm:min-h-9 sm:text-sm"
            />
            <p className="text-xs text-text-3">
              Si lo dejas vacío, se generará automáticamente a partir del nombre.
            </p>
          </div>

          {error && (
            <div
              id={errorId}
              role="alert"
              className="flex items-start gap-2 rounded-md border border-danger-soft bg-danger-tint px-3 py-2 text-sm text-danger-text"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="min-h-11 sm:min-h-9"
              disabled={busy}
              onClick={onClose}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              className="min-h-11 sm:min-h-9"
              disabled={busy || name.trim().length < 2}
            >
              {busy ? "Creando…" : "Crear organización"}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}
