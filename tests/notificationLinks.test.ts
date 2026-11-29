import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Regression guard: notification rows carry a `link` the bell navigates to.
 * A link that points at a route the app does not serve is a dead end for the
 * user, so every notification link must resolve to a real dashboard tab or a
 * real route declared in src/App.tsx.
 */

const convexDir = join(process.cwd(), "convex");
const appRoutes = readFileSync(join(process.cwd(), "src/App.tsx"), "utf8");
const dashboardSources = readFileSync(
  join(process.cwd(), "src/components/Dashboard.tsx"),
  "utf8"
);

const knownTabs = new Set(
  [...dashboardSources.matchAll(/id: "([a-z-]+)"/g)].map((match) => match[1])
);

function notificationLinks(): string[] {
  const links: string[] = [];

  for (const file of readdirSync(convexDir)) {
    if (!file.endsWith(".ts")) continue;
    const source = readFileSync(join(convexDir, file), "utf8");

    // Only inspect inserts into the notifications table.
    const inserts = source.split('insert("notifications"').slice(1);
    for (const insert of inserts) {
      const block = insert.slice(0, insert.indexOf("});"));
      const match = block.match(/link:\s*(?:`([^`]+)`|"([^"]+)")/);
      if (match) links.push(match[1] ?? match[2]);
    }
  }

  return links;
}

describe("notification deep links", () => {
  it("finds notification links to check", () => {
    expect(notificationLinks().length).toBeGreaterThan(0);
  });

  it("every notification link resolves to a real dashboard tab or route", () => {
    const broken: string[] = [];

    for (const link of notificationLinks()) {
      if (link.startsWith("/dashboard?tab=")) {
        const tab = link.split("=")[1];
        if (!knownTabs.has(tab)) broken.push(`${link} (unknown tab)`);
        continue;
      }

      // Compare against declared routes: /u/:username, /contact, etc.
      const routePath = link.split("?")[0];
      const routePattern = routePath.replace(
        /\/[0-9a-z]{20,}/gi,
        "/:param"
      );
      const declared = [...appRoutes.matchAll(/path="([^"]+)"/g)].map(
        (match) => match[1]
      );

      const matches = declared.some((route) => {
        if (route === routePattern) return true;
        if (!route.includes(":")) return false;
        const routeRegex = new RegExp(
          "^" + route.replace(/:[^/]+/g, "[^/]+") + "$"
        );
        return routeRegex.test(routePath);
      });

      if (!matches) broken.push(link);
    }

    expect(broken).toEqual([]);
  });
});
