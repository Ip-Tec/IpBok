export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { BusinessType, Role } from "@prisma/client";
import { addDays } from "date-fns";

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id || !session.user.businessId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }
  if (session.user.role !== Role.OWNER) {
    return NextResponse.json({ message: "Forbidden" }, { status: 403 });
  }

  try {
    const { type } = await req.json();

    if (!Object.values(BusinessType).includes(type)) {
      return NextResponse.json(
        { message: "Invalid business type" },
        { status: 400 },
      );
    }

    const plan = await prisma.pricingPlan.findUnique({
      where: { businessType: type as BusinessType },
    });

    const business = await prisma.business.findUnique({
      where: { id: session.user.businessId },
      select: {
        type: true,
        createdAt: true,
        trialEndsAt: true,
        subscriptionStatus: true,
        subscriptionEndsAt: true,
      },
    });
    if (!business) {
      return NextResponse.json({ message: "Business not found" }, { status: 404 });
    }

    const now = new Date();
    const { subscriptionStatus: status, subscriptionEndsAt } = business;
    const isPaidUp =
      status === "ACTIVE" && (!subscriptionEndsAt || subscriptionEndsAt > now);
    // Without a type the dashboard sends the owner to onboarding, so allow that
    if (isPaidUp && business.type) {
      return NextResponse.json(
        { message: "Change your plan on the billing page" },
        { status: 409 },
      );
    }

    const isFirstTrial = status === "TRIAL" && !business.trialEndsAt;
    if (business.type === type && !isFirstTrial) {
      return NextResponse.json({ message: "Business type updated successfully" });
    }

    // After the first choice, a trial counts from when the business was created,
    // so switching types cannot restart it
    const trialEndsAt = addDays(
      isFirstTrial ? now : business.createdAt,
      plan?.trialDays || 30,
    );

    await prisma.business.update({
      where: { id: session.user.businessId },
      data: {
        type: type as BusinessType,
        trialEndsAt,
        planId: plan?.id,
        subscriptionStatus:
          isPaidUp || status === "PAUSED"
            ? status
            : trialEndsAt > now
              ? "TRIAL"
              : "EXPIRED",
      },
    });

    return NextResponse.json({ message: "Business type updated successfully" });
  } catch (error) {
    console.error("Error updating business type:", error);
    return NextResponse.json(
      { message: "Internal Server Error" },
      { status: 500 },
    );
  }
}
