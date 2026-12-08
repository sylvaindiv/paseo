/* eslint-disable react-perf/jsx-no-new-function-as-prop, react-perf/jsx-no-new-object-as-prop, react-perf/jsx-no-jsx-as-prop -- Keep this disposable prototype's callbacks beside the interactions they demonstrate. */
// Actions use example projects and in-memory state.
import { useLocalSearchParams, usePathname } from "expo-router";
import { ChevronDown, ChevronRight, Globe, Play, Plus, Terminal } from "lucide-react-native";
import { useState } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AssistantFileLinkResolverProvider } from "@/assistant-file-links";
import { BackHeader } from "@/components/headers/back-header";
import { ScreenHeader } from "@/components/headers/screen-header";
import { ScreenTitle } from "@/components/headers/screen-title";
import { CodexIcon } from "@/components/icons/codex-icon";
import { AssistantMessage, UserMessage } from "@/components/message";
import { ProjectStatusIndicator } from "@/components/sidebar/project-leading-visual";
import {
  isSidebarWorkspaceTitleBold,
  SidebarWorkspaceRowContent,
} from "@/components/sidebar/sidebar-workspace-row-content";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { MessageInput } from "@/composer/input/input";
import { isWeb } from "@/constants/platform";
import { WorkspaceActionMenu } from "@/git/workspace-actions";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import { i18n } from "@/i18n/i18next";
import { ProjectRowView } from "@/screens/projects-screen";
import { WorkspaceHeaderMenuMobile } from "@/screens/workspace/workspace-header-menu";
import {
  WorkspaceTabOptionRow,
  type WorkspaceTabPresentation,
} from "@/screens/workspace/workspace-tab-presentation";
import { aggregateSidebarStateBuckets, type SidebarStateBucket } from "@/utils/sidebar-agent-state";

const PROJECTS = [
  { id: "paseo", name: "Paseo", icon: { dataUri: null, emoji: "🌊" } },
  { id: "boutique", name: "Boutique", icon: { dataUri: null, emoji: "🛍️" } },
  { id: "portfolio", name: "Portfolio", icon: { dataUri: null, emoji: "🎨" } },
  { id: "docs", name: "Documentation", icon: { dataUri: null, emoji: "📚" } },
  { id: "website", name: "Site vitrine", icon: { dataUri: null, emoji: "🌐" } },
];
type Project = (typeof PROJECTS)[number];
type TabKind = "agent" | "terminal" | "browser";

interface DemoTab {
  key: string;
  kind: TabKind;
  label: string;
  statusBucket?: SidebarStateBucket;
}
interface DemoWorkspace {
  row: SidebarWorkspaceEntry;
  tabs: DemoTab[];
}
interface Selection {
  workspaceId: string;
  tabKey: string;
}

const ICONS = { agent: CodexIcon, terminal: Terminal, browser: Globe };
const NEW_AGENT_LABEL = "Nouvelle conversation";
const PROJECT_STATUS_PRIORITY = ["needs_input", "attention", "done", "running", "failed"] as const;
const STATUS_LABELS = {
  running: "sidebar.statusBucket.working",
  attention: "sidebar.statusBucket.readyToReview",
  needs_input: "sidebar.statusBucket.needsInput",
  done: "sidebar.statusBucket.done",
  failed: "sidebar.statusBucket.failed",
} as const satisfies Record<SidebarStateBucket, string>;
const EXAMPLE_TIME = Date.now();
const INITIAL_WORKSPACES: DemoWorkspace[] = [
  exampleWorkspace(PROJECTS[0], "mobile", "Navigation mobile", [
    { key: "navigation", kind: "agent", label: "Navigation et onglets", statusBucket: "attention" },
    { key: "menu", kind: "agent", label: "Ajuster le menu", statusBucket: "running" },
    { key: "spacing", kind: "agent", label: "Vérifier les marges", statusBucket: "done" },
    { key: "terminal", kind: "terminal", label: "Terminal" },
    { key: "preview", kind: "browser", label: "Aperçu" },
  ]),
  exampleWorkspace(PROJECTS[0], "release", "Préparer la livraison", [
    { key: "release", kind: "agent", label: "Vérifier le build", statusBucket: "needs_input" },
  ]),
  exampleWorkspace(PROJECTS[1], "cart", "Panier", [
    {
      key: "cart",
      kind: "agent",
      label: "Corriger le calcul du panier",
      statusBucket: "attention",
    },
    { key: "promos", kind: "agent", label: "Vérifier les promotions", statusBucket: "running" },
  ]),
  exampleWorkspace(PROJECTS[3], "guide", "Guide mobile", [
    { key: "guide", kind: "agent", label: "Mettre à jour le guide", statusBucket: "running" },
  ]),
  exampleWorkspace(PROJECTS[4], "pages", "Pages publiques", [
    { key: "copy", kind: "agent", label: "Relire les textes", statusBucket: "done" },
    { key: "images", kind: "agent", label: "Vérifier les images", statusBucket: "running" },
  ]),
];

