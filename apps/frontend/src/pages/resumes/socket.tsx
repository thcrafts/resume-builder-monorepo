import type { ResumeSocketEvents } from "@resume-builder/shared";
import { io, type Socket } from "socket.io-client";
import { getStoredToken } from "../../utils/authSession";

// Default to same origin so Vite can proxy /socket.io to Nest on :3001.
// Direct localhost:3001 is unreliable on Windows when Cursor binds 127.0.0.1:3001.
const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;

// Typed with the server's events: a misspelled event name fails to compile.
export const socket: Socket<ResumeSocketEvents> = io(socketUrl, {
  withCredentials: true,
  // Prefer websocket; polling+upgrade races through Vite's WS proxy cause ECONNABORTED noise.
  transports: ["websocket"],
  upgrade: false,
  // Connected by AppShell only while signed in; the server rejects sockets
  // without a valid token and sends each user only their own events.
  autoConnect: false,
  auth: (cb) => cb({ token: getStoredToken() ?? "" }),
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
});
