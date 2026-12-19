// @vitest-environment node
import { INVENTORY_MOVEMENT_TYPE } from "@/constants";
import { db, pool } from "@/server/db/drizzle";
import { inventoryMovements, priceHistories } from "@/server/db/schema";
import { inventoryServerService } from "@/server/services/inventoryServer.service";
import { productCombinationServerService } from "@/server/services/productCombinationServer.service";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetDatabase, setupDatabase } from "../setup";
import {
  createCategory,
  createCombination,
  createProduct,
  createUser,
} from "../utils/fixtures";

describe("Inventory Movements & Parity Integration Tests", () => {
  let user: any;
  let product: any;
  let combination: any;

  beforeAll(async () => {
    await setupDatabase();
  });

  beforeEach(async () => {
    await resetDatabase();
    user = await createUser(0);
    await createCategory(0);
    product = await createProduct(0);

    await createCombination(
      [
        {
          name: "Parity Test Item",
          price: 100,
          unit: "PCS",
          reorderLevel: 5,
          conversionFactor: 1,
          values: [],
        },
      ],
      product.id
    );
    const combos = await productCombinationServerService.getByProductId(product.id);
    combination = combos.combinations[0];
  });

  it("should accurately return inbound, outbound, and net breakdowns in getMovements summary when includeSummary is true", async () => {
    // 1. Create an IN movement (qty: 10, totalCost: 1000)
    await db.insert(inventoryMovements).values({
      combinationId: combination.id,
      userId: user.id,
      type: INVENTORY_MOVEMENT_TYPE.IN,
      quantity: "10",
      totalCost: "1000",
      referenceType: "GOOD_RECEIPT",
      referenceId: 101,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 2. Create an ADJUSTMENT_OUT movement (qty: -3, totalCost: -300 as written by inventoryDecrease)
    await db.insert(inventoryMovements).values({
      combinationId: combination.id,
      userId: user.id,
      type: INVENTORY_MOVEMENT_TYPE.ADJUSTMENT_OUT,
      quantity: "-3",
      totalCost: "-300",
      referenceType: "STOCK_ADJUSTMENT",
      referenceId: 102,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Act
    const result = await inventoryServerService.getMovements({ includeSummary: true });

    // Assert: rows contain both movements
    expect(result.data.length).toBe(2);
    expect(result.meta.total).toBe(2);

    // Assert summary: Inbound, Outbound, and Net breakdowns
    expect(result.summary?.inbound.quantity).toBe(10);
    expect(result.summary?.inbound.value).toBe(1000);
    expect(result.summary?.outbound.quantity).toBe(3);
    expect(result.summary?.outbound.value).toBe(300);
    expect(result.summary?.net.quantity).toBe(7);
    expect(result.summary?.net.value).toBe(700);

    // Assert running balance computation for each historical row
    const m1 = result.data.find((d: any) => d.type === INVENTORY_MOVEMENT_TYPE.IN);
    const m2 = result.data.find((d: any) => d.type === INVENTORY_MOVEMENT_TYPE.ADJUSTMENT_OUT);
    expect(m1?.runningBalance).toBe(10);
    expect(m2?.runningBalance).toBe(7);

    // Assert that updatedAt and cost fields are present for alignment with inventory-react
    expect(result.data[0].updatedAt).toBeDefined();
    expect(result.data[0].totalCost).toBeDefined();
  });

  it("computes running balances in the order the ledger shows, even when a movement was recorded out of id order", async () => {
    // Arrange: id 1 is dated after id 2, e.g. a backdated adjustment.
    const movement = (quantity: string, updatedAt: Date) => ({
      combinationId: combination.id,
      userId: user.id,
      type: INVENTORY_MOVEMENT_TYPE.IN,
      quantity,
      totalCost: "0",
      referenceType: "STOCK_ADJUSTMENT",
      referenceId: 1,
      createdAt: updatedAt,
      updatedAt,
    });
    await db.insert(inventoryMovements).values(movement("10", new Date("2026-03-02T10:00:00Z")));
    await db.insert(inventoryMovements).values(movement("5", new Date("2026-03-01T10:00:00Z")));

    // Act
    const result = await inventoryServerService.getMovements({});

    // Assert: newest first, and each balance includes everything shown below it.
    expect(result.data.map((d: any) => [Number(d.quantity), d.runningBalance])).toEqual([
      [10, 15],
      [5, 5],
    ]);
  });

  it("orders movements with the same timestamp by id, so balances read top to bottom", async () => {
    const at = new Date("2026-03-01T10:00:00Z");
    for (const quantity of ["10", "-3", "4"]) {
      await db.insert(inventoryMovements).values({
        combinationId: combination.id,
        userId: user.id,
        type: INVENTORY_MOVEMENT_TYPE.IN,
        quantity,
        totalCost: "0",
        referenceType: "STOCK_ADJUSTMENT",
        referenceId: 1,
        createdAt: at,
        updatedAt: at,
      });
    }

    const result = await inventoryServerService.getMovements({});

    expect(result.data.map((d: any) => d.runningBalance)).toEqual([11, 7, 10]);
  });

  it.each([
    ["lowercase name", (name: string) => name.toLowerCase(), 1],
    ["uppercase part of the name", (name: string) => name.slice(0, 3).toUpperCase(), 1],
    ["unknown name", () => "no such product", 0],
  ])("searches movements by the name the ledger shows: %s finds %i", async (_label, toQuery, expected) => {
    const q = toQuery(combination.name);
    await db.insert(inventoryMovements).values({
      combinationId: combination.id,
      userId: user.id,
      type: INVENTORY_MOVEMENT_TYPE.IN,
      quantity: "1",
      totalCost: "0",
      referenceType: "STOCK_ADJUSTMENT",
      referenceId: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await inventoryServerService.getMovements({ q, includeSummary: true });

    expect(result.meta.total).toBe(expected);
    expect(result.summary?.inbound.quantity).toBe(expected);
  });

  it("should accurately paginate and return distinct counts in getMovements", async () => {
    for (let i = 1; i <= 5; i++) {
      await db.insert(inventoryMovements).values({
        combinationId: combination.id,
        userId: user.id,
        type: INVENTORY_MOVEMENT_TYPE.IN,
        quantity: String(i),
        totalCost: String(i * 50),
        referenceType: "GOOD_RECEIPT",
        referenceId: 200 + i,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    const page1 = await inventoryServerService.getMovements({ limit: 2, page: 1 });
    expect(page1.data.length).toBe(2);
    expect(page1.meta.total).toBe(5);
    expect(page1.meta.totalPages).toBe(3);
    expect(page1.meta.currentPage).toBe(1);

    const page3 = await inventoryServerService.getMovements({ limit: 2, page: 3 });
    expect(page3.data.length).toBe(1);
    expect(page3.meta.currentPage).toBe(3);
  });

  it("should accurately paginate and return distinct counts in getPriceHistory", async () => {
    for (let i = 1; i <= 3; i++) {
      await db.insert(priceHistories).values({
        productId: product.id,
        combinationId: combination.id,
        fromPrice: String(100 * i),
        toPrice: String(120 * i),
        changedBy: user.id,
        changedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    const result = await inventoryServerService.getPriceHistory({ limit: 2, page: 1 });
    expect(result.data.length).toBe(2);
    expect(result.meta.total).toBe(3);
    expect(result.meta.totalPages).toBe(2);
    expect(result.meta.currentPage).toBe(1);
    expect((result.data[0] as any).combination?.name).toBe(combination.name);
  });

  it("should filter movements by date range with timezone boundary safety", async () => {
    // Arrange: Movement in July
    const [mJuly] = await db.insert(inventoryMovements).values({
      combinationId: combination.id,
      userId: user.id,
      type: INVENTORY_MOVEMENT_TYPE.IN,
      quantity: "5",
      totalCost: "500",
      referenceType: "GOOD_RECEIPT",
      referenceId: 301,
      createdAt: new Date(),
      updatedAt: new Date(),
    }).returning();

    await pool.query(
      `UPDATE "InventoryMovements" SET "updatedAt" = '2026-07-31 10:00:00+08' WHERE id = $1`,
      [mJuly.id],
    );

    // Movement in August
    const [mAugust] = await db.insert(inventoryMovements).values({
      combinationId: combination.id,
      userId: user.id,
      type: INVENTORY_MOVEMENT_TYPE.IN,
      quantity: "10",
      totalCost: "1000",
      referenceType: "GOOD_RECEIPT",
      referenceId: 302,
      createdAt: new Date(),
      updatedAt: new Date(),
    }).returning();

    await pool.query(
      `UPDATE "InventoryMovements" SET "updatedAt" = '2026-08-01 00:00:00+08' WHERE id = $1`,
      [mAugust.id],
    );

    // Act
    const result = await inventoryServerService.getMovements({
      startDate: "2026-07-01",
      endDate: "2026-07-31",
    });

    // Assert
    const ids = result.data.map((m: any) => m.id);
    expect(ids).toContain(mJuly.id);
    expect(ids).not.toContain(mAugust.id);
  });
});
