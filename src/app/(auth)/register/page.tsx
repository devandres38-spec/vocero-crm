"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";

export default function RegisterPage() {
  return (
    <Card className="shadow-md">
      <CardHeader>
        <h2 className="text-[16px] font-bold leading-none tracking-tight">
          Acceso solo por invitación
        </h2>
        <CardDescription>
          El registro público está deshabilitado en esta plataforma.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-text-2">
          Para crear tu cuenta necesitas un enlace de invitación emitido por el
          administrador de la plataforma o que el propietario de tu organización
          te dé de alta.
        </p>
        <Link
          href="/login"
          className={buttonVariants({ className: "min-h-11 w-full sm:min-h-9" })}
        >
          Ir a iniciar sesión
        </Link>
      </CardContent>
    </Card>
  );
}
