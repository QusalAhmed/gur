import * as React from "react";
import { connection } from "next/server";
import { headers } from "next/headers";
import { requireStaffMember } from "@/lib/admin-guard";
import { AdminSessionHydrator } from "@/components/admin/auth-context";
import type { AdminUser } from "@/lib/admin-auth";
import AdminLoading from "../loading";

export const instant = false;

function toHydratedAdminUser(session: Awaited<ReturnType<typeof requireStaffMember>>): AdminUser {
  const initials =
    session.user.name
      .split(" ")
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "ST";

  return {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    role: session.role,
    initials,
    avatarUrl: session.user.avatarUrl,
  };
}

async function AdminProtectedGate({ children }: { children: React.ReactNode }) {
  await connection();
  const hdrs = await headers();
  const pathname = hdrs.get("x-admin-pathname") || "/admin";
  const session = await requireStaffMember(pathname);
  return (
    <>
      <AdminSessionHydrator user={toHydratedAdminUser(session)} />
      {children}
    </>
  );
}

export default function AdminProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <React.Suspense fallback={<AdminLoading />}>
      <AdminProtectedGate>{children}</AdminProtectedGate>
    </React.Suspense>
  );
}
