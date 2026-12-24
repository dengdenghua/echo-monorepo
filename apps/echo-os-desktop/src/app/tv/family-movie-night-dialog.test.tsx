import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createFamilyMovieNight = vi.fn();
const respondFamilyMovieNight = vi.fn();
const preflightFamilyMovieNight = vi.fn();
const startFamilyMovieNight = vi.fn();
const finishFamilyMovieNight = vi.fn();

vi.mock("@/core/tv/family-cinema-api", () => ({
  createFamilyMovieNight: (input: Record<string, unknown>) => createFamilyMovieNight(input),
  respondFamilyMovieNight: (id: string, input: Record<string, unknown>) =>
    respondFamilyMovieNight(id, input),
  preflightFamilyMovieNight: (id: string) => preflightFamilyMovieNight(id),
  startFamilyMovieNight: (id: string) => startFamilyMovieNight(id),
  finishFamilyMovieNight: (id: string) => finishFamilyMovieNight(id),
}));

import { FamilyMovieNightDialog } from "./family-movie-night-dialog";

const BASE_SESSION = {
  session_id: "movie_1",
  space_id: "space_home",
  host_person_id: "alice",
  status: "voting",
  prompt: "今晚九点我和家人看电影",
  genre: "科幻",
  scheduled_for: "21:00",
  candidates: [
    {
      id: "m_arrival",
      title: "降临",
      year: 2016,
      genres: ["科幻"],
      rating: "PG-13",
      video_path: "/nas/arrival.hdr.mkv",
      subtitle_tracks: ["zh"],
      audio_tracks: ["eac3"],
      is_hdr: true,
      reason: "符合家庭共选类型与画质偏好",
    },
  ],
  selected_candidate: null,
  privacy_audit: {
    facts_consulted: 2,
    facts_denied: 1,
    redacted_private_facts: 1,
    kids_filter_applied: false,
  },
  preflight_report: null,
  showtime_verified: null,
  showtime_error: "",
  restore_verified: null,
};

describe("FamilyMovieNightDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createFamilyMovieNight.mockResolvedValue(BASE_SESSION);
    respondFamilyMovieNight.mockResolvedValue({
      ...BASE_SESSION,
      status: "confirmed",
      selected_candidate: BASE_SESSION.candidates[0],
    });
    preflightFamilyMovieNight.mockResolvedValue({
      ...BASE_SESSION,
      status: "preflight_ready",
      selected_candidate: BASE_SESSION.candidates[0],
      preflight_report: {
        checked_at: "2026-12-24T12:00:00Z",
        movie_title: "降临",
        subtitles_ready: true,
        audio_tracks_ready: true,
        picture_profile: "cinema_hdr_laser",
        hdr_passthrough_ready: true,
        audio_passthrough_ready: true,
        playback_label: "原画直出",
      },
    });
    startFamilyMovieNight.mockResolvedValue({
      ...BASE_SESSION,
      status: "playing",
      selected_candidate: BASE_SESSION.candidates[0],
      showtime_verified: true,
      showtime_error: "",
    });
    finishFamilyMovieNight.mockResolvedValue({
      ...BASE_SESSION,
      status: "finished",
      selected_candidate: BASE_SESSION.candidates[0],
      showtime_verified: true,
      restore_verified: true,
    });
  });

  it("walks create -> privacy audit -> confirm -> preflight -> verified start -> finish", async () => {
    render(
      <FamilyMovieNightDialog
        open
        onClose={() => undefined}
        catalogItems={[]}
      />,
    );

    fireEvent.click(screen.getByTestId("btn-create-movie-night"));
    await waitFor(() => {
      expect(screen.getByTestId("movie-night-privacy-audit")).toHaveTextContent("脱敏保护 1 条私密记录");
      expect(screen.getByText("降临")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "确认选择" }));
    await waitFor(() => {
      expect(respondFamilyMovieNight).toHaveBeenCalledWith("movie_1", {
        person_id: "alice",
        action: "confirm",
        candidate_id: "m_arrival",
      });
    });

    fireEvent.click(screen.getByTestId("btn-movie-preflight"));
    await waitFor(() => {
      expect(screen.getByTestId("movie-night-preflight-report")).toHaveTextContent(
        "cinema_hdr_laser",
      );
    });

    fireEvent.click(screen.getByTestId("btn-movie-start"));
    await waitFor(() => {
      expect(screen.getByTestId("movie-night-verified-playing")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("btn-movie-finish"));
    await waitFor(() => {
      expect(screen.getByText("观影已结束，客厅环境已恢复。")).toBeInTheDocument();
    });
  });
});
