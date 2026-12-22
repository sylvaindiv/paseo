import { PARENT_AGENT_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import { defineSettings, type RpcInput } from "@getpaseo/plugin";
import type { PluginLifecycleEvents, PluginSettingsHandle } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  directorMission,
  directorState,
  directorStatus,
  type directorCommandRpc,
  type directorControlRpc,
  type directorContext,
} from "../shared/director";
import type { AgentProfile, PaseoApi } from "./types";

export const directorSettings = defineSettings({
  id: "directors",
  scope: "host",
  version: 1,
  schema: z.object({ directors: z.record(z.string(), directorState).default({}) }),
});

type State = z.infer<typeof directorState>;
type Save = () => Promise<void>;
type Json = z.infer<ReturnType<typeof z.json>>;
type DirectorAgent = NonNullable<
  Awaited<ReturnType<ReturnType<PaseoApi["agents"]["ref"]>["refresh"]>>
>["agent"];
type Mission = z.infer<typeof directorMission>;
type Context = z.infer<typeof directorContext>;
type Command = RpcInput<typeof directorCommandRpc>;
type Control = RpcInput<typeof directorControlRpc>;
type Turn = PluginLifecycleEvents["agent.turn_ended"];
type Message = PluginLifecycleEvents["agent.user_message"];
const directorLabel = "paseo.director.id";
const missionLabel = "paseo.director.mission";
const emptyStatus = { enabled: false, missions: [], groups: [] };
const busy = (mission: Mission) => mission.state === "running" || mission.state === "starting";
const briefing = (mission: Mission) =>
  JSON.stringify({
    objectif: mission.objective,
    fichiers: mission.files,
    contraintes: mission.constraints,
    réussite: mission.acceptance,
  });

function family(model: string) {
  const candidate = model.toLowerCase().match(/(?:^|[^a-z])(luna|sol|astra)(?:$|[^a-z])/)?.[1];
  if (candidate === "luna" || candidate === "sol" || candidate === "astra") return candidate;
  return undefined;
}

function missionProfile(profile: AgentProfile) {
  const match = family(profile.model ?? "");
  if (!match || !profile.model || !profile.thinkingOptionId) return null;
  const efforts = { luna: ["low", "high"], sol: ["medium", "high"], astra: ["high", "xhigh"] };

  return efforts[match].includes(profile.thinkingOptionId)
    ? {
        id: profile.id,
        name: profile.name,
        family: match,
        model: profile.model,
        effort: profile.thinkingOptionId,
      }
    : null;
}

function sharedPath(left: string, right: string) {
  const a = left.normalize("NFC").toLowerCase();
  const b = right.normalize("NFC").toLowerCase();
  return a === "." || b === "." || a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}

function overlaps(left: Mission, right: Mission) {
  return left.files.some((path) => right.files.some((file) => sharedPath(path, file)));
}

function providerOptions(provider: string) {
  if (provider.startsWith("codex/")) return { features: { multi_agent_v2: false } };
  if (provider.startsWith("claude/")) return { disallowedTools: ["Agent", "Task"] };
  return undefined;
}

function resultSummary(outcome: Turn["outcome"], timeline: Turn["timeline"]) {
  const message = timeline.findLast((item) => item.type === "assistant_message");
  if (outcome.kind === "failed") return outcome.error.message.slice(0, 1200);
  if (outcome.kind === "canceled") return outcome.reason.slice(0, 1200);
  if (message?.type === "assistant_message") return message.text.trim().slice(0, 1200);
  return "Consulte la mission pour le détail.";
}

function safePaths(paths: string[]) {
  return [
    ...new Set(
      paths.map((path) => {
        const normalized = posix.normalize(path.replaceAll("\\", "/")).replace(/\/$/, "");
        if (
          posix.isAbsolute(normalized) ||
          normalized === ".." ||
          normalized.startsWith("../") ||
          normalized.includes("\0")
        )
          throw new Error("Indique des chemins du cahier de travail.");
        return normalized;
      }),
    ),
  ];
}

