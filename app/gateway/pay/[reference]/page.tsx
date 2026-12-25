import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { isAllowedCallbackUrl } from "@/lib/gateway";
import PaystackCheckoutButton from "./checkout-button";

interface PageProps {
  params: Promise<{ reference: string }>;
}

export default async function GatewayPayPage(props: PageProps) {
  const params = await props.params;
  const { reference } = params;

  if (!reference) return notFound();

  // Find the transaction PENDING or FAILED (retry)
  const tx = await prisma.gatewayTransaction.findUnique({
    where: { reference },
  });

  if (!tx || tx.status === "SUCCESS") {
    // If success, maybe show "Already Paid" or redirect. For now, 404/Error.
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-gray-50 p-4">
        <div className="bg-white p-8 rounded-xl shadow-lg text-center max-w-md w-full">
            <h1 className="text-xl font-bold mb-2">Transaction Invalid</h1>
            <p className="text-gray-500">This transaction may have already been completed or does not exist.</p>
        </div>
      </div>
    );
  }

  // Saved by the gateway API when the payment was started
  const context = tx.paystackResponse as {
    original_email?: string;
    callback_url?: string;
  } | null;
  const email = context?.original_email || "customer@example.com";
  const storedCallback = context?.callback_url;
  // Checked again here for records saved before the gateway restricted it
  const callbackUrl = isAllowedCallbackUrl(storedCallback) ? storedCallback : undefined;

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-50 p-4">
      <div className="bg-white p-8 rounded-2xl shadow-xl max-w-sm w-full space-y-6 text-center">
        <div className="space-y-2">
            <h1 className="text-2xl font-black text-gray-900">Secure Payment</h1>
            <p className="text-sm text-gray-500">Pay ₦{(tx.amount / 100).toLocaleString()} to IpTec</p>
        </div>

        <div className="py-4 border-y border-gray-100">
            <div className="flex justify-between text-sm py-1">
                <span className="text-gray-500">Product</span>
                <span className="font-medium text-gray-900 capitalize">{tx.product}</span>
            </div>
            <div className="flex justify-between text-sm py-1">
                <span className="text-gray-500">Reference</span>
                <span className="font-mono text-xs text-gray-400">{tx.reference.substring(0, 10)}...</span>
            </div>
        </div>

        <PaystackCheckoutButton 
            amount={tx.amount} 
            email={email} 
            reference={tx.reference}
            callbackUrl={callbackUrl}
            publicKey={process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY || process.env.PAYSTACK_PUBLIC_KEY || ''}
        />
        
        <p className="text-xs text-center text-gray-400 mt-4">
          Secured by Paystack
        </p>
      </div>
    </div>
  );
}
