import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { projectContextEdit, projectContextRead } from "../../shared/project-context.js";

type ThingsContext = RpcOutput<typeof projectContextRead>;
type Available = Extract<ThingsContext, { status: "available" }>;
type Operation = RpcInput<typeof projectContextEdit>["operation"];
type Task = NonNullable<Available["tasks"]>[number];

export function useThingsTasks(projectId: string | undefined) {
  const read = useRpc(projectContextRead);
  const [result, setResult] = useState<{ projectId: string; context: ThingsContext }>();
  const [update, setUpdate] = useState(0);
  const refresh = useCallback(() => setUpdate((value) => value + 1), []);

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load(id: string) {
      function publish(context: ThingsContext) {
        if (active) setResult({ projectId: id, context });
      }
      try {
        const page = await read({
          projectId: id,
          includeTasks: true,
          includeCompletedTaskIds: true,
        });
        if (page.status !== "available") {
          publish(page);
          return;
        }
        const tasks = [...(page.tasks ?? [])];
        let offset = page.nextOffset;
        while (offset !== undefined) {
          if (!active) return;
          const next = await read({ projectId: id, includeTasks: true, offset });
          if (next.status !== "available") {
            publish(next);
            return;
          }
          tasks.push(...(next.tasks ?? []));
          offset = next.nextOffset;
        }
        publish({ ...page, tasks });
      } catch {
        publish({ status: "unavailable" });
      } finally {
        if (active) timer = setTimeout(() => void load(id), 8000);
      }
    }
    void load(projectId);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [projectId, read, update]);
  return { context: result?.projectId === projectId ? result?.context : undefined, refresh };
}

interface Edit {
  task: Task;
  title: string;
}

export function ThingsTaskList({
  projectId,
  context,
  refresh,
}: {
  projectId: string;
  context: Available;
  refresh: () => void;
}) {
  const modify = useRpc(projectContextEdit);
  const [draft, setDraft] = useState("");
  const [edit, setEdit] = useState<Edit>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const createRequest = useRef<{ title: string; id: string } | null>(null);

  const submit = useCallback(
    async (operation: Operation) => {
      if (saving.current) return false;
      saving.current = true;
      setBusy(true);
      setError("");
      try {
        const result = await modify({ projectId, operation });
        if (!result.projectEdit) throw new Error(result.error ?? "Tâche indisponible.");
        return true;
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer la tâche.");
        return false;
      } finally {
        saving.current = false;
        setBusy(false);
        refresh();
      }
    },
    [modify, projectId, refresh],
  );

  const add = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const title = draft.trim();
      if (!title) return;
      if (createRequest.current?.title !== title)
        createRequest.current = { title, id: crypto.randomUUID() };
      if (await submit({ action: "createTask", requestId: createRequest.current.id, title })) {
        setDraft("");
        createRequest.current = null;
      }
    },
    [draft, submit],
  );

  const rename = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!edit?.title.trim()) return;
      if (
        await submit({
          action: "updateTask",
          taskId: edit.task.id,
          version: edit.task.version,
          title: edit.title.trim(),
        })
      )
        setEdit(undefined);
    },
    [edit, submit],
  );

  const cancel = useCallback(() => setEdit(undefined), []);
  const changeDraft = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setDraft(event.currentTarget.value),
    [],
  );
  const changeTitle = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const title = event.currentTarget.value;
    setEdit((current) => current && { task: current.task, title });
  }, []);
  const editTask = useCallback((task: Task) => setEdit({ task, title: task.title }), []);
  const completeTask = useCallback(
    (task: Task) => {
      void submit({ action: "completeTask", taskId: task.id, version: task.version });
    },
    [submit],
  );

  return (
    <div className="wp-things">
      {context.tasks?.length ? (
        <ul>
          {context.tasks.map((task) => (
            <li key={task.id}>
              {edit?.task.id === task.id ? (
                <form onSubmit={rename}>
                  <input aria-label="Titre de la tâche" value={edit.title} onChange={changeTitle} />
                  <button type="submit" disabled={busy || !edit.title.trim()}>
                    Enregistrer
                  </button>
                  <button type="button" onClick={cancel}>
                    Annuler
                  </button>
                </form>
              ) : (
                <OpenTask
                  task={task}
                  canWrite={context.canWrite}
                  busy={busy}
                  onEdit={editTask}
                  onComplete={completeTask}
                />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>Aucune tâche ouverte.</p>
      )}
      {context.canWrite && (
        <form onSubmit={add}>
          <input
            aria-label="Nouvelle tâche"
            placeholder="Ajouter une tâche"
            value={draft}
            onChange={changeDraft}
          />
          <button type="submit" aria-label="Ajouter la tâche" disabled={busy || !draft.trim()}>
            +
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function OpenTask({
  task,
  canWrite,
  busy,
  onEdit,
  onComplete,
}: {
  task: Task;
  canWrite: boolean;
  busy: boolean;
  onEdit: (task: Task) => void;
  onComplete: (task: Task) => void;
}) {
  const edit = useCallback(() => onEdit(task), [onEdit, task]);
  const complete = useCallback(() => onComplete(task), [onComplete, task]);
  return (
    <>
      <input
        type="checkbox"
        checked={false}
        aria-label={`Terminer ${task.title}`}
        disabled={busy || !canWrite}
        onChange={complete}
      />
      <span>{task.title}</span>
      {canWrite && (
        <button
          type="button"
          aria-label={`Modifier ${task.title}`}
          title="Modifier"
          disabled={busy}
          onClick={edit}
        >
          ⋯
        </button>
      )}
    </>
  );
}
