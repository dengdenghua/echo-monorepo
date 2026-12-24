import { authHeaders } from "@/core/auth/api";
import { getBackendBaseURL } from "@/core/config";
import { tvRequest } from "@/core/tv/api";
import type { CinemaItem } from "@/core/tv/cinema";
import type { TVAmbienceMode, TVProfileId } from "@/core/tv/preferences";

export interface TVProfileConfig {
  id: TVProfileId;
  label: string;
  description: string;
  large_text: boolean;
  voice_tts: boolean;
  voice_wake: boolean;
  kids_filter: boolean;
  parent_lock_enabled: boolean;
}

export interface HASceneAction {
  domain: string;
  service: string;
  entity_id: string;
  data?: Record<string, unknown>;
}

export interface HAEntity {
  entity_id: string;
  domain: string;
  name: string;
  state: string;
}

export interface HADiscoveredHub {
  url: string;
  reachable: boolean;
  requires_token: boolean;
  message: string;
}

export interface TVVoiceStatus {
  ok?: boolean;
  asr_backend: string;
  tts_backend: string;
  backend_asr_available: boolean;
  backend_tts_available: boolean;
  edge_tts_available?: boolean;
  piper_path?: string | null;
}

export interface TVAutomationConfig {
  night_guard_enabled: boolean;
  night_guard_hour: number;
  kids_watch_limit_minutes: number;
  pause_half_light_enabled: boolean;
  screensaver_minutes: number;
}

export interface TVSceneConfig {
  id: "cinema" | "bright" | "night" | string;
  name: string;
  description: string;
  ambience: TVAmbienceMode;
  display_brightness: number | null;
  auto_on_play: boolean;
  webhook_url: string;
  webhook_method: "POST" | "PUT" | string;
  has_webhook_token: boolean;
  webhook_body: Record<string, unknown>;
  ha_actions?: HASceneAction[];
}

export interface TVRuntimeProbe {
  mpv_path: string | null;
  ffmpeg_path: string | null;
  cec_client_path: string | null;
  mpv_available: boolean;
  ffmpeg_available: boolean;
  cec_available: boolean;
  voice?: TVVoiceStatus;
}

export interface TVOSState {
  schema: string;
  active_profile: TVProfileId;
  active_scene: string;
  has_parent_pin?: boolean;
  automations?: TVAutomationConfig;
  smart_home?: {
    ha_url: string;
    has_ha_token: boolean;
  };
  profiles: TVProfileConfig[];
  scenes: TVSceneConfig[];
  runtime: TVRuntimeProbe;
}

export interface TVCapturedFrame {
  id?: string;
  path?: string;
  previewUrl: string;
  mediaTitle: string;
  positionSeconds: number;
  subtitleCue?: string;
}

export interface TVRemoteSession {
  token: string;
  lan_ip: string;
  port: number;
  remote_path: string;
  lan_url: string;
  expires_in_seconds: number;
  expires_at: number;
}

export type TVRemoteKey =
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Enter"
  | "Escape"
  | "Home";

export type TVAction =
  | { type: "player.pause" }
  | { type: "player.resume" }
  | { type: "player.seek_by"; deltaSeconds: number }
  | { type: "player.next_episode" }
  | { type: "player.mute"; muted: boolean }
  | { type: "player.rate"; rate: number }
  | { type: "player.cycle_subtitle" }
  | { type: "player.cycle_sub_size" }
  | { type: "player.cycle_aspect" }
  | { type: "player.cycle_audio" }
  | { type: "player.sub_delay_delta"; deltaSeconds: number }
  | { type: "player.skip_intro" }
  | { type: "player.xray" }
  | { type: "player.open_native_mpv" }
  | { type: "player.close" }
  | { type: "cinema.play_title"; query: string; itemId?: string }
  | { type: "cinema.resume_latest" }
  | { type: "cinema.search"; query: string }
  | { type: "cinema.scrape_library" }
  | { type: "navigate.section"; section: "home" | "library" | "apps" | "search" }
  | { type: "navigate.settings"; section?: "general" | "models" | "sources" | "plugins" | "device" }
  | { type: "profile.switch"; profileId: TVProfileId }
  | { type: "scene.trigger"; sceneId: "cinema" | "bright" | "night" }
  | { type: "screensaver.enter" }
  | { type: "remote.key"; key: TVRemoteKey }
  | { type: "remote.text"; text: string }
  | { type: "remote.agent_prompt"; text: string }
  | { type: "hardware.volume_delta"; delta: number }
  | { type: "hardware.brightness_delta"; delta: number }
  | { type: "hardware.cec"; action: "power_on" | "standby" | "active_source" | "volume_up" | "volume_down" | "mute" }
  | { type: "picture.preset"; presetId: "standard" | "cinema" }
  | { type: "navigate.desktop" }
  | { type: "cast.media_url"; url: string; title?: string }
  | { type: "cast.phone_mirror"; deviceId?: string; deviceName?: string; mode: "pip" | "full" | "close" }
  | { type: "cast.privacy"; active: boolean; packageName?: string; appLabel?: string; deviceId?: string }
  | { type: "cast.notice"; title: string; body?: string; sourceDevice?: string };