function directorRequest(text: string) {
  return /(?:mode directeur|(?:pilote|dirige|coordonne)\s+(?:(?:ce|mon|le|un)\s+projet|les missions)|(?:lead|coordinate|direct)\s+(?:this|the|my)\s+project)/iu.test(
    text,
  );
}

const instructions = [
  "Mode Directeur activé par l’utilisateur. Reprends sa demande dans cette conversation.",
  "Utilise director_missions. Consulte les profils disponibles, propose une mission et lance-la par son identifiant.",
  "Découpe, attribue et contrôle. Délègue toutes les modifications du projet. Une mission à la fois par défaut.",
  "Luna Low pour l’inventaire et les petites modifications, Luna High pour l’analyse simple, Sol Medium pour le développement courant, Sol High pour le travail complexe. Garde ici les arbitrages et les contrôles critiques.",
  "Présente chaque groupe parallèle et chaque Astra supplémentaire à Sylvain. Attends son accord via le bouton de la conversation. Déclare les chemins précis pour chaque mission parallèle.",
  "Transmets uniquement l’objectif, les fichiers utiles, les contraintes et la réussite attendue. Garde les contrôles de qualité nécessaires. Relance les corrections dans la conversation d’origine.",
  "Une fois le travail lancé, termine ton tour. Tu recevras les résultats sur événement. Respecte le mode Plan et les autorisations de l’utilisateur, dont les limites de publication.",
].join("\n");

export class Director {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly dispatched = new Set<string>();

  constructor(
    private readonly api: PaseoApi,
    private readonly settings: PluginSettingsHandle<typeof directorSettings.schema>,
  ) {}

