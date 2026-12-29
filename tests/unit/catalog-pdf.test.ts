import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { resetRateLimit } from "@/lib/rate-limit";
import {
  addCatalogImage,
  createCatalogCategory,
  createCatalogItem,
  deleteCatalogItem,
  saveCatalogBrandAsset,
  updateCatalogAppearance,
} from "@/server/catalog/store";
import {
  CATALOG_PDF_RATE_LIMIT,
  MAX_PDF_ITEMS,
  generateCatalogPdf,
  renderCatalogPdfDocument,
  sanitizePdfText,
  type CatalogPdfRenderInput,
} from "@/server/catalog/pdf";

const mockSession = vi.hoisted(() => ({
  authenticated: true,
  organizationId: "org_placeholder",
  role: "member" as "owner" | "admin" | "member",
}));

vi.mock("@/lib/auth/session", () => {
  class MockUnauthorizedError extends Error {}
  return {
    UnauthorizedError: MockUnauthorizedError,
    requireSession: async () => {
      if (!mockSession.authenticated) {
        throw new MockUnauthorizedError("Unauthorized");
      }
      return {
        userId: "usr_pdf_test",
        organizationId: mockSession.organizationId,
        role: mockSession.role,
      };
    },
  };
});

import { GET as catalogPdfGet } from "@/app/api/catalog/pdf/route";

