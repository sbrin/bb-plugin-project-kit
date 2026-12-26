import { cliCommand, defineCli, defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const listPreferencesOutputSchema = z.object({
  preferences: z.object({
    sectionOrder: z.array(z.string()),
  }),
});

const setPreferenceOutputSchema = z.object({
  key: z.string(),
  value: z.unknown(),
});

const tasksProjectsOutputSchema = z.object({
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      prefix: z.string(),
      linkedBbProjectId: z.string().nullable(),
    }),
  ),
});

export const rpcContract = defineRpcContract({
  tasksProject: {
    input: z.object({ bbProjectId: z.string().min(1) }).strict(),
    output: z.object({
      trackerProjectId: z.string().nullable(),
      trackerProjectName: z.string().nullable(),
      trackerProjectPrefix: z.string().nullable(),
    }),
  },
});

function toEpochMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function buildBumpedOrder(currentOrder: readonly string[], projectId: string): string[] {
  const target = `project:${projectId}`;
  const withoutTarget = currentOrder.filter((item) => item !== target);
  if (withoutTarget[0] === "pinned") {
    return ["pinned", target, ...withoutTarget.slice(1)];
  }
  return [target, ...withoutTarget];
}

function buildReconciledOrder(
  currentOrder: readonly string[],
  sortedProjectIds: readonly string[],
): string[] {
  const hasPinned = currentOrder.includes("pinned");
  const otherSections = currentOrder.filter(
    (item) => item !== "pinned" && item !== "projects" && !item.startsWith("project:"),
  );
  const projectEntries = sortedProjectIds.map((id) => `project:${id}`);
  const result: string[] = [];
  if (hasPinned) result.push("pinned");
  result.push(...projectEntries);
  if (otherSections.length > 0) {
    result.push(...otherSections);
  } else {
    result.push("threads");
  }
  return result;
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    autoSortProjects: {
      type: "boolean",
      label: "Auto-sort projects by latest activity",
      default: true,
    },
    openLatestThreadOnTitleClick: {
      type: "boolean",
      label: "Open latest thread when clicking a project title",
      default: true,
    },
  });

  bb.rpc.register(rpcContract, {
    async tasksProject({ bbProjectId }) {
      const { projects } = await bb.sdk.plugins.callRpc({
        pluginId: "tasks",
        method: "listProjects",
        input: {},
        outputSchema: tasksProjectsOutputSchema,
      });
      const linked = projects.find((project) => project.linkedBbProjectId === bbProjectId);
      return {
        trackerProjectId: linked?.id ?? null,
        trackerProjectName: linked?.name ?? null,
        trackerProjectPrefix: linked?.prefix ?? null,
      };
    },
  });

  let disposed = false;
  let workQueue: Promise<void> = Promise.resolve();

  function enqueue(label: string, task: () => Promise<void>): Promise<void> {
    workQueue = workQueue
      .then(async () => {
        if (disposed) return;
        await task();
      })
      .catch((error: unknown) => {
        bb.log.warn(`${label} failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    return workQueue;
  }

  async function readSectionOrder(): Promise<string[]> {
    const response = await bb.sdk.plugins.callRpc({
      pluginId: "thread-list",
      method: "listPreferences",
      input: null,
      outputSchema: listPreferencesOutputSchema,
    });
    return response.preferences.sectionOrder;
  }

  async function writeSectionOrder(nextOrder: string[]): Promise<void> {
    await bb.sdk.plugins.callRpc({
      pluginId: "thread-list",
      method: "setPreference",
      input: {
        key: "sectionOrder",
        value: nextOrder,
      },
      outputSchema: setPreferenceOutputSchema,
    });
  }

  async function bumpProject(projectId: string | null | undefined): Promise<void> {
    if (!projectId) return;
    const { autoSortProjects } = await settings.get();
    if (!autoSortProjects) return;

    const projects = await bb.sdk.projects.list();
    if (!projects.some((project) => project.id === projectId)) {
      return;
    }

    const currentOrder = await readSectionOrder();
    const nextOrder = buildBumpedOrder(currentOrder, projectId);
    if (arraysEqual(currentOrder, nextOrder)) return;

    await writeSectionOrder(nextOrder);
    bb.log.debug(`bumped project ${projectId} to top`);
  }

  async function reconcileAllProjects(): Promise<number> {
    const { autoSortProjects } = await settings.get();
    if (!autoSortProjects) return 0;

    const [projects, threads, currentOrder] = await Promise.all([
      bb.sdk.projects.list(),
      bb.sdk.threads.list({ archived: false, limit: 500 }),
      readSectionOrder(),
    ]);

    const latestByProject = new Map<string, number>();
    for (const project of projects) {
      const record = project as unknown as Record<string, unknown>;
      const baseTs = Math.max(toEpochMs(record.updatedAt), toEpochMs(record.createdAt));
      latestByProject.set(project.id, baseTs);
    }

    for (const thread of threads) {
      if (thread.visibility === "hidden") continue;
      if (!latestByProject.has(thread.projectId)) continue;
      const record = thread as unknown as Record<string, unknown>;
      const threadTs = Math.max(toEpochMs(record.updatedAt), toEpochMs(record.createdAt));
      const prev = latestByProject.get(thread.projectId) ?? 0;
      if (threadTs > prev) {
        latestByProject.set(thread.projectId, threadTs);
      }
    }

    const sortedProjectIds = [...projects]
      .sort((a, b) => (latestByProject.get(b.id) ?? 0) - (latestByProject.get(a.id) ?? 0))
      .map((project) => project.id);

    const nextOrder = buildReconciledOrder(currentOrder, sortedProjectIds);
    if (!arraysEqual(currentOrder, nextOrder)) {
      await writeSectionOrder(nextOrder);
      bb.log.info(`reconciled sidebar order for ${sortedProjectIds.length} projects`);
    }
    return sortedProjectIds.length;
  }

  function handleThreadActivity(thread: { projectId: string; visibility?: string }) {
    if (thread.visibility === "hidden") return;
    void enqueue(`bump(${thread.projectId})`, () => bumpProject(thread.projectId));
  }

  bb.events.on("thread.created", ({ thread }) => handleThreadActivity(thread));
  bb.events.on("thread.active", ({ thread }) => handleThreadActivity(thread));
  bb.events.on("thread.idle", ({ thread }) => handleThreadActivity(thread));
  bb.events.on("thread.failed", ({ thread }) => handleThreadActivity(thread));
  bb.events.on("interaction.pending", ({ thread }) => handleThreadActivity(thread));
  bb.events.on("experimental_thread.events", ({ thread }) => handleThreadActivity(thread));

  let unsubscribeProjects: (() => void) | null = null;
  try {
    unsubscribeProjects = bb.sdk.subscribe({
      event: "project:changed",
      callback: (msg) => {
        if (msg.changes.includes("project-created") && msg.id) {
          void enqueue(`bump-created(${msg.id})`, () => bumpProject(msg.id));
        }
      },
    });
  } catch (error) {
    bb.log.warn(
      `could not subscribe to project:changed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  settings.onChange((next, prev) => {
    if (next.autoSortProjects && !prev.autoSortProjects) {
      void enqueue("reconcile-on-enable", async () => {
        await reconcileAllProjects();
      });
    }
  });

  bb.cli.register(
    defineCli({
      name: bb.pluginId,
      summary: "Project Kit: sort projects by activity and open project Tasks",
      commands: {
        sort: cliCommand({
          summary: "Immediately sort all sidebar projects by latest activity",
          async run() {
            const count = await reconcileAllProjects();
            return {
              exitCode: 0,
              stdout: `Sorted ${count} projects by latest activity.`,
            };
          },
        }),
      },
    }),
  );

  bb.onDispose(() => {
    disposed = true;
    unsubscribeProjects?.();
    unsubscribeProjects = null;
  });

  // Initial sort on load (non-blocking).
  void enqueue("initial-reconcile", async () => {
    await reconcileAllProjects();
  });

  bb.log.info("loaded");
}
