// Recreates the landing page screenshots (#376) from the sample data:
// five views × light and dark, as WebP in public/site/screens, plus the
// link-preview image app/opengraph-image.jpg (#377). All are committed.
// The script answers the app's API requests itself (#578), so it needs no
// account and no database; owner-only pages and menu items stay hidden.
// Run `npm run build` first, then `npm run screenshots`. The script starts
// the production build itself on a free port; set SCREENSHOT_URL to use a
// server that is already running instead.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import sharp from "sharp";
import { runnerImport } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "public/site/screens");

/** The pages to capture; `prepare` puts a page into the state worth showing. */
const VIEWS = [
  { id: "dashboard" },
  { id: "today" },
  // "All" starts with last week's done tasks — show what's still open.
  {
    id: "tasks",
    prepare: (page) => page.getByRole("radio", { name: "Open", exact: true }).click(),
  },
  { id: "calendar" },
  { id: "stats" },
];
/** Only the owner has these pages, so no menu in a screenshot may link to them. */
const OWNER_LINKS = 'a[href^="/training"], a[href^="/learn"], a[href^="/stats/training"]';
const THEMES = ["dark", "light"];
const VIEWPORT = { width: 1280, height: 800 };
const WEBP_QUALITY = 85;
const MAX_BYTES = 150 * 1024;
const THEME_KEY = "morgenmachich:theme"; // features/theme/lib/themePreference.ts
/** The day is today, the time is fixed, so the images don't depend on when the script runs. */
const HOUR = 10;
const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const OG_SIZE = { width: 1200, height: 630 };
const OG_FILE = "app/opengraph-image.jpg";

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, child, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error("`next start` exited early");
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`No answer from ${url} after ${timeoutMs / 1000} s`);
}

async function startServer() {
  if (!existsSync(join(root, ".next/BUILD_ID"))) {
    throw new Error("No production build found — run `npm run build` first.");
  }
  const port = await freePort();
  const child = spawn(join(root, "node_modules/.bin/next"), ["start", "-p", String(port)], {
    cwd: root,
    stdio: "ignore",
    // Empty values win over .env.local: no login gate, no owner, no redirect to the domain.
    env: { ...process.env, AUTH_REQUIRED: "", LEARNING_OWNER_ID: "", CANONICAL_HOST: "" },
  });
  const baseUrl = `http://localhost:${port}`;
  await waitForServer(`${baseUrl}/today`, child);
  return { baseUrl, stop: () => child.kill() };
}

/** Waits until the page has settled: no requests in flight, web fonts in. */
async function settle(page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
}

/** A TypeScript module of the app, with its `@/` imports. */
async function load(path) {
  const { module } = await runnerImport(join(root, path), {
    configFile: false,
    envDir: false,
    logLevel: "error",
    resolve: { alias: { "@": root } },
  });
  return module;
}

/** The answers to every request the pages send: `GET` path → JSON body. */
async function buildAnswers(now) {
  const { buildSampleData } = await load("server/test/sampleData.ts");
  const { DEFAULT_APP_SETTINGS } = await load("lib/types/index.ts");
  const { tasks, labels, taskSeries } = buildSampleData(now);
  const createdAt = new Date(now.getTime() - 60 * 86_400_000).toISOString();
  const user = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Alex",
    email: "alex@example.com",
    emailVerified: true,
    createdAt,
    updatedAt: createdAt,
  };
  const session = {
    id: "00000000-0000-4000-8000-000000000002",
    userId: user.id,
    token: "screenshot",
    expiresAt: new Date(now.getTime() + 86_400_000).toISOString(),
    createdAt,
    updatedAt: createdAt,
  };
  return new Map([
    ["/api/auth/get-session", { session, user }],
    ["/api/v1/tasks", { data: tasks }],
    ["/api/v1/labels", { data: labels }],
    ["/api/v1/series", { data: taskSeries }],
    ["/api/v1/settings", { data: { ...DEFAULT_APP_SETTINGS, timeZone: TIME_ZONE } }],
  ]);
}

/**
 * Answers the API in the browser, so no request reaches the server. What has no answer is
 * refused and collected in the returned list: `check` then stops the run.
 */
