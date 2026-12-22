import { useCallback, useMemo, useState } from "react";
import { Network } from "lucide-react-native";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { useInstalledPlugin } from "@/plugins/registry";
import { useFetchQuery } from "@/data/query";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { pluginSettingsKey } from "@/plugins/settings/use-settings";
import { navigateToAgent } from "@/utils/navigate-to-agent";

const labels = {
  waiting: "En attente",
  starting: "En cours",
  running: "En cours",
  done: "Terminé",
  manual: "À toi",
  attention: "À vérifier",
  stopped: "Arrêté",
};

const statusSchema = z.object({
  enabled: z.boolean(),
  suggested: z.boolean().optional(),
  manual: z.boolean().optional(),
  managed: z.boolean().optional(),
  missions: z.array(
    z.object({
      id: z.string(),
      agentId: z.string().optional(),
      title: z.string(),
      model: z.string(),
      effort: z.string().optional(),
      state: z.enum(["waiting", "starting", "running", "done", "manual", "attention", "stopped"]),
      files: z.array(z.string()),
    }),
  ),
  groups: z.array(
    z.object({ id: z.string(), decision: z.string(), missions: z.array(z.string()) }),
  ),
});

type Status = z.infer<typeof statusSchema>;
type Action = "enable" | "disable" | "resume" | "accept" | "reject";

export function useDirector(
  serverId: string,
  workspaceId: string | null | undefined,
  agentId: string,
  visible: boolean,
) {
  const plugin = useInstalledPlugin(serverId, "paseo-workflow");
  const connected = useHostRuntimeIsConnected(serverId);
  const queryKey = useMemo(
    () => [...pluginSettingsKey("directors"), workspaceId, agentId] as const,
    [agentId, workspaceId],
  );
  const query = useFetchQuery(
    {
      queryKey,
      enabled: Boolean(visible && workspaceId && agentId && plugin && connected),
      staleTimeMs: 0,
      dataShape: "value",
      retry: false,
      queryFn: async () =>
        statusSchema.parse(
          await plugin?.invoke("workflow.director.status.request", { workspaceId, agentId }),
        ),
    },
    plugin?.queryClient,
  );
  const { data } = query;
  const mutation = useMutation({
    mutationFn: async ({ action, groupId }: { action: Action; groupId?: string }) =>
      statusSchema.parse(
        await plugin?.invoke("workflow.director.control.request", {
          workspaceId,
          agentId,
          action,
          groupId,
        }),
      ),
    onSuccess: (value) => plugin?.queryClient.setQueryData(queryKey, value),
  });
  if (!data || !visible) return null;
  const execute = (action: Action, groupId?: string) => mutation.mutate({ action, groupId });
  return { data, execute, pending: mutation.isPending || !connected, error: mutation.error };
}

const ThemedNetwork = withUnistyles(Network);
const activeIcon = (theme: { colors: { primary: string } }) => ({ color: theme.colors.primary });
const inactiveIcon = (theme: { colors: { foregroundMuted: string } }) => ({
  color: theme.colors.foregroundMuted,
});

export function DirectorToggle({
  director,
}: {
  director: NonNullable<ReturnType<typeof useDirector>>;
}) {
  const {
    data: { enabled },
    pending,
    execute,
  } = director;
  const label = enabled ? "Désactiver le mode Directeur" : "Activer le mode Directeur";
  const accessibilityState = useMemo(
    () => ({ selected: enabled, disabled: pending }),
    [enabled, pending],
  );
  const toggle = useCallback(() => execute(enabled ? "disable" : "enable"), [enabled, execute]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={accessibilityState}
      accessibilityLabel={label}
      testID="director-toggle"
      disabled={pending}
      onPress={toggle}
      style={styles.toggle}
    >
      <ThemedNetwork size={17} uniProps={enabled ? activeIcon : inactiveIcon} />
    </Pressable>
  );
}

