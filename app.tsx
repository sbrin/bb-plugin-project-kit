import { useEffect, useRef } from "react";
import {
  definePluginApp,
  experimental_useSidebarThreads,
  useBbNavigate,
  useSettings,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";

const STYLE_ATTR = "data-bb-plugin-project-activity-sort";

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

function ProjectTitleClickHandler() {
  const { threads } = experimental_useSidebarThreads();
  const navigate = useBbNavigate();
  const settings = useSettings();

  const enabled = settings.values?.openLatestThreadOnTitleClick !== false;
  const threadsRef = useRef<readonly PluginSidebarThread[]>(threads);
  threadsRef.current = threads;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!enabled) return;

    const style = document.createElement("style");
    style.setAttribute(STYLE_ATTR, "true");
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

  return null;
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({
    id: "project-title-click",
    component: ProjectTitleClickHandler,
  });
});
