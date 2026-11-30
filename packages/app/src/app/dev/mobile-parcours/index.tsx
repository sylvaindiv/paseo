// Prototype: compare three mobile entry points for the same pending request.
import { useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft, ChevronLeft, ChevronRight, MessagesSquare } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";
import { AssistantFileLinkResolverProvider } from "@/assistant-file-links";
import { PermissionRequestCardView } from "@/agent-stream/view";
import { SessionRow } from "@/components/agent-list";
import { AssistantMessage, UserMessage } from "@/components/message";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { isWeb } from "@/constants/platform";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { ProjectRowView } from "@/screens/projects-screen";
import { settingsStyles } from "@/styles/settings";
import type { PendingPermission } from "@/types/shared";

const VARIANTS = ["A", "B", "C"] as const;
const NAMES = { A: "À traiter", B: "Conversations", C: "Projets" };
type Variant = (typeof VARIANTS)[number];
type Decision = "pending" | "allow" | "deny";
type Panel = "home" | "conversations" | "project" | "request" | "paseo";

const PARENT = {
  A: { label: "À traiter", to: "home" },
  B: { label: "Conversations", to: "conversations" },
  C: { label: "Boutique", to: "project" },
} as const;
const PASEO_BACK = {
  A: PARENT.A,
  B: undefined,
  C: { label: "Paseo", to: "project" },
} as const;
const OUTCOME_TONE = { pending: "warning", allow: "success", deny: "muted" } as const;
const OUTCOME = { pending: "1 demande", allow: "Tests en cours", deny: "Tests refusés" };
const REQUEST: PendingPermission["request"] = {
  id: "cart-tests",
  provider: "codex",
  kind: "tool",
  name: "Tests du panier",
  title: "Lancer les tests du panier",
  description: "Vérifier le total quand on retire un article.",
  detail: { type: "shell", command: "npm test -- panier" },
  actions: [
    { id: "reject", label: "Refuser", behavior: "deny", variant: "danger" },
    { id: "accept", label: "Autoriser", behavior: "allow", variant: "primary" },
  ],
};

const PASEO_THREAD = [
  [
    "Regardons la navigation mobile de Paseo.",
    "Par quoi veux-tu commencer : retrouver le travail en cours, ou repérer un agent qui attend ?",
  ],
  [
    "Je veux pouvoir reprendre le fil là où je l’ai laissé.",
    "On peut rouvrir la dernière conversation. Un accès visible aux autres conversations laisserait ce fil à portée de main.",
  ],
  [
    "Si une demande arrive dans un autre projet, comment est-ce que je la vois ?",
    "On peut afficher le nombre de demandes directement sur l’accès aux conversations. Tu peux ouvrir la demande en gardant ta place dans le fil.",
  ],
  [
    "Et si j’ai plusieurs projets ouverts ?",
    "On pourrait aussi afficher les demandes par projet. Tu saurais alors d’où vient la demande avant d’ouvrir l’échange.",
  ],
  [
    "Je veux comparer les deux avec une liste de demandes.",
    "Partons du même exemple : tu es dans Paseo quand l’agent de Boutique demande à lancer ses tests.",
  ],
];

const TIMESTAMP = Date.now();
const AGENTS = {
  Boutique: exampleAgent("Boutique", "Corriger le panier"),
  Paseo: exampleAgent("Paseo", "Navigation mobile"),
};
type Project = keyof typeof AGENTS;
const WAITING_AGENT = { ...AGENTS.Boutique, pendingPermissionCount: 1 };
const PASEO_ACTIVITY = <StatusBadge label="Discussion en cours" />;
function ignoreLongPress() {}

function exampleAgent(project: string, title: string): AggregatedAgent {
  const cwd = `/prototype/${project.toLowerCase()}`;
  return {
    id: project.toLowerCase(),
    serverId: "prototype",
    serverLabel: "Prototype",
    title,
    status: "idle",
    turn: { phase: "idle", cancellationRequestId: null },
    lastActivityAt: new Date(TIMESTAMP),
    createdAt: new Date(TIMESTAMP),
    cwd,
    provider: "codex",
    labels: {},
    projectPlacement: {
      projectKey: project,
      projectName: project,
      workspaceName: project === "Boutique" ? "Panier" : "Navigation",
      checkout: {
        cwd,
        isGit: true,
        currentBranch: "main",
        remoteUrl: null,
        worktreeRoot: cwd,
        isPaseoOwnedWorktree: false,
        mainRepoRoot: null,
      },
    },
  };
}

