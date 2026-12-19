"use client";

import DraftAutoSaver from "@/components/common/DraftAutoSaver";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { clearDraft, DRAFT_STORAGE_KEYS, loadDraft } from "@/lib/draftStorage";
import { isBookletCodeOnly } from "@/lib/receiptNumber";
import { getTotalAmount } from "@/lib/compute";
import { formatCurrency } from "@/lib/utils";
import { format } from "date-fns";
import {
  CustomerData,
  ProductCombinationData,
  SalesOrderForm,
  SalesOrderFormSchema,
  SalesOrderData,
  SalesOrderInput,
  SalesOrderItemWithCombination,
  SalesOrderUpdateInput,
} from "@/schemas";
import { getCombinationsByIdsAction } from "@/server/actions/product.actions";
import {
  createSalesOrderAction,
  getReceiptPrefixAction,
  getSalesOrderAction,
  updateSalesOrderAction,
} from "@/server/actions/salesOrder.actions";
import { useUIStore } from "@/stores/uiStore";
import {
  MODE_OF_PAYMENT,
  MODE_OF_PAYMENT_OPTIONS,
  ORDER_STATUS,
  UNIT_COLOR,
} from "@/constants";
import { zodResolver } from "@hookform/resolvers/zod";
import { createColumnHelper } from "@tanstack/react-table";
import { Plus, Printer, Trash2 } from "lucide-react";
import React, { useEffect, useRef, useTransition } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import z from "zod";
import ColorBadge from "../common/ColorBadge";
import DataTable from "../common/DataTable";
import DatePicker from "../common/DatePicker";
import Modal from "../common/Modal";
import NumberInput from "../common/NumberInput";
import FormField from "../forms/FormField";
import FormTableFooter from "../forms/FormTableFooter";
import LineColumn from "../forms/LineColumn";
import ProductLookupInput from "../forms/ProductLookupInput";
import ReceiptNumberField from "../forms/ReceiptNumberField";
import { Field, FieldError } from "../ui/field";
import { Input } from "../ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Textarea } from "../ui/textarea";
import { ScrollArea } from "../ui/scroll-area";

export {
  SalesOrderFormSchema,
  type SalesOrderForm,
  type SalesOrderItemWithCombination,
};

const columnHelper = createColumnHelper<SalesOrderItemWithCombination>();

const toDate = (value: unknown) => (value ? new Date(value as string) : new Date());

/** Maps a saved DRAFT order onto the form, keeping line ids so edits update lines in place. */
function toFormValues(order: SalesOrderData): SalesOrderForm {
  return {
    salesOrderNumber: order.salesOrderNumber || "",
    customerId: Number(order.customerId || 0),
    orderDate: toDate(order.orderDate),
    modeOfPayment: order.modeOfPayment || MODE_OF_PAYMENT.CASH,
    status: ORDER_STATUS.DRAFT,
    isDelivery: Boolean(order.isDelivery),
    deliveryAddress: order.deliveryAddress ?? null,
    deliveryInstructions: order.deliveryInstructions ?? null,
    deliveryDate: toDate(order.deliveryDate),
    dueDate: toDate(order.dueDate),
    notes: order.notes ?? null,
    internalNotes: order.internalNotes ?? null,
    checkNumber: order.checkNumber ?? null,
    salesOrderItems: (order.salesOrderItems || []).map((item) => ({
      id: Number(item.id),
      combinationId: Number(item.combinationId),
      quantity: Number(item.quantity),
      discount: Number(item.discount || 0),
      discountNote: item.discountNote ?? null,
      combination: (item.combination as any) ?? null,
    })),
  };
}

