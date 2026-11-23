import { useQuery } from "@tanstack/react-query";

import { untypedApi } from "@/core/api/request";

import type { PersonalAppInfo } from "./personal-app-viewer";

export function usePersonalApps(enabled = true) {
  return useQuery({
    queryKey: ["personal-apps"],
    enabled,
    staleTime: 30_000,
    queryFn: () =>
      untypedApi.get<{ apps: PersonalAppInfo[] }>("/api/personal-apps", {
        reason:
          "Independent personal-app catalog with app-scoped bridge permissions.",
      }),
  });
}
