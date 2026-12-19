"use client";

import ColorBadge from "@/components/common/ColorBadge";
import { DataTable } from "@/components/common/DataTable";
import Pager from "@/components/common/Pager";
import SummaryCard from "@/components/common/SummaryCard";
import PageHeader from "@/components/layout/PageHeader";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import DebouncedSearchInput from "@/components/common/DebouncedSearchInput";
import { useUrlFilters } from "@/hooks/useUrlFilters";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import {
  INVENTORY_MOVEMENT_REFERENCE_TYPE,
  INVENTORY_MOVEMENT_TYPE_COLOR,
  INVENTORY_MOVEMENT_TYPE_OPTIONS,
  UNIT_COLOR,
} from "@/constants";
import { createColumnHelper } from "@tanstack/react-table";
import { format, parseISO } from "date-fns";
import { ClipboardList } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useTransition } from "react";
import { DateRange } from "react-day-picker";
import { Meta } from "@/types";
import { InventoryMovementsSummary } from "@/server/services/inventoryServer.service";
import { CalendarDatePicker } from "../common/CalendarDatePicker";

const columnHelper = createColumnHelper<any>();

interface InventoryMovementsClientWidgetProps {
  initialMovements: any[];
  meta?: Meta;
  summary?: InventoryMovementsSummary;
  startDate?: string;
  endDate?: string;
  allTime?: boolean;
}

