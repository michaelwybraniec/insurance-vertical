import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type CompanyCatalog, type CompanyId } from './api';
import { demoDispatch, sleep } from './guided-demo-bus';

const AUTO_START_SEC = 3;

type Props = {
  companyId: CompanyId;
  catalog: CompanyCatalog | null;
  onHome: () => void;
  onDocs: () => void;
  onEnrolView: () => void;
  onCollapseEvidence: () => void;
  onSplitEvidence: () => void;
  /** Fraction of workspace width for the right column (0–1). */
  onSetEvidenceFraction: (fraction: number) => void;
  onRefresh: () => Promise<void>;
  onFlash: (msg: string) => void;
  onError: (msg: string | null) => void;
};

type CursorState = {
  x: number;
  y: number;
  visible: boolean;
  clicking: boolean;
};

/**
 * Docs pages after Start (01) — the deck already opens on slide 1.
 * Drive via docs-go bus (one flip each) — no DOM double-click.
 */
const DOC_BEATS: Array<{ pageId: string; label: string; flash: string }> = [
  {
    pageId: 'guide-02',
    label: 'architecture',
    flash: 'Docs 02 · Architecture',
  },
  {
    pageId: 'guide-03',
    label: 'statuses',
    flash: 'Docs 03 · Statuses',
  },
  {
    pageId: 'guide-04',
    label: 'guarantees',
    flash: 'Docs 04 · Guarantees',
  },
  {
    pageId: 'guide-05',
    label: 'scope',
    flash: 'Docs 05 · Scope',
  },
  {
    pageId: 'guide-06',
    label: 'edges',
    flash: 'Docs 06 · Edges',
  },
  {
    pageId: 'guide-07',
    label: 'in cover',
    flash: 'Docs 07 · In Cover',
  },
];

async function waitUntilActive(
  companyId: string,
  enrolmentId: string,
  signal: AbortSignal,
): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const row = await api.getEnrolment(companyId, enrolmentId);
    if (row.status === 'Active') return;
    if (row.status === 'Failed' || row.status === 'Ended') {
      throw new Error(`Enrolment ended as ${row.status} before Covered`);
    }
    await sleep(400);
  }
  throw new Error('Timed out waiting for Covered');
}

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  await sleep(ms);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
}

function queryButton(label: string): HTMLElement | null {
  return (
    ([...document.querySelectorAll('button, [role="tab"], [role="button"]')].find((node) => {
      const el = node as HTMLElement;
      if (el.closest('.guided-demo-root')) return false;
      const text = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      return text.includes(label.toLowerCase());
    }) as HTMLElement | undefined) ?? null
  );
}

