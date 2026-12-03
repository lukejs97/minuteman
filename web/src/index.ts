// Minuteman's web server (a Cloudflare Worker).
//
//   /auth/google/start      → Google's sign-in page (to sign in, or add an account)
//   /auth/google/callback   ← Google sends the browser back here
//   /auth/signout   (POST)  ends this browser's session
//   /api/<command>  (POST)  the app's commands (see commands.ts)
//   anything else           the website's files
//
// Browsers only ever get an HttpOnly session cookie, which page scripts can't
// read. Google and Todoist tokens stay here, encrypted in KV.
import { commands, upload } from "./commands";
import { pkceChallenge, randomToken } from "./crypto";
import type { Context, Env } from "./env";
import { AppError, notSignedIn } from "./errors";
import { authorizeUrl, finishSignIn } from "./google";
import {
  createSession,
  endSession,
  readAccounts,
  SESSION_SECONDS,
  savePendingSignIn,
  sessionUser,
  takePendingSignIn,
} from "./store";
import { validZone } from "./zone";
import { lookAhead, sendDueAlerts } from "./reminders";
import { everyone, forUser, OWNER } from "./users";
import { sha256 } from "./crypto";

/** The cron (wrangler.jsonc) that looks further ahead for alerts; the other runs each minute. */
const LOOK_AHEAD_CRON = "*/30 * * * *";

const COOKIE = "__Host-minuteman";

/** Only the app's own files; no outside scripts; links don't reveal the page. */
const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    // Contacts' photos come straight from Google.
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.googleusercontent.com; " +
    // The weather (src/weather.ts) comes straight from Open-Meteo.
    "connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com https://photon.komoot.io https://api.zippopotam.us; " +
    // The HEIC decoder for iPhone photos (src/contacts/photo.ts) works in a worker it makes itself.
    "worker-src 'self' blob:; " +
    "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000",
};

function withHeaders(response: Response, extra: Record<string, string> = {}): Response {
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries({ ...SECURITY_HEADERS, ...extra })) out.headers.set(name, value);
  return out;
}

/** The second Home Screen copy of Minuteman Contacts (`contactsCopy`). */
const CONTACTS_COPY = "/contacts-2.html";

/**
 * Minuteman Contacts again, at its own address and with its own manifest
 * (contacts-2.webmanifest, its own id), so an iPhone takes it for another
 * app: an icon of its own, for a second Home Screen page (iOS keeps a web
 * app in one place, and a Focus's page takes it from another). The same
 * page otherwise; iOS keeps its sign-in apart, as for any Home Screen app.
 */
async function contactsCopy(request: Request, env: Env, url: URL): Promise<Response> {
  let page = await env.ASSETS.fetch(new Request(new URL("/contacts.html", url), request));
  // The assets may send /contacts.html on to /contacts.
  const moved = page.headers.get("Location");
  if (page.status >= 300 && page.status < 400 && moved) page = await env.ASSETS.fetch(new Request(new URL(moved, url), request));
  const copy = new HTMLRewriter()
    .on('link[rel="manifest"]', { element: (link) => void link.setAttribute("href", "/contacts-2.webmanifest") })
    .transform(page);
  const out = new Response(copy.body, copy);
  out.headers.delete("ETag");
  return withHeaders(out);
}

function sessionCookie(request: Request): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return rest.join("=");
  }
  return null;
}

const setCookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

function json(body: unknown, status = 200): Response {
  return withHeaders(
    new Response(JSON.stringify(body ?? null), {
      status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    }),
  );
}

function errorResponse(e: unknown): Response {
  if (e instanceof AppError) return json(e.toJSON(), e.status);
  console.error(e);
  return json({ kind: "io", message: "Something went wrong on the server." }, 500);
}

/** A small page for sign-in problems (the browser left the app to sign in). */
function messagePage(title: string, message: string, status: number): Response {
  const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const html =
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<title>Minuteman</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:4rem 1rem">` +
    `<h2>${escape(title)}</h2><p>${escape(message)}</p><p><a href="/">Back to Minuteman</a></p>`;
  return withHeaders(new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } }));
}

/**
 * Requests that change things must come from this site's own pages: the
 * custom header can't be sent cross-site without permission, which this
 * server never grants, and the Origin (when sent) must be ours.
 */
function fromThisSite(request: Request, url: URL): boolean {
  const origin = request.headers.get("Origin");
  return request.headers.get("X-Minuteman") === "1" && (origin === null || origin === url.origin);
}

async function startSignIn(request: Request, env: Env, url: URL): Promise<Response> {
  const state = randomToken(16);
  const verifier = randomToken(32);
  // Signed in, with an account already: adding one to theirs. (Signed in
  // with none left, it's a sign-in afresh, as whoever the account is.)
  const theirs = await signedInEnv(request, env);
  const adding = theirs && (await readAccounts(theirs)).length > 0 ? (theirs.USER ?? OWNER) : null;
  await savePendingSignIn(env, state, { verifier, adding });
  const target = authorizeUrl(env, `${url.origin}/auth/google/callback`, state, await pkceChallenge(verifier));
  return withHeaders(Response.redirect(target, 302));
}

