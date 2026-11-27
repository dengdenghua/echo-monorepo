import { apiGet } from "@/core/api/request";

export type NearbyDevice = { id: string; name: string; platform: string; address: string };
export async function fetchNearbyDevices(): Promise<NearbyDevice[]> {
  const body = (await apiGet("/api/tentacle/discovery", {
    errorMessage: () => "局域网发现暂不可用",
  })) as { devices?: NearbyDevice[] };
  return Array.isArray(body.devices) ? body.devices : [];
}
