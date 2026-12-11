import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * Categories are static product content. A deployment whose `categories` table
 * is empty (a fresh environment) must still render the pickers, which is why
 * `getCategories` falls back to the built-in list instead of depending on a
 * seeding mutation.
 */

const modules = import.meta.glob("../convex/**/*.ts");

describe("categories", () => {
  it("serves the built-in list when the table is empty", async () => {
    const t = convexTest(schema, modules);

    const categories = await t.query(api.categories.getCategories, {});

    expect(categories.length).toBeGreaterThan(0);
    expect(categories.every((category) => category.isActive)).toBe(true);
    expect(categories.map((category) => category.name)).toContain("Web Development");
    // The pickers key options by `_id`; the fallback supplies a stable one.
    expect(categories.every((category) => typeof category._id === "string")).toBe(true);
  });

  it("serves stored rows once the table has data", async () => {
    const t = convexTest(schema, modules);

    await t.run((ctx) =>
      ctx.db.insert("categories", {
        name: "Custom Category",
        description: "Only in this deployment",
        icon: "🧪",
        subcategories: ["One"],
        isActive: true,
      })
    );

    const categories = await t.query(api.categories.getCategories, {});
    expect(categories).toHaveLength(1);
    expect(categories[0].name).toBe("Custom Category");
  });
});