export default function InventoryMovementsClientWidget({
  initialMovements,
  meta,
  summary,
  startDate,
  endDate,
  allTime = false,
}: InventoryMovementsClientWidgetProps) {
  const defaultFilters = useMemo(
    () => ({
      page: 1,
      limit: 25,
      status: "ALL",
      q: "",
      startDate,
      endDate,
    }),
    [startDate, endDate],
  );

  const { filters, setFilters } = useUrlFilters(defaultFilters);
  const [isPending, startTransition] = useTransition();

  const handleSearchChange = useCallback(
    (query: string) => {
      startTransition(() => {
        setFilters((prev) => ({
          ...prev,
          q: query,
          page: 1,
        }));
      });
    },
    [setFilters],
  );

  const dateRange: DateRange = useMemo(
    () => ({
      from: filters.startDate ? parseISO(filters.startDate) : undefined,
      to: filters.endDate ? parseISO(filters.endDate) : undefined,
    }),
    [filters.startDate, filters.endDate],
  );

  const movements = initialMovements || [];

  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => row.combination?.product?.name, {
        id: "combination.product.name",
        header: "Product Name",
        cell: ({ row }) => {
          const combination = row.original.combination;
          const label = (
            <>
              <ColorBadge colorMap={UNIT_COLOR}>
                {String(combination?.unit || "")}
              </ColorBadge>
              <span>{combination?.name}</span>
            </>
          );
          // Without a product there is nothing to link to; a fallback id would open the wrong product.
          if (!combination?.productId) {
            return <span className="flex gap-2 items-center">{label}</span>;
          }
          return (
            <Link
              className="flex gap-2 items-center text-primary hover:underline"
              href={`/products/${combination.productId}`}
            >
              {label}
            </Link>
          );
        },
      }),
      columnHelper.accessor("type", {
        header: "Type",
        meta: {
          align: "center",
          headerClassName: "text-center",
          className: "text-center",
        },
        cell: ({ row }) => (
          <ColorBadge colorMap={INVENTORY_MOVEMENT_TYPE_COLOR}>
            {row.original.type}
          </ColorBadge>
        ),
      }),
      columnHelper.accessor("quantity", {
        header: "Quantity",
        meta: {
          align: "right",
          headerClassName: "text-right",
          className: "text-right",
        },
        cell: ({ row }) => {
          const qty = Number(row.original.quantity ?? 0);
          if (qty > 0) {
            return (
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                +{qty.toLocaleString()}
              </span>
            );
          }
          if (qty < 0) {
            return (
              <span className="font-semibold text-rose-600 dark:text-rose-400">
                {qty.toLocaleString()}
              </span>
            );
          }
          return <span className="text-muted-foreground">0</span>;
        },
      }),
      columnHelper.accessor("runningBalance", {
        header: "Balance",
        meta: {
          align: "right",
          headerClassName: "text-right",
          className: "text-right font-medium",
        },
        cell: ({ row }) => {
          const balance = Number(row.original.runningBalance ?? 0);
          return (
            <span className="font-semibold text-foreground">
              {balance.toLocaleString()}
            </span>
          );
        },
      }),
      columnHelper.accessor("costPerUnit", {
        header: "Cost Per Unit",
        meta: {
          align: "right",
          headerClassName: "text-right",
          className: "text-right",
        },
        cell: ({ row }) => (
          <span className="">
            {formatCurrency(Number(row.original.costPerUnit || 0))}
          </span>
        ),
      }),
      columnHelper.accessor("totalCost", {
        header: "Total Cost",
        meta: {
          align: "right",
          headerClassName: "text-right",
          className: "text-right",
        },
        cell: ({ row }) => {
          const cost = Number(row.original.totalCost ?? 0);
          if (cost > 0) {
            return (
              <span className="font-medium text-emerald-600 dark:text-emerald-400">
                +{formatCurrency(cost)}
              </span>
            );
          }
          if (cost < 0) {
            return (
              <span className="font-medium text-rose-600 dark:text-rose-400">
                -{formatCurrency(Math.abs(cost))}
              </span>
            );
          }
          return (
            <span className="text-muted-foreground">{formatCurrency(0)}</span>
          );
        },
      }),
      columnHelper.accessor("referenceId", {
        header: "Reference",
        cell: ({ row }) => {
          let route: string | null = null;
          if (
            row.original.referenceType ===
            INVENTORY_MOVEMENT_REFERENCE_TYPE.GOOD_RECEIPT
          ) {
            route = `/good-receipts/${row.original.referenceId}`;
          } else if (
            row.original.referenceType ===
            INVENTORY_MOVEMENT_REFERENCE_TYPE.SALES_ORDER
          ) {
            route = `/sales-orders/${row.original.referenceId}`;
          }

          const label = `${row.original.referenceType || "REF"}-${row.original.referenceId}`;

          return route ? (
            <Link
              href={route}
              className="text-primary hover:underline flex items-center gap-1.5 font-medium"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              {label}
            </Link>
          ) : (
            <div className="text-foreground flex items-center gap-1.5 text-muted-foreground">
              <ClipboardList className="h-3.5 w-3.5" />
              {label}
            </div>
          );
        },
      }),
      columnHelper.accessor("referenceDate", {
        header: "Reference Date",
        meta: {
          className: "w-0 whitespace-nowrap text-xs text-muted-foreground",
        },
        cell: ({ row }) => formatDate(row.original.referenceDate),
      }),
      columnHelper.accessor("updatedAt", {
        header: "Updated At",
        meta: {
          className: "w-0 whitespace-nowrap text-xs text-muted-foreground",
        },
        cell: ({ row }) => formatDateTime(row.original.updatedAt),
      }),
      columnHelper.accessor((row) => row.user?.username || row.user?.name, {
        id: "user.username",
        header: "Recorded By",
        cell: ({ row }) =>
          row.original.user?.username ||
          row.original.user?.name ||
          (row.original.userId ? `User #${row.original.userId}` : "—"),
      }),
    ],
    [],
  );

  const totalPages = meta ? meta.totalPages : 1;
  const totalCount = meta ? meta.total : movements.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory Movements"
        description="Audit trail of all inbound receipts, sales stock subtractions, adjustments, and break packs."
      />

      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SummaryCard
            label="Inbound Volume"
            value={
              <div className="flex flex-col">
                <span className="text-emerald-600 font-semibold">
                  +{Number(summary.inbound.quantity).toLocaleString()} units
                </span>
                <span className="text-xs font-normal text-muted-foreground mt-0.5">
                  {formatCurrency(summary.inbound.value)}
                </span>
              </div>
            }
          />
          <SummaryCard
            label="Outbound Volume"
            value={
              <div className="flex flex-col">
                <span className="text-rose-600 font-semibold">
                  -{Number(summary.outbound.quantity).toLocaleString()} units
                </span>
                <span className="text-xs font-normal text-muted-foreground mt-0.5">
                  {formatCurrency(summary.outbound.value)}
                </span>
              </div>
            }
          />
          <SummaryCard
            label="Net Stock Change"
            value={
              <div className="flex flex-col">
                <span
                  className={
                    summary.net.quantity > 0
                      ? "text-emerald-600 font-semibold"
                      : summary.net.quantity < 0
                        ? "text-rose-600 font-semibold"
                        : "text-foreground font-semibold"
                  }
                >
                  {summary.net.quantity > 0 ? "+" : ""}
                  {Number(summary.net.quantity).toLocaleString()} units
                </span>
                <span className="text-xs font-normal text-muted-foreground mt-0.5">
                  {summary.net.value > 0 ? "+" : ""}
                  {formatCurrency(summary.net.value)}
                </span>
              </div>
            }
          />
          <SummaryCard
            label="Total Audited Records"
            value={totalCount.toLocaleString()}
          />
        </div>
      )}

      <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
        <CalendarDatePicker
          date={dateRange}
          placeholder={
            allTime && !filters.startDate && !filters.endDate
              ? "All Time"
              : "Pick a date"
          }
          onDateSelect={(range) => {
            setFilters((prev) => ({
              ...prev,
              startDate: range.from
                ? format(range.from, "yyyy-MM-dd")
                : undefined,
              endDate: range.to ? format(range.to, "yyyy-MM-dd") : undefined,
              allTime: undefined,
              page: 1,
            }));
          }}
        />

        <DebouncedSearchInput
          value={filters.q || ""}
          onSearchChange={handleSearchChange}
          placeholder="Search..."
          isLoading={isPending}
        />

        <div className="flex items-center gap-2 w-full md:w-auto">
          <Select
            value={filters.status}
            onValueChange={(value) =>
              setFilters((prev) => ({
                ...prev,
                status: value,
                page: 1,
              }))
            }
          >
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Movement Type" />
            </SelectTrigger>
            <SelectContent>
              {INVENTORY_MOVEMENT_TYPE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={movements}
        paginate={false}
        meta={{
          disabledRow: {
            "combination.deletedAt": true,
          },
        }}
      />

      <Pager
        meta={{
          total: totalCount,
          totalPages,
          currentPage: filters.page,
        }}
        filter={filters}
        setFilter={(action: any) => {
          const next = typeof action === "function" ? action(filters) : action;
          setFilters(next);
        }}
      />
    </div>
  );
}
