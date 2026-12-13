import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockState, mockAdminClient, mockAuthGetUser } = vi.hoisted(() => {
  const mockState = {
    cookies: {} as Record<string, string>,
    rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
    fromCalls: [] as string[],
    rpcResponse: null as any,
    rpcError: null as any,
  };

  const mockAuthGetUser = vi.fn(async () => ({
    data: { user: null },
    error: null,
  }));

  const createEmptyChain = () => {
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      neq: () => chain,
      not: () => chain,
      in: () => chain,
      or: () => chain,
      gte: () => chain,
      lte: () => chain,
      order: () => chain,
      limit: () => chain,
      range: async () => ({ data: [], count: 0, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: any) => resolve({ data: [], count: 0, error: null }),
    };
    return chain;
  };

  const mockAdminClient = {
    from: (table: string) => {
      mockState.fromCalls.push(table);
      return createEmptyChain();
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      mockState.rpcCalls.push({ name, args });
      return {
        data: mockState.rpcResponse,
        error: mockState.rpcError,
      };
    },
  };

  return { mockState, mockAdminClient, mockAuthGetUser };
});

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      mockState.cookies[name] ? { name, value: mockState.cookies[name] } : undefined,
    getAll: () =>
      Object.entries(mockState.cookies).map(([name, value]) => ({ name, value })),
  })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => mockAdminClient,
  supabaseAdmin: mockAdminClient,
  isServiceRoleConfigured: () => true,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockAuthGetUser,
    },
  })),
}));

import { createSessionToken, ADMIN_COOKIE_NAME } from "@/lib/admin-auth";
import { getStaffSession } from "@/lib/admin-guard";
import { getOrdersAction } from "@/actions/orders";

describe("Admin order search fast path & auth guard optimization", () => {
  beforeEach(() => {
    process.env.ADMIN_AUTH_SECRET = "test-admin-secret-that-is-over-32-characters-long";
    process.env.ADMIN_EMAIL = "owner@khatikhejurgur.shop";
    mockState.cookies = {};
    mockState.rpcCalls = [];
    mockState.fromCalls = [];
    mockState.rpcResponse = null;
    mockState.rpcError = null;
    mockAuthGetUser.mockClear();
  });

  it("getStaffSession verifies root admin HMAC cookie locally without calling supabase.auth.getUser()", async () => {
    const token = await createSessionToken({
      id: "admin-root",
      name: "Root Owner",
      email: "owner@khatikhejurgur.shop",
      role: "owner",
      initials: "RO",
    });
    mockState.cookies[ADMIN_COOKIE_NAME] = token;

    const session = await getStaffSession();
    expect(session).not.toBeNull();
    expect(session?.role).toBe("owner");
    expect(session?.user.id).toBe("admin-root");
    expect(mockAuthGetUser).not.toHaveBeenCalled();
    expect(mockState.fromCalls).toHaveLength(0);
  });

  it("getOrdersAction uses single-roundtrip admin_search_orders RPC and maps orders + siblings", async () => {
    const token = await createSessionToken({
      id: "admin-root",
      name: "Root Owner",
      email: "owner@khatikhejurgur.shop",
      role: "owner",
      initials: "RO",
    });
    mockState.cookies[ADMIN_COOKIE_NAME] = token;

    mockState.rpcResponse = {
      orders: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          order_number: "MOL-2612-00101",
          status: "pending",
          payment_status: "unpaid",
          fulfillment_status: "unfulfilled",
          payment_method: "cod",
          channel: "web",
          subtotal: 1200,
          discount_total: 0,
          shipping_total: 70,
          grand_total: 1270,
          advance_paid: 0,
          amount_paid: 0,
          customer_name: "Rahim Mia",
          customer_phone: "+8801711223344",
          shipping_phone: "+8801711223344",
          shipping_address: { division: "Dhaka", district: "Dhaka", address_line: "Mirpur" },
          placed_at: "2026-12-10T10:00:00Z",
          created_at: "2026-12-10T10:00:00Z",
          order_items: [
            {
              id: "item-1",
              sku: "GUR-1KG",
              product_name: "Patali Gur",
              variant_name: "1kg",
              quantity: 1,
              unit_price: 1200,
              line_total: 1200,
              product_variants: { id: "v-1", name: "1kg", is_combo: false },
            },
          ],
          order_events: [],
          order_notes: [],
        },
      ],
      sibling_orders: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          order_number: "MOL-2611-00900",
          status: "delivered",
          payment_status: "paid",
          grand_total: 900,
          amount_paid: 900,
          placed_at: "2026-11-15T10:00:00Z",
          created_at: "2026-11-15T10:00:00Z",
          customer_phone: "+8801711223344",
          shipping_phone: "+8801711223344",
          customer_name: "Rahim Mia",
          order_events: [],
        },
      ],
      total_count: 1,
      status_counts: {
        all: 1,
        reprint_required: 0,
        paused: 0,
        incomplete_order: 0,
        pending: 1,
        confirmed: 0,
        processing: 0,
        shipped: 0,
        delivered: 0,
        partially_delivered: 0,
        cancelled: 0,
        returned: 0,
      },
      total_revenue: 1270,
    };

    const res = await getOrdersAction({
      page: 1,
      pageSize: 10,
      search: "Rahim",
      from: "2026-12-01",
      to: "2026-12-13",
    });

    expect(mockState.rpcCalls).toHaveLength(1);
    expect(mockState.rpcCalls[0].name).toBe("admin_search_orders");
    expect(mockState.rpcCalls[0].args.p_search).toBe("Rahim");
    expect(mockState.rpcCalls[0].args.p_start_at).toBeNull();
    expect(mockState.rpcCalls[0].args.p_end_at).toBeNull();
    // Should NOT issue any PostgREST table queries for orders, variants, or siblings
    expect(mockState.fromCalls).toHaveLength(0);

    expect(res.totalCount).toBe(1);
    expect(res.totalRevenue).toBe(1270);
    expect(res.statusCounts.pending).toBe(1);
    expect(res.orders).toHaveLength(1);
    expect(res.orders[0].id).toBe("MOL-2612-00101");
    expect(res.orders[0].other_orders).toHaveLength(1);
    expect(res.orders[0].other_orders?.[0].id).toBe("MOL-2611-00900");
  });

  it("getOrdersAction falls back to PostgREST query builder if RPC function is missing (42883)", async () => {
    const token = await createSessionToken({
      id: "admin-root",
      name: "Root Owner",
      email: "owner@khatikhejurgur.shop",
      role: "owner",
      initials: "RO",
    });
    mockState.cookies[ADMIN_COOKIE_NAME] = token;
    mockState.rpcError = { code: "42883", message: "function does not exist" };

    const res = await getOrdersAction({ search: "0171" });

    expect(mockState.rpcCalls).toHaveLength(1);
    expect(mockState.fromCalls).toContain("orders");
    expect(res.orders).toEqual([]);
    expect(res.totalCount).toBe(0);
  });
});
