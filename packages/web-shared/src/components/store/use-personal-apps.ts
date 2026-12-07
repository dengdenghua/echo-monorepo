import { useQuery } from "@tanstack/react-query";

import { apiGet } from "@/core/api/request";

import type { PersonalAppInfo } from "./personal-app-viewer";

export function usePersonalApps(enabled = true) {
  return useQuery({
    queryKey: ["personal-apps"],
    enabled,
    staleTime: 30_000,
    queryFn: () =>
      apiGet("/api/personal-apps") as Promise<{ apps: PersonalAppInfo[] }>,
  });
}
