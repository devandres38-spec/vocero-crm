"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { signIn } from "@/lib/auth/client";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type InviteInfo =
  | {
      valid: true;
      email: string;
      role: "owner" | "admin" | "member";
      organizationName: string;
      expiresAt: string;
    }
  | {
      valid: false;
      reason: string;
    };

const ROLE_LABEL: Record<string, string> = {
  owner: "Propietario",
  admin: "Administrador",
  member: "Miembro",
};

const REASON_MESSAGE: Record<string, string> = {
  expired:
    "Este enlace de invitación ha expirado. Solicita uno nuevo al administrador de plataforma.",
  used: "Este enlace de invitación ya fue utilizado.",
  revoked: "Este enlace de invitación fue revocado.",
  organization_suspended: "Esta organización se encuentra suspendida.",
  not_found: "El enlace de invitación no es válido.",
};

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = typeof params?.token === "string" ? params.token : "";

  const [info, setInfo] = useState<InviteInfo | null>(() =>
    token ? null : { valid: false, reason: "not_found" }
  );
  const [loading, setLoading] = useState(Boolean(token));
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`/api/invitations/${encodeURIComponent(token)}`)
      .then((res) => res.json() as Promise<InviteInfo>)
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch(() => {
        if (!cancelled) setInfo({ valid: false, reason: "not_found" });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!info || !info.valid) return;
    setError(null);
    if (password.length < 8) {
      setError("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    if (password !== confirm) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    setSubmitting(true);
    const res = await fetch(
      `/api/invitations/${encodeURIComponent(token)}/accept`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), password }),
      }
    ).catch(() => null);

    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setSubmitting(false);
      setError(data?.error?.message ?? "No se pudo completar el registro.");
      return;
    }

    const { error: signInErr } = await signIn.email({
      email: info.email,
      password,
    });
    setSubmitting(false);
    if (signInErr) {
      router.push("/login");
      return;
    }
    router.push("/");
    router.refresh();
  }

  if (loading) {
    return (
      <Card className="shadow-md" aria-busy="true" aria-live="polite">
        <CardHeader>
          <h2 className="text-[16px] font-bold leading-none tracking-tight">
            Verificando invitación…
          </h2>
          <CardDescription>Comprobando la validez del enlace.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
          <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
          <div className="h-9 w-2/3 animate-pulse rounded-md bg-muted" />
        </CardContent>
      </Card>
    );
  }

  if (!info || !info.valid) {
    return (
      <Card className="shadow-md">
        <CardHeader>
          <h2 className="text-[16px] font-bold leading-none tracking-tight">
            Invitación no disponible
          </h2>
          <CardDescription>
            {REASON_MESSAGE[info?.reason ?? "not_found"] ??
              REASON_MESSAGE.not_found}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/login"
            className={buttonVariants({
              variant: "outline",
              className: "min-h-11 w-full sm:min-h-9",
            })}
          >
            Ir a iniciar sesión
          </Link>
        </CardContent>
      </Card>
    );
  }

  const errorId = "invite-form-error";
  const passwordMismatch = Boolean(error && password !== confirm);
  const passwordTooShort = Boolean(error && password.length < 8);

  return (
    <Card className="shadow-md">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold leading-none tracking-tight">
            Activa tu cuenta
          </h2>
          <Badge variant="secondary">
            {ROLE_LABEL[info.role] ?? info.role}
          </Badge>
        </div>
        <CardDescription>
          Has sido invitado a <strong>{info.organizationName}</strong>. Define
          tu contraseña para comenzar.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="invite-email">Correo</Label>
            <Input
              id="invite-email"
              type="email"
              value={info.email}
              disabled
              className="min-h-11 text-base sm:min-h-9 sm:text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-name">Tu nombre</Label>
            <Input
              id="invite-name"
              required
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="min-h-11 text-base sm:min-h-9 sm:text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-password">Contraseña</Label>
            <Input
              id="invite-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              aria-invalid={passwordTooShort || undefined}
              aria-describedby={error ? errorId : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 8 caracteres"
              className="min-h-11 text-base sm:min-h-9 sm:text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-confirm">Confirmar contraseña</Label>
            <Input
              id="invite-confirm"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              aria-invalid={passwordMismatch || undefined}
              aria-describedby={error ? errorId : undefined}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="min-h-11 text-base sm:min-h-9 sm:text-sm"
            />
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
          <Button
            type="submit"
            className="min-h-11 w-full sm:min-h-9"
            disabled={submitting || !name.trim() || !password || !confirm}
          >
            {submitting ? "Creando cuenta…" : "Crear cuenta y entrar"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