function exampleWorkspace(
  project: Project,
  id: string,
  name: string,
  tabs: DemoTab[],
): DemoWorkspace {
  const path = `/prototype/${project.id}/${id}`;
  return {
    row: {
      workspaceKey: `prototype:${id}`,
      workspaceId: id,
      serverId: "prototype",
      projectViewKey: project.id,
      projectName: project.name,
      projectKind: "git",
      workspaceKind: "worktree",
      workspaceDirectory: path,
      workspaceDirectoryLabel: id,
      name,
      title: name,
      currentBranch: id,
      statusBucket: aggregateSidebarStateBuckets(
        tabs.map(({ statusBucket }) => statusBucket ?? "done"),
      ),
      statusEnteredAt: null,
      archivingAt: null,
      diffStat: null,
      prHint: null,
      archiveHasUncommittedChanges: null,
      archiveUnpushedCommitCount: null,
      scripts: [],
      hasRunningScripts: false,
    },
    tabs,
  };
}

function presentation(tab: DemoTab): WorkspaceTabPresentation {
  return {
    ...tab,
    subtitle: "",
    tooltip: tab.label,
    titleState: "ready",
    icon: ICONS[tab.kind],
    modified: false,
    showCloseButton: true,
    statusBucket: tab.kind === "agent" ? (tab.statusBucket ?? "done") : null,
    requiresAttention: isSidebarWorkspaceTitleBold(tab.statusBucket ?? "done"),
  };
}

export default function MobileProjectsPrototype() {
  const { mobile } = useLocalSearchParams<{ mobile?: string }>();
  const path = usePathname();

  if (isWeb && mobile !== "1") {
    return (
      <View style={styles.preview}>
        {/* eslint-disable-next-line react/iframe-missing-sandbox -- The same dev route needs its browser runtime, including local preferences. */}
        <iframe
          title="Paseo · Prototype mobile"
          src={`${path}?mobile=1`}
          style={{
            width: "min(390px, 100%)",
            height: "min(800px, 100%)",
            border: "1px solid #67676755",
            borderRadius: 16,
          }}
        />
      </View>
    );
  }
  return <MobileJourney />;
}

