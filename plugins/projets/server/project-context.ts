import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  projectContextCatalog,
  projectContextEdit,
  projectContextLink,
  projectContextRead,
} from "../shared/project-context.js";
import { registerProjectDecisions } from "./project-decisions.js";
import type { registerSequence } from "./sequence.js";

export function registerProjectContext(
  server: PluginServerContext,
  {
    readProjects,
    editProject,
    recordDecision,
  }: Pick<ReturnType<typeof registerSequence>, "readProjects" | "editProject" | "recordDecision">,
  home = process.env.PASEO_HOME ?? join(homedir(), ".paseo"),
) {
  let database: DatabaseSync | undefined;
  function db() {
    if (database) return database;
    const connection = new DatabaseSync(join(home, "projets-context.sqlite3"));
    try {
      connection.exec(`
      PRAGMA busy_timeout=5000;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS project_context_links (
        project_id TEXT PRIMARY KEY,
        library TEXT NOT NULL,
        things_project_id TEXT NOT NULL,
        can_write INTEGER NOT NULL DEFAULT 0
      );
      `);
      const columns = connection.prepare("PRAGMA table_info(project_context_links)").all();
      if (!columns.some(({ name }) => name === "can_write")) {
        connection.exec(
          "ALTER TABLE project_context_links ADD COLUMN can_write INTEGER NOT NULL DEFAULT 0",
        );
      }
      connection.exec("COMMIT");
    } catch (error) {
      connection.close();
      throw error;
    }
    database = connection;
    return connection;
  }

  function readLink(projectId: string) {
    const row = db()
      .prepare(
        "SELECT library, things_project_id AS thingsProjectId, can_write FROM project_context_links WHERE project_id=?",
      )
      .get(projectId);
    return projectContextLink.output.parse(row ? { ...row, canWrite: row.can_write === 1 } : null);
  }

  async function readCatalog() {
    const result = await readProjects({ action: "projectCatalog" });
    if (!result.projectCatalog)
      throw new Error(result.error ?? "Bibliothèque Things Local inaccessible.");
    return result.projectCatalog;
  }

  server.handle(projectContextCatalog, readCatalog);
  server.handle(projectContextLink, async (input, { paseo }) => {
    if (input.action === "read") return readLink(input.projectId);
    if (input.action === "permission") {
      const { library, thingsProjectId, canWrite } = input.link;
      const { changes } = db()
        .prepare(`
        UPDATE project_context_links SET can_write=?
        WHERE project_id=? AND library=? AND things_project_id=?
      `)
        .run(Number(canWrite), input.projectId, library, thingsProjectId);
      if (!changes) throw new Error("Le lien Things Local a changé.");
      return input.link;
    }
    if (!input.link) {
      db().prepare("DELETE FROM project_context_links WHERE project_id=?").run(input.projectId);
      return null;
    }
    const { projects } = await paseo.projects.list();
    if (!projects.some((project) => project.projectId === input.projectId)) {
      throw new Error("Projet Paseo indisponible.");
    }
    const catalog = await readCatalog();
    const { library, thingsProjectId } = input.link;
    if (catalog.library !== library || !catalog.projects.some(({ id }) => id === thingsProjectId)) {
      throw new Error("Projet Things Local indisponible.");
    }
    db()
      .prepare(`
      INSERT INTO project_context_links(project_id, library, things_project_id, can_write) VALUES(?, ?, ?, 1)
      ON CONFLICT(project_id) DO UPDATE SET
        can_write=CASE WHEN library=excluded.library AND things_project_id=excluded.things_project_id THEN can_write ELSE excluded.can_write END,
        library=excluded.library, things_project_id=excluded.things_project_id
    `)
      .run(input.projectId, library, thingsProjectId);
    return readLink(input.projectId);
  });

  server.handle(
    projectContextRead,
    async ({
      projectId,
      ...options
    }): Promise<ReturnType<typeof projectContextRead.output.parse>> => {
      const link = readLink(projectId);
      if (!link) return { status: "unlinked" };
      const result = await readProjects({
        action: "projectContext",
        id: link.thingsProjectId,
        library: link.library,
        ...options,
      });
      if (!result.projectContext) return { status: result.projectStatus ?? "unavailable" };
      return { status: "available", ...result.projectContext, canWrite: link.canWrite };
    },
  );

  server.handle(projectContextEdit, ({ projectId, operation }) => {
    const link = readLink(projectId);
    if (!link) return { error: "Aucun projet Things Local associé." };
    if (!link.canWrite && operation.action !== "readNote") {
      return { error: "Autorise les modifications dans les réglages du projet Paseo." };
    }
    return editProject({ id: link.thingsProjectId, library: link.library, operation });
  });

  const stopDecisions = registerProjectDecisions(server, { home, readLink, recordDecision });
  return Object.assign(
    () => {
      stopDecisions();
      database?.close();
    },
    {
      projectIds(library: string, thingsProjectId: string) {
        return db()
          .prepare(
            "SELECT project_id FROM project_context_links WHERE library=? AND things_project_id=? ORDER BY project_id",
          )
          .all(library, thingsProjectId)
          .map((row) => String(row.project_id));
      },
    },
  );
}
