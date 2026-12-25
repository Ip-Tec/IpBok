/** Shapes of the JSON that the API routes return, where dates arrive as text. */
import type { BusinessType, SubscriptionStatus } from "@prisma/client";

type ChartDataset<T = number> = {
  label?: string;
  data: T[];
  backgroundColor?: string | string[];
  hoverBackgroundColor?: string[];
};
export type ChartJson = { labels: string[]; datasets: ChartDataset[] };

export type PricingPlanJson = {
  id: string;
  businessType: BusinessType;
  monthlyPrice: number;
  trialDays: number;
};

export type SubscriptionJson = {
  status: SubscriptionStatus;
  daysRemaining: number;
  planName: BusinessType | null;
  planId: string | null;
  monthlyPrice: number;
  trialEndsAt: string | null;
  subscriptionEndsAt: string | null;
};

export type AdminBusinessJson = {
  id: string;
  name: string;
  type: BusinessType | null;
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: string | null;
  subscriptionEndsAt: string | null;
  planId?: string | null;
  planName: string;
  memberCount: number;
  transactionCount: number;
  createdAt: string;
};

export type AdminUserJson = {
  id: string;
  name: string | null;
  email: string | null;
  role: string;
  verified: boolean;
  transactionCount: number;
  businesses: string[];
  primaryBusinessType?: BusinessType | null;
  businessType?: BusinessType | null;
};

export type AdminLogJson = {
  id: string;
  action: string;
  userId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
};

export type AdminStatsJson = {
  stats: {
    totalBusinesses: number;
    totalUsers: number;
    activeBusinesses: number;
    totalTransactionsToday: number;
    totalVolumeToday: number;
  };
  recentBusinesses: {
    id: string;
    name: string;
    type: BusinessType | null;
    members: number;
    createdAt: string;
  }[];
};

export type AgentReconciliationJson = {
  name: string;
  expected: number;
  submitted: number;
  charges: number;
  difference: number;
  status: string;
};

export type DashboardTransactionJson = {
  datetime: string;
  agent: string | null;
  type: string;
  category: string;
  method: string;
  amount: number;
  status: string;
};

export type OwnerDashboardJson = {
  kpis: {
    totalBalance: number;
    cashBalance: number;
    bankBalance: number;
    todaysNet: number;
    currentMonthIncome: number;
    currentMonthExpenses: number;
    activeAgents: number;
    pendingReconciliations: number;
  };
  charts: {
    revenueVsExpensesData: ChartJson;
    spendingCategoriesData: ChartJson;
    cashVsBankData: ChartJson;
  };
  recentTransactions: DashboardTransactionJson[];
  dailyReconciliation: AgentReconciliationJson[];
};

export type RetailProductJson = {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  /** Hidden from cashiers. */
  costPrice?: number;
  sellingPrice: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  stockQuantity: number;
  category?: { id: string; name: string } | null;
};

export type RetailSaleJson = {
  id: string;
  date: string;
  quantity: number;
  price: number;
  totalAmount: number;
  /** Hidden from cashiers. */
  profit?: number;
  product?: { name: string };
};

export type RetailDashboardJson = {
  kpis: {
    totalSales: number;
    totalProfit: number | null;
    inventoryValue: number | null;
    potentialProfit: number | null;
    lowStockCount: number;
  };
  salesCharts: ChartJson;
  profitCharts: ChartJson | null;
  recentSales: {
    id: string;
    product: string;
    qty: number;
    total: number;
    profit?: number | null;
    date: string;
  }[];
  lowStockProducts: { name: string; qty: number }[];
  performanceTip: string | null;
};

export type AgentPerformanceJson = {
  agentId: string;
  agentName: string;
  transactions: number;
  totalVolume: number;
  status: string;
};

export type ReportsJson = {
  totalRevenue: number;
  totalTransactions: number;
  averageTransaction: number;
  activeAgents: number;
  agentPerformance: AgentPerformanceJson[];
  revenueOverTime: { date: string; revenue: number }[];
};