export default function MobileParcours() {
  const { variant: param } = useLocalSearchParams<{ variant?: string }>();
  const variant = VARIANTS.find((value) => value === param) ?? "A";
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [run, setRun] = useState(0);

  const reset = useCallback(() => setRun((value) => value + 1), []);
  const previous = useCallback(
    () => router.setParams({ variant: nextVariant(variant, -1) }),
    [router, variant],
  );
  const next = useCallback(
    () => router.setParams({ variant: nextVariant(variant, 1) }),
    [router, variant],
  );

  useEffect(() => {
    if (!isWeb) return;
    function handleKey(event: KeyboardEvent) {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.defaultPrevented
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest("input, textarea, [contenteditable]")
      )
        return;
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      router.setParams({ variant: nextVariant(variant, step) });
    }

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [router, variant]);

  return (
    <View style={styles.safeArea(insets)}>
      <View style={styles.phone}>
        <AssistantFileLinkResolverProvider>
          <Scenario key={`${variant}-${run}`} variant={variant} onReset={reset} />
        </AssistantFileLinkResolverProvider>
        <View style={styles.switcher}>
          <Button
            variant="ghost"
            style={styles.iconButton}
            leftIcon={ChevronLeft}
            accessibilityLabel="Variante précédente"
            onPress={previous}
          />
          <Text style={styles.switcherLabel}>
            {variant} · {NAMES[variant]}
          </Text>
          <Button
            variant="ghost"
            style={styles.iconButton}
            leftIcon={ChevronRight}
            accessibilityLabel="Variante suivante"
            onPress={next}
          />
        </View>
      </View>
    </View>
  );
}

function nextVariant(variant: Variant, step: number) {
  return VARIANTS[(VARIANTS.indexOf(variant) + step + VARIANTS.length) % VARIANTS.length];
}

function Scenario({ variant, onReset }: { variant: Variant; onReset: () => void }) {
  const [panel, setPanel] = useState<Panel>("home");
  const [project, setProject] = useState<Project>("Boutique");
  const [decision, setDecision] = useState<Decision>("pending");
  const pending = decision === "pending";
  const paseoVisible = panel === "paseo" || (variant === "B" && panel === "home");

  const openBoutique = useCallback(() => {
    setProject("Boutique");
    setPanel("project");
  }, []);
  const openPaseo = useCallback(() => {
    setProject("Paseo");
    setPanel("project");
  }, []);
  const showRequest = useCallback(() => setPanel("request"), []);
  const showPaseo = useCallback(() => setPanel("paseo"), []);
  const showConversations = useCallback(() => setPanel("conversations"), []);
  const parent = PARENT[variant];
  const returnToParent = useCallback(() => setPanel(parent.to), [parent.to]);

  function agentRow(name: Project) {
    return (
      <SessionRow
        agent={name === "Boutique" && pending ? WAITING_AGENT : AGENTS[name]}
        isMobile
        showAttentionIndicator={false}
        showHostColumn={false}
        onPress={name === "Boutique" ? showRequest : showPaseo}
        onLongPress={ignoreLongPress}
      />
    );
  }

  const status = useMemo(
    () => <StatusBadge label={OUTCOME[decision]} variant={OUTCOME_TONE[decision]} />,
    [decision],
  );
  let title: string = NAMES[variant];
  let back: { label: string; to: Panel } | undefined;
  let content: ReactNode;

  if (panel === "request") {
    title = "Corriger le panier";
    back = parent;
    content = (
      <RequestThread
        key="request"
        decision={decision}
        onDecision={setDecision}
        onReturn={returnToParent}
        returnLabel={variant === "C" ? "Boutique" : "la liste"}
      />
    );
  } else if (paseoVisible) {
    title = "Navigation mobile";
    back = PASEO_BACK[variant];
  } else if (panel === "conversations") {
    title = "Conversations";
    back = { label: "Paseo", to: "home" };
    content = (
      <ScrollView key="conversations" contentContainerStyle={styles.list}>
        {agentRow("Boutique")}
        {!pending && <View style={styles.listBadge}>{status}</View>}
        {agentRow("Paseo")}
      </ScrollView>
    );
  } else if (panel === "project") {
    title = project;
    back = { label: "Projets", to: "home" };
    content = (
      <ScrollView key="project" contentContainerStyle={styles.list}>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Agents</Text>
          {project === "Boutique" && !pending && status}
        </View>
        {agentRow(project)}
      </ScrollView>
    );
  } else if (variant === "C") {
    content = (
      <ScrollView key="projects" contentContainerStyle={styles.list}>
        <View style={settingsStyles.card}>
          <ProjectRowView
            viewKey="prototype-boutique"
            projectName="Boutique"
            isFirst
            accessibilityLabel={`Boutique · ${OUTCOME[decision]}`}
            onPress={openBoutique}
            trailing={status}
          />
          <ProjectRowView
            viewKey="prototype-paseo"
            projectName="Paseo"
            isFirst={false}
            accessibilityLabel="Paseo · Discussion en cours"
            onPress={openPaseo}
            trailing={PASEO_ACTIVITY}
          />
        </View>
      </ScrollView>
    );
  } else {
    content = (
      <ScrollView key="inbox" contentContainerStyle={styles.list}>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Demandes</Text>
        </View>
        {pending ? (
          agentRow("Boutique")
        ) : (
          <Text style={styles.empty}>Aucune demande en attente</Text>
        )}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>En cours</Text>
        </View>
        {agentRow("Paseo")}
        {!pending && (
          <Button style={styles.resume} onPress={showPaseo}>
            Reprendre Paseo
          </Button>
        )}
      </ScrollView>
    );
  }

  const backPanel = back?.to;
  const goBack = useCallback(() => {
    if (backPanel) setPanel(backPanel);
  }, [backPanel]);

  return (
    <>
      <View style={styles.header}>
        <View style={styles.headerActions}>
          {back && (
            <Button variant="ghost" style={styles.back} leftIcon={ArrowLeft} onPress={goBack}>
              {back.label}
            </Button>
          )}
          <Button variant="ghost" style={styles.reset} onPress={onReset}>
            Recommencer
          </Button>
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      </View>
      <View style={styles.body}>
        {(variant === "B" || paseoVisible) && (
          <PaseoThread
            visible={paseoVisible}
            pending={pending}
            onConversations={variant === "B" ? showConversations : undefined}
          />
        )}
        {content}
      </View>
    </>
  );
}