async function finishGoogleSignIn(request: Request, env: Env, url: URL): Promise<Response> {
  const error = url.searchParams.get("error");
  if (error) return messagePage("Sign-in didn't complete", `Google returned "${error}".`, 400);
  const pending = await takePendingSignIn(env, url.searchParams.get("state") ?? "");
  const code = url.searchParams.get("code");
  if (!pending || !code) return messagePage("Sign-in didn't complete", "That sign-in link expired. Try again.", 400);

  let user: string;
  try {
    user = await finishSignIn(env, code, pending.verifier, `${url.origin}/auth/google/callback`, pending.adding);
  } catch (e) {
    return messagePage("Sign-in didn't complete", e instanceof Error ? e.message : String(e), 403);
  }

  const headers: Record<string, string> = { Location: "/" };
  if ((await sessionUser(env, sessionCookie(request))) !== user) {
    headers["Set-Cookie"] = setCookie(await createSession(env, user), SESSION_SECONDS);
  }
  return withHeaders(new Response(null, { status: 302, headers }));
}

/**
 * `env` for the signed-in person's requests (their part of the store), or
 * null if not signed in, or if they're no longer on the site (removed).
 */
async function signedInEnv(request: Request, env: Env): Promise<Env | null> {
  const user = await sessionUser(env, sessionCookie(request));
  if (user === null) return null;
  if (user !== OWNER && !(await everyone(env)).includes(user)) return null;
  return forUser(env, user);
}

async function runCommand(request: Request, env: Env, name: string): Promise<Response> {
  const theirs = await signedInEnv(request, env);
  // Asked before signing in: answer without needing a session.
  if (name === "auth_status") return json(theirs !== null && (await readAccounts(theirs)).length > 0);
  if (!theirs) throw notSignedIn();

  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command) return json({ kind: "input", message: `Invalid request: unknown command ${name}` }, 404);
  const args = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const ctx: Context = { env: theirs, zone: validZone(request.headers.get("X-Time-Zone")) };
  return json(await command(ctx, args ?? {}));
}

/** What the cron's own requests carry (alertsFor), so no one else can start them. */
const internalToken = (env: Env) => sha256(`${env.TOKEN_KEY}|alerts`);

/**
 * One person's alerts (reminders.ts). With SELF, as a request to this
 * Worker of its own, so each person's run has its own limits (the free
 * plan allows 50 outside requests in one) and one can't hold up another.
 */
async function alertsFor(env: Env, user: string, run: "near" | "far", at: number): Promise<void> {
  if (env.SELF) {
    const url = `https://minuteman.internal/internal/alerts?user=${encodeURIComponent(user)}&run=${run}&at=${at}`;
    const response = await env.SELF.fetch(url, { method: "POST", headers: { "X-Minuteman-Internal": await internalToken(env) } });
    if (!response.ok) console.error(`alerts for ${user}: ${response.status}`);
    return;
  }
  await (run === "far" ? lookAhead : sendDueAlerts)(forUser(env, user), at);
}

async function internalAlerts(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.headers.get("X-Minuteman-Internal") !== (await internalToken(env))) return new Response(null, { status: 404 });
  const user = url.searchParams.get("user") ?? "";
  if (!(await everyone(env)).includes(user)) return new Response(null, { status: 404 });
  const at = Number(url.searchParams.get("at"));
  const run = url.searchParams.get("run") === "far" ? lookAhead : sendDueAlerts;
  await run(forUser(env, user), Number.isFinite(at) ? at : Date.now());
  return new Response(null, { status: 204 });
}

export default {
  // Every minute: alerts due now, to the phones and browsers that turned
  // them on (reminders.ts, push.ts).
  async scheduled(controller, env, ctx): Promise<void> {
    // Every 30 minutes, separately: the look further ahead (reminders.ts).
    // Each person's alerts (the owner's first), separately.
    const run = controller.cron === LOOK_AHEAD_CRON ? "far" : "near";
    const all = everyone(env).then((users) =>
      Promise.all(users.map((user) => alertsFor(env, user, run, controller.scheduledTime).catch((e) => console.error(`alerts for ${user}:`, e)))),
    );
    ctx.waitUntil(all.catch((e) => console.error("alerts:", e)));
  },
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/auth/google/start" && request.method === "GET") return await startSignIn(request, env, url);
      if (url.pathname === "/auth/google/callback" && request.method === "GET") {
        return await finishGoogleSignIn(request, env, url);
      }
      if (url.pathname === "/auth/signout" && request.method === "POST") {
        if (!fromThisSite(request, url)) return json({ kind: "auth", message: "Not allowed" }, 403);
        await endSession(env, sessionCookie(request));
        return withHeaders(new Response(null, { status: 204 }), { "Set-Cookie": setCookie("", 0) });
      }
      if (url.pathname === "/internal/alerts" && request.method === "POST") return await internalAlerts(request, env, url);
      if (url.pathname.startsWith("/upload/")) {
        if (request.method !== "POST" || !fromThisSite(request, url)) {
          return json({ kind: "auth", message: "Not allowed" }, 403);
        }
        const theirs = await signedInEnv(request, env);
        if (!theirs) throw notSignedIn();
        const ctx: Context = { env: theirs, zone: validZone(request.headers.get("X-Time-Zone")) };
        return json(await upload(ctx, url.pathname.slice("/upload/".length), request));
      }
      if (url.pathname.startsWith("/api/")) {
        if (request.method !== "POST" || !fromThisSite(request, url)) {
          return json({ kind: "auth", message: "Not allowed" }, 403);
        }
        return await runCommand(request, env, url.pathname.slice("/api/".length));
      }
    } catch (e) {
      return errorResponse(e);
    }
    if (url.pathname === CONTACTS_COPY && request.method === "GET") return await contactsCopy(request, env, url);
    return withHeaders(await env.ASSETS.fetch(request));
  },
} satisfies ExportedHandler<Env>;
