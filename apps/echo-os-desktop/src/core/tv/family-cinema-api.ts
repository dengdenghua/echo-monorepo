import { tvRequest } from "@/core/tv/api";
import {
  isBoolean,
  isNumber,
  isRecord,
  isString,
  isUnknownArray,
} from "@/core/utils/guards";
import type { CinemaItem } from "./cinema-types";

export interface FamilyCinemaCandidate {
  id: string;
  title: string;
  year: string | number;
  genres: string[];
  rating: string;
  video_path: string;
  subtitle_tracks: string[];
  audio_tracks: string[];
  is_hdr: boolean;
  reason: string;
}

export interface FamilyCinemaPrivacyAudit {
  facts_consulted: number;
  facts_denied: number;
  redacted_private_facts: number;
  kids_filter_applied: boolean;
}

export interface FamilyCinemaPreflightReport {
  checked_at: string;
  movie_title: string;
  subtitles_ready: boolean;
  audio_tracks_ready: boolean;
  picture_profile: string;
  hdr_passthrough_ready: boolean;
  audio_passthrough_ready: boolean;
  playback_label: string;
}

export interface FamilyCinemaSession {
  session_id: string;
  space_id: string;
  host_person_id: string;
  status: string;
  prompt: string;
  genre: string;
  scheduled_for: string;
  candidates: FamilyCinemaCandidate[];
  selected_candidate: FamilyCinemaCandidate | null;
  privacy_audit: FamilyCinemaPrivacyAudit;
  preflight_report: FamilyCinemaPreflightReport | null;
  showtime_verified: boolean | null;
  showtime_error: string;
  restore_verified: boolean | null;
}

function str(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return isString(val) ? val : "";
}

function num(obj: Record<string, unknown>, key: string): number {
  const val = obj[key];
  return isNumber(val) ? val : 0;
}

function strList(val: unknown): string[] {
  if (!isUnknownArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (isString(item)) out.push(item);
  }
  return out;
}

function parseCandidate(raw: unknown): FamilyCinemaCandidate | null {
  if (!isRecord(raw)) return null;
  const id = str(raw, "id");
  const title = str(raw, "title");
  if (!id || !title) return null;
  const rawYear = raw.year;
  return {
    id,
    title,
    year: isNumber(rawYear) || isString(rawYear) ? rawYear : "",
    genres: strList(raw.genres),
    rating: str(raw, "rating"),
    video_path: str(raw, "video_path"),
    subtitle_tracks: strList(raw.subtitle_tracks),
    audio_tracks: strList(raw.audio_tracks),
    is_hdr: isBoolean(raw.is_hdr) ? raw.is_hdr : false,
    reason: str(raw, "reason"),
  };
}

function parseSession(raw: unknown): FamilyCinemaSession | null {
  if (!isRecord(raw)) return null;
  const sessionObj = isRecord(raw.session) ? raw.session : raw;
  const sessionId = str(sessionObj, "session_id");
  if (!sessionId) return null;

  const candidates: FamilyCinemaCandidate[] = [];
  if (isUnknownArray(sessionObj.candidates)) {
    for (const item of sessionObj.candidates) {
      const parsed = parseCandidate(item);
      if (parsed) candidates.push(parsed);
    }
  }

  const auditRaw = isRecord(sessionObj.privacy_audit) ? sessionObj.privacy_audit : {};
  let preflight: FamilyCinemaPreflightReport | null = null;
  if (isRecord(sessionObj.preflight_report)) {
    const pr = sessionObj.preflight_report;
    const planRaw = isRecord(pr.playback_plan) ? pr.playback_plan : {};
    preflight = {
      checked_at: str(pr, "checked_at"),
      movie_title: str(pr, "movie_title"),
      subtitles_ready: isBoolean(pr.subtitles_ready) ? pr.subtitles_ready : false,
      audio_tracks_ready: isBoolean(pr.audio_tracks_ready) ? pr.audio_tracks_ready : false,
      picture_profile: str(pr, "picture_profile") || "cinema_sdr_reference",
      hdr_passthrough_ready: isBoolean(pr.hdr_passthrough_ready) ? pr.hdr_passthrough_ready : false,
      audio_passthrough_ready: isBoolean(pr.audio_passthrough_ready) ? pr.audio_passthrough_ready : false,
      playback_label: str(planRaw, "label") || "标准播放",
    };
  }

  let showtimeVerified: boolean | null = null;
  let showtimeError = "";
  if (isRecord(sessionObj.showtime_result)) {
    showtimeVerified = isBoolean(sessionObj.showtime_result.verified)
      ? sessionObj.showtime_result.verified
      : false;
    const sceneRes = isRecord(sessionObj.showtime_result.scene_result)
      ? sessionObj.showtime_result.scene_result
      : {};
    showtimeError = str(sceneRes, "error");
  }

  let restoreVerified: boolean | null = null;
  if (isRecord(sessionObj.restore_result)) {
    restoreVerified = isBoolean(sessionObj.restore_result.verified)
      ? sessionObj.restore_result.verified
      : false;
  }

  return {
    session_id: sessionId,
    space_id: str(sessionObj, "space_id"),
    host_person_id: str(sessionObj, "host_person_id"),
    status: str(sessionObj, "status") || "voting",
    prompt: str(sessionObj, "prompt"),
    genre: str(sessionObj, "genre"),
    scheduled_for: str(sessionObj, "scheduled_for"),
    candidates,
    selected_candidate: parseCandidate(sessionObj.selected_candidate),
    privacy_audit: {
      facts_consulted: num(auditRaw, "facts_consulted"),
      facts_denied: num(auditRaw, "facts_denied"),
      redacted_private_facts: num(auditRaw, "redacted_private_facts"),
      kids_filter_applied: isBoolean(auditRaw.kids_filter_applied)
        ? auditRaw.kids_filter_applied
        : false,
    },
    preflight_report: preflight,
    showtime_verified: showtimeVerified,
    showtime_error: showtimeError,
    restore_verified: restoreVerified,
  };
}

