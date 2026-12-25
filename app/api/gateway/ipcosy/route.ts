import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../../../lib/prisma';
import { buildGatewayMetadata, isAllowedCallbackUrl } from '../../../../lib/gateway';
import { coversAmount } from '../../../../lib/subscription-payments';
import { v4 as uuidv4 } from 'uuid';

const IPCOSY_KEY_HEADER = 'x-ipbok-gateway-key';
const REFERENCE_PREFIX = 'IPBOK_IPCOSY_';

function unauthorized(msg = 'Unauthorized') {
  return NextResponse.json({ error: msg }, { status: 401 });
}

function badRequest(msg = 'Bad request') {
  return NextResponse.json({ error: msg }, { status: 400 });
}

function serverError(msg = 'Internal server error') {
  return NextResponse.json({ error: msg }, { status: 500 });
}

function makeReference() {
  return `${REFERENCE_PREFIX}${uuidv4()}`;
}

async function callPaystackInitialize(body: Record<string, unknown>) {
  const res = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

async function callPaystackVerify(reference: string) {
  const url = `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY ?? ''}`,
    },
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

export async function POST(req: NextRequest) {
  try {
    const gatewayKey = req.headers.get(IPCOSY_KEY_HEADER);
    // Use strict equality check. In production, ensure IPCOSY_GATEWAY_KEY is set.
    if (!gatewayKey || !process.env.IPCOSY_GATEWAY_KEY || gatewayKey !== process.env.IPCOSY_GATEWAY_KEY) {
      console.warn('Unauthorized Gateway Access Attempt');
      return unauthorized();
    }

    const payload = await req.json().catch(() => null);
    if (!payload || typeof payload.amount !== 'number' || payload.amount <= 0) {
      return badRequest('`amount` (in kobo) is required and must be a positive number');
    }

    // Email is required by Paystack for initialization
    const email = payload.email;
    if (!email || typeof email !== 'string') {
      return badRequest('`email` is required');
    }

    // The payer is sent here after paying, so it must be IpCosy's own site
    if (payload.callback_url != null && !isAllowedCallbackUrl(payload.callback_url)) {
      return badRequest('`callback_url` is not allowed');
    }

    const reference = makeReference();

    // Use server-side secret key always
    const initializeBody = {
      amount: payload.amount,
      email: email, 
      reference,
      callback_url: payload.callback_url,
      metadata: buildGatewayMetadata(payload.metadata, email),
    };

    // Persist a gateway transaction record (authoritative record) - PENDING state
    try {
      await prisma.gatewayTransaction.create({
        data: {
          reference,
          amount: Math.floor(Number(payload.amount)),
          product: 'ipcosy',
          source: 'ip-bok',
          purpose: 'feature_unlock',
          status: 'PENDING',
        },
      });
    } catch (dbErr) {
      console.error('Prisma create gatewayTransaction failed', dbErr);
      return serverError('Failed to create local transaction record');
    }

    /* 
       SKIP SERVER-SIDE INIT to avoid "Invalid Merchant" errors if server keys are unresponsive/invalid.
       We delegate initialization to the Client UI Page (react-paystack) using the Reference we generated.
    */
    /*
    const { ok, status, data } = await callPaystackInitialize(initializeBody);
    
    if (!ok || !data) {
      console.error('Paystack initialize error', { status, data });
      // ... handling ...
      return NextResponse.json({ error: 'Payment initialization failed upstream' }, { status: 502 });
    }
    */
    
    // We mock the "data" that would have come back, just to structure our context storage similarly
    const mockData = {
        reference,
        status: 'pending_client_init'
    };

    // Persist response info AND context (email/callback) for the UI page to use
    const contextData = {
        ...mockData, 
        original_email: email,
        callback_url: payload.callback_url
    };

    try {
      await prisma.gatewayTransaction.update({
        where: { reference: reference }, 
        data: { 
            // authorizationUrl: authorization_url, // We don't have this yet
            paystackResponse: contextData 
        },
      });
    } catch (dbErr) {
      console.error('Prisma update gatewayTransaction after init failed', dbErr);
    }

    // Construct Local Checkout URL
    // We guess the base URL or use NEXTAUTH_URL if available
    const baseUrl = process.env.NEXTAUTH_URL || `https://${req.headers.get('host')}`;
    const checkout_url = `${baseUrl}/gateway/pay/${reference}`;

    // Return the checkout_url as the authorization_url to redirect the user to OUR page
    return NextResponse.json({ 
        authorization_url: checkout_url, // IpCosy client redirects here
        reference: reference 
    }, { status: 200 });
  } catch (err) {
    console.error('Gateway POST error', err);
    return serverError();
  }
}

export async function GET(req: NextRequest) {
  try {
    const gatewayKey = req.headers.get(IPCOSY_KEY_HEADER);
    if (!gatewayKey || !process.env.IPCOSY_GATEWAY_KEY || gatewayKey !== process.env.IPCOSY_GATEWAY_KEY) {
       return unauthorized(); 
    }

    const url = new URL(req.url);
    const reference = url.searchParams.get('reference');
    if (!reference) return badRequest('`reference` query parameter required');

    if (!reference.startsWith(REFERENCE_PREFIX)) {
      return badRequest('invalid reference prefix');
    }

    const record = await prisma.gatewayTransaction.findUnique({ where: { reference } });
    if (!record) {
      return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
    }

    const { ok, status, data } = await callPaystackVerify(reference);
    
    // If request to Paystack completely failed
    if (!ok || !data) {
      console.error('Paystack verify error', { status, data });
      return NextResponse.json({ error: 'Verification check failed upstream' }, { status: 502 });
    }

    const tx = data?.data;
    if (!tx) {
      console.error('Paystack verify missing data', { data });
      return NextResponse.json({ error: 'Verification returned empty data' }, { status: 502 });
    }

    // Check transaction status
    const isPaid = tx.status === 'success';
    // The checkout amount is set in the payer's browser, so compare it with the order
    const isSuccess = isPaid && coversAmount(tx, record.amount);

    // Update Local Record based on Paystack status
    try {
        const updateData: Prisma.GatewayTransactionUpdateInput = {
            paystackResponse: data
        };

        if (isSuccess) {
            updateData.status = 'SUCCESS';
            updateData.paidAt = tx.paid_at ? new Date(tx.paid_at) : new Date();
        } else if (isPaid || tx.status === 'failed') {
            updateData.status = 'FAILED';
        }
        // If 'abandoned' etc, we might leave it or set to FAILED/PENDING depending on business logic, 
        // but for now only explicitly change to SUCCESS/FAILED if final.

        await prisma.gatewayTransaction.update({
            where: { reference },
            data: updateData
        });
    } catch (dbErr) {
        // If record not found, that's critical sync issue
        console.error('Prisma update gatewayTransaction failed during verify', dbErr);
    }

    if (!isSuccess) {
         return NextResponse.json({ paid: false, status: isPaid ? 'amount_mismatch' : tx.status }, { status: 200 });
    }

    // trusted response
    return NextResponse.json({ 
        paid: true, 
        reference: tx.reference, 
        amount: tx.amount, 
        paidAt: tx.paid_at,
        metadata: tx.metadata
    }, { status: 200 });

  } catch (err) {
    console.error('Gateway GET error', err);
    return serverError();
  }
}
