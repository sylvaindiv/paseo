import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Button, ProjectIcon } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { command } from "../shared/contracts.js";

const styles = StyleSheet.create({
  content: { padding: 20, gap: 16, maxWidth: 620 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  project: { flexDirection: "row", gap: 10, alignItems: "center" },
});

export function BubbleControls({ theme }: PluginScreenProps) {
  const rpc = useRpc(command);
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof rpc>>>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const colors = useMemo(
    () => ({
      muted: { color: theme.colors.foregroundMuted },
      title: { color: theme.colors.foreground, flex: 1 },
    }),
    [theme.colors.foreground, theme.colors.foregroundMuted],
  );

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const result = await rpc({});
        if (active) {
          setSnapshot(result);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) timer = setTimeout(() => void update(), 4_000);
      }
    }
    void update();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [rpc]);

  const select = useCallback(
    async (input: Parameters<typeof rpc>[0]) => {
      setPending(true);
      try {
        setSnapshot(await rpc(input));
        setFailed(false);
      } catch {
        setFailed(true);
      } finally {
        setPending(false);
      }
    },
    [rpc],
  );
  const showHidden = useCallback(() => void select({ showHidden: true }), [select]);
  const enableEscape = useCallback(() => void select({ enableEscape: true }), [select]);
  let status: string | undefined;
  if (failed || snapshot?.online === false) status = "Fenêtre indisponible";
  else if (snapshot?.partial) status = "Affichage de Paseo indisponible";
  const serverId = snapshot?.serverId;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.actions}>
        <Button disabled={pending || !snapshot?.online} onPress={showHidden}>
          Conversations masquées
        </Button>
        {snapshot?.online && snapshot.escapeAvailable === false && (
          <Button disabled={pending} onPress={enableEscape}>
            Activer Échap
          </Button>
        )}
      </View>
      {status && <Text style={colors.muted}>{status}</Text>}
      {serverId &&
        snapshot?.projects.map((project) => (
          <View key={project.id} style={styles.project}>
            <ProjectIcon serverId={serverId} projectId={project.id} size={24} />
            <Text style={colors.title}>{project.name}</Text>
            <Text style={colors.muted}>{project.waiting} en attente</Text>
          </View>
        ))}
    </ScrollView>
  );
}
