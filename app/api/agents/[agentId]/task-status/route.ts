export const dynamic = "force-dynamic";
import { NextResponse, NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireAgentAccess } from "@/lib/business-access";

// A helper function to get the start and end of the current day
const getTodayDateRange = () => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const end = new Date();
  end.setHours(23, 59, 59, 999);

  return { start, end };
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string }> },
) {
  const { agentId } = await params;

  if (!agentId) {
    console.error("Agent Task Status API Error: agentId is undefined.");
    return NextResponse.json(
      { message: "Agent ID is required" },
      { status: 400 },
    );
  }

  console.log(
    `Attempting to fetch agent-specific task status for agentId: ${agentId}`,
  );

  const session = await getServerSession(authOptions);

  const access = await requireAgentAccess(session, agentId);
  if (access.error) return access.error;
  const targetBusinessId = access.businessId;

  console.log(
    `Fetching task status data for agent ${agentId} in business ${targetBusinessId}`,
  );
  const { start: todayStart, end: todayEnd } = getTodayDateRange();

  try {
    // Check for today's transactions
    const todayTransactionsCount = await prisma.transaction.count({
      where: {
        businessId: targetBusinessId,
        recordedById: agentId,
        date: {
          gte: todayStart,
          lte: todayEnd,
        },
      },
    });

    // Check for pending reconciliation status (simplified: if there are any transactions today)
    const reconciliationPending = todayTransactionsCount > 0;

    // Check if user is logged in (always true if session exists here)
    const loggedIn = true;

    // Reconciliation status (this is simplified, a proper reconciliation status would come from a reconciliation record)
    // For now, let's assume reconciled is false if there are transactions and no explicit reconciliation record
    const reconciled = false; // Placeholder, needs actual reconciliation logic

    const taskStatusData = {
      loggedIn: loggedIn,
      transactionsRecorded: todayTransactionsCount > 0,
      reconciliationPending: reconciliationPending,
      reconciled: reconciled,
    };

    console.log(
      `Successfully processed task status data for agent ${agentId}.`,
    );
    return NextResponse.json(taskStatusData);
  } catch (error) {
    console.error("Agent Task Status API - Internal Server Error:", error);
    const errorMessage =
      error instanceof Error ? error.message : "An unknown error occurred";
    return NextResponse.json(
      { message: "Internal Server Error", error: errorMessage },
      { status: 500 },
    );
  }
}
