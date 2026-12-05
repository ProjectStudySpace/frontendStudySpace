/**
 * Abandoning an intensive session must return cleanly to CONFIG, reset timer
 * and session UI state, refresh the session list, and surface the backend
 * abandon acknowledgement (XP lost / message) without crashing into RESULTS.
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntensiveStudy from "../../../pages/IntensiveStudy";
import type { IntensiveError } from "../api/errors";
import {
  PomodoroStatus,
  type IntensiveResumeSnapshot,
  type PomodoroBlock,
  type ResumePhase,
} from "../../../types/intensiveSessions";

const mockT = (key: string) => key;
const mockTranslation = { t: mockT, i18n: { language: "en" } };

vi.mock("react-i18next", () => ({
  useTranslation: () => mockTranslation,
}));

vi.mock("react-router", () => ({
  useNavigate: () => vi.fn(),
}));

const hook = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const timer = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("../../../../hooks/useIntensiveSessions", () => ({
  useIntensiveSessions: () => hook.current,
}));

vi.mock("../../../../hooks/usePomodoroTimer", () => ({
  usePomodoroTimer: () => timer.current,
}));

vi.mock("../api/sessionBadges", () => ({
  loadSessionBadges: vi.fn(async () => []),
}));

vi.mock("../../../../hooks/useTopics", () => ({
  useTopics: () => ({ topics: [], fetchUserTopics: vi.fn(), loading: false }),
}));

const SESSION = {
  id: 1,
  userId: 10,
  status: PomodoroStatus.ACTIVE,
  totalCards: 8,
  completedCards: 2,
  pomodoroBlocks: [],
  sessionCards: [],
};

function block(overrides: Partial<PomodoroBlock> = {}): PomodoroBlock {
  return {
    id: 11,
    sessionId: 1,
    blockNumber: 1,
    status: PomodoroStatus.ACTIVE,
    durationMinutes: 25,
    ...overrides,
  } as PomodoroBlock;
}

function snapshot(phase: ResumePhase): IntensiveResumeSnapshot {
  return {
    session: SESSION,
    block: phase === "ACTIVE" || phase === "BREAK" ? block() : null,
    card: null,
    phase,
    timer: null,
  } as unknown as IntensiveResumeSnapshot;
}

function abandonError(message: string): IntensiveError {
  return {
    kind: "network",
    message,
    status: null,
    code: null,
    path: null,
    method: null,
    raw: null,
  };
}

let root: Root | null = null;
let container: HTMLDivElement;

function installHook() {
  hook.current = {
    sessions: [],
    currentSession: SESSION,
    sessionTotalBlocks: 2,
    currentPomodoro: block(),
    currentCard: null,
    loading: false,
    error: null,
    createSession: vi.fn(),
    fetchSessions: vi.fn(async () => {}),
    fetchSessionDetail: vi.fn(),
    startSession: vi.fn(),
    pauseSession: vi.fn(),
    abandonSession: vi.fn(),
    getAbandonInfo: vi.fn(async () => ({
      canAbandon: true,
      xpToLose: 120,
      completedCards: 2,
      totalCards: 8,
      message: "Perderás 120 XP al abandonar",
    })),
    completeSession: vi.fn(),
    retryCompleteSession: vi.fn(),
    retryAbandonSession: vi.fn(),
    getActiveSession: vi.fn(async () => ({ id: 1 })),
    rehydrateSession: vi.fn(),
    reloadSession: vi.fn(),
    resumeFromPause: vi.fn(),
    startPomodoro: vi.fn(),
    completePomodoro: vi.fn(),
    endBreak: vi.fn(),
    skipBreak: vi.fn(),
    getNextCard: vi.fn(),
    completeCard: vi.fn(),
    clearError: vi.fn(),
  };
}

function installTimer() {
  timer.current = {
    timeRemaining: 900,
    totalTime: 1500,
    phase: "WORK",
    blockNumber: 1,
    isRunning: true,
    completionTick: 0,
    transitionTo: vi.fn(),
    setBlockNumber: vi.fn(),
    setPhase: vi.fn(),
    pause: vi.fn(),
    reset: vi.fn(),
    syncWithBackend: vi.fn(),
  };
}

const fn = (name: string) => hook.current[name] as ReturnType<typeof vi.fn>;
const timerFn = (name: string) =>
  timer.current[name] as ReturnType<typeof vi.fn>;

function text(): string {
  return container.textContent ?? "";
}

function findButton(label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(label),
  );
}

async function click(label: string) {
  const button = findButton(label);
  if (!button) {
    throw new Error(`No button labelled ${label}`);
  }
  await act(async () => {
    button.click();
  });
}

async function renderPage() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(React.createElement(IntensiveStudy));
  });
}

async function resumeInto(phase: ResumePhase) {
  fn("rehydrateSession").mockResolvedValue(snapshot(phase));
  await renderPage();
  await click("intensiveStudy.continueSession");
}

describe("IntensiveStudy abandon flow", () => {
  let confirmSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = "";
    installHook();
    installTimer();
    confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  afterEach(async () => {
    confirmSpy.mockRestore();
    if (root) {
      await act(async () => root?.unmount());
      root = null;
    }
    document.body.innerHTML = "";
  });

  it("returns to CONFIG, resets timer, refreshes sessions, and shows XP lost after abandoning from PAUSED", async () => {
    await resumeInto("PAUSED");
    fn("fetchSessions").mockClear();
    fn("abandonSession").mockImplementation(async () => {
      // Mirrors hooks/useIntensiveSessions.ts:631 clearing currentSession on abandon
      hook.current.currentSession = null;
      return {
        status: "success",
        data: { xpLost: 120, message: "Sesión abandonada" },
        snapshot: null,
      };
    });

    await click("intensiveStudy.abandonSession");

    expect(fn("getAbandonInfo")).toHaveBeenCalledWith(1);
    expect(fn("abandonSession")).toHaveBeenCalledWith(1);
    expect(timerFn("pause")).toHaveBeenCalled();
    expect(timerFn("reset")).toHaveBeenCalled();
    expect(fn("fetchSessions")).toHaveBeenCalledTimes(1);
    expect(text()).toContain("intensiveStudy.configureSession");
    expect(text()).not.toContain("intensiveStudy.sessionCompleted");

    const notice = container.querySelector('[role="status"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain("Sesión abandonada");
    expect(notice?.textContent).toContain("-120 XP");
  });

  it("stays in READY and skips abandon when the user cancels confirmation", async () => {
    confirmSpy.mockReturnValue(false);
    await resumeInto("READY");
    timerFn("pause").mockClear();

    await click("intensiveStudy.abandonSession");

    expect(fn("getAbandonInfo")).toHaveBeenCalledWith(1);
    expect(fn("abandonSession")).not.toHaveBeenCalled();
    expect(timerFn("pause")).not.toHaveBeenCalled();
    expect(timerFn("reset")).not.toHaveBeenCalled();
    expect(text()).toContain("intensiveStudy.sessionReady");
  });

  it("keeps PAUSED on failed abandon and retries via retryAbandonSession without re-confirming", async () => {
    await resumeInto("PAUSED");
    timerFn("pause").mockClear();
    fn("abandonSession").mockResolvedValue({
      status: "failed",
      error: abandonError("Sin conexión al abandonar"),
    });
    fn("retryAbandonSession").mockImplementation(async () => {
      hook.current.currentSession = null;
      return {
        status: "success",
        data: { xpLost: null, message: null },
        snapshot: null,
      };
    });

    await click("intensiveStudy.abandonSession");

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(timerFn("pause")).not.toHaveBeenCalled();
    expect(text()).toContain("intensiveStudy.sessionPaused");
    expect(text()).toContain("Sin conexión al abandonar");

    fn("fetchSessions").mockClear();
    await click("intensiveStudy.retryCommand");

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(fn("retryAbandonSession")).toHaveBeenCalledWith(1);
    expect(timerFn("reset")).toHaveBeenCalled();
    expect(fn("fetchSessions")).toHaveBeenCalledTimes(1);
    expect(text()).toContain("intensiveStudy.configureSession");

    const notice = container.querySelector('[role="status"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain("intensiveStudy.abandon.completed");
    expect(notice?.textContent).not.toContain("null");
  });

  it("surfaces XP lost and lets the user dismiss the notice when abandoning from the CONFIG banner", async () => {
    await renderPage();
    fn("fetchSessions").mockClear();
    fn("abandonSession").mockResolvedValue({
      status: "success",
      data: { xpLost: 45, message: "Sesión activa abandonada" },
      snapshot: null,
    });

    await click("intensiveStudy.abandonSession");

    expect(fn("abandonSession")).toHaveBeenCalledWith(1);
    expect(fn("fetchSessions")).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain("intensiveStudy.activeSessionTitle");

    const notice = container.querySelector('[role="status"]');
    expect(notice?.textContent).toContain("Sesión activa abandonada");
    expect(notice?.textContent).toContain("-45 XP");

    await click("intensiveStudy.dismissError");
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});