export async function fetchTVOSState(signal?: AbortSignal): Promise<TVOSState> {
  return tvRequest<TVOSState>("/api/appliance/tv-os/state", "GET", undefined, signal);
}

export async function updateTVProfile(body: {
  profile_id: TVProfileId;
  large_text?: boolean;
  voice_tts?: boolean;
  voice_wake?: boolean;
}): Promise<{ ok: boolean } & TVOSState> {
  return tvRequest<{ ok: boolean } & TVOSState>("/api/appliance/tv-os/profile", "PUT", body);
}

export async function setParentPin(pin: string | null): Promise<{ ok: boolean } & TVOSState> {
  return tvRequest<{ ok: boolean } & TVOSState>("/api/appliance/tv-os/profile/pin", "PUT", { pin });
}

export async function verifyParentPin(pin: string): Promise<{ ok: boolean; verified: boolean }> {
  return tvRequest<{ ok: boolean; verified: boolean }>("/api/appliance/tv-os/profile/verify-parent", "POST", { pin });
}

export async function updateTVAutomations(
  body: Partial<TVAutomationConfig>,
): Promise<{ ok: boolean } & TVOSState> {
  return tvRequest<{ ok: boolean } & TVOSState>("/api/appliance/tv-os/automations", "PUT", body);
}

export async function updateTVScene(
  sceneId: string,
  body: {
    name?: string;
    ambience?: TVAmbienceMode;
    display_brightness?: number | null;
    auto_on_play?: boolean;
    webhook_url?: string;
    webhook_method?: "POST" | "PUT";
    webhook_token?: string;
    clear_webhook_token?: boolean;
    webhook_body?: Record<string, unknown>;
    ha_actions?: HASceneAction[];
  },
): Promise<{ ok: boolean; scene: TVSceneConfig }> {
  return tvRequest<{ ok: boolean; scene: TVSceneConfig }>(
    `/api/appliance/tv-os/scenes/${encodeURIComponent(sceneId)}`,
    "PUT",
    body,
  );
}

export interface HAActionVerificationResult {
  entity_id: string;
  domain: string;
  service: string;
  ok: boolean;
  verified: boolean;
  sent: boolean;
  status: string;
  expected_state: string | null;
  observed_state: string | null;
  attempts: number;
  recoverable: boolean;
  error: string | null;
}

export interface TVSceneExecutionResult {
  ok: boolean;
  verified?: boolean;
  partial_failure?: boolean;
  retried?: boolean;
  scene: TVSceneConfig;
  webhook: { configured: boolean; ok: boolean; status_code?: number; error?: string | null };
  home_assistant?: {
    configured: boolean;
    executed: number;
    verified_count?: number;
    failed_count?: number;
    partial_failure?: boolean;
    ok: boolean;
    errors: string[];
    action_results?: HAActionVerificationResult[];
    failed_actions?: HASceneAction[];
  };
}

export async function triggerTVScene(sceneId: string): Promise<TVSceneExecutionResult> {
  return tvRequest(`/api/appliance/tv-os/scenes/${encodeURIComponent(sceneId)}/trigger`, "POST", {});
}

export async function retryTVSceneFailedActions(sceneId: string): Promise<TVSceneExecutionResult> {
  return tvRequest(`/api/appliance/tv-os/scenes/${encodeURIComponent(sceneId)}/retry-failed`, "POST", {});
}

export async function executeTVCECAction(
  action: "power_on" | "standby" | "active_source" | "volume_up" | "volume_down" | "mute",
): Promise<{
  ok: boolean;
  verified: boolean;
  action: string;
  expected_state: string | null;
  observed_state: string | null;
  attempts: number;
  error: string | null;
}> {
  return tvRequest("/api/appliance/tv-os/devices/cec", "POST", { action });
}

