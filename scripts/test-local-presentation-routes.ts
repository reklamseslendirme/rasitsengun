import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { resolveActiveSqlitePath, sqliteDatasourceUrl } from "../lib/operations/local-safety";

const HOST = "127.0.0.1";
const PORT = 3011;
const BASE_URL = `http://${HOST}:${PORT}`;

const publicRoutes = [
  "/",
  "/hakkimizda",
  "/avukat-rasit-sengun",
  "/hizmet-alanlari",
  "/hizmet-alanlari/aile-hukuku",
  "/makaleler",
  "/makaleler/tebligat-geldiginde-ilk-kontrol",
  "/hukuk-sozlugu",
  "/hukuk-sozlugu/tebligat",
  "/hesaplama-araclari",
  "/hesaplama-araclari/kidem-tazminati-hesaplama",
  "/hesaplama-araclari/dava-masrafi-on-bilgilendirme",
  "/sss",
  "/iletisim",
  "/randevu",
  "/on-gorusme",
  "/ai-asistan",
  "/belge-yukle",
  "/kvkk",
  "/cerez-politikasi",
  "/kullanim-sartlari",
  "/rize/tapu-iptal-ve-tescil-davasi",
  "/robots.txt",
  "/sitemap.xml"
];

const adminRoutes = [
  "/admin",
  "/admin/leads",
  "/admin/randevular",
  "/admin/muvekkiller",
  "/admin/dosyalar",
  "/admin/belgeler",
  "/admin/gorevler",
  "/admin/durusmalar",
  "/admin/bildirimler",
  "/admin/notlar",
  "/admin/kpi",
  "/admin/kullanicilar",
  "/admin/hizmet-alanlari",
  "/admin/makaleler",
  "/admin/sss",
  "/admin/hukuk-sozlugu",
  "/admin/programatik-seo",
  "/admin/ai-gorusmeleri",
  "/admin/ai-icerik",
  "/admin/ai-ayarlari",
  "/admin/hukuk-bilgi-merkezi",
  "/admin/bilgi-tabani",
  "/admin/hesaplama-araclari",
  "/admin/sistem-sagligi"
];

const panelRoutes = [
  "/giris",
  "/panel",
  "/panel/dosyalarim",
  "/panel/belgelerim",
  "/panel/randevularim",
  "/panel/bildirimlerim",
  "/panel/profilim"
];

type RouteResult = { route: string; status: number; location: string | null; body: string; contentType: string; cacheControl: string };

