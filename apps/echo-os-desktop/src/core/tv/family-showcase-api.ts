import { tvRequest } from "@/core/tv/api";
import {
  isBoolean,
  isRecord,
  isString,
  isUnknownArray,
} from "@/core/utils/guards";

export interface LivingRoomShowcaseItem {
  id: string;
  title: string;
  uri: string;
  captured_at: string;
  chapter: string;
}

export interface AndroidTVPairCode {
  code: string;
  pair_uri: string;
  space_id: string;
  profile_id: string;
  expires_at: string;
  no_root_required: boolean;
  no_system_uninstall: boolean;
  revert_to_stock_supported: boolean;
}

export interface AndroidTVClientRecord {
  client_id: string;
  device_name: string;
  vendor: string;
  vendor_hint: string;
  space_id: string;
  profile_id: string;
  status: string;
}

function str(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return isString(val) ? val : "";
}

export async function fetchLivingRoomShowcase(
  spaceId = "space_home",
): Promise<LivingRoomShowcaseItem[]> {
  try {
    const raw = await tvRequest<unknown>(
      `/api/appliance/family/memories/living-room?space_id=${encodeURIComponent(spaceId)}`,
    );
    if (!isRecord(raw) || !isUnknownArray(raw.items)) return [];
    const items: LivingRoomShowcaseItem[] = [];
    for (const entry of raw.items) {
      if (!isRecord(entry)) continue;
      const id = str(entry, "id");
      const uri = str(entry, "uri");
      if (id && uri) {
        items.push({
          id,
          title: str(entry, "title") || "家庭回忆",
          uri,
          captured_at: str(entry, "captured_at"),
          chapter: str(entry, "chapter"),
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

export async function pushLivingRoomMemoryPhoto(input: {
  space_id?: string;
  curator_person_id?: string;
  title: string;
  uri: string;
  album_title?: string;
}): Promise<boolean> {
  try {
    await tvRequest<unknown>("/api/appliance/family/memories/curate", "POST", {
      space_id: input.space_id ?? "space_home",
      curator_person_id: input.curator_person_id ?? "alice",
      album_title: input.album_title ?? "客厅屏保精选",
      items: [
        {
          id: `ss_${Date.now()}`,
          title: input.title.trim(),
          kind: "photo",
          uri: input.uri.trim(),
          captured_at: new Date().toISOString().slice(0, 10),
          visibility: "family_public",
          allow_big_screen: true,
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

export async function createAndroidTVPairCode(input?: {
  host_url?: string;
  space_id?: string;
  profile_id?: string;
}): Promise<AndroidTVPairCode | null> {
  try {
    const raw = await tvRequest<unknown>(
      "/api/appliance/tv-os/clients/pair-code",
      "POST",
      {
        host_url: input?.host_url ?? (typeof window !== "undefined" ? window.location.origin : ""),
        space_id: input?.space_id ?? "space_home",
        profile_id: input?.profile_id ?? "owner",
      },
    );
    if (!isRecord(raw)) return null;
    const code = str(raw, "code");
    if (!code) return null;
    const policy = isRecord(raw.safe_policy) ? raw.safe_policy : {};
    return {
      code,
      pair_uri: str(raw, "pair_uri"),
      space_id: str(raw, "space_id") || "space_home",
      profile_id: str(raw, "profile_id") || "owner",
      expires_at: str(raw, "expires_at"),
      no_root_required: isBoolean(policy.no_root_required) ? policy.no_root_required : true,
      no_system_uninstall: isBoolean(policy.no_system_uninstall) ? policy.no_system_uninstall : true,
      revert_to_stock_supported: isBoolean(policy.revert_to_stock_supported)
        ? policy.revert_to_stock_supported
        : true,
    };
  } catch {
    return null;
  }
}

export async function listAndroidTVClients(): Promise<AndroidTVClientRecord[]> {
  try {
    const raw = await tvRequest<unknown>("/api/appliance/tv-os/clients");
    if (!isRecord(raw) || !isUnknownArray(raw.items)) return [];
    const items: AndroidTVClientRecord[] = [];
    for (const entry of raw.items) {
      if (!isRecord(entry)) continue;
      const clientId = str(entry, "client_id");
      if (clientId) {
        items.push({
          client_id: clientId,
          device_name: str(entry, "device_name") || clientId,
          vendor: str(entry, "vendor") || "generic",
          vendor_hint: str(entry, "vendor_hint"),
          space_id: str(entry, "space_id") || "space_home",
          profile_id: str(entry, "profile_id") || "owner",
          status: str(entry, "status") || "paired",
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}