function RequestThread({
  decision,
  onDecision,
  onReturn,
  returnLabel,
}: {
  decision: Decision;
  onDecision: (decision: Decision) => void;
  onReturn: () => void;
  returnLabel: string;
}) {
  const respond = useCallback(
    (action: NonNullable<typeof REQUEST.actions>[number]) => onDecision(action.behavior),
    [onDecision],
  );
  return (
    <ScrollView contentContainerStyle={styles.thread} testID="boutique-thread">
      <UserMessage
        timestamp={TIMESTAMP}
        message="Corrige le total du panier quand on retire un article."
      />
      <AssistantMessage
        occurrenceKey="cart-update"
        timestamp={TIMESTAMP}
        phase="complete"
        message="Le total se recalcule maintenant après un retrait. Je peux lancer les tests du panier pour vérifier la correction."
      />
      {decision === "pending" ? (
        <PermissionRequestCardView request={REQUEST} onActionPress={respond} />
      ) : (
        <>
          <View accessibilityLiveRegion="polite" style={styles.badge}>
            <StatusBadge label={OUTCOME[decision]} variant={OUTCOME_TONE[decision]} />
          </View>
          <AssistantMessage
            occurrenceKey="cart-outcome"
            timestamp={TIMESTAMP}
            phase="complete"
            message={
              decision === "allow"
                ? "Je lance les tests du panier."
                : "Je garde la correction en place. Les tests restent à lancer."
            }
          />
          <Button onPress={onReturn}>Retour à {returnLabel}</Button>
        </>
      )}
    </ScrollView>
  );
}

function PaseoThread({
  visible,
  pending,
  onConversations,
}: {
  visible: boolean;
  pending: boolean;
  onConversations?: () => void;
}) {
  return (
    <View
      style={[styles.paseo, !visible && styles.hidden]}
      pointerEvents={visible ? "auto" : "none"}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
      aria-hidden={!visible}
    >
      <ScrollView style={styles.body} contentContainerStyle={styles.thread} testID="paseo-thread">
        {PASEO_THREAD.map(([prompt, answer]) => (
          <View key={prompt}>
            <UserMessage timestamp={TIMESTAMP} message={prompt} />
            <AssistantMessage
              occurrenceKey={prompt}
              timestamp={TIMESTAMP}
              phase="complete"
              message={answer}
            />
          </View>
        ))}
      </ScrollView>
      {onConversations && (
        <View style={styles.conversations}>
          <Button leftIcon={MessagesSquare} onPress={onConversations}>
            {pending ? "Conversations · 1 en attente" : "Conversations"}
          </Button>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  safeArea: (insets: ReturnType<typeof useSafeAreaInsets>) => ({
    flex: 1,
    paddingTop: insets.top,
    paddingRight: insets.right,
    paddingBottom: insets.bottom,
    paddingLeft: insets.left,
    backgroundColor: theme.colors.surface1,
  }),
  phone: {
    flex: 1,
    width: "100%",
    maxWidth: 430,
    alignSelf: "center",
    backgroundColor: theme.colors.surface0,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  headerActions: { flexDirection: "row", alignItems: "center", minHeight: 48 },
  back: { minHeight: 44 },
  reset: { minHeight: 44, marginLeft: "auto" },
  title: {
    fontSize: theme.fontSize.xl,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  body: { flex: 1, minHeight: 0 },
  list: { padding: 12, gap: 8 },
  section: {
    paddingHorizontal: 12,
    paddingTop: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  sectionTitle: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  empty: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  resume: { alignSelf: "flex-start", marginLeft: 12 },
  listBadge: { alignSelf: "flex-start", marginLeft: 12 },
  thread: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, gap: 8 },
  badge: { alignSelf: "flex-start" },
  paseo: { flex: 1, minHeight: 0 },
  hidden: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, opacity: 0 },
  conversations: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  switcher: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 8,
    paddingHorizontal: 3,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface2,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  switcherLabel: {
    minWidth: 120,
    textAlign: "center",
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  iconButton: { width: 44, minHeight: 44, paddingHorizontal: 0 },
}));
