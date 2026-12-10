import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { Text } from "react-native";
import { openExternalUrl, useRpc, useWorkspace } from "@getpaseo/plugin/client";
import type { PluginClientContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { WorkspaceTodoList } from "@getpaseo/plugin/client/ui";
import type { RpcOutput } from "@getpaseo/plugin";
import { board } from "../../shared/whiteboard.js";
import { Canvas } from "./canvas.js";
import { styles } from "./styles.js";
import { ThingsTaskList, useThingsTasks } from "./things-tasks.js";

type Board = NonNullable<RpcOutput<typeof board>>;
type Card = Board["lanes"][number]["cards"][number];
const cardWrapper = { display: "contents" } satisfies CSSProperties;
const labels = { todo: "À faire", in_progress: "En cours", done: "Terminé" };
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });

function PreviewCard({
  card,
  tasks,
  completed,
  thingsSource,
  open,
  branch,
}: {
  card: Card;
  tasks: Board["tasks"];
  completed: ReadonlySet<string>;
  thingsSource: boolean;
  open: (url: string) => void;
  branch: string;
}) {
  const taskIds = thingsSource ? (card.thingsTasks ?? card.tasks) : card.tasks;
  const linked = tasks.filter((task) => taskIds.includes(task.id));
  const done =
    taskIds.length > 0 &&
    taskIds.every(
      (id) => completed.has(id) || linked.some((task) => task.id === id && task.status === "done"),
    );
  let status = "À faire";
  if (card.example) status = "Démo";
  else if (done) status = "Terminé";
  else if (linked.some((task) => task.status === "in_progress")) status = "En cours";

  const preview = card.preview && (
    <img className="wp-board-preview" alt={`Aperçu de ${card.title}`} src={card.preview.image} />
  );
  let previewStatus = "En attente";
  if (!card.url) previewStatus = "Aperçu arrêté";
  else if (card.refreshing) previewStatus = "Actualisation…";
  else if (card.previewError) previewStatus = "Capture indisponible";
  else if (card.preview) previewStatus = "À jour";
  const openCard = useCallback(() => {
    if (card.url) open(card.url);
  }, [card.url, open]);

  return (
    <article className="wp-board-card" data-card={card.id}>
      <div className="wp-board-card-meta">
        <h3>{card.title}</h3>
        <span className="wp-board-tag">{status}</span>
      </div>
      {card.url ? (
        <button
          type="button"
          className="wp-board-preview"
          aria-label={`Ouvrir ${card.title}`}
          onClick={openCard}
        >
          {preview}
          <span>Ouvrir ↗</span>
        </button>
      ) : (
        preview
      )}
      <p>{card.description}</p>
      {card.route && (
        <p>
          <span>{previewStatus}</span>
          {card.preview && <> · {date.format(new Date(card.preview.at))}</>}
          {card.preview?.branch && card.preview.branch !== branch && <> · {card.preview.branch}</>}
        </p>
      )}
      {linked.length > 0 && (
        <details>
          <summary>{linked.length === 1 ? "Tâche liée" : `${linked.length} tâches liées`}</summary>
          <ul>
            {linked.map((task) => (
              <li key={task.id}>
                {task.title} · {labels[task.status]}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

function BoardPanel(props: PluginWorkspacePanelProps) {
  return <WorkspaceBoard key={`${props.host.id}:${props.workspaceId}`} {...props} />;
}

function WorkspaceBoard({
  workspaceId,
  host,
  theme,
  layout,
  navigation,
}: PluginWorkspacePanelProps) {
  const read = useRpc(board);
  const projectId = useWorkspace(workspaceId, (workspace) => workspace.projectId);
  const [data, setData] = useState<Board | null>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const { context: things, refresh: refreshThings } = useThingsTasks(
    data ? (projectId ?? undefined) : undefined,
  );
  const retryBoard = useCallback(() => setRetry((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh(forced = false) {
      try {
        const next = await read({ workspaceId, retry: forced });
        if (active) {
          setData(next);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      } finally {
        if (active) timer = setTimeout(refresh, 4000);
      }
    }
    if (layout.platform === "web") void refresh(retry > 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [layout.platform, read, retry, workspaceId]);

  const palette = useMemo(
    () =>
      ({
        "--board-bg": theme.colors.surface0,
        "--board-card": theme.colors.surface1,
        "--board-text": theme.colors.foreground,
        "--board-muted": theme.colors.foregroundMuted,
        "--board-line": theme.colors.border,
      }) as CSSProperties,
    [theme.colors],
  );
  const nativeText = useMemo(() => ({ color: theme.colors.foreground }), [theme.colors.foreground]);
  const open = useCallback(
    (url: string) => {
      if (navigation?.openBrowser) navigation.openBrowser({ url, workspaceId, serverId: host.id });
      else void openExternalUrl(url);
    },
    [host.id, navigation, workspaceId],
  );

  if (layout.platform !== "web")
    return <Text style={nativeText}>Ouvre le tableau sur ordinateur.</Text>;

  let message = "Chargement…";
  if (error) message = "Impossible de charger le tableau.";
  else if (data === null) message = "Aucun tableau pour ce workspace.";

  return (
    <main className="wp-board" style={palette} data-testid="whatsapp-padel-board">
      <style>{styles}</style>
      <header className="wp-board-header">
        <div>
          <h1>Tableau blanc</h1>
          {data && (
            <p>
              {data.workspace} · {data.branch} ·{" "}
              {data.online ? "Aperçus actifs" : "Aperçus arrêtés"}
            </p>
          )}
          {error && <p role="status">Actualisation indisponible</p>}
        </div>
        <button type="button" onClick={retryBoard}>
          Actualiser
        </button>
      </header>
      {data ? (
        <div className="wp-board-area">
          <BoardCanvas
            data={data}
            things={things}
            storageKey={`whatsapp-padel-board:${host.id}:${workspaceId}`}
            open={open}
          />
          <BoardTasks
            things={things}
            projectId={projectId ?? undefined}
            refresh={refreshThings}
            serverId={host.id}
            workspaceId={workspaceId}
          />
        </div>
      ) : (
        <p className="wp-board-content-message">{message}</p>
      )}
    </main>
  );
}

type ThingsContext = ReturnType<typeof useThingsTasks>["context"];

function BoardCanvas({
  data,
  things,
  storageKey,
  open,
}: {
  data: Board;
  things: ThingsContext;
  storageKey: string;
  open: (url: string) => void;
}) {
  const available = things?.status === "available" ? things : undefined;
  const completed = useMemo(() => new Set(available?.completedTaskIds ?? []), [available]);
  const cardTasks = useMemo(() => {
    if (!available) return data.tasks;
    const thingsTasks: Board["tasks"] = (available.tasks ?? []).map(({ id, title }) => ({
      id,
      title,
      status: "todo",
    }));
    return [...thingsTasks, ...data.tasks.filter((task) => task.status === "done")];
  }, [available, data.tasks]);
  const width = Math.max(
    520,
    ...data.lanes.map(
      (lane) => lane.cards.length * 252 + (lane.linked ? (lane.cards.length - 1) * 29 : 0),
    ),
  );

  return (
    <Canvas storageKey={storageKey} width={width}>
      {data.lanes.map((lane) => (
        <section className="wp-board-lane" key={lane.id}>
          <h2>{lane.title}</h2>
          <div className="wp-board-cards">
            {lane.cards.map((card, index) => (
              <div key={card.id} style={cardWrapper}>
                {lane.linked && index > 0 && (
                  <span className="wp-board-arrow" aria-hidden="true">
                    →
                  </span>
                )}
                <PreviewCard
                  card={card}
                  tasks={cardTasks}
                  completed={completed}
                  thingsSource={Boolean(available)}
                  open={open}
                  branch={data.branch}
                />
              </div>
            ))}
          </div>
        </section>
      ))}
    </Canvas>
  );
}

function BoardTasks({
  things,
  projectId,
  refresh,
  serverId,
  workspaceId,
}: {
  things: ThingsContext;
  projectId: string | undefined;
  refresh: () => void;
  serverId: string;
  workspaceId: string;
}) {
  let list = (
    <p className="wp-board-caption">{things ? "Things Local indisponible" : "Chargement…"}</p>
  );
  if (things?.status === "available" && projectId) {
    list = (
      <>
        <p className="wp-board-caption">Things Local · {things.title}</p>
        <ThingsTaskList key={projectId} projectId={projectId} context={things} refresh={refresh} />
      </>
    );
  } else if (things?.status === "unlinked" || !projectId) {
    list = (
      <>
        <p className="wp-board-caption">Liste du workspace</p>
        <WorkspaceTodoList
          serverId={serverId}
          workspaceId={workspaceId}
          emptyLabel="Aucune tâche ouverte"
          unavailableLabel="Liste indisponible"
        />
      </>
    );
  }
  return (
    <aside className="wp-board-todos">
      <h2>À faire</h2>
      {list}
    </aside>
  );
}

export function registerWhiteboardPanel(client: PluginClientContext) {
  const removePanel = client.addWorkspacePanel({
    id: "tableau-blanc",
    title: "Tableau blanc",
    icon: "PanelsTopLeft",
    context: "workspace",
    Component: BoardPanel,
  });
  const removeCommand = client.addCommandCenterItem({
    id: "open-whiteboard",
    title: "Tableau blanc du projet",
    icon: "PanelsTopLeft",
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel("tableau-blanc");
    },
  });
  return () => {
    removeCommand();
    removePanel();
  };
}
