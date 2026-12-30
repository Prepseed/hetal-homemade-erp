/**
 * Pushing to open screens. `changed` carries no data: screens re-read through the API. A notice is a short reminder
 * (counts, order numbers and amounts, never customer names or numbers), sent to the people whose role can act on it
 * or to one person.
 */
import type { NoticeEvent, Permission, Topic } from "@hetal/core";
import type { Server } from "socket.io";

const store = globalThis as unknown as { hetalIo?: Server };

export const roomFor = (permission: Permission) => `can:${permission}`;
export const userRoom = (userId: string) => `user:${userId}`;

export function setIo(io: Server): void {
  store.hetalIo = io;
}

export function changed(...topics: Topic[]): void {
  store.hetalIo?.to("staff").emit("changed", { topics });
}

/** `notTo` is the person whose own doing this is. */
export function notice(permissions: Permission[], event: NoticeEvent, notTo?: string): void {
  // One emit to several rooms reaches a person who is in two of them only once.
  const to = store.hetalIo?.to(permissions.map(roomFor));
  (notTo ? to?.except(userRoom(notTo)) : to)?.emit("notice", event);
}

/** A person switched off, or signed out everywhere, hears nothing more. */
export function disconnectUser(userId: string): void {
  store.hetalIo?.in(userRoom(userId)).disconnectSockets(true);
}

/** A reminder for one person, on every screen they have open. `also` names the roles that must hear it too. */
export function noticeUser(userId: string, event: NoticeEvent, also: Permission[] = []): void {
  store.hetalIo?.to([userRoom(userId), ...also.map(roomFor)]).emit("notice", event);
}
