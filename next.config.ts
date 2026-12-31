import type { NextConfig } from "next";
import { readFileSync } from "node:fs";

// La versión sale de package.json y no de una constante aparte: duplicarla es
// tenerla desactualizada en uno de los dos lados, y justo esta no puede mentir.
const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8")
) as { version: string };

const devHost = process.env.DOMAIN?.trim();
const allowedDevOrigins =
  devHost && devHost !== "localhost" && devHost !== "127.0.0.1"
    ? [devHost]
    : undefined;

const nextConfig: NextConfig = {
  // standalone es para la imagen Docker (Linux). En Windows el trazado crea
  // symlinks que requieren permisos elevados, así que ahí se omite.
  output: process.platform === "win32" ? undefined : "standalone",
  allowedDevOrigins,
  // Paquetes nativos o con recursos de Node (SQL, PDF, procesamiento de imagen)
  // que deben cargarse directamente en servidor y no empaquetarse en el bundle.
  serverExternalPackages: ["postgres", "pdfkit", "sharp"],
  // 061 — El indicador de Next en modo dev caía encima de la cuenta del riel
  // (abajo a la izquierda) y tapaba el clic. Solo existe en dev; los errores
  // de compilación se siguen mostrando en su panel.
  devIndicators: false,
  experimental: {
    agentUpgrade: "latest",
  },
  // Se congelan al construir: lo que queda aquí va dentro del binario y no
  // cambia en tiempo de ejecución. El commit solo se congela si `SOURCE_COMMIT`
  // llega AL BUILD (build arg `SOURCE_COMMIT`; con docker compose,
  // `--build-arg`). Si no llega, esto queda vacío y el servidor cae al
  // `SOURCE_COMMIT` del entorno al arrancar, marcado como NO verificado
  // (`src/lib/version.ts`, #50): puede no ser el del código que corre.
  env: {
    NEXT_PUBLIC_APP_VERSION: version,
    NEXT_PUBLIC_BUILD_COMMIT: process.env.SOURCE_COMMIT ?? "",
  },
  async headers() {
    return [
      {
        source: "/manifest.webmanifest",
        headers: [
          { key: "Cache-Control", value: "private, no-cache" },
          { key: "Vary", value: "Cookie" },
        ],
      },
      {
        source: "/cotizacion/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;
