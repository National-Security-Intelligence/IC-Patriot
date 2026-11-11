import { AppError } from "./model.js";

export class NetworkAccessError extends AppError {
  constructor() {
    super(
      403,
      "This network is not permitted. Turn off Tor and reconnect directly before signing in.",
    );
  }
}

// This limited policy detects Cloudflare-classified Tor traffic, not all VPNs or proxies.
// Only edge metadata is authoritative. Never infer a clean network from client headers.
export function requireAllowedNetwork(request, env, path) {
  if (!path.startsWith("/api/") || path === "/api/auth/logout") return;
  const policy = env.NETWORK_POLICY || "off";
  if (policy === "off") return;
  if (policy !== "cloudflare-tor")
    throw new AppError(503, "Network verification is not configured.");
  if (!request.cf || typeof request.cf.country !== "string")
    throw new AppError(
      503,
      "Network verification is unavailable. Please retry later.",
    );
  if (request.cf.country === "T1" || request.cf.continent === "T1")
    throw new NetworkAccessError();
}
