import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

import { isActiveNavItem, NAVIGATION } from "@/components/layout/navigation";
import {
  decideAccess,
  isProtectedPath,
  landingPathFor,
  requiredRoleFor,
  type Role,
} from "@/features/auth/roles";
import { config } from "@/proxy";

const ROLES: Role[] = ["buyer", "seller", "admin"];
const APP = join(import.meta.dirname, "..", "..", "src", "app");

function pagesUnder(directory: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(`${sep}page.tsx`) || file === "page.tsx")
    .map((file) => join(directory, file));
}

describe("role rules", () => {
  it("sends signed-out visitors to sign in", () => {
    for (const role of ROLES) {
      expect(decideAccess(null, role)).toEqual({ allow: false, redirectTo: "/login" });
    }
  });

  it("allows each active role into its own area only", () => {
    for (const actual of ROLES) {
      for (const required of ROLES) {
        const decision = decideAccess({ role: actual, status: "active" }, required);
        expect(decision.allow, `${actual} -> ${required}`).toBe(actual === required);
      }
    }
  });

  it("blocks suspended accounts, even in their own area", () => {
    expect(decideAccess({ role: "admin", status: "suspended" }, "admin")).toEqual({
      allow: false,
      redirectTo: "/account-suspended",
    });
  });

  it("matches whole path segments", () => {
    expect(requiredRoleFor("/admin")).toBe("admin");
    expect(requiredRoleFor("/seller/jobs")).toBe("seller");
    expect(requiredRoleFor("/administrator")).toBeNull();
    expect(isProtectedPath("/login")).toBe(false);
    expect(isProtectedPath("/account-suspended")).toBe(true);
  });

  it("only honours a requested page the role may open", () => {
    expect(landingPathFor("buyer", "/buyer/orders")).toBe("/buyer/orders");
    expect(landingPathFor("buyer", "/admin/audit")).toBe("/buyer");
    expect(landingPathFor("seller", null)).toBe("/seller");
  });
});

describe("route protection", () => {
  it("runs the proxy on every role area", () => {
    for (const role of ROLES) expect(config.matcher).toContain(`/${role}/:path*`);
  });

  // Layout checks do not re-run on client navigation, so each page must check.
  it.each(ROLES)("requires the %s role inside every one of its pages", (role) => {
    const pages = pagesUnder(join(APP, role));
    expect(pages.length).toBeGreaterThan(1);
    for (const page of [...pages, join(APP, role, "layout.tsx")]) {
      expect(readFileSync(page, "utf8"), relative(APP, page)).toContain(
        `await requireRole("${role}")`,
      );
    }
  });

  it.each(["jobs", "rates"])("opens seller %s only to an approved, active checker", (page) => {
    expect(readFileSync(join(APP, "seller", page, "page.tsx"), "utf8")).toContain(
      "await requireActiveChecker(viewer.id)",
    );
  });

  it.each(ROLES)("links the %s navigation only to existing pages of that role", (role) => {
    const existing = pagesUnder(join(APP, role)).map(
      (page) => `/${relative(APP, page).split(sep).slice(0, -1).join("/")}`,
    );
    for (const item of NAVIGATION[role]) expect(existing).toContain(item.href);
  });

  it("highlights one navigation item per page", () => {
    const active = (path: string) =>
      NAVIGATION.admin.filter((item) => isActiveNavItem(path, item.href)).map((i) => i.href);
    expect(active("/admin")).toEqual(["/admin"]);
    expect(active("/admin/orders/abc")).toEqual(["/admin/orders"]);
  });
});
