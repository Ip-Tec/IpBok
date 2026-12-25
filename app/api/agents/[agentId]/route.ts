export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { canManageRole, requireTeamAdmin } from "@/lib/business-access";
import { prisma } from "@/lib/prisma";

type Context = { params: Promise<{ agentId: string }> };

/** Finds the member in the caller's own business, if the caller manages them. */
async function findManagedMember(agentId: string) {
  const session = await getServerSession(authOptions);
  const access = await requireTeamAdmin(session, session?.user?.businessId);
  if (access.error) return { error: access.error };

  const membership = await prisma.membership.findUnique({
    where: {
      userId_businessId: { userId: agentId, businessId: access.businessId },
    },
    include: {
      user: {
        select: {
          email: true,
          role: true,
          memberships: { select: { id: true } },
          _count: {
            select: {
              transactions: true,
              receivedTransactions: true,
              cashAdvancesGiven: true,
              cashAdvancesReceived: true,
              requestsSent: true,
              requestsApproved: true,
              retailSales: true,
            },
          },
        },
      },
    },
  });
  if (!membership) {
    return {
      error: NextResponse.json(
        { message: "Member not found in your business" },
        { status: 404 },
      ),
    };
  }
  if (!canManageRole(access.role, membership.role)) {
    return {
      error: NextResponse.json(
        { message: "You cannot manage this member" },
        { status: 403 },
      ),
    };
  }

  // An owner can attach any existing account to their business by email. That
  // gives them a say over the membership, not over the person's login.
  const { user } = membership;
  const ownsAccount =
    user.memberships.length === 1 && user.role === membership.role;

  return { error: undefined, membership, ownsAccount };
}

export async function PUT(req: NextRequest, { params }: Context) {
  try {
    const { agentId } = await params;
    const member = await findManagedMember(agentId);
    if (member.error) return member.error;

    const { name, email } = await req.json();
    if (!name && !email) {
      return NextResponse.json(
        { message: "Missing required fields" },
        { status: 400 },
      );
    }
    if (!member.ownsAccount) {
      return NextResponse.json(
        { message: "Only this person can change their account details" },
        { status: 403 },
      );
    }

    const data: { name?: string; email?: string } = {};
    if (name) data.name = name;
    if (email) data.email = email;

    const user = await prisma.user.update({
      where: { id: agentId },
      data,
      select: { id: true, name: true, email: true, role: true },
    });

    return NextResponse.json(
      { message: "Agent updated successfully", user },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error updating agent:", error);
    return NextResponse.json(
      { message: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export async function DELETE(_req: NextRequest, { params }: Context) {
  try {
    const { agentId } = await params;
    const member = await findManagedMember(agentId);
    if (member.error) return member.error;

    const { membership, ownsAccount } = member;
    // Financial records point at the account, so it stays when there are any.
    const hasRecords = Object.values(membership.user._count).some((n) => n > 0);

    await prisma.$transaction(async (tx) => {
      await tx.membership.delete({ where: { id: membership.id } });
      if (ownsAccount && !hasRecords) {
        await tx.user.delete({ where: { id: agentId } });
      }
    });

    return NextResponse.json(
      { message: "Agent deleted successfully" },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error deleting agent:", error);
    return NextResponse.json(
      { message: "Internal Server Error" },
      { status: 500 },
    );
  }
}