function toggleItem(items: Set<string>, id: string) {
  const next = new Set(items);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

function MobileJourney() {
  const [french] = useState(() => i18n.cloneInstance({ lng: "fr" }));
  return (
    <I18nextProvider i18n={french}>
      <Journey />
    </I18nextProvider>
  );
}

function Journey() {
  const { t } = useTranslation();
  const [workspaces, setWorkspaces] = useState(INITIAL_WORKSPACES);
  const [projectIds, setProjectIds] = useState(() => new Set(["paseo"]));
  const [workspaceIds, setWorkspaceIds] = useState(() => new Set<string>());
  const [screen, setScreen] = useState<"projects" | "workspace" | "create">("projects");
  const [project, setProject] = useState(PROJECTS[0]);
  const [selected, setSelected] = useState<Selection>({
    workspaceId: "mobile",
    tabKey: "navigation",
  });
  const workspace = workspaces.find(({ row }) => row.workspaceId === selected.workspaceId)!;
  const tab = workspace.tabs.find(({ key }) => key === selected.tabKey)!;

  function openTab(workspaceId: string, tabKey: string) {
    setSelected({ workspaceId, tabKey });
    setScreen("workspace");
  }

  function createWorkspace(name: string) {
    const id = `workspace-${workspaces.length + 1}`;
    const draft: DemoTab = { key: "draft", kind: "agent", label: NEW_AGENT_LABEL };
    setWorkspaces([...workspaces, exampleWorkspace(project, id, name, [draft])]);
    setProjectIds((current) => new Set(current).add(project.id));
    setWorkspaceIds((current) => new Set(current).add(id));
    openTab(id, draft.key);
  }

  function createTab(target: DemoWorkspace, kind: TabKind, label: string) {
    const key = `tab-${target.tabs.length + 1}`;
    const next = { ...target, tabs: [...target.tabs, { key, kind, label }] };
    setWorkspaces(workspaces.map((item) => (item === target ? next : item)));
    openTab(target.row.workspaceId, key);
  }

  if (screen === "create") {
    return (
      <CreateWorkspace
        project={project}
        onBack={() => setScreen("projects")}
        onCreate={createWorkspace}
      />
    );
  }

  if (screen === "workspace") {
    return (
      <WorkspacePreview
        key={`${workspace.row.workspaceId}:${tab.key}`}
        workspace={workspace}
        tab={tab}
        onProjects={() => setScreen("projects")}
        onCreateTab={(kind, label) => createTab(workspace, kind, label)}
      />
    );
  }

  return (
    <View style={styles.screen}>
      <BackHeader title="Projets" onBack={() => setScreen("workspace")} />
      <ScrollView contentContainerStyle={styles.projects} testID="prototype-projects">
        {PROJECTS.map((item) => {
          const expanded = projectIds.has(item.id);
          const projectWorkspaces = workspaces.filter(({ row }) => row.projectViewKey === item.id);
          const tabStatuses = new Set(
            projectWorkspaces.flatMap(({ tabs }) => tabs.map(({ statusBucket }) => statusBucket)),
          );
          const status = expanded
            ? undefined
            : PROJECT_STATUS_PRIORITY.find((bucket) => tabStatuses.has(bucket));
          return (
            <View key={item.id} style={styles.project}>
              <ProjectRowView
                viewKey={item.id}
                projectName={item.name}
                isFirst
                icon={item.icon}
                accessibilityLabel={
                  status ? `${item.name} · ${t(STATUS_LABELS[status])}` : item.name
                }
                leadingAccessory={
                  status ? (
                    <ProjectStatusIndicator
                      displayName={item.name}
                      projectViewKey={item.id}
                      iconDataUri={item.icon.dataUri}
                      emoji={item.icon.emoji}
                      statusBucket={status}
                      backdrop="surfaceSidebar"
                      showDoneBadge
                    />
                  ) : undefined
                }
                expanded={expanded}
                onPress={() => setProjectIds((current) => toggleItem(current, item.id))}
              />
              {expanded ? (
                <View style={styles.projectChildren}>
                  {projectWorkspaces.map((entry) => (
                    <WorkspaceTreeRow
                      key={entry.row.workspaceId}
                      workspace={entry}
                      expanded={workspaceIds.has(entry.row.workspaceId)}
                      selected={selected}
                      onToggle={() =>
                        setWorkspaceIds((current) => toggleItem(current, entry.row.workspaceId))
                      }
                      onOpenTab={openTab}
                      onCreateAgent={() => createTab(entry, "agent", NEW_AGENT_LABEL)}
                    />
                  ))}
                  <Button
                    testID={`prototype-create-${item.id}`}
                    accessibilityLabel={`Nouveau workspace dans ${item.name}`}
                    variant="ghost"
                    leftIcon={Plus}
                    style={styles.createRow}
                    onPress={() => {
                      setProject(item);
                      setScreen("create");
                    }}
                  >
                    Nouveau workspace
                  </Button>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

function WorkspaceTreeRow({
  workspace: { row, tabs },
  expanded,
  selected,
  onToggle,
  onOpenTab,
  onCreateAgent,
}: {
  workspace: DemoWorkspace;
  expanded: boolean;
  selected: Selection;
  onToggle: () => void;
  onOpenTab: (workspaceId: string, tabKey: string) => void;
  onCreateAgent: () => void;
}) {
  const { t } = useTranslation();
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${row.name} · ${t(STATUS_LABELS[row.statusBucket])}`}
        aria-expanded={expanded}
        onPress={onToggle}
        testID={`prototype-workspace-${row.workspaceId}`}
        style={({ pressed }) => [styles.workspaceRow, pressed && styles.pressed]}
      >
        <SidebarWorkspaceRowContent
          workspace={row}
          backdrop="surfaceSidebar"
          isHovered={false}
          isLoading={false}
        >
          <Chevron size={14} color={styles.subtitle.color} />
        </SidebarWorkspaceRowContent>
      </Pressable>
      {expanded ? (
        <View style={styles.tabList} testID={`prototype-tabs-${row.workspaceId}`}>
          <DropdownMenu>
            {tabs.map((tab) => (
              <WorkspaceTabOptionRow
                key={tab.key}
                presentation={presentation(tab)}
                selected={selected.workspaceId === row.workspaceId && selected.tabKey === tab.key}
                testID={`prototype-tab-${tab.key}`}
                statusIndicatorWorkspaceKind={tab.kind === "agent" ? row.workspaceKind : undefined}
                onPress={() => onOpenTab(row.workspaceId, tab.key)}
              />
            ))}
          </DropdownMenu>
          <Button
            variant="ghost"
            leftIcon={Plus}
            style={styles.createTabRow}
            accessibilityLabel={`Nouvel onglet dans ${row.name}`}
            onPress={onCreateAgent}
            testID={`prototype-new-agent-${row.workspaceId}`}
          >
            Nouvel onglet
          </Button>
        </View>
      ) : null}
    </View>
  );
}

function CreateWorkspace({
  project,
  onBack,
  onCreate,
}: {
  project: Project;
  onBack: () => void;
  onCreate: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const trimmed = name.trim();
  function submit() {
    if (trimmed) onCreate(trimmed);
  }

  return (
    <View style={styles.screen}>
      <BackHeader title="Nouveau workspace" onBack={onBack} />
      <View style={styles.form}>
        <Field label="Projet">
          <View style={styles.project}>
            <View style={styles.projectReadOnly}>
              <Text style={styles.label}>{project.icon.emoji}</Text>
              <Text style={styles.label} testID="prototype-selected-project">
                {project.name}
              </Text>
            </View>
          </View>
        </Field>
        <Field label="Nom du workspace">
          <FormTextInput
            testID="prototype-workspace-name"
            accessibilityLabel="Nom du workspace"
            onChangeText={setName}
            placeholder="Ex. Revoir la navigation"
            onSubmitEditing={submit}
            returnKeyType="done"
          />
        </Field>
        <Button
          variant="default"
          style={styles.createButton}
          disabled={!trimmed}
          onPress={submit}
          testID="prototype-create-submit"
        >
          Créer le workspace
        </Button>
      </View>
    </View>
  );
}

function WorkspacePreview({
  workspace: { row },
  tab,
  onProjects,
  onCreateTab,
}: {
  workspace: DemoWorkspace;
  tab: DemoTab;
  onProjects: () => void;
  onCreateTab: (kind: TabKind, label: string) => void;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<{ id: string; text: string; timestamp: number }[]>([]);
  const hasExampleConversation =
    tab.kind === "agent" && tab.key !== "draft" && !tab.key.startsWith("tab-");

  return (
    <View style={styles.screen}>
      <ScreenHeader
        variant="workspace"
        left={
          <View style={styles.headerTitle}>
            <ScreenTitle testID="workspace-header-title">{row.name}</ScreenTitle>
            <Text style={styles.subtitle} numberOfLines={1}>
              {row.projectName}
            </Text>
          </View>
        }
        right={
          <WorkspaceHeaderMenuMobile
            normalizedServerId={row.serverId}
            currentBranchName={row.currentBranch}
            showCreateBrowserTab
            createTerminalDisabled={false}
            showWorkspaceSetup={false}
            importAgentDisabled
            copyPathDisabled={false}
            onCreateDraftTab={() => onCreateTab("agent", NEW_AGENT_LABEL)}
            onCreateBrowser={() => onCreateTab("browser", "Navigateur")}
            onCreateTerminal={() => onCreateTab("terminal", "Terminal")}
            onCreateTerminalWithProfile={(profile) => onCreateTab("terminal", profile.name)}
            onEditTerminalProfiles={() => setNotice("Réglages du terminal · simulation")}
            onOpenImportSheet={() => setNotice("Import · simulation")}
            onOpenSetupTab={() => setNotice("Configuration · simulation")}
            onCopyWorkspacePath={() => setNotice(row.workspaceDirectory)}
            onCopyBranchName={() => setNotice(row.currentBranch)}
            workspaceTools={
              <>
                <DropdownMenuItem
                  leading={<Globe size={16} />}
                  onSelect={() => onCreateTab("browser", "Aperçu du projet")}
                  testID="prototype-open-preview"
                >
                  Ouvrir l’aperçu
                </DropdownMenuItem>
                <DropdownMenuItem
                  leading={<Play size={16} />}
                  onSelect={() => onCreateTab("terminal", "Script de développement")}
                >
                  Lancer un script
                </DropdownMenuItem>
                <WorkspaceActionMenu
                  reviewDisabled={false}
                  commitDisabled={false}
                  commitPending={false}
                  viewPr={null}
                  prLabel="Créer une PR"
                  prDisabled={false}
                  prPending={false}
                  onReview={() => setNotice("Review · simulation")}
                  onCommit={() => setNotice("Commit · simulation")}
                  onViewPr={() => setNotice("PR · simulation")}
                  onPr={() => setNotice("Créer une PR · simulation")}
                />
                <DropdownMenuSeparator />
              </>
            }
          />
        }
      />
      <ScrollView contentContainerStyle={styles.workspaceContent}>
        <Text style={styles.tabTitle} testID="prototype-active-tab">
          {tab.label}
        </Text>
        {notice ? <Text style={styles.subtitle}>{notice}</Text> : null}
        {hasExampleConversation ? (
          <AssistantFileLinkResolverProvider>
            <UserMessage
              timestamp={EXAMPLE_TIME}
              message="Je veux retrouver les onglets d’un workspace depuis Projets."
            />
            <AssistantMessage
              occurrenceKey="navigation-example"
              timestamp={EXAMPLE_TIME}
              phase="complete"
              message="Ouvre Projets, déplie un workspace, puis choisis l’onglet à reprendre."
            />
          </AssistantFileLinkResolverProvider>
        ) : (
          <Text style={styles.subtitle}>
            {tab.kind === "agent"
              ? messages.length === 0 && "Aucun message"
              : "Aperçu de démonstration"}
          </Text>
        )}
        {messages.map(({ id, text, timestamp }) => (
          <UserMessage key={id} timestamp={timestamp} message={text} />
        ))}
      </ScrollView>
      {tab.kind === "agent" ? (
        <View style={styles.composer}>
          <MessageInput
            client={null}
            cwd={row.workspaceDirectory}
            value={input}
            textReplacement={{ key: String(messages.length), text: "" }}
            onChangeText={setInput}
            onSubmit={({ text }) => {
              const timestamp = Date.now();
              setMessages((current) => [
                ...current,
                { id: `${timestamp}-${current.length}`, text, timestamp },
              ]);
              setInput("");
            }}
            attachments={[]}
            attachmentMenuItems={[]}
            defaultSendBehavior="queue"
            placeholder="Écrire un message…"
            submitButtonTestID="prototype-send"
          />
        </View>
      ) : null}
      <Button variant="ghost" style={styles.previewProjectsButton} onPress={onProjects}>
        Projets
      </Button>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  preview: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: { xs: 0, md: theme.spacing[4] },
    backgroundColor: theme.colors.surface2,
  },
  screen: { flex: 1, backgroundColor: theme.colors.surface0 },
  projects: { padding: theme.spacing[3], gap: theme.spacing[2] },
  project: {
    backgroundColor: theme.colors.surface1,
    borderRadius: theme.borderRadius.lg,
    overflow: "hidden",
  },
  projectChildren: { paddingLeft: theme.spacing[3], paddingBottom: theme.spacing[1] },
  workspaceRow: {
    minHeight: 46,
    justifyContent: "center",
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.md,
  },
  pressed: { backgroundColor: theme.colors.surface2 },
  tabList: {
    marginLeft: theme.spacing[4],
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
  },
  createRow: { minHeight: 44, alignSelf: "flex-start", marginLeft: theme.spacing[1] },
  createTabRow: { minHeight: 44, alignSelf: "flex-start", marginLeft: theme.spacing[6] },
  form: { padding: theme.spacing[4], gap: theme.spacing[4] },
  projectReadOnly: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: theme.spacing[3],
    gap: theme.spacing[2],
  },
  label: { color: theme.colors.foreground, fontSize: theme.fontSize.base },
  createButton: { alignSelf: "flex-start" },
  headerTitle: { flex: 1, minWidth: 0 },
  subtitle: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  workspaceContent: { flexGrow: 1, padding: theme.spacing[3], gap: theme.spacing[3] },
  previewProjectsButton: { minHeight: 46, alignSelf: "center" },
  composer: { padding: theme.spacing[2] },
  tabTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
  },
}));