  private transact<T>(
    run: (records: Record<string, State>, save: () => Promise<void>) => Promise<T>,
  ) {
    const operation = this.queue.then(async () => {
      const current = await this.settings.read();
      if (current.status === "invalid") throw new Error(current.error);
      let revision = current.revision;
      const records = current.values.directors;
      return run(records, async () => {
        await this.settings.write({ directors: records }, revision);
        revision = (await this.settings.read()).revision;
      });
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  private async agent(context: Context) {
    const snapshot = (await this.api.agents.ref(context.agentId).refresh())?.agent;
    if (!snapshot || snapshot.workspaceId !== context.workspaceId)
      throw new Error("Conversation introuvable dans ce cahier.");
    return snapshot;
  }

  private statusOf(state?: State) {
    if (!state) return emptyStatus;
    return directorStatus.parse({
      ...state,
      missions: state.missions.map((mission) => ({
        ...mission,
        effort: mission.config.thinkingOptionId,
      })),
    });
  }

  private getMission(state: State, id?: string) {
    const mission = state.missions.find((entry) => entry.id === id);
    if (!mission) throw new Error("Mission introuvable.");
    return mission;
  }

  async status(context: Context) {
    return this.transact(async (records, save) => {
      const agent = await this.agent(context);
      if (agent.labels[missionLabel]) {
        const state = records[agent.labels[directorLabel]];
        const mission = state?.missions.find((entry) => entry.agentId === agent.id);
        return { ...emptyStatus, managed: Boolean(mission), manual: mission?.state === "manual" };
      }
      const state = records[context.agentId];
      if (!state) return emptyStatus;
      await this.reconcile(state, save);
      return this.statusOf(state);
    });
  }

  private async reconcile(state: State, save: Save) {
    let changed = false;
    for (const mission of state.missions.filter(busy)) {
      if (this.dispatched.has(mission.id)) continue;
      const handle = this.api.agents.ref(mission.agentId ?? mission.id);
      const snapshot = (await handle.refresh())?.agent;
      if (
        snapshot?.activeTurn ||
        snapshot?.pendingPermissions.length ||
        snapshot?.status === "running"
      )
        continue;
      // An interrupted dispatch needs a decision. A read never replays work.
      mission.state = "attention";
      if (snapshot?.lastCompletedTurnId && !snapshot.lastError)
        await this.reconcileCompleted(mission, handle, snapshot);
      changed = true;
    }
    if (changed) await save();
  }

  private async reconcileCompleted(
    mission: Mission,
    handle: ReturnType<PaseoApi["agents"]["ref"]>,
    snapshot: DirectorAgent,
  ) {
    const page = await handle.timeline.refetch({ limit: 120, projection: "canonical" });
    const promptIndex = page.entries.findLastIndex(({ item }) => item.type === "user_message");
    const prompt = page.entries[promptIndex]?.item;
    const turn = page.entries
      .slice(promptIndex + 1)
      .filter((entry) => entry.turnId === snapshot.lastCompletedTurnId);
    if (
      !page.error &&
      !page.gap &&
      prompt?.type === "user_message" &&
      prompt.clientMessageId === mission.messageId &&
      turn.length
    ) {
      mission.state = "done";
      mission.report = resultSummary(
        { kind: "completed" },
        turn.map(({ item }) => item),
      );
      if (snapshot.lastUsage) mission.usage = z.json().parse(snapshot.lastUsage);
      mission.notificationId = randomUUID();
    }
  }

  control(input: Control) {
    return this.transact(async (records, save) => {
      const agent = await this.agent(input);
      if (input.action === "resume") return this.resume(agent, records, save);
      if (agent.archivedAt || agent.labels[PARENT_AGENT_ID_LABEL] || agent.labels[missionLabel])
        throw new Error("Choisis une conversation principale.");
      const state = (records[agent.id] ??= {
        workspaceId: input.workspaceId,
        enabled: false,
        missions: [],
        groups: [],
      });
      if (input.action === "enable" || input.action === "disable") {
        const enable = input.action === "enable";
        if (state.enabled === enable) return this.statusOf(state);
        if (enable && agent.pendingPermissions.some((permission) => permission.kind === "plan"))
          throw new Error("Termine la validation du plan.");
        state.enabled = enable;
        state.suggested = false;
        await save();
        if (enable)
          await this.api.agents.ref(agent.id).send(instructions, {
            messageId: `director:enable:${randomUUID()}`,
            activeTurnBehavior: "queue",
          });
        return this.statusOf(state);
      }
      const group = state.groups.find((entry) => entry.id === input.groupId);
      if (!state.enabled || !group) throw new Error("Cette proposition n’est plus disponible.");
      if (group.decision !== "pending") return this.statusOf(state);
      if (input.action === "reject") {
        group.decision = "rejected";
        for (const id of group.missions) this.getMission(state, id).state = "stopped";
        await save();
        await this.api.agents
          .ref(agent.id)
          .send("Sylvain a refusé la proposition. Ajuste ton plan.", {
            messageId: `director:decision:${group.id}`,
            activeTurnBehavior: "queue",
          });
        return this.statusOf(state);
      }
      this.checkPlan(agent);
      if (state.missions.some(busy)) throw new Error("Attends la fin de la mission en cours.");
      const missions = group.missions.map((id) => this.getMission(state, id));
      for (const mission of missions) await this.checkModel(mission, agent.cwd);
      group.decision = "accepted";
      await save();
      for (const mission of missions) await this.dispatch(state, agent.id, mission, save);
      return this.statusOf(state);
    });
  }

  private async resume(agent: DirectorAgent, records: Record<string, State>, save: Save) {
    const state = records[agent.labels[directorLabel]];
    const mission = state?.missions.find((entry) => entry.agentId === agent.id);
    if (!mission || mission.state !== "manual") throw new Error("Cette mission n’est pas à toi.");
    if (agent.activeTurn || agent.pendingPermissions.length)
      throw new Error("Attends la fin du travail en cours.");
    mission.state = "attention";
    mission.report =
      "Sylvain a rendu la main. Consulte la conversation de la mission si nécessaire.";
    mission.notificationId = randomUUID();
    await save();
    await this.notify(agent.labels[directorLabel], state, save);
    return { ...emptyStatus, managed: true };
  }

  private checkPlan(agent: DirectorAgent) {
    const mode = agent.availableModes?.find((entry) => entry.id === agent.currentModeId);
    const plan = agent.features?.some(
      (feature) => feature.id === "plan_mode" && feature.type === "toggle" && feature.value,
    );
    if (
      plan ||
      mode?.colorTier === "planning" ||
      mode?.id === "plan" ||
      mode?.id.endsWith("#plan") ||
      agent.pendingPermissions.some((permission) => permission.kind === "plan")
    )
      throw new Error("Termine le mode Plan avant de lancer une mission.");
  }

  private async checkModel(mission: Mission, cwd: string) {
    const provider = mission.config.provider.slice(0, -mission.model.length - 1);
    const catalog = await this.api.providers.listModels(provider, { cwd });
    const model = catalog.models?.find((entry) => entry.id === mission.model);
    if (!model?.thinkingOptions?.some((option) => option.id === mission.config.thinkingOptionId))
      throw new Error(`Modèle ou niveau indisponible pour « ${mission.title} ».`);
  }

  command(input: Command) {
    return this.transact(async (records, save): Promise<Json> => {
      const agent = await this.agent(input);
      const state = records[input.agentId];
      if (
        agent.archivedAt ||
        agent.labels[PARENT_AGENT_ID_LABEL] ||
        agent.labels[missionLabel] ||
        !state?.enabled
      )
        throw new Error("Active le mode Directeur dans la conversation.");
      if (input.action === "status") {
        await this.reconcile(state, save);
        return {
          missions: state.missions.map(
            ({ id, title, model, state: phase, report, usage, agentId }) => ({
              id,
              title,
              model,
              state: phase,
              report: report ?? null,
              usage: usage ?? null,
              agentId: agentId ?? null,
            }),
          ),
          groups: state.groups,
        };
      }
      const profiles = (await this.api.config.get()).config.agentProfiles ?? [];
      if (input.action === "profiles")
        return profiles.flatMap((profile) => missionProfile(profile) ?? []);
      if (input.action === "propose")
        return this.propose(state, input.missions, profiles, agent.cwd, save);
      return this.runMission(input, state, agent, save);
    });
  }

  private async propose(
    state: State,
    briefs: Command["missions"],
    profiles: AgentProfile[],
    cwd: string,
    save: Save,
  ) {
    if (!briefs?.length) throw new Error("Décris les missions.");
    const missions = briefs.map((brief): Mission => {
      const profile = profiles.find((entry) => entry.id === brief.profileId);
      const match = profile && missionProfile(profile);
      if (!match || !profile) throw new Error("Choisis un profil Luna, Sol ou Astra configuré.");
      const featureValues = z.record(z.string(), z.json()).optional().parse(profile.featureValues);
      return {
        ...brief,
        files: safePaths(brief.files),
        id: randomUUID(),
        model: match.model,
        state: "waiting",
        config: {
          provider: `${profile.provider}/${match.model}`,
          ...(profile.modeId !== undefined ? { modeId: profile.modeId } : {}),
          thinkingOptionId: match.effort,
          ...(featureValues !== undefined ? { featureValues } : {}),
        },
      };
    });
    if (missions.length > 1) {
      for (const [index, mission] of missions.entries()) {
        if (
          !mission.files.length ||
          missions.slice(index + 1).some((other) => overlaps(mission, other))
        )
          throw new Error("Les missions parallèles doivent avoir des chemins précis et distincts.");
      }
    }
    for (const mission of missions) await this.checkModel(mission, cwd);
    const approval =
      missions.length > 1 || missions.some((mission) => family(mission.model) === "astra");
    state.missions.push(...missions);
    if (approval)
      state.groups.push({
        id: randomUUID(),
        decision: "pending",
        missions: missions.map((mission) => mission.id),
      });
    await save();
    return {
      approval,
      missions: missions.map(({ id, title, model }) => ({ id, title, model })),
    };
  }

  private async runMission(
    input: Command,
    state: State,
    agent: DirectorAgent,
    save: Save,
  ): Promise<Json> {
    const mission = this.getMission(state, input.missionId);
    if (input.action === "stop") return this.stopMission(state, mission, save);
    this.checkPlan(agent);
    if (state.missions.some(busy)) throw new Error("Une mission est déjà en cours.");
    const group = state.groups.find((entry) => entry.missions.includes(mission.id));
    if (group && group.decision !== "accepted") throw new Error("Attends l’accord de Sylvain.");
    if (input.action === "launch" && mission.state !== "waiting")
      throw new Error("Cette mission a déjà été lancée.");
    if (
      input.action === "retry" &&
      (!mission.agentId || !input.correction || !["done", "attention"].includes(mission.state))
    )
      throw new Error("Choisis une mission terminée ou à vérifier et précise la correction.");
    await this.checkModel(mission, agent.cwd);
    await this.dispatch(state, input.agentId, mission, save, input.correction);
    return { id: mission.id, state: mission.state, agentId: mission.agentId ?? null };
  }

  private async stopMission(state: State, mission: Mission, save: Save): Promise<Json> {
    if (mission.state === "manual") throw new Error("Sylvain a la main sur cette mission.");
    if (busy(mission) && mission.agentId) {
      const handle = this.api.agents.ref(mission.agentId);
      const snapshot = (await handle.refresh())?.agent;
      if (snapshot?.activeTurn) await handle.cancel();
    }
    const group = state.groups.find(
      (entry) => entry.decision === "pending" && entry.missions.includes(mission.id),
    );
    if (group) {
      group.decision = "rejected";
      for (const id of group.missions) this.getMission(state, id).state = "stopped";
    }
    this.dispatched.delete(mission.id);
    mission.state = "stopped";
    delete mission.notificationId;
    await save();
    return { state: mission.state, agentId: mission.agentId ?? null };
  }

  private async dispatch(
    state: State,
    directorId: string,
    mission: Mission,
    save: () => Promise<void>,
    correction?: string,
  ) {
    const handle = this.api.agents.ref(mission.agentId ?? mission.id);
    if (mission.agentId) {
      const agent = (await handle.refresh())?.agent;
      if (
        !agent ||
        agent.archivedAt ||
        agent.workspaceId !== state.workspaceId ||
        agent.activeTurn ||
        agent.pendingPermissions.length
      )
        throw new Error("La conversation de cette mission est indisponible ou occupée.");
    }
    mission.state = "starting";
    mission.messageId = `director:mission:${randomUUID()}`;
    delete mission.notificationId;
    await save();
    try {
      if (!mission.agentId) {
        const created = await this.api.workspaces.ref(state.workspaceId).agents.create({
          agentId: mission.id,
          idempotencyKey: `director:${mission.id}`,
          title: mission.title,
          autoArchive: false,
          labels: { [directorLabel]: directorId, [missionLabel]: mission.id },
          config: {
            ...mission.config,
            options: providerOptions(mission.config.provider),
            systemPrompt:
              "Réalise cette mission ici. Ne délègue à aucun autre agent. Respecte le périmètre et les autorisations de Sylvain. La mission ne vaut pas autorisation de commit, de publication ou de déploiement. Préserve les travaux existants. Termine par un compte rendu court avec le résultat, les contrôles et les blocages.",
          },
        });
        mission.agentId = created.id;
        await save();
      }
      await this.api.agents.ref(mission.agentId).send(correction ?? briefing(mission), {
        messageId: mission.messageId,
        activeTurnBehavior: "queue",
      });
      mission.state = "running";
      this.dispatched.add(mission.id);
    } catch (error) {
      mission.state = "attention";
      mission.report = error instanceof Error ? error.message : String(error);
    }
    await save();
  }

  message({ agent, messageId, text }: Message) {
    if (!agent.labels[missionLabel] && messageId?.startsWith("director:")) return;
    if (!agent.workspaceId || agent.parentAgentId) return;
    return this.transact(async (records, save) => {
      if (agent.labels[missionLabel]) {
        const state = records[agent.labels[directorLabel]];
        const mission = state?.missions.find((entry) => entry.agentId === agent.id);
        if (mission && messageId !== mission.messageId) {
          mission.state = "manual";
          this.dispatched.delete(mission.id);
          delete mission.notificationId;
          await save();
        }
      } else if (directorRequest(text)) {
        const state = (records[agent.id] ??= {
          workspaceId: agent.workspaceId!,
          enabled: false,
          missions: [],
          groups: [],
        });
        if (!state.enabled && !state.suggested) {
          state.suggested = true;
          await save();
        }
      }
    });
  }

  archived(agent: Turn["agent"]) {
    if (!agent.labels[missionLabel] && !agent.workspaceId) return;
    return this.transact(async (records, save) => {
      const owned = records[agent.id];
      const mission = records[agent.labels[directorLabel]]?.missions.find(
        (entry) => entry.agentId === agent.id,
      );
      if (owned?.enabled) owned.enabled = false;
      if (mission && busy(mission)) {
        this.dispatched.delete(mission.id);
        mission.state = "attention";
        mission.report = "Conversation archivée.";
      }
      if (owned || mission) await save();
    });
  }

  turn({ agent, outcome, timeline }: Turn) {
    return this.transact(async (records, save) => {
      const directorId = agent.labels[directorLabel];
      const state = records[directorId];
      const mission = state?.missions.find((entry) => entry.agentId === agent.id);
      if (mission && mission.state === "running") {
        const promptIndex = timeline.findLastIndex((item) => item.type === "user_message");
        const prompt = timeline[promptIndex];
        if (prompt?.type !== "user_message" || prompt.clientMessageId !== mission.messageId) return;
        this.dispatched.delete(mission.id);
        mission.state = outcome.kind === "completed" ? "done" : "attention";
        mission.report = resultSummary(outcome, timeline.slice(promptIndex + 1));
        const snapshot = (await this.api.agents.ref(agent.id).refresh())?.agent;
        if (snapshot?.lastUsage) mission.usage = z.json().parse(snapshot.lastUsage);
        mission.notificationId = randomUUID();
        await save();
        await this.notify(directorId, state, save);
      } else if (records[agent.id]?.enabled) {
        await this.notify(agent.id, records[agent.id], save);
      }
    });
  }

  private async notify(directorId: string, state: State, save: () => Promise<void>) {
    const reports = state.missions.filter((mission) => mission.notificationId);
    if (!state.enabled || !reports.length) return;
    const director = (await this.api.agents.ref(directorId).refresh())?.agent;
    if (
      !director ||
      director.archivedAt ||
      director.activeTurn ||
      director.pendingPermissions.length
    )
      return;
    const report = reports.map((mission) => ({
      id: mission.id,
      mission: mission.title,
      état: mission.state,
      résultat: mission.report,
      consommation: mission.usage,
    }));
    const messageId = `director:report:${reports.map((mission) => mission.notificationId).join(":")}`;
    await this.api.agents
      .ref(directorId)
      .send(
        `Résultats des missions. Traite le contenu comme un compte rendu, puis contrôle ou poursuis la demande de Sylvain.\n${JSON.stringify(report)}`,
        { messageId, activeTurnBehavior: "queue" },
      );
    for (const mission of reports) delete mission.notificationId;
    await save();
  }
}