export function DirectorMissions({
  director,
  serverId,
}: {
  director: NonNullable<ReturnType<typeof useDirector>>;
  serverId: string;
}) {
  const [expanded, setExpanded] = useState(true);
  const accessibilityState = useMemo(() => ({ expanded }), [expanded]);
  const toggleExpanded = useCallback(() => setExpanded((value) => !value), []);
  const { data, execute, pending, error } = director;
  const enable = useCallback(() => execute("enable"), [execute]);
  const resume = useCallback(() => execute("resume"), [execute]);
  const proposals = data.enabled ? data.groups.filter((group) => group.decision === "pending") : [];
  const awaitingDecision = new Set(proposals.flatMap((group) => group.missions));
  if (!data.missions.length && !data.manual && !data.suggested && !error) return null;
  return (
    <ScrollView
      style={styles.list}
      contentContainerStyle={styles.listContent}
      testID="director-missions"
    >
      {data.suggested && !data.enabled ? (
        <View style={styles.row}>
          <Text style={styles.text}>Mode Directeur</Text>
          <ActionButton label="Activer" disabled={pending} onPress={enable} />
        </View>
      ) : null}
      {data.manual ? (
        <ActionButton label="Rendre la main au directeur" disabled={pending} onPress={resume} />
      ) : null}
      {data.missions.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={accessibilityState}
          onPress={toggleExpanded}
        >
          <Text style={styles.text}>
            Missions ({data.missions.length}) {expanded ? "▾" : "▸"}
          </Text>
        </Pressable>
      ) : null}
      {expanded
        ? data.missions
            .filter((mission) => !awaitingDecision.has(mission.id))
            .map((mission) => <MissionRow key={mission.id} mission={mission} serverId={serverId} />)
        : null}
      {expanded && data.enabled
        ? proposals.map((proposal) => (
            <Proposal key={proposal.id} proposal={proposal} director={director} />
          ))
        : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.text}>
          {error.message}
        </Text>
      ) : null}
    </ScrollView>
  );
}

function Proposal({
  proposal,
  director,
}: {
  proposal: Status["groups"][number];
  director: NonNullable<ReturnType<typeof useDirector>>;
}) {
  const { data, execute, pending } = director;
  const accept = useCallback(() => execute("accept", proposal.id), [execute, proposal.id]);
  const reject = useCallback(() => execute("reject", proposal.id), [execute, proposal.id]);
  return (
    <View style={styles.proposal}>
      {data.missions
        .filter((mission) => proposal.missions.includes(mission.id))
        .map((mission) => (
          <Text key={mission.id} style={styles.muted}>
            {mission.title} · {mission.model} {mission.effort}
            {mission.files.length ? ` · ${mission.files.join(", ")}` : ""}
          </Text>
        ))}
      <View style={styles.row}>
        <ActionButton label="Accepter" disabled={pending} onPress={accept} />
        <ActionButton label="Refuser" disabled={pending} onPress={reject} />
      </View>
    </View>
  );
}

function MissionRow({
  mission,
  serverId,
}: {
  mission: Status["missions"][number];
  serverId: string;
}) {
  const open = useCallback(() => {
    if (mission.agentId) navigateToAgent({ agentId: mission.agentId, serverId });
  }, [mission.agentId, serverId]);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={!mission.agentId}
      onPress={open}
      style={styles.row}
    >
      <Text numberOfLines={1} style={styles.title}>
        {mission.title}
      </Text>
      <Text numberOfLines={1} style={styles.muted}>
        {mission.model} {mission.effort}
      </Text>
      <Text style={styles.text}>{labels[mission.state]}</Text>
    </Pressable>
  );
}

function ActionButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}>
      <Text style={styles.active}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  toggle: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  list: { maxHeight: 210 },
  listContent: { paddingHorizontal: 10, paddingVertical: 6, gap: 5 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  proposal: { gap: 6, paddingVertical: 5 },
  title: { flex: 1, color: theme.colors.foreground, fontSize: 13 },
  text: { color: theme.colors.foreground, fontSize: 13 },
  muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
  active: { color: theme.colors.primary },
}));
