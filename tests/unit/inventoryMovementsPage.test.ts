import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth/guards", () => ({
  requirePermission: vi.fn().mockResolvedValue({ id: 1, role: "ADMIN" }),
}));

vi.mock("@/server/services/inventoryServer.service", () => ({
  inventoryServerService: {
    getMovements: vi.fn().mockResolvedValue({
      data: [],
      meta: { total: 0, totalPages: 0, currentPage: 1 },
      summary: undefined,
    }),
  },
}));

import { inventoryServerService } from "@/server/services/inventoryServer.service";

describe("inventory movements page ids filter", () => {
  let MovementsPage: (props: any) => Promise<any>;

  beforeAll(async () => {
    MovementsPage = (await import("@/app/(dashboard)/reports/inventory-movements/page")).default;
  }, 60_000);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(["", "undefined", "abc,0"])(
    "shows no movements for ids=%j instead of every product's ledger",
    async (ids) => {
      const element = await MovementsPage({ searchParams: Promise.resolve({ ids, allTime: "true" }) });

      expect(inventoryServerService.getMovements).not.toHaveBeenCalled();
      expect(element.props.initialMovements).toEqual([]);
      expect(element.props.meta.total).toBe(0);
    },
  );

  it("filters by the valid ids it is given", async () => {
    await MovementsPage({ searchParams: Promise.resolve({ ids: "5,x,7", allTime: "true" }) });

    expect(inventoryServerService.getMovements).toHaveBeenCalledWith(
      expect.objectContaining({ ids: [5, 7], startDate: undefined, endDate: undefined }),
    );
  });

  it("shows all movements when no ids param is given", async () => {
    await MovementsPage({ searchParams: Promise.resolve({}) });

    expect(inventoryServerService.getMovements).toHaveBeenCalledWith(
      expect.objectContaining({ ids: undefined }),
    );
  });

  it("passes the search box query to the service", async () => {
    await MovementsPage({ searchParams: Promise.resolve({ q: "cement" }) });

    expect(inventoryServerService.getMovements).toHaveBeenCalledWith(
      expect.objectContaining({ q: "cement" }),
    );
  });
});