export async function saveHomeAssistantConfig(body: {
  ha_url?: string;
  ha_token?: string;
  clear_token?: boolean;
}): Promise<{ ok: boolean } & TVOSState> {
  return tvRequest<{ ok: boolean } & TVOSState>("/api/appliance/tv-os/smart-home/ha/config", "PUT", body);
}

export async function discoverHomeAssistant(
  candidates: string[] = [],
): Promise<{ ok: boolean; discovered: HADiscoveredHub[] }> {
  return tvRequest("/api/appliance/tv-os/smart-home/ha/discover", "POST", { candidates });
}

export async function listHomeAssistantEntities(body?: {
  ha_url?: string;
  ha_token?: string;
}): Promise<{ ok: boolean; entities: HAEntity[] }> {
  return tvRequest("/api/appliance/tv-os/smart-home/ha/entities", "POST", body ?? {});
}

export async function dispatchTVCommand(
  type: TVAction["type"],
  payload: Record<string, unknown> = {},
): Promise<{ ok: boolean; command: { seq: number; id: string; type: string; payload: Record<string, unknown> } }> {
  return tvRequest("/api/appliance/tv-os/command", "POST", { type, payload });
}

export async function pollPendingTVCommands(
  sinceSeq = 0,
  signal?: AbortSignal,
): Promise<{
  commands: Array<{ seq: number; id: string; type: string; payload: Record<string, unknown> }>;
  latest_seq: number;
}> {
  return tvRequest(`/api/appliance/tv-os/commands/pending?since_seq=${Math.max(0, Math.floor(sinceSeq))}`, "GET", undefined, signal);
}

