import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const projectRoot = process.cwd();

describe("PWA release assets", () => {
  it("references icons that are shipped with the application", () => {
    const manifest = JSON.parse(
      readFileSync(resolve(projectRoot, "public/manifest.json"), "utf8"),
    ) as { icons?: Array<{ src?: string; sizes?: string }> };

    expect(manifest.icons).toBeDefined();
    for (const icon of manifest.icons ?? []) {
      expect(icon.src).toMatch(/^\//);
      expect(existsSync(resolve(projectRoot, "public", icon.src!.slice(1)))).toBe(true);
    }

    const declaredSizes = new Set(
      (manifest.icons ?? []).flatMap((icon) => (icon.sizes ?? "").split(/\s+/)),
    );
    expect(declaredSizes.has("192x192")).toBe(true);
    expect(declaredSizes.has("512x512")).toBe(true);
  });

  it("installs without precaching authenticated routes and tolerates one unavailable asset", async () => {
    const script = readFileSync(resolve(projectRoot, "public/sw.js"), "utf8");
    const listeners = new Map<string, (event: { waitUntil: (promise: Promise<unknown>) => void }) => void>();
    const pending: Promise<unknown>[] = [];
    const cache = {
      add: vi.fn(async (asset: string) => {
        if (asset === "/favicon.svg") throw new Error("offline");
      }),
      match: vi.fn(),
    };
    const caches = {
      open: vi.fn().mockResolvedValue(cache),
      keys: vi.fn().mockResolvedValue(["invosmart-v2", "invosmart-v3"]),
      delete: vi.fn().mockResolvedValue(true),
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    const skipWaiting = vi.fn();
    const claim = vi.fn();
    const context = {
      URL,
      Promise,
      console,
      fetch: fetchMock,
      caches,
      self: {
        location: { origin: "https://app.example.test" },
        addEventListener: (name: string, handler: (event: { waitUntil: (promise: Promise<unknown>) => void }) => void) => {
          listeners.set(name, handler);
        },
        skipWaiting,
        clients: { claim },
      },
    };

    vm.runInNewContext(script, context);
    const install = listeners.get("install");
    expect(install).toBeDefined();
    install!({ waitUntil: (promise) => pending.push(promise) });
    await Promise.all(pending);

    expect(skipWaiting).toHaveBeenCalledOnce();
    expect(cache.add).toHaveBeenCalledWith("/manifest.json");
    expect(cache.add).toHaveBeenCalledWith("/icon.svg");
    expect(cache.add).not.toHaveBeenCalledWith("/app/dashboard");

    const activatePending: Promise<unknown>[] = [];
    listeners.get("activate")!({ waitUntil: (promise) => activatePending.push(promise) });
    await Promise.all(activatePending);
    expect(caches.delete).toHaveBeenCalledWith("invosmart-v2");
    expect(claim).toHaveBeenCalledOnce();
  });

  it("bypasses CacheStorage for navigation, API, cross-origin, and mutating requests", async () => {
    const script = readFileSync(resolve(projectRoot, "public/sw.js"), "utf8");
    const listeners = new Map<string, (event: { request?: { url: string; method: string; mode: string }; respondWith: (response: Promise<unknown>) => void }) => void>();
    const cache = { match: vi.fn().mockResolvedValue({ cached: true }), add: vi.fn() };
    const fetchMock = vi.fn().mockResolvedValue({ network: true });
    const context = {
      URL,
      Promise,
      console,
      fetch: fetchMock,
      caches: { open: vi.fn().mockResolvedValue(cache), keys: vi.fn(), delete: vi.fn() },
      self: {
        location: { origin: "https://app.example.test" },
        addEventListener: (name: string, handler: (event: { request?: { url: string; method: string; mode: string }; respondWith: (response: Promise<unknown>) => void }) => void) => {
          listeners.set(name, handler);
        },
        skipWaiting: vi.fn(),
        clients: { claim: vi.fn() },
      },
    };

    vm.runInNewContext(script, context);
    const fetchHandler = listeners.get("fetch");
    expect(fetchHandler).toBeDefined();

    for (const request of [
      { url: "https://app.example.test/app/dashboard", method: "GET", mode: "navigate" },
      { url: "https://app.example.test/api/invoices", method: "GET", mode: "cors" },
      { url: "https://cdn.example.test/app.js", method: "GET", mode: "cors" },
      { url: "https://app.example.test/api/invoices", method: "POST", mode: "cors" },
    ]) {
      let response: Promise<unknown> | undefined;
      fetchHandler!({ request, respondWith: (value) => { response = value; } });
      await response;
    }

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(cache.match).not.toHaveBeenCalled();
  });
});
