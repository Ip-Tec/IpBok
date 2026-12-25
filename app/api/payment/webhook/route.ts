export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { logAction } from "@/lib/audit";
import { applySubscriptionPayment } from "@/lib/subscription-payments";
import crypto from "crypto";

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) {
      console.error("PAYSTACK_SECRET_KEY not configured");
      return new NextResponse("Secret not found", { status: 500 });
    }

    const body = await req.text();
    const hash = crypto.createHmac("sha512", secret).update(body).digest("hex");

    if (hash !== req.headers.get("x-paystack-signature")) {
      console.error("Invalid webhook signature");
      return new NextResponse("Invalid signature", { status: 401 });
    }

    const event = JSON.parse(body);

    if (event.event === "charge.success") {
      const { reference, amount, currency } = event.data;
      const result = await applySubscriptionPayment(event.data, {
        allowUnrecorded: true,
      });

      // Answered with 200 below: sending it again would not change the result
      if (result.outcome === "rejected") {
        console.error("Payment not applied", { reference, reason: result.reason });
        await logAction("SUBSCRIPTION_PAYMENT_REJECTED", undefined, {
          reference,
          amount,
          currency,
          reason: result.reason,
        });
      }
    }

    return new NextResponse("Webhook received", { status: 200 });
  } catch (error) {
    console.error("Webhook error:", error);
    return new NextResponse(
      JSON.stringify({ error: "Webhook processing failed" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
}