function mapCatalogForRequest(items: CinemaItem[]): Array<Record<string, unknown>> {
  return items.slice(0, 60).map((it) => ({
    id: it.id,
    title: it.title,
    year: it.year ?? "",
    genres: it.genres ?? [],
    rating: it.rating ?? "",
    video_path: it.path ?? "",
    subtitle_tracks: it.subtitles.length > 0 ? ["zh"] : [],
    audio_tracks: ["default"],
    is_hdr: /hdr|dolby|dv/i.test(`${it.title} ${it.path ?? ""}`),
  }));
}

export async function createFamilyMovieNight(input: {
  space_id: string;
  host_person_id: string;
  participant_person_ids: string[];
  genre: string;
  scheduled_for: string;
  prompt: string;
  catalogItems: CinemaItem[];
}): Promise<FamilyCinemaSession | null> {
  const res = await tvRequest<unknown>(
    "/api/appliance/cinema/movie-nights",
    "POST",
    {
      space_id: input.space_id,
      host_person_id: input.host_person_id,
      participant_person_ids: input.participant_person_ids,
      genre: input.genre,
      scheduled_for: input.scheduled_for,
      prompt: input.prompt,
      catalog_items: mapCatalogForRequest(input.catalogItems),
    },
  );
  return parseSession(res);
}

export async function respondFamilyMovieNight(
  sessionId: string,
  input: {
    person_id: string;
    action: "confirm" | "reschedule" | "cancel";
    candidate_id?: string;
    scheduled_for?: string;
    note?: string;
  },
): Promise<FamilyCinemaSession | null> {
  const res = await tvRequest<unknown>(
    `/api/appliance/cinema/movie-nights/${encodeURIComponent(sessionId)}/respond`,
    "POST",
    input,
  );
  return parseSession(res);
}

export async function preflightFamilyMovieNight(
  sessionId: string,
): Promise<FamilyCinemaSession | null> {
  const res = await tvRequest<unknown>(
    `/api/appliance/cinema/movie-nights/${encodeURIComponent(sessionId)}/preflight`,
    "POST",
    {},
  );
  return parseSession(res);
}

export async function startFamilyMovieNight(
  sessionId: string,
): Promise<FamilyCinemaSession | null> {
  const res = await tvRequest<unknown>(
    `/api/appliance/cinema/movie-nights/${encodeURIComponent(sessionId)}/start`,
    "POST",
    {},
  );
  return parseSession(res);
}

export async function finishFamilyMovieNight(
  sessionId: string,
): Promise<FamilyCinemaSession | null> {
  const res = await tvRequest<unknown>(
    `/api/appliance/cinema/movie-nights/${encodeURIComponent(sessionId)}/finish`,
    "POST",
    {},
  );
  return parseSession(res);
}