function SalesOrderModalContent({ customers }: { customers: CustomerData[] }) {
  const [isPending, startTransition] = useTransition();
  const { setSalesOrderModalOpen, editingSalesOrder } = useUIStore();
  // The order the modal was opened with. Switching into edit mode after the first
  // "Save Draft" must not re-run the initial load and reset what the user typed.
  const initialOrder = useRef(editingSalesOrder).current;
  const isEditing = Boolean(editingSalesOrder?.id);

  const form = useForm<SalesOrderForm>({
    resolver: zodResolver(SalesOrderFormSchema),
    defaultValues: initialOrder
      ? toFormValues(initialOrder)
      : {
          salesOrderNumber: "",
          customerId: 0,
          orderDate: new Date(),
          modeOfPayment: MODE_OF_PAYMENT.CASH,
          status: ORDER_STATUS.RECEIVED,
          isDelivery: false,
          deliveryDate: new Date(),
          dueDate: new Date(),
          salesOrderItems: [
            {
              combinationId: 0,
              quantity: 1,
              discount: 0,
            },
          ],
        },
  });

  const {
    formState: { errors },
  } = form;

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "salesOrderItems",
    keyName: "fieldId",
  });
  useEffect(() => {
    let isMounted = true;
    /**
     * A saved DRAFT is re-fetched rather than taken from the list row, so edits
     * saved on another device since the list loaded are not lost; only new
     * orders use the local draft.
     */
    async function loadDraftSource(): Promise<SalesOrderForm | null> {
      if (!initialOrder?.id) {
        return loadDraft<SalesOrderForm>(DRAFT_STORAGE_KEYS.SALES_ORDER, [
          "orderDate",
          "deliveryDate",
          "dueDate",
        ]);
      }

      const res = await getSalesOrderAction(Number(initialOrder.id));
      if (!isMounted) return null;
      if (!res.success) {
        toast.error(res.error || "Failed to load draft.");
        setSalesOrderModalOpen(false);
        return null;
      }
      // Another device may have received or voided it since the list loaded.
      if (res.data.status !== ORDER_STATUS.DRAFT) {
        toast.error(
          `Sales order ${res.data.salesOrderNumber} is no longer a draft and cannot be edited here.`,
        );
        setSalesOrderModalOpen(false);
        return null;
      }
      return toFormValues(res.data);
    }

    async function loadAndSyncDraft() {
      try {
        const storedDraft = await loadDraftSource();
        if (!isMounted || !storedDraft) return;

        const items = storedDraft.salesOrderItems || [];
        const combinationIds = Array.from(
          new Set(
            items
              .map((item) => Number(item.combinationId))
              .filter((id) => !isNaN(id) && id > 0),
          ),
        );

        if (combinationIds.length === 0) {
          form.reset(storedDraft);
          return;
        }

        try {
          const res = await getCombinationsByIdsAction(combinationIds);
          if (!isMounted) return;

          // A failed lookup says nothing about which products still exist; treating it
          // as "none found" would wipe every line of the draft. Keep the draft as stored.
          if (!res.success) {
            form.reset(storedDraft);
            toast.error(
              `Failed to sync latest product data for draft: ${res.error}`,
            );
            return;
          }

          const comboMap = new Map<number, ProductCombinationData>(
            res.data.map((combo: ProductCombinationData) => [Number(combo.id), combo]),
          );

          let hasRemovedCombinations = false;
          const updatedItems = items.map((item) => {
            const numId = Number(item.combinationId);
            if (numId <= 0) return item;

            const freshCombo = comboMap.get(numId);
            if (freshCombo) {
              return {
                ...item,
                combination: {
                  ...freshCombo,
                  price:
                    freshCombo.price !== null && freshCombo.price !== undefined
                      ? Number(freshCombo.price)
                      : freshCombo.price,
                },
              };
            }

            hasRemovedCombinations = true;
            return {
              ...item,
              combinationId: 0,
              combination: null,
            };
          });

          if (hasRemovedCombinations) {
            toast.warning(
              "One or more products in your saved draft are no longer available and were removed.",
            );
          }

          form.reset({
            ...storedDraft,
            salesOrderItems: updatedItems,
          });
        } catch {
          if (!isMounted) return;
          form.reset(storedDraft);
          toast.error("Failed to sync latest product data for draft.");
        }
      } catch {
        toast.error("Failed to load draft.");
      }
    }

    /**
     * Runs after the draft load, whose form.reset would otherwise wipe the prefix.
     * A local draft holding only a booklet code gets the current one, since the
     * booklet may have changed since the draft was saved.
     */
    const isUntyped = () => {
      const number = form.getValues("salesOrderNumber");
      return !number || isBookletCodeOnly(number);
    };
    async function prefillBookletCode() {
      if (!isMounted || initialOrder || !isUntyped()) return;
      try {
        const res = await getReceiptPrefixAction();
        if (!isMounted) return;
        if (!res.success) {
          toast.error(res.error);
          return;
        }
        // Staff may have started typing while the prefix was loading.
        if (res.data && isUntyped()) {
          form.setValue("salesOrderNumber", res.data);
        }
      } catch {
        if (isMounted) toast.error("Failed to load the booklet code.");
      }
    }

    loadAndSyncDraft().then(prefillBookletCode);

    return () => {
      isMounted = false;
    };
  }, [form.reset]);

  /** Creates a new order, or updates the saved DRAFT this modal is editing. */
  const saveOrder = (values: SalesOrderForm, status: string) => {
    const payload = {
      ...values,
      status,
      salesOrderItems: values.salesOrderItems.map(
        ({ combination, ...item }) => item,
      ),
    };
    return editingSalesOrder?.id
      ? updateSalesOrderAction(Number(editingSalesOrder.id), payload as SalesOrderUpdateInput)
      : createSalesOrderAction(payload as SalesOrderInput);
  };

  const handleSaveDraft = async () => {
    startTransition(async () => {
      try {
        const res = await saveOrder(form.getValues(), ORDER_STATUS.DRAFT);
        if (res && !res.success) {
          if (res.fieldErrors) {
            Object.entries(res.fieldErrors).forEach(([field, messages]) => {
              form.setError(field as any, { message: messages?.[0] });
            });
          }
          toast.error(res.error || "Failed to save draft.");
          return;
        }
        if (!isEditing && res?.data) {
          // The draft now lives on the server: later saves must update it rather than
          // create a duplicate, and the local "new order" draft is no longer needed.
          clearDraft(DRAFT_STORAGE_KEYS.SALES_ORDER);
          setSalesOrderModalOpen(true, res.data);
        }
        toast.success("Draft saved successfully!");
      } catch (error: any) {
        toast.error(error.message || "Failed to save draft.");
      }
    });
  };

  const onSubmit = async (values: SalesOrderForm) => {
    startTransition(async () => {
      try {
        const res = await saveOrder(values, ORDER_STATUS.RECEIVED);
        if (res && !res.success) {
          if (res.fieldErrors) {
            Object.entries(res.fieldErrors).forEach(([field, messages]) => {
              form.setError(field as any, { message: messages?.[0] });
            });
          }
          toast.error(res.error || "Failed to create sales order.");
          return;
        }
        if (!isEditing) {
          // The local draft belongs to the new-order flow; leave it alone when receiving a saved DRAFT.
          clearDraft(DRAFT_STORAGE_KEYS.SALES_ORDER);
        }
        toast.success(
          isEditing
            ? "Sales order received successfully!"
            : "Sales order created successfully!",
        );
        setSalesOrderModalOpen(false);
      } catch (error: any) {
        toast.error(error.message || "Failed to create sales order.");
      }
    });
  };

  const columns = React.useMemo(
    () => [
      columnHelper.display({
        id: "actions",
        header: "",
        meta: {
          className: "w-0",
        },
        cell: ({ row }) => (
          <Button
            onClick={() => remove(row.index)}
            variant="outline"
            type="button"
            tabIndex={-1}
            size="icon-xs"
          >
            <Trash2 className="h-4 w-4 text-rose-600 hover:text-rose-800" />
          </Button>
        ),
      }),
      columnHelper.accessor("quantity", {
        header: "Quantity",
        meta: {
          headerClassName: "text-right",
          className: "text-right w-36",
        },
        cell: ({ row }) => {
          const quantityError =
            errors.salesOrderItems?.[row.index]?.quantity?.message;

          return (
            <div className="flex flex-col items-end gap-0.5">
              <Controller
                control={form.control}
                name={`salesOrderItems.${row.index}.quantity`}
                render={({ field }) => (
                  <Input
                    type="number"
                    min={1}
                    {...field}
                    aria-invalid={!!quantityError}
                    className={
                      quantityError
                        ? "border-rose-500 focus-visible:ring-rose-500 text-right"
                        : "text-right"
                    }
                  />
                )}
              />
              <div className="flex flex-col items-end text-[11px] leading-tight">
                {quantityError && (
                  <span className="text-rose-600 font-medium whitespace-nowrap text-right">
                    {quantityError}
                  </span>
                )}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor("combination.unit", {
        header: "Unit",
        meta: {
          className: "w-15",
        },
        cell: ({ row }) => {
          return (
            <LineColumn
              index={row.index}
              control={form.control}
              name="salesOrderItems"
            >
              {(value: any) =>
                value.combination?.unit && (
                  <ColorBadge colorMap={UNIT_COLOR}>
                    {value.combination?.unit}
                  </ColorBadge>
                )
              }
            </LineColumn>
          );
        },
      }),
      columnHelper.accessor("combinationId", {
        header: "Product",
        cell: ({ row }) => {
          const combination = form.watch(
            `salesOrderItems.${row.index}.combination`,
          );

          return (
            <Controller
              control={form.control}
              name={`salesOrderItems.${row.index}.combinationId`}
              render={({ field }) => (
                <ProductLookupInput
                  selected={combination}
                  aria-invalid={
                    !!errors.salesOrderItems?.[row.index]?.combinationId
                      ?.message ||
                    !!errors.salesOrderItems?.[row.index]?.combination?.price
                      ?.message
                  }
                  exclude={
                    form
                      .getValues("salesOrderItems")
                      ?.map((item: any) => item?.combination?.id ?? 0) || []
                  }
                  onChange={(value) => {
                    field.onChange(value.id);
                    form.setValue(
                      `salesOrderItems.${row.index}.combination`,
                      value as any,
                      { shouldValidate: true },
                    );
                    form.trigger(`salesOrderItems.${row.index}.quantity`);
                  }}
                />
              )}
            />
          );
        },
      }),
      columnHelper.accessor("discount", {
        header: "Discount",
        meta: {
          className: "text-right w-32",
          type: "currency",
        },
        cell: ({ row }) => (
          <Controller
            name={`salesOrderItems.${row.index}.discount`}
            control={form.control}
            render={({ field }) => (
              <NumberInput {...field} type="currency" tabIndex={-1} />
            )}
          />
        ),
      }),
      columnHelper.accessor("discountNote", {
        header: "Discount Note",
        meta: {
          className: "w-50",
        },
        cell: ({ row }) => (
          <Controller
            name={`salesOrderItems.${row.index}.discountNote`}
            control={form.control}
            render={({ field }) => (
              <Input
                {...field}
                value={field.value ? String(field.value) : ""}
                tabIndex={-1}
              />
            )}
          />
        ),
      }),
      columnHelper.accessor("combination.price", {
        header: "Price",
        meta: {
          className: "text-right min-w-[100px] w-[110px]",
          headerClassName: "text-right",
        },
        cell: ({ row }) => {
          return (
            <LineColumn
              index={row.index}
              control={form.control}
              name="salesOrderItems"
            >
              {(value: any) => (
                <>
                  {errors.salesOrderItems?.[row.index]?.combination?.price
                    ?.message ? (
                    <p className="text-xs text-rose-600">Price not set</p>
                  ) : (
                    formatCurrency(value?.combination?.price || 0)
                  )}
                </>
              )}
            </LineColumn>
          );
        },
      }),
      columnHelper.display({
        header: "Amount",
        meta: {
          className: "text-right w-20",
          headerClassName: "text-right",
        },
        cell: ({ row }) => (
          <LineColumn
            index={row.index}
            control={form.control}
            name="salesOrderItems"
          >
            {(value: any) => {
              const q = Number(value?.quantity) || 0;
              const p =
                Number(value?.combination?.price || 0) -
                (q > 0 ? Number(value?.discount || 0) / q : 0);
              const total = q * p || 0;
              return formatCurrency(total);
            }}
          </LineColumn>
        ),
      }),
    ],
    [errors.salesOrderItems, form, remove],
  );

  const footerValues = useWatch({
    control: form.control,
    name: "salesOrderItems",
  });

  // Same formula the server saves (price x qty - discount), so the footer and a
  // printed quotation match the order once it's saved.
  const salesOrderTotal = getTotalAmount(
    footerValues.map((item) => ({
      purchasePrice: Number(item?.combination?.price ?? 0),
      quantity: Number(item?.quantity || 0),
      discount: Number(item?.discount || 0),
    })),
  );

  const handlePrintQuotation = () => {
    const values = form.getValues();
    const items = values.salesOrderItems || [];
    const validItems = items.filter(
      (item) => Number(item.combinationId) > 0 && Number(item.quantity || 0) > 0
    );

    if (validItems.length === 0) {
      toast.error("Please add at least one product before printing a quotation.");
      return;
    }

    const selectedCustomer = customers.find(
      (c) => Number(c.id) === Number(values.customerId)
    );

    const quotationOrder = {
      isQuotation: true,
      salesOrderNumber:
        (!isBookletCodeOnly(values.salesOrderNumber) &&
          values.salesOrderNumber?.trim()) ||
        `QT-${format(new Date(), "yyyyMMdd-HHmmss")}`,
      orderDate: values.orderDate || new Date(),
      status: "QUOTATION",
      modeOfPayment: values.modeOfPayment || MODE_OF_PAYMENT.CASH,
      customer: selectedCustomer || {
        name: "Cash Customer",
      },
      isDelivery: Boolean(values.isDelivery),
      deliveryDate: values.deliveryDate,
      deliveryAddress: values.deliveryAddress,
      deliveryInstructions: values.deliveryInstructions,
      notes: values.notes,
      salesOrderItems: validItems.map((item, idx) => {
        const price = Number(item.combination?.price ?? 0);
        const qty = Number(item.quantity || 0);
        const discount = Number(item.discount || 0);
        return {
          id: idx + 1,
          combinationId: item.combinationId,
          nameSnapshot:
            item.combination?.name || `Item #${item.combinationId}`,
          skuSnapshot: item.combination?.sku || "",
          unit: item.combination?.unit || "PCS",
          purchasePrice: price,
          originalPrice: price,
          quantity: qty,
          discount: discount,
          discountNote: item.discountNote || "",
          totalAmount: qty * price - discount,
        };
      }),
      totalAmount: salesOrderTotal || 0,
      returnTransactions: [],
    };

    try {
      const payload = JSON.stringify(quotationOrder);
      sessionStorage.setItem("quotation_print_data", payload);
      localStorage.setItem("quotation_print_data", payload);
    } catch (err) {
      console.error("Failed to store quotation in session:", err);
    }

    window.open("/sales-orders/quotation/print", "_blank");
  };

  return (
    <>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        {/* A saved DRAFT persists on the server; autosaving it locally would overwrite the new-order draft. */}
        {!isEditing && (
          <DraftAutoSaver
            form={form}
            storageKey={DRAFT_STORAGE_KEYS.SALES_ORDER}
          />
        )}
        <FormField
          form={form}
          name="customerId"
          label="Customer"
          render={({ field, fieldState }) => (
            <Select
              {...field}
              onValueChange={field.onChange}
              items={customers.map((s) => ({
                value: String(s.id),
                label: s.name,
              }))}
            >
              <SelectTrigger
                className="w-full"
                aria-invalid={fieldState.invalid}
              >
                <SelectValue>
                  {field.value === 0
                    ? "Select Customer"
                    : customers.find((s) => s.id === field.value)?.name}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {customers.map((customer) => (
                  <SelectItem key={customer.id} value={String(customer.id)}>
                    {customer.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        <div className="grid grid-cols-3 gap-4">
          <ReceiptNumberField
            form={form}
            excludeId={
              editingSalesOrder?.id ? Number(editingSalesOrder.id) : undefined
            }
          />
          <FormField
            form={form}
            name="orderDate"
            label="Order Date"
            render={({ field }) => (
              <DatePicker
                value={
                  field.value
                    ? field.value instanceof Date
                      ? field.value.toISOString()
                      : String(field.value)
                    : undefined
                }
                onChange={(val) => field.onChange(val ? new Date(val) : null)}
              />
            )}
          />
          <FormField
            form={form}
            name="modeOfPayment"
            label="Payment Mode"
            render={({ field, fieldState }) => (
              <Select {...field} onValueChange={field.onChange}>
                <SelectTrigger
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                >
                  <SelectValue>
                    {field.value === 0
                      ? "Select Payment Mode"
                      : MODE_OF_PAYMENT_OPTIONS.find(
                        (s) => s.value === field.value,
                      )?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {MODE_OF_PAYMENT_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
        <FormField
          form={form}
          name="notes"
          label="Notes"
          render={({ field, fieldState }) => (
            <Textarea {...field} aria-invalid={fieldState.invalid} />
          )}
        />
        <ScrollArea className="h-[40vh]">

          <Controller
            control={form.control}
            name="salesOrderItems"
            render={() => (
              <Field>
                <DataTable
                  data={fields}
                  columns={columns}
                />
                <FieldError>
                  {form.formState.errors.salesOrderItems?.message}
                </FieldError>
              </Field>
            )}
          />
        </ScrollArea>
        <div className="flex justify-between">
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => append({
              combinationId: 0,
              quantity: 1,
              discount: 0,
              discountNote: "",
              combination: null,
            })}
          >
            <Plus />
          </Button>
          <span className="font-semibold text-2xl">
            {formatCurrency(salesOrderTotal || 0)}
          </span>

        </div>


        <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-between items-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => setSalesOrderModalOpen(false)}
            disabled={isPending}
          >
            Cancel
          </Button>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="print-order-btn"
              onClick={handlePrintQuotation}
              className="flex items-center gap-1.5"
            >
              <Printer className="h-4 w-4" />
              Print Quotation
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                form.setValue("status", ORDER_STATUS.DRAFT);
                form.handleSubmit(handleSaveDraft)();
              }}
              disabled={isPending}
            >
              Save Draft
            </Button>
            <Button
              type="submit"
              disabled={isPending}
              onClick={() => form.setValue("status", ORDER_STATUS.RECEIVED)}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {isEditing
                ? isPending
                  ? "Receiving..."
                  : "Receive Sales Order"
                : isPending
                  ? "Creating..."
                  : "Create Sales Order"}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </>
  );
}

export default function SalesOrderModal({
  customers = [],
}: {
  customers?: CustomerData[];
}) {
  const { isSalesOrderModalOpen, setSalesOrderModalOpen, editingSalesOrder } =
    useUIStore();

  if (!isSalesOrderModalOpen) return null;

  const editingNumber = editingSalesOrder?.id
    ? editingSalesOrder.salesOrderNumber
    : null;

  return (
    <Modal
      title={editingNumber ? `Edit Draft ${editingNumber}` : "Sales Order"}
      description={
        editingNumber
          ? "Update this draft, or receive it to deduct stock."
          : "Create a new sales order."
      }
      isOpen={isSalesOrderModalOpen}
      onClose={() => setSalesOrderModalOpen(false)}
      size="xl"
    >
      <SalesOrderModalContent customers={customers} />
    </Modal>
  );
}
