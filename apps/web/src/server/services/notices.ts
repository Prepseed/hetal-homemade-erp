/**
 * What the notifications say and where a click takes you. Order numbers, dates and amounts only, never who the
 * customer is: a notification can show on a locked or shared screen.
 *
 * A title says what happened and to which order; the body has up to two short lines.
 */
import { formatDay, formatMoney, timeLabel, type NoticeEvent } from "@hetal/core";
import { encryptId } from "../crypto/idParam";

export const orderPath = (id: string) => `/orders/${encryptId(id)}`;

interface Order {
  orderNo: string;
  requiredDate: string;
  requiredTime: string | null;
  totalPaise: number;
  fulfilment: string;
}

/** "Tue 29 Dec, 5 pm". */
export const dueWhen = (o: Pick<Order, "requiredDate" | "requiredTime">) => `${formatDay(o.requiredDate)}${o.requiredTime ? `, ${timeLabel(o.requiredTime)}` : ""}`;

const how = (o: Pick<Order, "fulfilment">) => (o.fulfilment === "delivery" ? "Local delivery" : "Store pickup");

export function draftNotice(o: Order, path: string, bookedBy: string): NoticeEvent {
  return { title: `New order to confirm · ${o.orderNo}`, body: `${how(o)} on ${dueWhen(o)}\n${formatMoney(o.totalPaise)} · ${bookedBy}`, path, brief: true };
}

export function approvalNotice(o: Order, path: string): NoticeEvent {
  return { title: `Approval needed · ${o.orderNo}`, body: `Late request for ${dueWhen(o)} · ${formatMoney(o.totalPaise)}\nProduction and management must approve it.`, path };
}

export function deliveryNotice(o: Order, path: string, collectPaise: number): NoticeEvent {
  return { title: `Delivery for you · ${o.orderNo}`, body: `Due ${dueWhen(o)}${collectPaise ? `\nCollect ${formatMoney(collectPaise)} at the door.` : ""}`, path };
}

export const writtenNotice = (writtenBy: string): NoticeEvent => ({
  title: "Handwritten order to type up",
  body: `Written by ${writtenBy}. It is waiting under Drafts.`,
  path: "/drafts",
  brief: true,
});

export const enquiryNotice = (): NoticeEvent => ({ title: "WhatsApp reply needed", body: "A customer is waiting for a person to answer.", path: "/whatsapp", brief: true });
