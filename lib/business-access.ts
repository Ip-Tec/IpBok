import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Roles each team administrator may hand out, edit or remove. OWNER,
 * SUPERADMIN and SUPPORT are absent on purpose: they can never be assigned
 * through a business.
 */
const MANAGEABLE_ROLES: Partial<Record<Role, readonly Role[]>> = {
  [Role.OWNER]: [
    Role.MANAGER,
    Role.ACCOUNTANT,
    Role.AUDITOR,
    Role.FINANCE_OFFICER,
    Role.AGENT,
    Role.CASHIER,
  ],
  [Role.MANAGER]: [Role.AGENT, Role.CASHIER],
};

export function canManageRole(callerRole: Role, targetRole: Role): boolean {
  return MANAGEABLE_ROLES[callerRole]?.includes(targetRole) ?? false;
}

const deny = (message: string, status: number) => ({
  error: NextResponse.json({ message }, { status }),
});

function findMembership(userId: string, businessId: string) {
  return prisma.membership.findUnique({
    where: { userId_businessId: { userId, businessId } },
  });
}

/**
 * Confirms the caller runs the team of this business. The role comes from the
 * membership, because the role on the account says nothing about which business
 * it applies to.
 */
export async function requireTeamAdmin(
  session: Session | null,
  businessId: string | undefined,
) {
  if (!session?.user?.id) return deny("Not authenticated", 401);
  if (!businessId) return deny("Business ID is required", 400);

  const membership = await findMembership(session.user.id, businessId);
  if (!membership || !MANAGEABLE_ROLES[membership.role]) {
    return deny("You cannot manage this business's team", 403);
  }
  return { error: undefined, role: membership.role, businessId };
}

/**
 * Confirms the caller may see this agent's figures: their own, or those of a
 * member of the business whose team they run.
 */
export async function requireAgentAccess(
  session: Session | null,
  agentId: string,
) {
  if (!session?.user?.id) return deny("Not authenticated", 401);
  const { id, businessId } = session.user;
  if (!businessId) return deny("Business ID not found", 400);
  if (id === agentId) return { error: undefined, businessId };

  const admin = await requireTeamAdmin(session, businessId);
  if (admin.error) return admin;
  if (!(await findMembership(agentId, businessId))) {
    return deny("Agent not found in your business", 403);
  }
  return { error: undefined, businessId };
}
