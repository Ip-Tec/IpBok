import { addDays } from "date-fns";
import { prisma } from "@/lib/prisma";

export const SUBSCRIPTION_PRODUCT = "subscription";
const DAYS_PER_MONTH = 30;
const MAX_MONTHS = 12;

/** The parts of a Paystack transaction used here. */
export type PaystackPayment = {
  status?: string;
  reference?: string;
  amount?: number;
  currency?: string;
  paid_at?: string;
  metadata?: unknown;
};

type Order = { businessId: string; planId: string; months: number };

export type PaymentResult =
  | { outcome: "applied" | "already-applied" }
  | { outcome: "rejected"; reason: string };

const rejected = (reason: string): PaymentResult => ({ outcome: "rejected", reason });

export const isValidMonths = (months: unknown): months is number =>
  Number.isInteger(months) && (months as number) >= 1 && (months as number) <= MAX_MONTHS;

export const priceInKobo = (monthlyPrice: number, months: number) =>
  Math.round(monthlyPrice * months * 100);

export const coversAmount = (payment: PaystackPayment, expectedKobo: number) =>
  payment.currency === "NGN" &&
  typeof payment.amount === "number" &&
  expectedKobo > 0 &&
  payment.amount >= expectedKobo;

/** Reads order details from JSON, or null when any part is missing or invalid. */
export function parseOrder(value: unknown): Order | null {
  if (!value || typeof value !== "object") return null;
  const { businessId, planId, months } = value as Record<string, unknown>;
  // Paystack may hand numbers in metadata back as text
  const length = Number(months ?? 1);
  if (typeof businessId !== "string" || typeof planId !== "string") return null;
  return isValidMonths(length) ? { businessId, planId, months: length } : null;
}

/**
 * Extends a subscription for a payment that Paystack confirmed. Each reference
 * counts once, however often the webhook and the callback report it.
 *
 * Orders are recorded when a payment starts, and the record decides the
 * business, plan, length and price. `allowUnrecorded` is only for the signed
 * webhook: it accepts payments started before orders were recorded, checked
 * against the plan's current price.
 */
export async function applySubscriptionPayment(
  payment: PaystackPayment,
  { allowUnrecorded = false } = {},
): Promise<PaymentResult> {
  const { reference } = payment;
  if (payment.status !== "success" || !reference) return rejected("Payment not completed");

  const record = await prisma.gatewayTransaction.findUnique({ where: { reference } });
  if (record && record.product !== SUBSCRIPTION_PRODUCT) {
    return rejected("Not a subscription payment");
  }
  if (!record && !allowUnrecorded) return rejected("Payment not recognised");

  const order = parseOrder(record ? record.paystackResponse : payment.metadata);
  if (!order) return rejected("Invalid order details");

  const plan = await prisma.pricingPlan.findUnique({ where: { id: order.planId } });
  if (!plan) return rejected("Plan not found");

  const expected = record ? record.amount : priceInKobo(plan.monthlyPrice, order.months);
  if (!coversAmount(payment, expected)) {
    return rejected("Amount paid does not match the price");
  }

  return prisma.$transaction(async (tx): Promise<PaymentResult> => {
    // Payments for one business wait for each other here, so the webhook and
    // the callback cannot both count the same one. This must stay the first
    // query: later reads then see what the previous payment saved.
    await tx.$queryRaw`SELECT id FROM Business WHERE id = ${order.businessId} FOR UPDATE`;

    const current = await tx.gatewayTransaction.findUnique({ where: { reference } });
    if (current?.status === "SUCCESS") return { outcome: "already-applied" };

    const business = await tx.business.findUnique({
      where: { id: order.businessId },
      select: { subscriptionEndsAt: true },
    });
    if (!business) return rejected("Business not found");

    const paid = {
      status: "SUCCESS" as const,
      paidAt: payment.paid_at ? new Date(payment.paid_at) : new Date(),
    };
    if (current) {
      await tx.gatewayTransaction.update({ where: { reference }, data: paid });
    } else {
      await tx.gatewayTransaction.create({
        data: {
          reference,
          amount: expected,
          product: SUBSCRIPTION_PRODUCT,
          source: "ip-bok",
          purpose: "subscription",
          paystackResponse: order,
          ...paid,
        },
      });
    }

    const now = new Date();
    const end = business.subscriptionEndsAt;
    await tx.business.update({
      where: { id: order.businessId },
      data: {
        subscriptionStatus: "ACTIVE",
        planId: plan.id,
        type: plan.businessType,
        subscriptionEndsAt: addDays(
          end && end > now ? end : now,
          order.months * DAYS_PER_MONTH,
        ),
      },
    });
    return { outcome: "applied" };
  });
}
