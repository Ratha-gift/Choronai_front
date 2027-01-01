import type { Label } from "@/i18n";
import type { OnlineOrderStatus, OrderChannel } from "./api";

export const ORDER_STATUS_LABELS: Record<OnlineOrderStatus, Label> = {
  new: ["New", "ថ្មី"],
  preparing: ["Preparing", "កំពុងរៀបចំ"],
  ready: ["Ready", "រួចរាល់"],
  completed: ["Paid", "បានបង់ប្រាក់"],
  cancelled: ["Cancelled", "បានបោះបង់"],
};

export const orderStatusLabel = (status: OnlineOrderStatus): Label =>
  ORDER_STATUS_LABELS[status] ?? [status, status];

export const ORDER_CHANNELS: { value: OrderChannel; label: Label }[] = [
  { value: "online", label: ["Online", "Online"] },
  { value: "app", label: ["APP", "APP"] },
  { value: "live", label: ["Live", "Live"] },
];

export const orderChannelLabel = (value?: string | null): Label => {
  const row = ORDER_CHANNELS.find((item) => item.value === value);
  return row ? row.label : ORDER_CHANNELS[0].label;
};
