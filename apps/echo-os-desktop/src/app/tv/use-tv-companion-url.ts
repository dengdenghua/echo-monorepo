import { useQuery } from "@tanstack/react-query";
import { tvRequest } from "@/core/tv/api";
import {
  buildTVCompanionConfigUrl,
  type TVCompanionAccess,
  type TVCompanionTarget,
} from "./tv-store-curation";

export function useTVCompanionUrl(target: TVCompanionTarget) {
  const direct = buildTVCompanionConfigUrl(target);
  const access = useQuery({
    queryKey: ["tv-companion-access"],
    enabled: !direct,
    queryFn: () => tvRequest<TVCompanionAccess>("/api/remote-access/status"),
    staleTime: 30_000,
    retry: false,
  });
  const url = direct || buildTVCompanionConfigUrl(target, access.data);
  return {
    url,
    hint: access.isFetching
      ? "正在获取主机访问地址…"
      : "暂无手机可用的地址。请在设置中配置远程访问，或通过局域网网页打开电视端。",
  };
}