export async function subscribeTVOSEvents(
  onEvent: (eventName: string, data: Record<string, unknown>) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch(`${getBackendBaseURL()}/api/appliance/tv-os/events`, {
    method: "GET",
    headers: {
      ...authHeaders(),
      Accept: "text/event-stream",
    },
    signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`SSE unavailable: ${response.status}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let currentEvent = "message";
  let dataLines: string[] = [];

  const flushBlock = () => {
    if (dataLines.length === 0) {
      currentEvent = "message";
      return;
    }
    const raw = dataLines.join("\n").trim();
    const evtName = currentEvent || "message";
    currentEvent = "message";
    dataLines = [];
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      onEvent(evtName, parsed);
    } catch {
      // Ignore malformed SSE JSON payload.
    }
  };

  while (!signal.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line === "") {
        flushBlock();
        continue;
      }
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
  }
}

export async function uploadTVFrameSnapshot(input: {
  data_url: string;
  media_title?: string;
  position_seconds?: number;
  subtitle_cue?: string;
}): Promise<{
  ok: boolean;
  snapshot: {
    id: string;
    path: string;
    preview_url: string;
    mime_type: string;
    size_bytes: number;
    media_title: string;
    position_seconds: number;
    subtitle_cue: string;
  };
}> {
  return tvRequest("/api/appliance/tv-os/frame-snapshot", "POST", input);
}

export async function extractTVFrameSnapshot(input: {
  media_url: string;
  media_title?: string;
  position_seconds?: number;
  subtitle_cue?: string;
}): Promise<{
  ok: boolean;
  available?: boolean;
  error?: string;
  snapshot?: {
    id: string;
    path: string;
    preview_url: string;
    data_url?: string;
    media_title: string;
    position_seconds: number;
    subtitle_cue: string;
  };
}> {
  return tvRequest("/api/appliance/tv-os/frame-snapshot/extract", "POST", input);
}

export async function createTVRemoteSession(port?: number): Promise<{
  ok: boolean;
  session: TVRemoteSession;
}> {
  return tvRequest("/api/appliance/tv-os/remote/session", "POST", port ? { port } : {});
}

export async function revokeTVRemoteSessions(): Promise<{ ok: boolean; revoked: number }> {
  return tvRequest("/api/appliance/tv-os/remote/session", "DELETE");
}

export async function fetchTVVoiceStatus(signal?: AbortSignal): Promise<TVVoiceStatus> {
  return tvRequest<TVVoiceStatus>("/api/appliance/tv-os/voice/status", "GET", undefined, signal);
}

export async function transcribeTVVoiceAudio(
  blob: Blob,
  filename = "voice.webm",
): Promise<{ ok: boolean; available: boolean; text: string; error?: string }> {
  const form = new FormData();
  form.append("file", blob, filename);
  const response = await fetch("/api/appliance/tv-os/voice/transcribe", {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });
  if (!response.ok) {
    return { ok: false, available: false, text: "", error: `HTTP ${response.status}` };
  }
  return response.json();
}

export function createParentMathChallenge(): { question: string; expectedAnswer: string } {
  const a = 6 + Math.floor(Math.random() * 9);
  const b = 6 + Math.floor(Math.random() * 9);
  return {
    question: `${a} + ${b} = ？`,
    expectedAnswer: String(a + b),
  };
}

const WAKE_PHRASE_RE =
  /^(?:你好[\s,，。]*回芽|你好[\s,，。]*回牙|你好[\s,，。]*echo|hey[\s,，。]*echo|hi[\s,，。]*echo|echo|回芽|回牙|小芽)[，,。.!！:：\s]*/i;

export function stripWakePhrase(text: string): { woke: boolean; remainder: string } {
  const trimmed = text.trim();
  if (!trimmed) return { woke: false, remainder: "" };
  const match = trimmed.match(WAKE_PHRASE_RE);
  if (!match) {
    return { woke: false, remainder: trimmed };
  }
  return {
    woke: true,
    remainder: trimmed.slice(match[0].length).trim(),
  };
}

function normalizeSearchToken(value: string): string {
  return value.toLowerCase().replace(/[\s·•:：\-_.《》「」"'!?！？]/g, "");
}

function findMatchingCatalogItem(query: string, items: CinemaItem[]): CinemaItem | null {
  const clean = normalizeSearchToken(query);
  if (!clean) return null;
  let best: CinemaItem | null = null;
  let bestScore = 0;
  for (const item of items) {
    const titleNorm = normalizeSearchToken(item.title);
    const origNorm = normalizeSearchToken(item.original_title || "");
    let score = 0;
    if (titleNorm === clean || origNorm === clean) score = 100;
    else if (titleNorm.includes(clean) || (origNorm && origNorm.includes(clean))) score = 70;
    else if (clean.length >= 2 && titleNorm && clean.includes(titleNorm)) score = 50;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

function parseCnNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  const digits: Record<string, number> = {
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
  };
  if (trimmed in digits) return digits[trimmed]!;
  if (trimmed.startsWith("十") && trimmed.length === 2 && trimmed[1]! in digits) {
    return 10 + digits[trimmed[1]!]!;
  }
  if (trimmed.endsWith("十") && trimmed.length === 2 && trimmed[0]! in digits) {
    return digits[trimmed[0]!]! * 10;
  }
  if (trimmed === "半") return 30;
  return null;
}

export function parseTVVoiceCommand(
  utterance: string,
  ctx: { isPlaying?: boolean; catalogItems?: CinemaItem[] } = {},
): TVAction | null {
  const stripped = stripWakePhrase(utterance).remainder.replace(/[。！？!?.]+$/g, "").trim();
  if (!stripped) return null;
  const lower = stripped.toLowerCase();

  // Playback controls
  if (/^(暂停|暂停播放|先停一下|pause)$/i.test(stripped)) {
    return { type: "player.pause" };
  }
  if (/^(继续播放|恢复播放|播放|resume|play)$/i.test(stripped) && ctx.isPlaying) {
    return { type: "player.resume" };
  }
  if (/^(继续观看|继续昨晚|续播|继续看上一部|continue watching)$/i.test(stripped)) {
    return { type: "cinema.resume_latest" };
  }
  if (/^(下一集|播下一集|切下一集|next episode)$/i.test(stripped)) {
    return { type: "player.next_episode" };
  }
  if (/^(跳过片头|跳过开头|skip intro)$/i.test(stripped)) {
    return { type: "player.skip_intro" };
  }
  if (ctx.isPlaying && /(这是谁|认一下|识别画面|截取画面|识图|分析这幕)/.test(stripped)) {
    return { type: "player.xray" };
  }
  if (/(字幕提前|字幕快一点|字幕慢了)/.test(stripped)) {
    return { type: "player.sub_delay_delta", deltaSeconds: -0.5 };
  }
  if (/(字幕延后|字幕慢一点|字幕快了)/.test(stripped)) {
    return { type: "player.sub_delay_delta", deltaSeconds: 0.5 };
  }
  if (/(切换音轨|换音轨|下一条音轨|换配音|切换声道)/.test(stripped)) {
    return { type: "player.cycle_audio" };
  }

  const seekForward = stripped.match(/(?:快进|前进|往后跳)\s*([0-9一二两三四五六七八九十半]+)\s*(分钟|分|秒)?/);
  if (seekForward) {
    const num = parseCnNumber(seekForward[1]!) ?? 15;
    const mult = seekForward[2] && seekForward[2].startsWith("分") ? 60 : 1;
    return { type: "player.seek_by", deltaSeconds: Math.min(3600, Math.max(5, num * mult)) };
  }
  const seekBack = stripped.match(/(?:快退|后退|倒回|往前跳)\s*([0-9一二两三四五六七八九十半]+)\s*(分钟|分|秒)?/);
  if (seekBack) {
    const num = parseCnNumber(seekBack[1]!) ?? 15;
    const mult = seekBack[2] && seekBack[2].startsWith("分") ? 60 : 1;
    return { type: "player.seek_by", deltaSeconds: -Math.min(3600, Math.max(5, num * mult)) };
  }

  if (/(取消静音|打开声音|恢复声音|unmute)/i.test(stripped)) {
    return { type: "player.mute", muted: false };
  }
  if (/^(静音|闭音|mute)$/i.test(stripped) || /把视频静音/.test(stripped)) {
    return { type: "player.mute", muted: true };
  }

  const rateMatch = lower.match(/([0-9]+(?:\.[0-9]+)?)\s*倍速/);
  if (rateMatch) {
    const rate = Number.parseFloat(rateMatch[1]!);
    if ([0.75, 1, 1.25, 1.5, 2].includes(rate)) {
      return { type: "player.rate", rate };
    }
  }
  if (/恢复(?:一|1)?倍速|正常速度/.test(stripped)) {
    return { type: "player.rate", rate: 1 };
  }

  if (/(切换字幕|换字幕|下一条字幕|打开字幕|关闭字幕)/.test(stripped)) {
    return { type: "player.cycle_subtitle" };
  }
  if (/(字幕调大|字幕大一点|换字幕大小|切换字号)/.test(stripped)) {
    return { type: "player.cycle_sub_size" };
  }
  if (/(切换画面比例|铺满屏幕|适应屏幕|全屏拉伸)/.test(stripped)) {
    return { type: "player.cycle_aspect" };
  }
  if (/(hardware|mpv|原生解码|硬解播放|用\s*mpv\s*打开)/i.test(stripped)) {
    return { type: "player.open_native_mpv" };
  }
  if (ctx.isPlaying && /^(退出播放|关闭播放器|返回影视库)$/.test(stripped)) {
    return { type: "player.close" };
  }

  // Screensaver
  if (/(进入屏保|打开屏保|息屏时钟|休眠画框)/.test(stripped)) {
    return { type: "screensaver.enter" };
  }

  // Family member profiles
  if (/(开启|打开|切换(?:到|为)?)(?:长辈模式|老人模式|大字关怀|长辈关怀)/.test(stripped)) {
    return { type: "profile.switch", profileId: "elder" };
  }
  if (/(开启|打开|切换(?:到|为)?)(?:儿童模式|少儿模式|孩子模式|儿童守护)/.test(stripped)) {
    return { type: "profile.switch", profileId: "kids" };
  }
  if (/(切回|恢复|打开|切换(?:到|为)?)(?:标准模式|成人模式|默认模式)/.test(stripped)) {
    return { type: "profile.switch", profileId: "owner" };
  }

  // Picture presets
  if (/(?:切换(?:到)?|开启|打开|进入|使用)?(?:影院画质|电影画质)/.test(stripped)) {
    return { type: "picture.preset", presetId: "cinema" };
  }
  if (/(?:切换(?:到)?|开启|打开|恢复|使用)?(?:标准画质|正常画质|默认画质)/.test(stripped)) {
    return { type: "picture.preset", presetId: "standard" };
  }

  // Smart-home scenes
  if (/(进入|打开|开启|切换(?:到)?)(?:观影模式|电影模式|影院模式|影院氛围|拉窗帘关灯)/.test(stripped)) {
    return { type: "scene.trigger", sceneId: "cinema" };
  }
  if (/(进入|打开|开启|切换(?:到)?)(?:明亮模式|明亮会客|正常亮度|开灯模式)/.test(stripped)) {
    return { type: "scene.trigger", sceneId: "bright" };
  }
  if (/(进入|打开|开启|切换(?:到)?)(?:深夜模式|深夜护眼|护眼模式|夜间模式)/.test(stripped)) {
    return { type: "scene.trigger", sceneId: "night" };
  }

  // Hardware & CEC controls
  if (/(?:音量|声音)(?:调高|调大|大一点|加|升高)/.test(stripped)) {
    return { type: "hardware.volume_delta", delta: 10 };
  }
  if (/(?:音量|声音)(?:调低|调小|小一点|减|降低)/.test(stripped)) {
    return { type: "hardware.volume_delta", delta: -10 };
  }
  if (/(?:亮度|屏幕)(?:调高|调亮|亮一点)/.test(stripped)) {
    return { type: "hardware.brightness_delta", delta: 10 };
  }
  if (/(?:亮度|屏幕)(?:调低|调暗|暗一点)/.test(stripped)) {
    return { type: "hardware.brightness_delta", delta: -10 };
  }
  if (/(关闭电视|关掉电视|电视待机)/.test(stripped)) {
    return { type: "hardware.cec", action: "standby" };
  }
  if (/(打开电视|开启电视|唤醒电视)/.test(stripped)) {
    return { type: "hardware.cec", action: "power_on" };
  }

  // Library actions
  if (/(刮削海报|刷新海报|重新刮削|整理影视库|刮削影视库)/.test(stripped)) {
    return { type: "cinema.scrape_library" };
  }

  // Navigation
  if (/^(?:回|回到|返回|切回|切换到|打开|进入)?(?:我的)?(?:工作桌面|电脑桌面|工作台桌面|桌面(?:模式)?)$/.test(stripped)) {
    return { type: "navigate.desktop" };
  }
  if (/^(?:回|返回|打开)?(?:娱乐模式)?(?:首页|主页)$/.test(stripped)) {
    return { type: "navigate.section", section: "home" };
  }
  if (/^(?:打开|进入)?(?:我的)?影视库$/.test(stripped)) {
    return { type: "navigate.section", section: "library" };
  }
  if (/^(?:打开|进入)?(?:应用市场|全部应用)$/.test(stripped)) {
    return { type: "navigate.section", section: "apps" };
  }
  if (/^(?:打开|进入)?(?:声音与设备|硬件设置|设备设置)$/.test(stripped)) {
    return { type: "navigate.settings", section: "device" };
  }
  if (/^(?:打开|进入)?(?:媒体来源|片源设置)$/.test(stripped)) {
    return { type: "navigate.settings", section: "sources" };
  }
  if (/^(?:打开|进入)?(?:系统设置|设置|控制中心)$/.test(stripped)) {
    return { type: "navigate.settings", section: "general" };
  }

  const playMatch = stripped.match(/^(?:我想看|我要看|帮我播放|播放一下|播放|打开看)\s*(.+)$/);
  if (playMatch) {
    const titleQuery = playMatch[1]!.trim();
    if (titleQuery) {
      const matched = findMatchingCatalogItem(titleQuery, ctx.catalogItems ?? []);
      return {
        type: "cinema.play_title",
        query: titleQuery,
        ...(matched ? { itemId: matched.id } : {}),
      };
    }
  }

  const searchMatch = stripped.match(/^(?:搜一下|搜索一下|搜索|找一下|查找影片)\s*(.+)$/);
  if (searchMatch && searchMatch[1]!.trim()) {
    return { type: "cinema.search", query: searchMatch[1]!.trim() };
  }

  return null;
}

const TV_ACTION_BLOCK_RE = /```echo-tv-action\s*\n([\s\S]*?)```/gi;
const ALLOWED_ACTION_TYPES = new Set<string>([
  "player.pause",
  "player.resume",
  "player.seek_by",
  "player.next_episode",
  "player.mute",
  "player.rate",
  "player.cycle_subtitle",
  "player.cycle_sub_size",
  "player.cycle_aspect",
  "player.cycle_audio",
  "player.sub_delay_delta",
  "player.skip_intro",
  "player.xray",
  "player.open_native_mpv",
  "player.close",
  "cinema.play_title",
  "cinema.resume_latest",
  "cinema.search",
  "cinema.scrape_library",
  "navigate.section",
  "navigate.settings",
  "profile.switch",
  "scene.trigger",
  "screensaver.enter",
  "remote.key",
  "remote.text",
  "remote.agent_prompt",
  "hardware.volume_delta",
  "hardware.brightness_delta",
  "hardware.cec",
  "picture.preset",
  "navigate.desktop",
  "cast.media_url",
  "cast.phone_mirror",
  "cast.privacy",
  "cast.notice",
]);

export function validateTVActionObject(candidate: unknown): TVAction | null {
  if (!candidate || typeof candidate !== "object") return null;
  const record = candidate as Record<string, unknown>;
  if (typeof record.type !== "string" || !ALLOWED_ACTION_TYPES.has(record.type)) {
    return null;
  }
  if (record.type === "remote.agent_prompt" || record.type === "remote.text") {
    const text = typeof record.text === "string" ? record.text.trim() : "";
    return text ? { type: record.type, text } : null;
  }
  if (record.type === "cast.media_url") {
    const url = typeof record.url === "string" ? record.url.trim() : "";
    if (!/^https?:\/\/\S+$/i.test(url)) return null;
    return {
      type: "cast.media_url",
      url,
      ...(typeof record.title === "string" && record.title.trim()
        ? { title: record.title.trim().slice(0, 160) }
        : {}),
    };
  }
  if (record.type === "cast.phone_mirror") {
    const mode = record.mode === "full" || record.mode === "close" ? record.mode : "pip";
    const deviceId = typeof record.deviceId === "string" ? record.deviceId.trim() : "";
    if (mode !== "close" && !deviceId) return null;
    return {
      type: "cast.phone_mirror",
      mode,
      ...(deviceId ? { deviceId } : {}),
      ...(typeof record.deviceName === "string" && record.deviceName.trim()
        ? { deviceName: record.deviceName.trim().slice(0, 80) }
        : {}),
    };
  }
  if (record.type === "cast.privacy") {
    return {
      type: "cast.privacy",
      active: Boolean(record.active),
      ...(typeof record.packageName === "string" && record.packageName.trim()
        ? { packageName: record.packageName.trim().slice(0, 128) }
        : {}),
      ...(typeof record.appLabel === "string" && record.appLabel.trim()
        ? { appLabel: record.appLabel.trim().slice(0, 60) }
        : {}),
      ...(typeof record.deviceId === "string" && record.deviceId.trim()
        ? { deviceId: record.deviceId.trim().slice(0, 128) }
        : {}),
    };
  }
  if (record.type === "cast.notice") {
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (!title) return null;
    return {
      type: "cast.notice",
      title: title.slice(0, 80),
      ...(typeof record.body === "string" && record.body.trim()
        ? { body: record.body.trim().slice(0, 240) }
        : {}),
      ...(typeof record.sourceDevice === "string" && record.sourceDevice.trim()
        ? { sourceDevice: record.sourceDevice.trim().slice(0, 60) }
        : {}),
    };
  }
  return record as unknown as TVAction;
}

export function extractAgentTVActions(text: string): TVAction[] {
  const out: TVAction[] = [];
  for (const match of text.matchAll(TV_ACTION_BLOCK_RE)) {
    try {
      const parsed: unknown = JSON.parse(match[1]!.trim());
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const valid = validateTVActionObject(item);
          if (valid) out.push(valid);
        }
      } else {
        const valid = validateTVActionObject(parsed);
        if (valid) out.push(valid);
      }
    } catch {
      // Ignore malformed JSON action hints.
    }
  }
  return out.slice(0, 6);
}

export function formatTVActionLabel(action: TVAction): string {
  switch (action.type) {
    case "player.pause":
      return "暂停当前播放";
    case "player.resume":
      return "继续当前播放";
    case "player.seek_by":
      return action.deltaSeconds >= 0
        ? `快进 ${action.deltaSeconds} 秒`
        : `后退 ${Math.abs(action.deltaSeconds)} 秒`;
    case "player.next_episode":
      return "播放下一集";
    case "player.mute":
      return action.muted ? "静音" : "取消静音";
    case "player.rate":
      return `切换至 ${action.rate}x 倍速`;
    case "player.cycle_subtitle":
      return "切换字幕";
    case "player.cycle_sub_size":
      return "调整字幕字号";
    case "player.cycle_aspect":
      return "切换画面比例";
    case "player.cycle_audio":
      return "切换音轨";
    case "player.sub_delay_delta":
      return action.deltaSeconds >= 0
        ? `字幕延后 ${action.deltaSeconds} 秒`
        : `字幕提前 ${Math.abs(action.deltaSeconds)} 秒`;
    case "player.skip_intro":
      return "跳过片头";
    case "player.xray":
      return "X-Ray 识图解析";
    case "player.open_native_mpv":
      return "切至硬件解码 (MPV)";
    case "player.close":
      return "关闭播放器";
    case "cinema.play_title":
      return `立即播放《${action.query}》`;
    case "cinema.resume_latest":
      return "继续上次观看";
    case "cinema.search":
      return `影视库搜索“${action.query}”`;
    case "cinema.scrape_library":
      return "自动刮削片库海报";
    case "navigate.section":
      return `前往${action.section === "home" ? "首页" : action.section === "library" ? "影视库" : action.section === "apps" ? "应用市场" : "影片搜索"}`;
    case "navigate.settings":
      return "打开 TV 设置";
    case "profile.switch":
      return action.profileId === "elder"
        ? "切换长辈关怀模式"
        : action.profileId === "kids"
          ? "切换儿童守护模式"
          : "切换标准模式";
    case "scene.trigger":
      return action.sceneId === "cinema"
        ? "触发观影智能场景"
        : action.sceneId === "night"
          ? "触发深夜护眼场景"
          : "触发明亮会客场景";
    case "screensaver.enter":
      return "进入客厅屏保";
    case "remote.key":
      return `手机遥控按键 ${action.key}`;
    case "remote.text":
      return `接收手机输入“${action.text.slice(0, 12)}”`;
    case "remote.agent_prompt":
      return "接收手机 AI 提问";
    case "hardware.volume_delta":
      return action.delta >= 0 ? "调高系统音量" : "调低系统音量";
    case "hardware.brightness_delta":
      return action.delta >= 0 ? "提高屏幕亮度" : "降低屏幕亮度";
    case "hardware.cec":
      return action.action === "standby" ? "电视待机 (CEC)" : "电视电源/信号控制 (CEC)";
    case "picture.preset":
      return action.presetId === "cinema" ? "切换影院画质预设" : "恢复标准画质预设";
    case "navigate.desktop":
      return "返回工作桌面";
    case "cast.media_url":
      return `甩屏播放《${action.title || "跨端视频"}》`;
    case "cast.phone_mirror":
      return action.mode === "close"
        ? "关闭手机投屏"
        : `手机${action.mode === "full" ? "全屏" : "画中画"}投屏`;
    case "cast.privacy":
      return action.active ? "开启投屏隐私保护" : "恢复投屏画面显示";
    case "cast.notice":
      return `跨端提醒：${action.title}`;
  }
}

function speakWithWebSpeech(clean: string): boolean {
  if (typeof window === "undefined") return false;
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === "undefined") return false;
  try {
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "zh-CN";
    utter.rate = 1.02;
    synth.speak(utter);
    return true;
  } catch {
    return false;
  }
}

export function speakTVFeedback(
  text: string,
  enabled = true,
  preferBackendTts = false,
): boolean {
  if (!enabled || typeof window === "undefined") return false;
  const clean = text.replace(/```[\s\S]*?```/g, "").replace(/[#*_`]/g, "").trim().slice(0, 180);
  if (!clean) return false;
  if (preferBackendTts && typeof Audio !== "undefined") {
    void fetch("/api/appliance/tv-os/voice/tts", {
      method: "POST",
      headers: {
        ...authHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: clean }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`tts ${res.status}`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          speakWithWebSpeech(clean);
        };
        await audio.play();
      })
      .catch(() => {
        speakWithWebSpeech(clean);
      });
    return true;
  }
  return speakWithWebSpeech(clean);
}

const KIDS_BLOCKED_PATTERN =
  /(horror|thriller|crime|slasher|erotic|adult|r-rated|tv-ma|nc-17|恐怖|惊悚|犯罪|悬疑惊悚|限制级|暴力|血腥|18\+)/i;
const KIDS_ALLOWED_GENRES =
  /(animation|family|comedy|adventure|documentary|sci-fi|fantasy|music|kids|动画|家庭|喜剧|纪录|科幻|奇幻|儿童|少儿|合家欢)/i;

export function isKidsAllowedItem(item: CinemaItem): boolean {
  if (item.source_kind === "channel" || item.source_kind === "iptv") {
    return false;
  }
  const haystack = [
    item.title,
    item.original_title || "",
    item.overview || "",
    ...(item.genres || []),
  ].join(" ");
  if (KIDS_BLOCKED_PATTERN.test(haystack)) {
    return false;
  }
  if (!item.genres || item.genres.length === 0) {
    return true;
  }
  return KIDS_ALLOWED_GENRES.test(item.genres.join(" "));
}
