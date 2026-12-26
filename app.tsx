import { useEffect, useRef } from "react";
import {
  definePluginApp,
  experimental_useSidebarThreads,
  useBbNavigate,
  useRpc,
  useSettings,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { rpcContract } from "./server";

const TITLE_STYLE_ATTR = "data-bb-plugin-project-kit-title";
const TASKS_STYLE_ATTR = "data-bb-plugin-project-kit-tasks";
const TASKS_BUTTON_ATTR = "data-project-kit-tasks-btn";

function tasksPanelHref(subPath: string): string {
  const encodedSubPath = subPath
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const base = `/plugins/tasks/tasks`;
  return encodedSubPath.length > 0 ? `${base}/${encodedSubPath}` : base;
}

const TASKS_BUTTON_CSS = `
  button[${TASKS_BUTTON_ATTR}] {
    position: relative;
    margin: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background-color: transparent;
    color: var(--subtle-foreground);
    cursor: pointer;
    outline: none;
    transition: background-color 120ms ease, color 120ms ease;
  }
  button[${TASKS_BUTTON_ATTR}]:hover {
    background-color: var(--state-hover);
    color: var(--muted-foreground);
  }
  button[${TASKS_BUTTON_ATTR}]:active {
    background-color: var(--state-active);
  }
  button[${TASKS_BUTTON_ATTR}]:focus-visible {
    box-shadow: 0 0 0 2px var(--sidebar-ring, var(--ring, currentColor));
  }
  button[${TASKS_BUTTON_ATTR}] > svg {
    width: 16px;
    height: 16px;
    flex: none;
    pointer-events: none;
  }
  @media (max-width: 768px) and (pointer: coarse) {
    button[${TASKS_BUTTON_ATTR}] {
      width: 32px;
      height: 36px;
    }
    button[${TASKS_BUTTON_ATTR}] > svg {
      width: 20px;
      height: 20px;
    }
  }
`;

const KANBAN_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 7v7"/><path d="M12 7v4"/><path d="M16 7v9"/></svg>';

function isBusyThread(thread: PluginSidebarThread): boolean {
  return (
    thread.status === "active" || thread.status === "starting" || thread.status === "pending"
  );
}

function pickLatestThreadId(
  projectEl: Element,
  projectId: string,
  allThreads: readonly PluginSidebarThread[],
): string | null {
  // When the project is expanded in the sidebar, pick the visually first thread row.
  const firstDomThread = projectEl.querySelector<HTMLAnchorElement>("a[data-sidebar-thread-id]");
  const domThreadId = firstDomThread?.getAttribute("data-sidebar-thread-id");
  if (domThreadId) return domThreadId;

  // When the project is collapsed, pick the latest active thread from sidebar state.
  const candidates = allThreads.filter(
    (thread) => thread.projectId === projectId && !thread.isHidden && !thread.isArchived,
  );
  if (candidates.length === 0) return null;

  const rootUnpinned = candidates.filter(
    (thread) => thread.parentThreadId === null && !thread.isPinned,
  );
  const pool =
    rootUnpinned.length > 0
      ? rootUnpinned
      : candidates.filter((thread) => thread.parentThreadId === null);
  const finalPool = pool.length > 0 ? pool : candidates;

  const sorted = [...finalPool].sort((a, b) => {
    const busyDiff = Number(isBusyThread(b)) - Number(isBusyThread(a));
    if (busyDiff !== 0) return busyDiff;
    const updatedDiff = (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    if (updatedDiff !== 0) return updatedDiff;
    return (b.createdAt ?? 0) - (a.createdAt ?? 0);
  });

  return sorted[0]?.id ?? null;
}

function createTasksButton(): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute(TASKS_BUTTON_ATTR, "");
  button.setAttribute("aria-label", "Open Tasks board");
  button.title = "Open Tasks board";
  button.innerHTML = KANBAN_ICON_SVG;
  return button;
}

function syncTasksButtons(root: ParentNode): void {
  const projects = root.querySelectorAll<HTMLElement>("[data-sidebar-project-id]");
  for (const projectEl of projects) {
    const controls = projectEl.querySelector<HTMLElement>("[data-sidebar-row-controls]");
    if (!controls) continue;
    if (controls.closest("[data-sidebar-project-id]") !== projectEl) continue;

    const newThreadButton = controls.querySelector<HTMLButtonElement>(
      'button[aria-label^="New thread in "]',
    );
    if (!newThreadButton) continue;
    if (controls.querySelector(`button[${TASKS_BUTTON_ATTR}]`)) continue;

    controls.insertBefore(createTasksButton(), newThreadButton);
  }
}

function ProjectKitOverlay() {
  const { threads } = experimental_useSidebarThreads();
  const navigate = useBbNavigate();
  const rpc = useRpc<typeof rpcContract>();
  const settings = useSettings();

  const enabled = settings.values?.openLatestThreadOnTitleClick !== false;
  const threadsRef = useRef<readonly PluginSidebarThread[]>(threads);
  threadsRef.current = threads;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  const openingTasksRef = useRef(false);
  const tasksLinkRef = useRef<HTMLAnchorElement | null>(null);

  const openTasksPanel = (href: string) => {
    const link = tasksLinkRef.current;
    if (!link) {
      window.location.assign(href);
      return;
    }
    link.setAttribute("href", href);
    link.click();
  };

  // Click on the project title opens its latest thread.
  useEffect(() => {
    if (!enabled) return;

    const style = document.createElement("style");
    style.setAttribute(TITLE_STYLE_ATTR, "true");
    style.textContent = `
      [data-sidebar-project-id] [data-sidebar-rename-row] span.truncate[title] {
        cursor: pointer;
      }
      [data-sidebar-project-id] [data-sidebar-rename-row] span.truncate[title]:hover {
        text-decoration: underline;
        text-underline-offset: 2px;
      }
    `;
    document.head.appendChild(style);

    const onClickCapture = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      if (!(event.target instanceof Element)) return;

      // Never intercept chevron, action buttons, thread links, or rename inputs.
      if (
        event.target.closest(
          'button, a, input, textarea, [role="menuitem"], [data-sidebar-rename-anchor]',
        )
      ) {
        return;
      }

      const projectEl = event.target.closest("[data-sidebar-project-id]");
      if (!projectEl) return;

      const titleSpan = event.target.closest("span.truncate[title]");
      if (!titleSpan || !projectEl.contains(titleSpan)) return;

      // Ensure this span is the project header title (sibling of the collapse chevron button).
      const headerFlex = titleSpan.parentElement;
      if (!headerFlex || !headerFlex.querySelector("button[data-sidebar-rename-anchor]")) {
        return;
      }

      const projectId = projectEl.getAttribute("data-sidebar-project-id");
      if (!projectId) return;

      const threadId = pickLatestThreadId(projectEl, projectId, threadsRef.current);
      if (!threadId) return;

      event.preventDefault();
      event.stopPropagation();
      navigateRef.current.toThread(threadId);
    };

    document.addEventListener("click", onClickCapture, true);
    return () => {
      document.removeEventListener("click", onClickCapture, true);
      style.remove();
    };
  }, [enabled]);

  // Tasks button in every project header, placed left of the New thread button.
  useEffect(() => {
    const style = document.createElement("style");
    style.setAttribute(TASKS_STYLE_ATTR, "true");
    style.textContent = TASKS_BUTTON_CSS;
    document.head.appendChild(style);

    const openTasksForProject = async (bbProjectId: string) => {
      if (openingTasksRef.current) return;
      openingTasksRef.current = true;
      try {
        const result = await rpcRef.current.call("tasksProject", { bbProjectId });
        if (result.trackerProjectId) {
          openTasksPanel(tasksPanelHref(`${result.trackerProjectId}?view=board`));
          return;
        }
        toast.message("No Tasks project is linked to this project yet.", {
          description: `Link one with: bb tasks project update <PREFIX> --link-bb-project ${bbProjectId}`,
        });
        openTasksPanel(tasksPanelHref("all"));
      } catch (error) {
        toast.error("Could not open Tasks", {
          description: error instanceof Error ? error.message : String(error),
        });
      } finally {
        openingTasksRef.current = false;
      }
    };

    let frame: number | null = null;
    const scheduleSync = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        syncTasksButtons(document);
      });
    };

    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, { childList: true, subtree: true });
    syncTasksButtons(document);
    scheduleSync();

    const onClickCapture = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>(`button[${TASKS_BUTTON_ATTR}]`);
      if (!button) return;

      event.preventDefault();
      event.stopPropagation();

      const projectEl = button.closest("[data-sidebar-project-id]");
      const projectId = projectEl?.getAttribute("data-sidebar-project-id");
      if (projectId) void openTasksForProject(projectId);
    };

    document.addEventListener("click", onClickCapture, true);
    return () => {
      document.removeEventListener("click", onClickCapture, true);
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      document.querySelectorAll(`button[${TASKS_BUTTON_ATTR}]`).forEach((node) => node.remove());
      style.remove();
    };
  }, []);

  // Hidden anchor so BB's router handles navigation to the Tasks plugin panel.
  return <a ref={tasksLinkRef} style={{ display: "none" }} aria-hidden="true" tabIndex={-1} />;
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({
    id: "project-title-click",
    component: ProjectKitOverlay,
  });
});
