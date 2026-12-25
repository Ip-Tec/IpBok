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
    console.error("Agent Reconciliation API Error: agentId is undefined.");
    return NextResponse.json(
      { message: "Agent ID is required" },
      { status: 400 },
    );
  }

  console.log(
    `Attempting to fetch agent-specific reconciliation data for agentId: ${agentId}`,
  );

  const session = await getServerSession(authOptions);

  const access = await requireAgentAccess(session, agentId);
  if (access.error) return access.error;
  const targetBusinessId = access.businessId;

  console.log(
    `Fetching reconciliation data for agent ${agentId} in business ${targetBusinessId}`,
  );
  const { start, end } = getTodayDateRange();

  try {
    // 1. Get all relevant transactions for the agent for the day
    const transactions = await prisma.transaction.findMany({
      where: {
        businessId: targetBusinessId,
        recordedById: agentId,
        date: {
          gte: start,
          lte: end,
        },
      },
      include: {
        type: {
          select: { name: true },
        },
      },
    });
    console.log(
      `Found ${transactions.length} transactions for agent ${agentId}.`,
    );

    // 2. Process data for the specific agent
    let expected = 0;
    let submitted = 0;

    for (const transaction of transactions) {
      if (transaction.type?.name) {
        const transactionTypeName = transaction.type.name.toLowerCase();
        // ASSUMPTION: 'Charge' transactions contribute to the expected amount.
        if (transactionTypeName === "charge") {
          expected += transaction.amount;
        }
        // ASSUMPTION: 'Deposit' transactions with 'CASH' payment method count as submitted.
        if (
          transactionTypeName === "deposit" &&
          transaction.paymentMethod === "CASH"
        ) {
          submitted += transaction.amount;
        }
      }
    }

    // 3. Format the response
    const difference = submitted - expected;
    const status = difference === 0 ? "Reconciled" : "Pending";

    const agentReconciliationData = {
      agentId,
      expected,
      submitted,
      difference,
      status,
      // You might also want to return the raw transactions or a summary of them
    };

    console.log(
      `Successfully processed reconciliation data for agent ${agentId}.`,
    );
    return NextResponse.json(agentReconciliationData);
  } catch (error) {
    console.error("Agent Reconciliation API - Internal Server Error:", error);
    const errorMessage =
      error instanceof Error ? error.message : "An unknown error occurred";
    return NextResponse.json(
      { message: "Internal Server Error", error: errorMessage },
      { status: 500 },
    );
  }
}
