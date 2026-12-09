import { InteractiveStateWriter } from "./state-writer";
import {
  useEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
  Component,
  type ReactNode,
} from "react";
import { ScrollView, Text, View } from "react-native";
import { isWeb } from "@/constants/platform";
import { InteractiveRenderer, getArtifactNames, usesWideLayout } from "./renderer";
import { useTranslation } from "react-i18next";
import { useFetchQueries } from "@/data/query";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  InteractiveDocumentSchema,
  getMultiSelectionFields,
  readMultiSelection,
  validateInteractiveSource,
  type InteractiveDocument,
  type InteractiveState,
} from "@getpaseo/protocol/interactive-response";
import type { ToolCallItem } from "@/types/stream";
import { Button } from "@/components/ui/button";
import { describeToolCall } from "@/tool-calls/detail-level/grouping";
import { useInteractiveConversation } from "./context";
import { interactiveToolDocumentId } from "./tool-result";
import { library } from "./library";
import { InteractiveFields, type FieldChange } from "./fields";
import { artifactProposal } from "./artifact";
import { styles } from "./styles";
import { sendConversationAction } from "./send";

class RenderBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
export function InteractiveResponseCard({ items }: { items: ToolCallItem[] }) {
  const context = useInteractiveConversation();
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState<string>();
  const proposals = items.map((item) => ({
    id: item.id,
    documentId: interactiveToolDocumentId(item),
    status: describeToolCall(item).status,
  }));
  const queries = useFetchQueries<InteractiveDocument>(
    proposals.map(({ id, documentId, status }) => ({
      dataShape: "value",
      staleTimeMs: 0,
      queryKey: ["interactive-response", context?.serverId, context?.agentId, documentId ?? id],
      enabled: !!documentId && !!context?.client && context.supported && status === "completed",
      queryFn: async () => {
        const result = await context!.client!.getInteractiveResponse(context!.agentId, documentId!);
        if (result.error || !result.document)
          throw new Error(result.error ?? t("interactive.loadError"));
        const document = InteractiveDocumentSchema.parse(result.document);
        validateInteractiveSource(document.source);
        return document;
      },
    })),
  );
  const selectedIndex = proposals.findIndex(({ id }) => id === selectedId);
  const firstSuccessIndex = proposals.findIndex(
    ({ documentId, status }) => documentId && status === "completed",
  );
  const activeIndex = selectedIndex >= 0 ? selectedIndex : Math.max(0, firstSuccessIndex);
  const activeSource = queries[activeIndex]?.data?.source;
  const wide = useMemo(() => activeSource && usesWideLayout(activeSource), [activeSource]);
  const artifactNames = useMemo(
    () => (activeSource ? getArtifactNames(activeSource) : []),
    [activeSource],
  );
  const [artifactWidths, setArtifactWidths] = useState<Record<string, Record<string, number>>>({});
  const reportWidth = useCallback((documentId: string, name: string, pixels: number) => {
    setArtifactWidths((previous) =>
      previous[documentId]?.[name] === pixels
        ? previous
        : { ...previous, [documentId]: { ...previous[documentId], [name]: pixels } },
    );
  }, []);
  const activeDocumentId = proposals[activeIndex]?.documentId;
  const activeWidths = activeDocumentId ? artifactWidths[activeDocumentId] : undefined;
  const hasArtifact = artifactNames.length > 0;
  const artifactWidth =
    isWeb && hasArtifact && artifactNames.every((name) => activeWidths?.[name] !== undefined)
      ? Math.max(320, ...artifactNames.map((name) => activeWidths![name]!))
      : undefined;
  const multiple = proposals.length > 1;
  if (!context?.supported)
    return <Text style={[styles.centered, styles.error]}>{t("interactive.updateHost")}</Text>;

  return (
    <View
      style={[
        styles.card,
        wide || (hasArtifact && artifactWidth === undefined) ? styles.wide : undefined,
        !wide && artifactWidth !== undefined ? styles.artifactCard(artifactWidth) : undefined,
      ]}
      testID="interactive-response-rail"
    >
      {multiple ? (
        <ScrollView
          horizontal
          style={styles.navigation}
          contentContainerStyle={styles.tabs}
          keyboardShouldPersistTaps="handled"
        >
          {proposals.map(({ id }, index) => (
            <ProposalButton
              key={id}
              id={id}
              active={index === activeIndex}
              title={
                queries[index]?.data?.title ?? t("interactive.proposal", { number: index + 1 })
              }
              onSelect={setSelectedId}
            />
          ))}
        </ScrollView>
      ) : null}
      {proposals.map(({ id, documentId, status }, index) => (
        <View key={id} style={index !== activeIndex && styles.hidden} testID="interactive-response">
          <Proposal
            documentId={documentId}
            status={status}
            query={queries[index]!}
            showTitle={!multiple}
            reportWidth={reportWidth}
          />
        </View>
      ))}
    </View>
  );
}

