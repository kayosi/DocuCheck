import type { Database } from "@/lib/supabase/database.types";

export type Role = Database["public"]["Enums"]["user_role"];
export type AccountStatus = Database["public"]["Enums"]["account_status"];

const HOME_PATHS: Record<Role, "/buyer" | "/seller" | "/admin"> = {
  buyer: "/buyer",
  seller: "/seller",
  admin: "/admin",
};

export function homePathFor(role: Role) {
  return HOME_PATHS[role];
}

function isWithin(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`);
}

/** The role needed for a path, or null when the path is not role-restricted. */
export function requiredRoleFor(pathname: string): Role | null {
  const entry = (Object.entries(HOME_PATHS) as [Role, string][]).find(([, root]) =>
    isWithin(pathname, root),
  );
  return entry?.[0] ?? null;
}

export function isProtectedPath(pathname: string): boolean {
  return requiredRoleFor(pathname) !== null || isWithin(pathname, "/account-suspended");
}

export type AccessDecision =
  | { allow: true }
  | { allow: false; redirectTo: "/login" | "/account-suspended" | "/buyer" | "/seller" | "/admin" };

/** The single rule for whether a viewer may use an area of the application. */
export function decideAccess(
  viewer: { role: Role; status: AccountStatus } | null,
  requiredRole: Role,
): AccessDecision {
  if (!viewer) return { allow: false, redirectTo: "/login" };
  if (viewer.status !== "active") return { allow: false, redirectTo: "/account-suspended" };
  if (viewer.role !== requiredRole) {
    return { allow: false, redirectTo: homePathFor(viewer.role) };
  }
  return { allow: true };
}

/** Where to go after signing in: the requested page if this role may open it. */
export function landingPathFor(role: Role, requested: string | null): string {
  if (requested) {
    const pathname = requested.split(/[?#]/)[0] ?? "";
    if (requiredRoleFor(pathname) === role) return requested;
  }
  return homePathFor(role);
}
