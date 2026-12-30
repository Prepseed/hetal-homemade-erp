/** The Socket.IO server. Kept apart from realtime.ts so API route bundles never pull it in. */
import type { Server as HttpServer } from "node:http";
import { parseCookie } from "cookie";
import { Server } from "socket.io";
import { authenticate } from "./auth/sessions";
import { ACCESS_COOKIE } from "./http/route";
import { roomFor, setIo, userRoom } from "./realtime";

export function createSocketServer(server: HttpServer, desktopOrigins: Set<string>): Server {
  const io = new Server(server, { path: "/socket.io", cors: { origin: [...desktopOrigins] } });
  io.use(async (socket, done) => {
    const origin = socket.handshake.headers.origin;
    const token = typeof socket.handshake.auth.token === "string" ? socket.handshake.auth.token : undefined;
    // A cookie-authenticated socket must come from this site's own pages.
    if (!token && origin && new URL(origin).host !== socket.handshake.headers.host) return done(new Error("Unauthorized"));
    const user = await authenticate(token ?? parseCookie(socket.handshake.headers.cookie ?? "")[ACCESS_COOKIE]);
    if (!user || user.mfa !== "ok") return done(new Error("Unauthorized"));
    // The second step falls due on an open connection too.
    if (user.mfaUntil) {
      const timer = setTimeout(() => socket.disconnect(true), Date.parse(user.mfaUntil) - Date.now());
      socket.on("disconnect", () => clearTimeout(timer));
    }
    void socket.join(["staff", userRoom(user.id), ...user.permissions.map(roomFor)]);
    done();
  });
  setIo(io);
  return io;
}
