import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || !session.user.businessId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  try {
    const whereClause: Prisma.RetailSaleWhereInput = { businessId: session.user.businessId };
    
    // Cashiers only see their own sales
    if (session.user.role === "CASHIER") {
      whereClause.recordedById = session.user.id;
    }

    const sales = await prisma.retailSale.findMany({
      where: whereClause,
      include: { product: true },
      orderBy: { date: "desc" },
    });

    // Strip profit for Cashiers
    if (session.user.role === "CASHIER") {
      return NextResponse.json(sales.map(({ profit, ...rest }) => rest));
    }

    return NextResponse.json(sales);
  } catch (error) {
    console.error("Error fetching sales:", error);
    return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || !session.user.businessId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { productId } = body;
    const quantity = Number(body.quantity);
    const price = Number(body.price);

    // A negative quantity would add stock and record a negative sale
    if (
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(price) ||
      price < 0
    ) {
      return NextResponse.json(
        { message: "Enter a whole quantity above zero and a valid price" },
        { status: 400 },
      );
    }

    const product = await prisma.retailProduct.findFirst({
      where: { id: productId, businessId: session.user.businessId },
    });

    if (!product) {
      return NextResponse.json({ message: "Product not found" }, { status: 404 });
    }

    if (product.stockQuantity < quantity) {
      return NextResponse.json({ message: "Insufficient stock" }, { status: 400 });
    }

    const totalAmount = price * quantity;
    const profit = (price - product.costPrice) * quantity;

    // Transactional update: Record sale and update stock
    const sale = await prisma.$transaction([
      prisma.retailSale.create({
        data: {
          productId,
          quantity,
          price,
          totalAmount,
          profit,
          businessId: session.user.businessId,
          recordedById: session.user.id,
        },
      }),
      prisma.retailProduct.update({
        where: { id: productId },
        data: {
          stockQuantity: {
            decrement: quantity,
          },
        },
      }),
    ]);

    return NextResponse.json(sale[0]);
  } catch (error) {
    console.error("Error recording sale:", error);
    return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
  }
}