async function main() {
  assert.equal(await isPortFree(PORT), true, `Port ${PORT} is already in use; no process was stopped.`);
  const disposableDatabase = await createDisposableRouteSmokeDatabase();
  const env = safePresentationEnv(disposableDatabase.databaseUrl);
  seedPresentationData(env);

  const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  assert.ok(existsSync(nextBin), "Next.js CLI is missing.");
  const server = spawn(process.execPath, [nextBin, "dev", "--webpack", "-H", HOST, "-p", String(PORT)], {
    cwd: process.cwd(),
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  let serverOutput = "";
  server.stdout?.on("data", (chunk) => { serverOutput = appendLog(serverOutput, String(chunk)); });
  server.stderr?.on("data", (chunk) => { serverOutput = appendLog(serverOutput, String(chunk)); });

  try {
    await waitForServer(server);
    const results: RouteResult[] = [];
    for (const route of [...publicRoutes, ...adminRoutes, ...panelRoutes]) {
      console.log(`Checking route: ${route}`);
      const result = await requestRoute(route);
      results.push(result);
      assert.equal(result.status, 200, `${route} returned ${result.status}.`);
    }

    const logout = await requestRoute("/cikis");
    assert.equal(logout.status, 307);
    assert.equal(new URL(logout.location ?? "", BASE_URL).pathname, "/");

    assert.equal((await requestRoute("/admin/leads", "POST")).status, 403);
    assert.equal((await requestRoute("/on-gorusme", "POST")).status, 403);
    assert.equal((await requestRoute("/uploads/client-documents/known.pdf")).status, 404);

    validatePublicPages(results.filter((result) => publicRoutes.includes(result.route)));
    validatePresentationPanels(results);
    await validateHomeLinks(results.find((result) => result.route === "/")?.body ?? "");

    console.log("Local presentation route smoke passed.");
    console.log(`Public routes: ${publicRoutes.length}`);
    console.log(`Admin routes: ${adminRoutes.length}`);
    console.log(`Panel/auth routes: ${panelRoutes.length + 1}`);
    console.log(`Temporary server: ${BASE_URL}`);
  } catch (error) {
    console.error(safeFailure(error, serverOutput));
    throw error;
  } finally {
    await stopOwnedServer(server);
    await disposableDatabase.cleanup();
    assert.equal(await isPortFree(PORT), true, `Temporary port ${PORT} was not released.`);
  }
}

function validatePublicPages(results: RouteResult[]) {
  const forbiddenVisible = /mock provider|contentScore|uniquenessScore|schema preview|canonical url|0\.0\.0\.0|localhost:30/i;
  for (const result of results) {
    if (!result.contentType.includes("text/html")) continue;
    assert.match(result.body, /<title>[^<]+<\/title>/i, `${result.route} is missing a title.`);
    assert.match(result.body, /<meta[^>]+name="description"[^>]+content="[^"]+"/i, `${result.route} is missing a meta description.`);
    assert.equal(forbiddenVisible.test(visibleText(result.body)), false, `${result.route} exposes technical presentation text.`);
  }

  const home = resultFor(results, "/");
  assert.match(home.body, /\/images\/hero-legal-office\.webp/);
  assert.doesNotMatch(home.body, /images\.unsplash\.com/i);

  const formulaPage = resultFor(results, "/hesaplama-araclari/kidem-tazminati-hesaplama");
  assert.match(visibleText(formulaPage.body), /Hesapla ve sonucu göster/);
  const informationOnly = resultFor(results, "/hesaplama-araclari/dava-masrafi-on-bilgilendirme");
  const informationText = visibleText(informationOnly.body);
  assert.match(informationText, /Bilgilendirme aracı/);
  assert.doesNotMatch(informationText, /Hesapla ve sonucu göster/);
  assert.match(visibleText(resultFor(results, "/ai-asistan").body), /hukuki tavsiye vermez/i);
}

function validatePresentationPanels(results: RouteResult[]) {
  const admin = resultFor(results, "/admin");
  assert.match(visibleText(admin.body), /Yerel sunum/);
  assert.match(visibleText(admin.body), /Hoş geldiniz, Av\. Raşit ŞENGÜN/);
  assert.match(visibleText(admin.body), /Yeni ön görüşmeler/);
  assert.doesNotMatch(admin.body, /href="\/admin\/(ekip|kvkk)"/);
  assert.match(admin.cacheControl, /(?:no-store|no-cache|private)/i);
  assert.doesNotMatch(admin.cacheControl, /(?:^|,)\s*public\b/i);

  const panel = resultFor(results, "/panel");
  assert.match(visibleText(panel.body), /Hoş geldiniz\s*,\s*Demo Müvekkil 01/);
  assert.match(visibleText(panel.body), /Demo/);
  assert.doesNotMatch(panel.body, /href="\/admin\//);

  const cases = resultFor(results, "/panel/dosyalarim");
  assert.match(visibleText(cases.body), /Demo Dosya 01/);
  assert.doesNotMatch(visibleText(cases.body), /Demo Dosya 02/);
  const notifications = resultFor(results, "/panel/bildirimlerim");
  assert.doesNotMatch(notifications.body, /href="\/admin\//);
}

async function validateHomeLinks(body: string) {
  const links = Array.from(body.matchAll(/href="([^"]+)"/g))
    .map((match) => match[1])
    .filter((href) => href.startsWith("/") && !href.startsWith("//") && !href.startsWith("/_next") && !href.startsWith("/api/"))
    .map((href) => href.split("#")[0].split("?")[0])
    .filter((href) => href !== "/cikis");
  const uniqueLinks = Array.from(new Set(links)).slice(0, 100);
  for (const route of uniqueLinks) {
    console.log(`Checking home link: ${route}`);
    const result = await requestRoute(route);
    assert.ok(result.status < 400, `Home link ${route} returned ${result.status}.`);
  }
}

async function requestRoute(route: string, method = "GET"): Promise<RouteResult> {
  const response = await fetchWithTimeout(`${BASE_URL}${route}`, 120_000, {
    method,
    redirect: "manual",
    headers: { "user-agent": "local-presentation-route-smoke/1.0" }
  });
  return {
    route,
    status: response.status,
    location: response.headers.get("location"),
    contentType: response.headers.get("content-type") ?? "",
    cacheControl: response.headers.get("cache-control") ?? "",
    body: await response.text()
  };
}

async function waitForServer(server: ChildProcess) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 120_000) {
    if (server.exitCode !== null) throw new Error(`Temporary server exited with ${server.exitCode}.`);
    try {
      const response = await fetchWithTimeout(BASE_URL, 20_000, { redirect: "manual" });
      if (response.status < 500) return;
    } catch {
      // The dev server is still compiling.
    }
    await delay(500);
  }
  throw new Error("Temporary presentation server did not become ready.");
}

async function stopOwnedServer(server: ChildProcess) {
  if (server.exitCode !== null) return;
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), delay(4_000)]);
  if (server.exitCode === null && server.pid && process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  }
  if (server.exitCode === null) await Promise.race([once(server, "exit"), delay(4_000)]);
}