async function answerApi(context, answers) {
  const unanswered = [];
  await context.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "GET" && answers.has(pathname)) {
      return route.fulfill({ json: answers.get(pathname) });
    }
    unanswered.push(`${request.method()} ${pathname}`);
    return route.abort();
  });
  return unanswered;
}

/** Throws instead of saving a page that is not what the visitor should see. */
async function check(page, view, unanswered) {
  if (unanswered.length > 0) {
    throw new Error(
      `/${view.id} asked for something the script has no answer for: ${[...new Set(unanswered)].join(", ")}`,
    );
  }
  const { pathname } = new URL(page.url());
  if (!pathname.startsWith(`/${view.id}`)) throw new Error(`/${view.id} led to ${pathname}`);
  if ((await page.locator(OWNER_LINKS).count()) > 0) {
    throw new Error(`/${view.id} shows owner-only menu items — unset LEARNING_OWNER_ID`);
  }
  const alert = page.getByRole("alert").filter({ hasText: /\S/ });
  if ((await alert.count()) > 0) {
    throw new Error(`/${view.id} shows an error: ${await alert.first().innerText()}`);
  }
}

async function capture(browser, baseUrl, theme, now, answers) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    colorScheme: theme,
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: TIME_ZONE,
    // The app's service worker would send the requests past `answerApi`.
    serviceWorkers: "block",
  });
  const unanswered = await answerApi(context, answers);
  await context.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [THEME_KEY, theme],
  );
  const page = await context.newPage();

  await page.clock.setFixedTime(now);

  const files = [];
  for (const view of VIEWS) {
    await page.goto(`${baseUrl}/${view.id}`);
    await settle(page);
    if (view.prepare) {
      await view.prepare(page);
      await settle(page);
    }
    await check(page, view, unanswered);
    const png = await page.screenshot();
    const webp = await sharp(png).webp({ quality: WEBP_QUALITY }).toBuffer();
    const file = `${view.id}-${theme}.webp`;
    files.push({ file: `public/site/screens/${file}`, data: webp });
  }
  await context.close();
  return files;
}

/**
 * The Open Graph card (#377): the landing page brings the fonts and theme
 * tokens, scripts/og-card.html replaces its body, the Today shot goes in.
 */
async function captureOgImage(browser, baseUrl, todayShot) {
  const context = await browser.newContext({
    viewport: OG_SIZE,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  await context.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [THEME_KEY, "dark"],
  );
  const page = await context.newPage();
  await page.goto(`${baseUrl}/?landing`);
  await settle(page);
  const card = (await readFile(join(root, "scripts/og-card.html"), "utf8")).replaceAll(
    "{{TODAY_SCREENSHOT}}",
    `data:image/webp;base64,${todayShot.toString("base64")}`,
  );
  await page.evaluate((html) => {
    document.body.className = "";
    document.body.innerHTML = html;
  }, card);
  // decode() rejects for an image that fails to load, so a broken card fails the run.
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  await settle(page);
  const jpg = await sharp(await page.screenshot())
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
  await context.close();
  return { file: OG_FILE, data: jpg };
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const external = process.env.SCREENSHOT_URL?.replace(/\/$/, "");
  const server = external ? { baseUrl: external, stop: () => {} } : await startServer();
  let browser;
  let tooBig = 0;
  try {
    const now = new Date();
    now.setHours(HOUR, 0, 0, 0);
    const answers = await buildAnswers(now);
    browser = await chromium.launch();
    const files = [];
    for (const theme of THEMES) {
      files.push(...(await capture(browser, server.baseUrl, theme, now, answers)));
    }
    const todayShot = files.find(({ file }) => file.endsWith("today-dark.webp")).data;
    files.push(await captureOgImage(browser, server.baseUrl, todayShot));
    // Written only now, so a failed run leaves the old images untouched.
    for (const { file, data } of files) {
      await writeFile(join(root, file), data);
      const warn = data.length > MAX_BYTES ? "  ← over 150 KB" : "";
      if (warn) tooBig++;
      console.log(`${file}  ${Math.round(data.length / 1024)} KB${warn}`);
    }
  } finally {
    await browser?.close();
    server.stop();
  }
  if (tooBig) console.warn(`${tooBig} image(s) over the budget — try a lower quality.`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