function waitForEl(
  finder: () => Element | null,
  signal: AbortSignal,
  tries = 50,
): Promise<Element> {
  return new Promise((resolve, reject) => {
    let n = 0;
    const tick = () => {
      if (signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const el = finder();
      if (el) {
        resolve(el);
        return;
      }
      n += 1;
      if (n >= tries) {
        reject(new Error('Could not find UI target for guided demo'));
        return;
      }
      window.setTimeout(tick, 120);
    };
    tick();
  });
}

function queryArchLayout(label: string): HTMLElement | null {
  return (
    ([...document.querySelectorAll('.arch-toolbar .log-chip, .impulse-arch-chrome .log-chip')].find(
      (node) => (node.textContent ?? '').trim().toLowerCase() === label.toLowerCase(),
    ) as HTMLElement | undefined) ?? null
  );
}

type DemoMode = 'intro' | 'running' | 'manual';

export function GuidedDemo({
  companyId,
  onHome,
  onDocs,
  onCollapseEvidence,
  onSplitEvidence,
  onSetEvidenceFraction,
  onRefresh,
  onFlash,
  onError,
}: Props) {
  const [mode, setMode] = useState<DemoMode>('intro');
  const [countdown, setCountdown] = useState(AUTO_START_SEC);
  const [cursor, setCursor] = useState<CursorState>({
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
    visible: false,
    clicking: false,
  });
  const abortRef = useRef<AbortController | null>(null);
  const cursorPos = useRef({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
  const startedRef = useRef(false);
  const autoUsedRef = useRef(false);
  const modeRef = useRef<DemoMode>('intro');
  modeRef.current = mode;

  const goManual = useCallback((flash?: string) => {
    abortRef.current?.abort();
    abortRef.current = null;
    autoUsedRef.current = true;
    startedRef.current = false;
    setCursor((c) => ({ ...c, visible: false, clicking: false }));
    setMode('manual');
    if (flash) onFlash(flash);
  }, [onFlash]);

  const stop = useCallback(() => {
    goManual('Tour stopped — click around freely.');
  }, [goManual]);

  const exploreMyself = useCallback(() => {
    goManual('Explore freely — start the tour anytime from the corner.');
  }, [goManual]);

  const moveCursorTo = useCallback(async (el: Element, signal: AbortSignal, pace: 'normal' | 'fast' = 'normal') => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + Math.min(r.height / 2, 22);
    const dist = Math.hypot(x - cursorPos.current.x, y - cursorPos.current.y);
    const duration =
      pace === 'fast'
        ? Math.min(280, Math.max(90, dist * 0.22))
        : Math.min(850, Math.max(280, dist * 0.48));
    el.scrollIntoView({ block: 'nearest', behavior: pace === 'fast' ? 'auto' : 'smooth', inline: 'nearest' });
    setCursor({ x, y, visible: true, clicking: false });
    cursorPos.current = { x, y };
    await pause(duration, signal);
  }, []);

  const clickEl = useCallback(
    async (el: Element, signal: AbortSignal, pace: 'normal' | 'fast' = 'normal') => {
      await moveCursorTo(el, signal, pace);
      setCursor((c) => ({ ...c, clicking: true }));
      await pause(pace === 'fast' ? 60 : 130, signal);
      if (typeof (el as HTMLElement).click === 'function') {
        (el as HTMLElement).click();
      } else {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      }
      await pause(pace === 'fast' ? 70 : 160, signal);
      setCursor((c) => ({ ...c, clicking: false }));
      await pause(pace === 'fast' ? 40 : 200, signal);
    },
    [moveCursorTo],
  );

  const run = useCallback(async () => {
    if (modeRef.current === 'running' || startedRef.current) return;
    startedRef.current = true;
    autoUsedRef.current = true;
    const ac = new AbortController();
    abortRef.current = ac;
    const { signal } = ac;
    setMode('running');
    setCountdown(0);
    onError(null);
    cursorPos.current = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    setCursor({
      x: cursorPos.current.x,
      y: cursorPos.current.y,
      visible: true,
      clicking: false,
    });

    try {
      // —— Docs deck first (already on 01 Start — flip 02→07 once each) ——
      onCollapseEvidence();
      onFlash('Docs 01 · Start — flipping 02→07…');
      const docsNav = await waitForEl(() => queryButton('docs'), signal);
      await moveCursorTo(docsNav, signal, 'fast');
      setCursor((c) => ({ ...c, clicking: true }));
      await pause(60, signal);
      onDocs(); // single navigation — do not also .click() the nav button
      await pause(70, signal);
      setCursor((c) => ({ ...c, clicking: false }));
      await waitForEl(() => document.querySelector('.guide-page-btn') as Element | null, signal);
      await pause(200, signal);

      for (const beat of DOC_BEATS) {
        onFlash(beat.flash);
        const pageBtn = await waitForEl(() => {
          const buttons = [...document.querySelectorAll('.guide-page-btn')];
          return (
            (buttons.find((n) => {
              const title = n.querySelector('.guide-page-title')?.textContent?.trim().toLowerCase();
              return title === beat.label;
            }) as HTMLElement | undefined) ?? null
          );
        }, signal);
        await moveCursorTo(pageBtn, signal, 'fast');
        setCursor((c) => ({ ...c, clicking: true }));
        await pause(50, signal);
        demoDispatch({ type: 'docs-go', pageId: beat.pageId });
        await pause(50, signal);
        setCursor((c) => ({ ...c, clicking: false }));
        await pause(180, signal);
      }

      // —— Cover: enrol ——
      onFlash('Switching to Cover — enrol someone…');
      const coverNav = await waitForEl(() => queryButton('cover'), signal);
      await moveCursorTo(coverNav, signal, 'fast');
      setCursor((c) => ({ ...c, clicking: true }));
      await pause(60, signal);
      onHome(); // single navigation — do not also .click() Cover
      await pause(70, signal);
      setCursor((c) => ({ ...c, clicking: false }));
      onCollapseEvidence();
      await api.resetDemo(companyId);
      await onRefresh();
      await pause(500, signal);

      const fresh = await api.getCompany(companyId);
      const employee =
        fresh.employees.find((e) => e.active && e.id === 'emp-a1') ??
        fresh.employees.find((e) => e.active);
      if (!employee || !fresh.plan) {
        throw new Error('No active employee / plan in catalog');
      }

      onFlash(`Enrol ${employee.name} on Santé Base…`);
      await clickEl(await waitForEl(() => queryButton('enrol employee'), signal), signal);
      onFlash('Submit enrolment → PendingExternal (202)…');
      await clickEl(await waitForEl(() => queryButton('submit enrolment'), signal), signal);

      let enrolmentId: string | null = null;
      for (let i = 0; i < 20 && !enrolmentId; i += 1) {
        const list = await api.listEnrolments(companyId, false);
        const row = list.items.find(
          (e) =>
            e.employeeId === employee.id &&
            (e.status === 'PendingExternal' || e.status === 'Active'),
        );
        if (row) enrolmentId = row.enrolmentId;
        else await pause(200, signal);
      }
      if (!enrolmentId) {
        const created = await api.enrol(
          companyId,
          {
            employeeId: employee.id,
            planId: fresh.plan.id,
            coverage: 'collective',
            effectiveFrom: '2026-04-01',
          },
          `guided-demo-${companyId}-${employee.id}-${Date.now()}`,
        );
        enrolmentId = created.enrolmentId;
      }

      onFlash('Waiting on carrier — Pending → Covered…');
      onHome();
      await waitUntilActive(companyId, enrolmentId, signal);
      await onRefresh();
      await pause(700, signal);

      const covered = [...document.querySelectorAll('.person-card')].find((n) =>
        /covered/i.test(n.textContent ?? ''),
      ) as HTMLElement | undefined;
      if (covered) {
        await moveCursorTo(covered, signal);
        await pause(800, signal);
      }

      // —— Split view: Cover stays visible; Architecture gets the stage ——
      onFlash('Opening Architecture beside Cover…');
      onSplitEvidence();
      await pause(350, signal);
      const archTab = await waitForEl(
        () =>
          ([...document.querySelectorAll('.log-tabs [role="tab"]')].find((n) =>
            /^architecture$/i.test((n.textContent ?? '').trim()),
          ) as HTMLElement | null),
        signal,
      );
      await moveCursorTo(archTab, signal);
      setCursor((c) => ({ ...c, clicking: true }));
      await pause(100, signal);
      demoDispatch({ type: 'rail-tab', tab: 'architecture' });
      await pause(120, signal);
      setCursor((c) => ({ ...c, clicking: false }));
      await waitForEl(
        () => document.querySelector('.arch-edge[data-id="e-command"]') as Element | null,
        signal,
        60,
      );

      // Give the map room, then Play immediately — layouts after play starts.
      onFlash('Widen the map…');
      const resizer = await waitForEl(
        () => document.querySelector('.workspace-resizer') as HTMLElement | null,
        signal,
      );
      await moveCursorTo(resizer, signal);
      setCursor((c) => ({ ...c, clicking: true }));
      await pause(80, signal);
      {
        const startX = cursorPos.current.x;
        const startY = cursorPos.current.y;
        const fromFrac = 0.58;
        const toFrac = 0.78;
        const steps = 10;
        for (let i = 1; i <= steps; i += 1) {
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const t = i / steps;
          const x = startX - 100 * t;
          setCursor({ x, y: startY, visible: true, clicking: true });
          cursorPos.current = { x, y: startY };
          onSetEvidenceFraction(fromFrac + (toFrac - fromFrac) * t);
          await pause(35, signal);
        }
      }
      setCursor((c) => ({ ...c, clicking: false }));
      await pause(280, signal);

      demoDispatch({ type: 'arch-zoom', factor: 1.4 });
      await pause(280, signal);

      onFlash('Play the enrol story on the map…');
      const playBtn = await waitForEl(
        () => document.querySelector('.arch-player-btn[aria-label="Play"]') as HTMLElement | null,
        signal,
      );
      await moveCursorTo(playBtn, signal);
      setCursor((c) => ({ ...c, clicking: true }));
      await pause(110, signal);
      demoDispatch({ type: 'arch-play', rate: 1.6 });
      await pause(140, signal);
      setCursor((c) => ({ ...c, clicking: false }));
      await pause(1800, signal);

      onFlash('Layout · Force — same hops, live physics…');
      await clickEl(await waitForEl(() => queryArchLayout('Force'), signal), signal);
      await pause(1600, signal);

      onFlash('Layout · By context — zones lined up…');
      await clickEl(await waitForEl(() => queryArchLayout('By context'), signal), signal);
      await pause(1500, signal);

      // Quick Logs peek (keep it short).
      onFlash('Logs — one glance at EnrolEmployee…');
      await clickEl(
        await waitForEl(
          () =>
            ([...document.querySelectorAll('.log-tabs [role="tab"]')].find((n) =>
              /^logs$/i.test((n.textContent ?? '').trim()),
            ) as HTMLElement | null),
          signal,
        ),
        signal,
        'fast',
      );
      const enrolLog = await waitForEl(
        () =>
          ([...document.querySelectorAll('.dev-line')].find((n) =>
            /EnrolEmployee/i.test(n.textContent ?? ''),
          ) as HTMLElement | null),
        signal,
      ).catch(() => null);
      if (enrolLog) {
        await clickEl(enrolLog, signal, 'fast');
        await pause(700, signal);
      } else {
        await pause(400, signal);
      }

      // Back to Architecture, pull out to the full graph, then Cards.
      onFlash('Back to Architecture — dezoom the whole graph…');
      demoDispatch({ type: 'rail-tab', tab: 'architecture' });
      await waitForEl(
        () => document.querySelector('.arch-edge[data-id="e-command"]') as Element | null,
        signal,
        40,
      ).catch(() => null);
      await pause(350, signal);
      demoDispatch({ type: 'arch-zoom', factor: 0.62 });
      await pause(900, signal);

      onFlash('Cards — open a few impulses…');
      demoDispatch({ type: 'rail-tab', tab: 'evidence' });
      await pause(400, signal);
      const impulseCards = [...document.querySelectorAll('.impulse-list .impulse')].slice(
        0,
        3,
      ) as HTMLElement[];
      for (const card of impulseCards) {
        await clickEl(card, signal, 'fast');
        await pause(750, signal);
        const closeBtn = document.querySelector(
          '.impulse-cover-close',
        ) as HTMLElement | null;
        if (closeBtn) {
          await clickEl(closeBtn, signal, 'fast');
          await pause(280, signal);
        }
      }

      onFlash('Tour done — click around freely, or replay from the corner.');
      await pause(1200, signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        // stop() / exploreMyself already moved to manual + flashed.
      } else {
        const message = err instanceof Error ? err.message : String(err);
        onError(message);
        await sleep(1600);
      }
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setCursor((c) => ({ ...c, visible: false, clicking: false }));
      startedRef.current = false;
      // Keep manual if user stopped; otherwise land in manual so the overlay never blocks clicks.
      if (modeRef.current === 'running') setMode('manual');
    }
  }, [
    companyId,
    onHome,
    onDocs,
    onCollapseEvidence,
    onSplitEvidence,
    onSetEvidenceFraction,
    onRefresh,
    onFlash,
    onError,
    clickEl,
    moveCursorTo,
  ]);

  const runRef = useRef(run);
  runRef.current = run;

  // Auto-start once after AUTO_START_SEC unless the visitor skips or starts sooner.
  useEffect(() => {
    if (mode !== 'intro' || autoUsedRef.current) return;
    setCountdown(AUTO_START_SEC);
    const startedAt = Date.now();
    const tick = window.setInterval(() => {
      if (autoUsedRef.current || modeRef.current !== 'intro') {
        window.clearInterval(tick);
        return;
      }
      const left = Math.max(
        0,
        AUTO_START_SEC - Math.floor((Date.now() - startedAt) / 1000),
      );
      setCountdown(left);
      if (left <= 0) {
        window.clearInterval(tick);
        autoUsedRef.current = true;
        void runRef.current();
      }
    }, 250);
    return () => window.clearInterval(tick);
  }, [mode]);

  // Escape stops the tour (or dismisses the intro) so the product is clickable.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (modeRef.current === 'running') stop();
      else if (modeRef.current === 'intro') exploreMyself();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stop, exploreMyself]);

  return (
    <div className="guided-demo-root">
      {mode === 'intro' && (
        <div className="guided-demo-start">
          <div className="guided-demo-start-bg" aria-hidden />
          <div className="guided-demo-hero">
            <p className="guided-demo-hello">Hello</p>
            <h2 className="guided-demo-hero-title">MutuelleFit guided tour</h2>
            <p className="guided-demo-hero-lead">
              A cursor will walk the product for you: Docs → enrol until Covered → Architecture play
              → Cards — so you see enrol → wait → payslip without guessing where to click.
            </p>
            <button type="button" className="btn guided-demo-launch" onClick={() => void run()}>
              Start guided tour
            </button>
            <button
              type="button"
              className="btn secondary guided-demo-skip"
              onClick={exploreMyself}
            >
              Explore myself
            </button>
            <p className="guided-demo-auto" aria-live="polite">
              Starts automatically in <strong>{countdown}s</strong> · Esc to skip
            </p>
          </div>
        </div>
      )}

      {mode === 'running' && (
        <>
          {cursor.visible && (
            <div
              className={`guided-demo-cursor${cursor.clicking ? ' is-clicking' : ''}`}
              style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }}
              aria-hidden
            >
              <svg width="48" height="48" viewBox="0 0 24 24">
                <path
                  d="M5 3l1.5 16.5L11 14l3.5 7 2-1-3.5-7H19L5 3z"
                  fill="var(--ink)"
                  stroke="#f6faf8"
                  strokeWidth="1.1"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          )}
          <button type="button" className="btn secondary compact guided-demo-stop" onClick={stop}>
            Stop tour · click freely
          </button>
        </>
      )}

      {mode === 'manual' && (
        <button
          type="button"
          className="btn secondary compact guided-demo-replay"
          onClick={() => void run()}
        >
          Replay tour
        </button>
      )}
    </div>
  );
}
