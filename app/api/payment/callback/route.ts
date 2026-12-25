export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { applySubscriptionPayment, parseOrder } from "@/lib/subscription-payments";
import { errorMessage } from "@/lib/error-message";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  const { searchParams } = new URL(req.url);
  const reference = searchParams.get("reference");

  if (!session || !session.user || !session.user.businessId) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  if (!reference) {
    return new NextResponse("Reference is required", { status: 400 });
  }

  try {
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
    if (!paystackSecret) {
      throw new Error("PAYSTACK_SECRET_KEY is not configured");
    }

    const record = await prisma.gatewayTransaction.findUnique({
      where: { reference },
    });
    const order = parseOrder(record?.paystackResponse);
    if (order && order.businessId !== session.user.businessId) {
      return new NextResponse("Unauthorized business update", { status: 403 });
    }

    // Verify transaction with Paystack
    const response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${paystackSecret}`,
        },
      },
    );

    if (!response.ok) {
      throw new Error(`Paystack API error: ${response.statusText}`);
    }

    const data = await response.json();

    if (!data.status) {
      throw new Error(data.message || "Paystack API returned an error");
    }

    if (data.data.status === "success") {
      const result = await applySubscriptionPayment(data.data);
      if (result.outcome === "rejected") {
        throw new Error(result.reason);
      }

      return NextResponse.redirect(
        `${process.env.NEXTAUTH_URL}/dashboard/settings/billing?status=success`,
      );
    } else {
      const errorMessage = encodeURIComponent(data.data?.status || data.message || "Unknown error");
      return NextResponse.redirect(
        `${process.env.NEXTAUTH_URL}/dashboard/settings/billing?status=failed&message=${errorMessage}`,
      );
    }
  } catch (error) {
    console.error("Error verifying payment:", error);
    const errorMsg = encodeURIComponent(errorMessage(error, "Payment verification failed"));
    return NextResponse.redirect(
      `${process.env.NEXTAUTH_URL}/dashboard/settings/billing?status=error&message=${errorMsg}`,
    );
  }
}
