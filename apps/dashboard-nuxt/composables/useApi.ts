import { $fetch } from "ofetch";
let refreshInFlight: Promise<boolean> | null = null;

export function usezenvoketApi() {
  const config = useRuntimeConfig();
  const auth = useAuthStore();

  async function tryRefresh(): Promise<boolean> {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      try {
        const refreshed = await $fetch<{
          accessToken: string;
          user: { id: string; email: string; name: string };
        }>(`${config.public.apiBase}/auth/refresh`, {
          method: "POST",
          headers: { "X-Requested-With": "zenvoket" },
          credentials: "include",
        });
        auth.setSession(refreshed.accessToken, refreshed.user);
        return true;
      } catch {
        auth.clearSession();
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  return async function request<T>(
    path: string,
    opts: { method?: string; body?: unknown; skipAuthRetry?: boolean } = {},
  ): Promise<T> {
    const buildHeaders = () => {
      const headers: Record<string, string> = {
        "X-Requested-With": "zenvoket",
      };
      if (auth.accessToken)
        headers.Authorization = `Bearer ${auth.accessToken}`;
      if (auth.activeWorkspaceId)
        headers["X-Workspace-Id"] = auth.activeWorkspaceId;
      return headers;
    };

    try {
      return await $fetch<T>(`${config.public.apiBase}${path}`, {
        method: (opts.method || "GET") as
          | "GET"
          | "POST"
          | "PUT"
          | "PATCH"
          | "DELETE",
        headers: buildHeaders(),
        body: opts.body as Record<string, unknown> | undefined,
        credentials: "include",
      });
    } catch (err: unknown) {
      const status =
        typeof err === "object" && err !== null && "statusCode" in err
          ? Number((err as { statusCode?: number }).statusCode)
          : 0;
      const shouldRetry =
        status === 401 &&
        !opts.skipAuthRetry &&
        !path.startsWith("/auth/login") &&
        !path.startsWith("/auth/register") &&
        !path.startsWith("/auth/oauth/") &&
        !path.startsWith("/auth/refresh");

      if (shouldRetry && (await tryRefresh())) {
        return $fetch<T>(`${config.public.apiBase}${path}`, {
          method: (opts.method || "GET") as
            | "GET"
            | "POST"
            | "PUT"
            | "PATCH"
            | "DELETE",
          headers: buildHeaders(),
          body: opts.body as Record<string, unknown> | undefined,
          credentials: "include",
        });
      }
      throw err;
    }
  };
}
function useAuthStore(): {
  accessToken: string | null;
  activeWorkspaceId: string | null;
  setSession: (
    accessToken: string,
    user: { id: string; email: string; name: string },
  ) => void;
  clearSession: () => void;
} {
  throw new Error("Function not implemented.");
}