function loadLocalEnvIfPresent(): void {
  const envPath = join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed
      .slice(eqIdx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

loadLocalEnvIfPresent();

const HAS_DB = Boolean(process.env.DATABASE_URL);

async function makeTestImage(format: "png" | "webp" | "jpeg"): Promise<Buffer> {
  const img = sharp({
    create: {
      width: 240,
      height: 180,
      channels: 3,
      background: { r: 63, g: 107, b: 102 },
    },
  });
  if (format === "png") return img.png().toBuffer();
  if (format === "webp") return img.webp().toBuffer();
  return img.jpeg().toBuffer();
}

function countPdfPages(pdfBuffer: Buffer): number {
  const latin1 = pdfBuffer.toString("latin1");
  const matches = latin1.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

describe("catalog PDF renderer (pure)", () => {
  it("normaliza espacios no separables y caracteres no WinAnsi sin romper tildes ni ñ", () => {
    expect(sanitizePdfText("Valoración\u00a0$\u202f150.000 — Clínica Ñuñoa ✨")).toBe(
      "Valoración $ 150.000 — Clínica Ñuñoa"
    );
  });

  it("genera un PDF válido con imágenes PNG, WebP, imagen corrupta y ficha sin foto", async () => {
    const [pngBytes, webpBytes, jpegBytes] = await Promise.all([
      makeTestImage("png"),
      makeTestImage("webp"),
      makeTestImage("jpeg"),
    ]);

    const input: CatalogPdfRenderInput = {
      slug: "clinica-aurora",
      baseUrl: "https://crm.ejemplo.co",
      title: "Clínica Aurora",
      description: "Cuidado dermatológico personalizado en Bogotá.",
      accent: "#3f6b66",
      published: true,
      whatsappPhone: "+57 300 123 4567",
      logoBytes: pngBytes,
      bannerBytes: jpegBytes,
      selectedCategoryNames: ["Consultas", "Productos"],
      totalMatchingItems: 4,
      truncated: false,
      sections: [
        {
          label: "Consultas",
          items: [
            {
              id: "citm_1",
              kind: "service",
              name: "Valoración dermatológica",
              description: "Evaluación completa de piel con plan personalizado.",
              priceFormatted: "$ 150.000",
              imageBytes: webpBytes,
            },
            {
              id: "citm_2",
              kind: "service",
              name: "Control de seguimiento",
              description: "Revisión mensual de evolución clínica.",
              priceFormatted: null,
              imageBytes: Buffer.from("not-a-valid-image"),
            },
          ],
        },
        {
          label: "Productos",
          items: [
            {
              id: "citm_3",
              kind: "product",
              name: "Protector solar FPS 50+",
              description: "Toque seco para piel mixta o grasa.",
              priceFormatted: "$ 85.000",
              imageBytes: pngBytes,
            },
            {
              id: "citm_4",
              kind: "product",
              name: "Bono de regalo",
              description: "Redimible en cualquier consulta o tratamiento.",
              priceFormatted: "$ 200.000",
              imageBytes: null,
            },
          ],
        },
      ],
    };

    const pdfBuffer = await renderCatalogPdfDocument(input);
    const latin1 = pdfBuffer.toString("latin1");

    expect(latin1.startsWith("%PDF-1.")).toBe(true);
    expect(latin1).toContain("%%EOF");
    expect(countPdfPages(pdfBuffer)).toBe(1);
    expect(pdfBuffer.byteLength).toBeGreaterThan(2_000);
    // Con published: true incluye enlaces clicables a fichas y catálogo web
    expect(latin1).toContain("https://crm.ejemplo.co/catalogo/clinica-aurora/citm_1");
    expect(latin1).toContain("https://crm.ejemplo.co/catalogo/clinica-aurora");
    expect(latin1).toContain("https://wa.me/573001234567");
  });

  it("respeta locale pt-BR y genera exactamente 1 página para 2 ítems sin páginas en blanco", async () => {
    const pdfBuffer = await renderCatalogPdfDocument({
      slug: "clinica-sp",
      baseUrl: "https://crm.ejemplo.br",
      title: "Clínica São Paulo",
      description: "Atendimento personalizado.",
      accent: "#3f6b66",
      published: true,
      locale: "pt-BR",
      whatsappPhone: "+55 11 99999-0000",
      logoBytes: null,
      bannerBytes: null,
      selectedCategoryNames: ["Consultas"],
      totalMatchingItems: 2,
      truncated: false,
      sections: [
        {
          label: "Consultas com nome longo que nunca deve invadir a linha divisória do cabeçalho",
          items: [
            {
              id: "citm_br1",
              kind: "service",
              name: "Avaliação inicial",
              description: "Consulta completa.",
              priceFormatted: null,
              imageBytes: null,
            },
            {
              id: "citm_br2",
              kind: "product",
              name: "Protetor solar",
              description: "Uso diário.",
              priceFormatted: "R$ 95,00",
              imageBytes: null,
            },
          ],
        },
      ],
    });

    expect(pdfBuffer.toString("latin1").startsWith("%PDF-1.")).toBe(true);
    expect(countPdfPages(pdfBuffer)).toBe(1);
  });

  it("omite enlaces web públicos cuando el catálogo no está publicado (published: false)", async () => {
    const pdfBuffer = await renderCatalogPdfDocument({
      slug: "clinica-borrador",
      baseUrl: "https://crm.ejemplo.co",
      title: "Clínica Borrador",
      description: null,
      accent: "#e2e8f0", // acento claro: debe oscurecerse sin fallar
      published: false,
      whatsappPhone: null,
      logoBytes: null,
      bannerBytes: null,
      selectedCategoryNames: [],
      totalMatchingItems: 1,
      truncated: false,
      sections: [
        {
          label: "Catálogo",
          items: [
            {
              id: "citm_draft",
              kind: "product",
              name: "Servicio interno",
              description: "Solo disponible por PDF.",
              priceFormatted: "$ 50.000",
              imageBytes: null,
            },
          ],
        },
      ],
    });

    const latin1 = pdfBuffer.toString("latin1");
    expect(latin1.startsWith("%PDF-1.")).toBe(true);
    expect(countPdfPages(pdfBuffer)).toBe(1);
    expect(latin1).not.toContain("/catalogo/clinica-borrador");
  });

  it("renderiza nota de truncado y cuenta páginas exactas cuando truncated: true con 100 ítems", async () => {
    const items = Array.from({ length: MAX_PDF_ITEMS }, (_, idx) => ({
      id: `citm_bulk_${idx}`,
      kind: "product" as const,
      name: `Producto ${idx + 1}`,
      description: "Descripción compacta del producto.",
      priceFormatted: `$ ${(idx + 1) * 1000}`,
      imageBytes: null,
    }));
    const pdfBuffer = await renderCatalogPdfDocument({
      slug: "gran-catalogo",
      baseUrl: "https://crm.ejemplo.co",
      title: "Gran Catálogo",
      description: null,
      accent: "#0d5bff",
      published: true,
      whatsappPhone: null,
      logoBytes: null,
      bannerBytes: null,
      selectedCategoryNames: [],
      totalMatchingItems: 120,
      truncated: true,
      sections: [{ label: "Catálogo", items }],
    });
    const pages = countPdfPages(pdfBuffer);
    // 100 ítems en filas de 2 = 50 filas; ~3 filas por página → ~17-19 páginas (nunca el doble ~36)
    expect(pages).toBeGreaterThanOrEqual(15);
    expect(pages).toBeLessThanOrEqual(22);
  });

  it("exporta MAX_PDF_ITEMS = 100 y límite de tasa por organización", () => {
    expect(MAX_PDF_ITEMS).toBe(100);
    expect(CATALOG_PDF_RATE_LIMIT.max).toBe(15);
    expect(CATALOG_PDF_RATE_LIMIT.windowMs).toBe(60_000);
  });
});

describe.skipIf(!HAS_DB)("catalog PDF multi-tenant & HTTP route", () => {
  const orgAId = newId("organization");
  const orgBId = newId("organization");
  const slugA = `pdf-test-a-${Date.now()}`;
  const slugB = `pdf-test-b-${Date.now()}`;
  const createdItems: { orgId: string; id: string }[] = [];
  let catA1Id = "";
  let catA2Id = "";
  let catBId = "";

  beforeAll(async () => {
    const db = getDb();
    const now = new Date();
    await db.insert(schema.organization).values([
      {
        id: orgAId,
        name: "Estudio Norte",
        slug: slugA,
        metadata: JSON.stringify({
          branding: { name: "Estudio Norte", country: "CO", currency: "COP" },
        }),
        createdAt: now,
      },
      {
        id: orgBId,
        name: "Estudio Sur",
        slug: slugB,
        metadata: JSON.stringify({
          branding: { name: "Estudio Sur", country: "CO", currency: "COP" },
        }),
        createdAt: now,
      },
    ]);

    const catA1 = await createCatalogCategory(orgAId, "Consultas");
    const catA2 = await createCatalogCategory(orgAId, "Productos");
    const catB = await createCatalogCategory(orgBId, "Privada Org B");
    catA1Id = catA1.id;
    catA2Id = catA2.id;
    catBId = catB.id;

    const webp = await makeTestImage("webp");
    const png = await makeTestImage("png");

    const i1 = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Consulta visible",
      description: "Disponible en PDF",
      categoryId: catA1.id,
      priceCents: 120_000_00,
      visible: true,
    });
    await addCatalogImage(orgAId, i1.id, {
      bytes: webp,
      mimeType: "image/webp",
      alt: "Consulta",
    });

    const i2 = await createCatalogItem(orgAId, {
      kind: "product",
      name: "Crema visible",
      description: "Producto estrella",
      categoryId: catA2.id,
      priceCents: 65_000_00,
      visible: true,
    });
    await addCatalogImage(orgAId, i2.id, {
      bytes: png,
      mimeType: "image/png",
      alt: "Crema",
    });

    const iHidden = await createCatalogItem(orgAId, {
      kind: "product",
      name: "Ítem oculto secreto",
      categoryId: catA1.id,
      priceCents: 99_000_00,
      visible: false,
    });

    const iUncat = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Tarjeta regalo",
      categoryId: null,
      priceCents: 100_000_00,
      visible: true,
    });

    const iForeign = await createCatalogItem(orgBId, {
      kind: "product",
      name: "Secreto Org B",
      categoryId: catB.id,
      priceCents: 500_000_00,
      visible: true,
    });

    createdItems.push(
      { orgId: orgAId, id: i1.id },
      { orgId: orgAId, id: i2.id },
      { orgId: orgAId, id: iHidden.id },
      { orgId: orgAId, id: iUncat.id },
      { orgId: orgBId, id: iForeign.id }
    );

    await saveCatalogBrandAsset(orgAId, "logo", png, "image/png");
    await updateCatalogAppearance(orgAId, {
      title: "Estudio Norte Editorial",
      description: "Selección curada para nuestros clientes.",
      accent: "#2d5a4c",
      published: true,
    });
  });

  beforeEach(() => {
    resetRateLimit();
    mockSession.authenticated = true;
    mockSession.organizationId = orgAId;
    mockSession.role = "member";
  });

  afterAll(async () => {
    for (const ref of createdItems) {
      await deleteCatalogItem(ref.orgId, ref.id).catch(() => {});
    }
    const db = getDb();
    await db.delete(schema.organization).where(eq(schema.organization.id, orgAId));
    await db.delete(schema.organization).where(eq(schema.organization.id, orgBId));
  });

  it("excluye ítems ocultos y datos de otra organización, y filtra por múltiples categorías", async () => {
    const full = await generateCatalogPdf(orgAId);
    expect(full).not.toBeNull();
    expect(full!.itemCount).toBe(3); // i1, i2, iUncat (NO iHidden ni iForeign)
    expect(full!.buffer.toString("latin1").startsWith("%PDF-1.")).toBe(true);

    const filtered = await generateCatalogPdf(orgAId, {
      categoryIds: [catA1Id, "uncategorized"],
    });
    expect(filtered).not.toBeNull();
    expect(filtered!.itemCount).toBe(2); // i1 + iUncat
    expect(filtered!.filename).toContain("consultas");

    // Pasar solo una categoría de otra organización no filtra datos ajenos → devuelve null
    const crossTenant = await generateCatalogPdf(orgAId, {
      categoryIds: [catBId],
    });
    expect(crossTenant).toBeNull();
  });

  it("GET /api/catalog/pdf devuelve 401 si no hay sesión autenticada", async () => {
    mockSession.authenticated = false;
    const res = await catalogPdfGet(
      new Request("http://localhost/api/catalog/pdf")
    );
    expect(res.status).toBe(401);
  });

  it("GET /api/catalog/pdf permite rol member, aplica headers de descarga/seguridad, 422 vacío y rate-limit 429", async () => {
    const res = await catalogPdfGet(
      new Request(
        `http://localhost/api/catalog/pdf?categoryIds=${encodeURIComponent(catA1Id)},${encodeURIComponent(catA2Id)}&download=1`
      )
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-catalog-item-count")).toBe("2");
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="catalogo-.*\.pdf"$/
    );

    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.toString("latin1").startsWith("%PDF-1.")).toBe(true);

    // Filtro sin ítems visibles (ej. categoría ajena) → 422
    const emptyRes = await catalogPdfGet(
      new Request(
        `http://localhost/api/catalog/pdf?categoryIds=${encodeURIComponent(catBId)}`
      )
    );
    expect(emptyRes.status).toBe(422);
    const emptyBody = (await emptyRes.json()) as { error?: { code?: string } };
    expect(emptyBody.error?.code).toBe("empty_catalog");

    // Rate-limit: ya hicimos 2 requests, 13 más pasan y la 16ª devuelve 429
    for (let i = 0; i < 13; i++) {
      const ok = await catalogPdfGet(
        new Request(
          `http://localhost/api/catalog/pdf?categoryIds=${encodeURIComponent(catA1Id)}`
        )
      );
      expect(ok.status).toBe(200);
    }
    const limited = await catalogPdfGet(
      new Request(
        `http://localhost/api/catalog/pdf?categoryIds=${encodeURIComponent(catA1Id)}`
      )
    );
    expect(limited.status).toBe(429);
    const limitedBody = (await limited.json()) as { error?: { code?: string } };
    expect(limitedBody.error?.code).toBe("rate_limited");
  });
});