function seedPresentationData(env: NodeJS.ProcessEnv) {
  const tsxBin = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  const result = spawnSync(process.execPath, [tsxBin, "scripts/seed-presentation-demo.ts", "seed"], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    windowsHide: true
  });
  if (result.status !== 0) throw new Error(`Presentation seed failed: ${sanitize(result.stderr || result.stdout)}`);
}

function safePresentationEnv(databaseUrl: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "development",
    DATABASE_URL: databaseUrl,
    PRESENTATION_MODE: "true",
    AI_PROVIDER: "mock",
    MAIL_PROVIDER: "MOCK",
    STORAGE_PROVIDER: "LOCAL",
    SEMANTIC_RETRIEVAL_ENABLED: "false",
    RETRIEVAL_MODE: "lexical",
    NEXT_PUBLIC_SITE_URL: "https://rasitsengun.av.tr"
  };
  for (const key of ["OPENAI_API_KEY", "SMTP_PASSWORD", "S3_SECRET_ACCESS_KEY", "S3_ACCESS_KEY_ID", "DIRECT_URL"]) delete env[key];
  return env;
}

async function createDisposableRouteSmokeDatabase() {
  const databaseUrl = localDatabaseUrl();
  assert.ok(databaseUrl.startsWith("file:"), "Route smoke requires local SQLite.");
  const source = resolveActiveSqlitePath({ databaseUrl });
  const root = await mkdtemp(path.join(os.tmpdir(), "rasit-route-smoke-db-"));
  const databasePath = path.join(root, "route-smoke.db");
  await copyFile(source, databasePath);
  return {
    databaseUrl: sqliteDatasourceUrl(databasePath),
    cleanup: async () => {
      const tempRoot = path.resolve(os.tmpdir());
      const target = path.resolve(root);
      const relative = path.relative(tempRoot, target);
      if (!relative.startsWith("rasit-route-smoke-db-") || path.isAbsolute(relative)) throw new Error("Unsafe route smoke DB cleanup path.");
      await rm(target, { recursive: true, force: true });
    }
  };
}

function localDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(process.cwd(), ".env");
  if (!existsSync(envPath)) return "file:./dev.db";
  const line = readFileSync(envPath, "utf8").split(/\r?\n/).find((item) => item.trim().startsWith("DATABASE_URL="));
  return line?.split("=").slice(1).join("=").trim().replace(/^['"]|['"]$/g, "") || "file:./dev.db";
}

function visibleText(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function resultFor(results: RouteResult[], route: string) {
  const result = results.find((item) => item.route === route);
  assert.ok(result, `Missing route result for ${route}.`);
  return result;
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, HOST);
  });
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url: string, timeoutMs: number, init: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function appendLog(current: string, next: string) {
  return sanitize(`${current}${next}`).slice(-12_000);
}

function sanitize(value: string) {
  return value
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]")
    .replace(/file:[^\s]+/gi, "file:[local]")
    .replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]");
}

function safeFailure(error: unknown, output: string) {
  const message = error instanceof Error ? error.message : "Route smoke failed.";
  return `${message}\n${sanitize(output).slice(-4_000)}`;
}

void main().catch(() => {
  process.exitCode = 1;
});