const SELECTED = { selected: true };
const UNSELECTED = { selected: false };

function ProposalButton({
  id,
  active,
  title,
  onSelect,
}: {
  id: string;
  active: boolean;
  title: string;
  onSelect: (id: string) => void;
}) {
  const onPress = useCallback(() => onSelect(id), [id, onSelect]);
  return (
    <Button
      size="sm"
      variant={active ? "secondary" : "ghost"}
      accessibilityState={active ? SELECTED : UNSELECTED}
      aria-pressed={active}
      onPress={onPress}
    >
      {title}
    </Button>
  );
}

function Proposal({
  documentId,
  status,
  query,
  showTitle,
  reportWidth,
}: {
  documentId: string | null;
  status: ReturnType<typeof describeToolCall>["status"];
  query: UseQueryResult<InteractiveDocument, Error>;
  showTitle: boolean;
  reportWidth: (documentId: string, name: string, pixels: number) => void;
}) {
  const { t } = useTranslation();
  const { refetch } = query;
  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);
  if (status === "running" || status === "executing")
    return <Text style={[styles.pageContent, styles.muted]}>{t("interactive.generating")}</Text>;
  if (status !== "completed" || !documentId)
    return (
      <Text accessibilityRole="alert" style={[styles.pageContent, styles.error]}>
        {t("interactive.generationError")}
      </Text>
    );
  if (query.isError)
    return (
      <View style={[styles.content, styles.pageContent]}>
        <Text accessibilityRole="alert" style={styles.error}>
          {String(query.error.message)}
        </Text>
        <Button size="sm" onPress={reload}>
          {t("interactive.retry")}
        </Button>
      </View>
    );
  if (!query.data)
    return <Text style={[styles.pageContent, styles.muted]}>{t("interactive.loading")}</Text>;
  return (
    <DocumentView
      key={`${documentId}:${query.dataUpdatedAt}`}
      document={query.data}
      reload={reload}
      showTitle={showTitle}
      reportWidth={reportWidth}
    />
  );
}
function DocumentView({
  document,
  reload,
  showTitle,
  reportWidth,
}: {
  document: InteractiveDocument;
  reload: () => unknown;
  showTitle: boolean;
  reportWidth: (documentId: string, name: string, pixels: number) => void;
}) {
  const context = useInteractiveConversation()!;
  const { t } = useTranslation();
  const [state, setState] = useState(document.state);
  const artifactNames = useMemo(() => getArtifactNames(document.source), [document.source]);
  const multiSelections = useMemo(
    () => getMultiSelectionFields(validateInteractiveSource(document.source)),
    [document.source],
  );
  const latestState = useRef(document.state);
  const blocked = useRef(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<"idle" | "sent" | "queued">("idle");
  const request = useRef<{
    id: string;
    text: string;
    interactiveReference: { documentId: string; revision: number };
  } | null>(null);
  const sending = useRef(false);
  const runtimes = useRef(new Set<() => Promise<void>>());
  const registerRuntime = useCallback((flush: () => Promise<void>) => {
    runtimes.current.add(flush);
    return () => {
      runtimes.current.delete(flush);
    };
  }, []);
  const alive = useRef(true);
  const [writer] = useState(
    () =>
      new InteractiveStateWriter(
        document.revision,
        async (revision, next) => {
          const result = await context.client!.updateInteractiveResponse(
            context.agentId,
            document.id,
            revision,
            next,
          );
          if (result.error || !result.document)
            throw new Error(result.error ?? t("interactive.saveError"));
          return result.document.revision;
        },
        (failure) => {
          blocked.current = true;
          if (alive.current) setError(failure.message);
        },
      ),
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const change = useCallback(
    (name: string, value: FieldChange) => {
      if (blocked.current || context.readOnly || status !== "idle" || request.current) return;
      const current = latestState.current;
      const next: InteractiveState = {
        ...current,
        [name]: typeof value === "function" ? value(current[name]) : value,
      };
      latestState.current = next;
      setState(next);
      writer.write(next);
    },
    [context.readOnly, status, writer],
  );
  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError("");
    try {
      const results = await Promise.allSettled(Array.from(runtimes.current, (flush) => flush()));
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
      await writer.flush();
      if (blocked.current) throw new Error(t("interactive.reloadConflict"));
      const submittedState = latestState.current;
      const customProposal = artifactProposal(submittedState, artifactNames);
      const choices = multiSelections.map(({ name, label, options }) => {
        const selected = new Set(readMultiSelection(submittedState[name]));
        const labels = options.filter(({ id }) => selected.has(id)).map((option) => option.label);
        return `${label}: ${JSON.stringify(labels)}`;
      });
      const basicFields = Object.entries(submittedState)
        .filter(([name]) => !multiSelections.some((field) => field.name === name))
        .map(([key, value]) => `${key}: ${String(value)}`);
      request.current ??= {
        id: crypto.randomUUID(),
        text: [
          ...(customProposal
            ? [customProposal]
            : [`${document.title} — ${document.summary}`, ...basicFields]),
          ...choices,
        ].join("\n"),
        interactiveReference: { documentId: document.id, revision: writer.revision },
      };
      setStatus(await sendConversationAction(context, request.current));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      sending.current = false;
      setPending(false);
    }
  }, [context, document, t, writer, artifactNames, multiSelections]);
  const retry = useCallback(() => {
    if (blocked.current) reload();
    else void send();
  }, [reload, send]);
  const reportArtifactWidth = useCallback(
    (name: string, pixels: number) => reportWidth(document.id, name, pixels),
    [document.id, reportWidth],
  );
  const fields = useMemo(
    () => ({
      state,
      change,
      registerRuntime,
      reportArtifactWidth,
      disabled: context.readOnly || pending || status !== "idle" || Boolean(error),
    }),
    [state, change, registerRuntime, reportArtifactWidth, context.readOnly, pending, status, error],
  );
  const fallback = useMemo(
    () => (
      <Text accessibilityRole="alert" style={styles.error}>
        {t("interactive.renderError")}
      </Text>
    ),
    [t],
  );
  const proposal = artifactProposal(state, artifactNames);
  const label = status === "idle" ? "interactive.send" : (`interactive.${status}` as const);
  return (
    <>
      <View style={[styles.pageContent, styles.content]} testID="interactive-response-content">
        {showTitle ? <Text style={styles.title}>{document.title}</Text> : null}
        {document.summary ? <Text style={styles.muted}>{document.summary}</Text> : null}
        <RenderBoundary fallback={fallback}>
          <InteractiveFields.Provider value={fields}>
            <InteractiveRenderer source={document.source} library={library} />
          </InteractiveFields.Provider>
        </RenderBoundary>
        {proposal ? <Text style={styles.text}>{proposal}</Text> : null}
        {error ? (
          <View style={styles.content}>
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
            <View style={styles.row}>
              <Button size="sm" variant="ghost" onPress={reload}>
                {t("interactive.reload")}
              </Button>
              {!blocked.current ? (
                <Button size="sm" onPress={retry}>
                  {t("interactive.retry")}
                </Button>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>
      {!context.readOnly ? (
        <View style={styles.footer}>
          <Button
            size="sm"
            variant={status === "idle" ? "default" : "secondary"}
            onPress={send}
            loading={pending}
            disabled={status !== "idle" || !context.client}
          >
            {t(label)}
          </Button>
        </View>
      ) : null}
    </>
  );
}
