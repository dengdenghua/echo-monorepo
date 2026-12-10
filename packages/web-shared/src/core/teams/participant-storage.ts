import { currentActorId } from "@/core/auth/api";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import { swallow } from "@/core/utils/log";

export interface TeamParticipantCandidate {
  id: string;
  role: string;
  actor_id?: string | null;
  status: string;
}

const PARTICIPANT_KEY = "echo:teamParticipantId";

function safeCurrentActorId(): string {
  return typeof currentActorId === "function" ? currentActorId() : "anonymous";
}

function participantStorageKey(actor = safeCurrentActorId()): string {
  return actorScopedStorageKey(PARTICIPANT_KEY, actor);
}

export function readStoredTeamParticipantId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const existing = readActorScopedStorageValue(
      PARTICIPANT_KEY,
      safeCurrentActorId(),
    )?.trim();
    return existing || null;
  } catch (e) {
    swallow(e);
    return null;
  }
}

export function rememberTeamParticipantId(
  participantId?: string | null,
): void {
  if (typeof window === "undefined") return;
  const clean = participantId?.trim();
  if (!clean) return;
  try {
    window.localStorage.setItem(participantStorageKey(), clean);
  } catch (e) {
    swallow(e);
  }
}

export function readOrCreateTeamParticipantId(): string {
  if (typeof window === "undefined") return `guest-${Date.now()}`;
  try {
    const existing = readStoredTeamParticipantId();
    if (existing) return existing;
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `guest-${Date.now()}`;
    window.localStorage.setItem(participantStorageKey(), id);
    return id;
  } catch (e) {
    swallow(e);
    return `guest-${Date.now()}`;
  }
}

export function readTeamParticipantIdForTeam(
  team?: { participants?: TeamParticipantCandidate[] } | null,
): string {
  if (typeof window === "undefined") return `guest-${Date.now()}`;
  try {
    const existing = readStoredTeamParticipantId();
    if (
      existing &&
      team?.participants?.some(
        (p) => p.id === existing && p.status !== "removed",
      )
    ) {
      return existing;
    }

    const localOwner = team?.participants?.find(
      (p) =>
        p.status !== "removed" &&
        p.role === "owner" &&
        (p.actor_id === "local" || p.id === "owner-local"),
    );
    if (localOwner) {
      return localOwner.id;
    }
  } catch (e) {
    swallow(e);
  }
  return readOrCreateTeamParticipantId();
}
