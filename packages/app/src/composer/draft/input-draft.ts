import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UserComposerAttachment } from "@/attachments/types";
import type { TextReplacement } from "@/composer/types";
import type { DraftAgentControlsProps } from "@/composer/agent-controls";
import type { DraftCommandTarget } from "@/hooks/use-agent-commands-query";
import {
  useAgentFormState,
  type CreateAgentInitialValues,
  type UseAgentFormStateResult,
} from "@/hooks/use-agent-form-state";
import { useDraftAgentFeatures } from "@/hooks/use-draft-agent-features";
import {
  buildDraftAgentControls,
  hasDraftContent,
  resolveDraftKey,
  type DraftKeyInput,
} from "@/composer/draft/input-draft-core";
import {
  buildDraftCommandTarget,
  resolveEffectiveComposerModelId,
  resolveEffectiveComposerThinkingOptionId,
  type ProviderSelectionState,
} from "@/provider-selection/provider-selection";
import { useDraftStore } from "@/stores/draft-store";
import { AfterPaintPublication } from "@/composer/after-paint-publication";
import { useShallow } from "zustand/shallow";
import type { ComposerTextSource } from "@/composer/text-source";
import { isWeb } from "@/constants/platform";
import { materializeAgentProfile, useAgentProfiles } from "@/agent-profiles";

const DEFAULT_NEW_CONVERSATION_VALUES: CreateAgentInitialValues = {
  provider: "codex",
  model: "gpt-6-astra",
  thinkingOptionId: "high",
  modeId: "full-access",
  modelRouting: "manual",
};
const DEFAULT_NEW_CONVERSATION_FEATURE_VALUES = { plan_mode: true };

function resolveDefaultNewConversationSetup(
  composerOptions: AgentInputDraftComposerOptions | undefined,
): {
  initialValues: CreateAgentInitialValues;
  initialFeatureValues: Record<string, unknown>;
} | null {
  if (
    !composerOptions ||
    composerOptions.initialValues !== undefined ||
    composerOptions.initialFeatureValues !== undefined
  ) {
    return null;
  }
  return {
    initialValues: DEFAULT_NEW_CONVERSATION_VALUES,
    initialFeatureValues: DEFAULT_NEW_CONVERSATION_FEATURE_VALUES,
  };
}

function shouldApplyDefaultAgentProfile(
  options: AgentInputDraftComposerOptions | undefined,
): boolean {
  return Boolean(
    options?.defaultAgentProfileId &&
    options.initialValues === undefined &&
    options.initialFeatureValues === undefined,
  );
}

type AttachmentUpdater =
  | UserComposerAttachment[]
  | ((prev: UserComposerAttachment[]) => UserComposerAttachment[]);

interface AgentInputDraftComposerOptions {
  initialServerId: string | null;
  initialValues?: CreateAgentInitialValues;
  initialFeatureValues?: Record<string, unknown>;
  defaultFeatureValues?: Record<string, unknown>;
  fullAccessOnly?: boolean;
  defaultAgentProfileId?: string | null;
  defaultAgentProfilePreferencesLoading?: boolean;
  isVisible?: boolean;
  lockedWorkingDir?: string;
}

interface UseAgentInputDraftInput {
  draftKey: DraftKeyInput;
  composer?: AgentInputDraftComposerOptions;
}

export type DraftComposerState = UseAgentFormStateResult & {
  workingDir: string;
  effectiveModelId: string;
  effectiveThinkingOptionId: string;
  featureValues: Record<string, unknown> | undefined;
  agentControls: DraftAgentControlsProps;
  resolveFeatureValuesForSubmit: () => Promise<Record<string, unknown> | undefined>;
  commandDraft: DraftCommandTarget;
};

function useDefaultAgentProfile(input: {
  enabled: boolean;
  serverId: string | null;
  profileId?: string | null;
  preferencesLoading: boolean;
  formState: UseAgentFormStateResult;
  applyFeatureValues: (values: Record<string, unknown>, provider?: string) => void;
}): boolean {
  const { profiles, isSupported } = useAgentProfiles(input.enabled ? input.serverId : null);
  const key = input.enabled ? `${input.serverId}:${input.profileId}` : null;
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!key || resolvedKey === key || input.preferencesLoading || profiles === null) return;
    const profile = isSupported
      ? profiles.find((entry) => entry.id === input.profileId)
      : undefined;
    if (!profile) {
      setResolvedKey(key);
      return;
    }
    if (input.formState.isAllModelsLoading) return;
    const providerEntry = input.formState.allProviderEntries?.find(
      (entry) => entry.provider === profile.provider,
    );
    if (providerEntry?.status === "loading") return;

    const applied = input.formState.applyProfileAsDefault(materializeAgentProfile(profile));
    setResolvedKey(key);
    if (applied) input.applyFeatureValues(profile.featureValues ?? {}, profile.provider);
  }, [input, isSupported, key, profiles, resolvedKey]);

  return Boolean(
    input.enabled && (input.preferencesLoading || profiles === null || resolvedKey !== key),
  );
}

export interface AgentInputDraft {
  textSource: ComposerTextSource;
  editText: (text: string) => void;
  replaceText: (text: string) => void;
  textReplacement: TextReplacement;
  attachments: UserComposerAttachment[];
  setAttachments: (updater: AttachmentUpdater) => void;
  clear: (lifecycle: "sent" | "abandoned") => void;
  isHydrated: boolean;
  attachmentFocusRequestId: number;
  composerState: DraftComposerState | null;
  isDefaultAgentProfileLoading: boolean;
}

function resolveDraftAccess(
  formState: UseAgentFormStateResult,
  options: AgentInputDraftComposerOptions | undefined,
): UseAgentFormStateResult {
  if (!options?.fullAccessOnly) return formState;
  const fullAccess = formState.modeOptions.find((mode) => mode.isUnattended);
  return fullAccess && fullAccess.id !== formState.selectedMode
    ? { ...formState, selectedMode: fullAccess.id }
    : formState;
}

export function useAgentInputDraft(input: UseAgentInputDraftInput): AgentInputDraft {
  const composerOptions = input.composer;
  const defaultSetup = resolveDefaultNewConversationSetup(composerOptions);
  const workingDir = composerOptions?.lockedWorkingDir?.trim() || "";
  const availableFormState = useAgentFormState({
    workingDir,
    serverId: composerOptions?.initialServerId ?? null,
    initialValues: composerOptions?.initialValues ?? defaultSetup?.initialValues,
    isVisible: composerOptions?.isVisible ?? false,
    isCreateFlow: true,
  });
  const formState = resolveDraftAccess(availableFormState, composerOptions);
  const defaultProfileEnabled = shouldApplyDefaultAgentProfile(composerOptions);
  const draftKey = useMemo(
    () =>
      resolveDraftKey({
        draftKey: input.draftKey,
        selectedServerId: formState.selectedServerId,
      }),
    [formState.selectedServerId, input.draftKey],
  );
  const attachments = useDraftStore(
    useShallow((state) =>
      state.drafts[draftKey]?.lifecycle === "active"
        ? (state.drafts[draftKey].input.attachments ?? [])
        : [],
    ),
  );
  const textSource = useMemo<ComposerTextSource>(
    () => ({
      getSnapshot: () => {
        const record = useDraftStore.getState().drafts[draftKey];
        return record?.lifecycle === "active" ? record.input.text : "";
      },
      subscribe: (listener) =>
        useDraftStore.subscribe((state, previous) => {
          if (
            state.drafts[draftKey]?.input.text !== previous.drafts[draftKey]?.input.text ||
            state.drafts[draftKey]?.lifecycle !== previous.drafts[draftKey]?.lifecycle
          )
            listener();
        }),
    }),
    [draftKey],
  );
  const attachmentFocusRequestId = useDraftStore(
    (state) => state.attachmentFocusRequestByDraftKey[draftKey] ?? 0,
  );
  const [hydratedDraftKey, setHydratedDraftKey] = useState<string | null>(null);
  const isHydrated = hydratedDraftKey === draftKey;
  const textReplacementRevisionRef = useRef(0);
  const [textReplacement, setTextReplacement] = useState<TextReplacement>(() => ({
    key: `${draftKey}:0`,
    text: textSource.getSnapshot(),
  }));

  const publishTextReplacement = useCallback(
    (nextText: string) => {
      textReplacementRevisionRef.current += 1;
      setTextReplacement({
        key: `${draftKey}:${textReplacementRevisionRef.current}`,
        text: nextText,
      });
    },
    [draftKey],
  );

  const saveDraft = useCallback(
    (
      update: (draft: { text: string; attachments: UserComposerAttachment[] }) => {
        text: string;
        attachments: UserComposerAttachment[];
      },
    ) => {
      const store = useDraftStore.getState();
      const current = store.getDraftInput(draftKey) ?? { text: "", attachments: [] };
      const next = update(current);
      if (!hasDraftContent(next)) {
        store.clearDraftInput({ draftKey, lifecycle: "abandoned" });
        return;
      }
      store.saveDraftInput({ draftKey, draft: next });
    },
    [draftKey],
  );

  const textPublication = useMemo(
    () =>
      new AfterPaintPublication<string>((nextText) => {
        useDraftStore.getState().editDraftText({ draftKey, text: nextText });
      }),
    [draftKey],
  );

  const editText = useCallback(
    (nextText: string) => {
      if (isWeb) {
        textPublication.stage(nextText);
      } else {
        useDraftStore.getState().editDraftText({ draftKey, text: nextText });
      }
    },
    [draftKey, textPublication],
  );

  const replaceText = useCallback(
    (nextText: string) => {
      textPublication.cancel();
      useDraftStore.getState().editDraftText({ draftKey, text: nextText });
      publishTextReplacement(nextText);
    },
    [draftKey, publishTextReplacement, textPublication],
  );

  const setAttachments = useCallback(
    (updater: AttachmentUpdater) => {
      saveDraft((current) => ({
        ...current,
        attachments: typeof updater === "function" ? updater(current.attachments) : updater,
      }));
    },
    [saveDraft],
  );

  const clear = useCallback(
    (lifecycle: "sent" | "abandoned") => {
      textPublication.cancel();
      useDraftStore.getState().clearDraftInput({ draftKey, lifecycle });
    },
    [draftKey, textPublication],
  );

  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") textPublication.flush();
    };
    const flush = () => textPublication.flush();
    const canListenForPageHide =
      isWeb && typeof window !== "undefined" && typeof window.addEventListener === "function";
    if (isWeb && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", flushWhenHidden);
    }
    if (canListenForPageHide) {
      window.addEventListener("pagehide", flush);
    }
    return () => {
      if (isWeb && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", flushWhenHidden);
      }
      if (canListenForPageHide) {
        window.removeEventListener("pagehide", flush);
      }
      textPublication.flush();
    };
  }, [textPublication]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await useDraftStore.getState().hydrateDraftInput({ draftKey });
      if (!cancelled) {
        const hydratedText = useDraftStore.getState().getDraftInput(draftKey)?.text ?? "";
        publishTextReplacement(hydratedText);
        setHydratedDraftKey(draftKey);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [draftKey, publishTextReplacement]);

  const providerSelection = useMemo<ProviderSelectionState>(
    () => ({
      provider: formState.selectedProvider,
      modelId: formState.selectedModel,
      modeId: formState.selectedMode,
      thinkingOptionId: formState.selectedThinkingOptionId,
      availableModels: formState.availableModels,
      modeOptions: formState.modeOptions,
    }),
    [
      formState.availableModels,
      formState.modeOptions,
      formState.selectedMode,
      formState.selectedModel,
      formState.selectedProvider,
      formState.selectedThinkingOptionId,
    ],
  );

  const effectiveModelId = useMemo(
    () => resolveEffectiveComposerModelId(providerSelection),
    [providerSelection],
  );

  const effectiveThinkingOptionId = useMemo(
    () => resolveEffectiveComposerThinkingOptionId(providerSelection, effectiveModelId),
    [effectiveModelId, providerSelection],
  );

  const {
    features: draftFeatures,
    featureValues: draftFeatureValues,
    setFeatureValue: setDraftFeatureValue,
    applyProfileFeatureValues,
    resolveForSubmit: resolveFeatureValuesForSubmit,
  } = useDraftAgentFeatures({
    serverId: formState.selectedServerId,
    provider: formState.selectedProvider,
    cwd: workingDir,
    modeId: formState.selectedMode,
    modelId: effectiveModelId,
    thinkingOptionId: effectiveThinkingOptionId,
    initialFeatureValues:
      composerOptions?.initialFeatureValues ?? defaultSetup?.initialFeatureValues,
    defaultFeatureValues: composerOptions?.defaultFeatureValues,
    hasPermissionModes: formState.modeOptions.some((mode) => mode.isUnattended),
  });

  const applyDraftAgentProfile = useCallback(
    (profile: Parameters<typeof formState.applyProfileFromUser>[0]) => {
      formState.applyProfileFromUser(profile);
      applyProfileFeatureValues(profile.featureValues, profile.provider);
    },
    [applyProfileFeatureValues, formState],
  );
  const isDefaultAgentProfileLoading = useDefaultAgentProfile({
    enabled: defaultProfileEnabled,
    serverId: composerOptions?.initialServerId ?? null,
    profileId: composerOptions?.defaultAgentProfileId,
    preferencesLoading: composerOptions?.defaultAgentProfilePreferencesLoading ?? false,
    formState,
    applyFeatureValues: applyProfileFeatureValues,
  });

  const commandDraft = useMemo(
    () =>
      buildDraftCommandTarget({
        selection: providerSelection,
        cwd: workingDir,
        effectiveModelId,
        effectiveThinkingOptionId,
        featureValues: draftFeatureValues,
      }),
    [
      effectiveModelId,
      effectiveThinkingOptionId,
      draftFeatureValues,
      providerSelection,
      workingDir,
    ],
  );

  const composerState = useMemo<DraftComposerState | null>(() => {
    if (!composerOptions) {
      return null;
    }

    return {
      ...formState,
      workingDir,
      effectiveModelId,
      effectiveThinkingOptionId,
      featureValues: draftFeatureValues,
      resolveFeatureValuesForSubmit,
      agentControls: buildDraftAgentControls({
        formState,
        features: draftFeatures,
        onSetFeature: setDraftFeatureValue,
        onApplyAgentProfile: applyDraftAgentProfile,
      }),
      commandDraft,
    };
  }, [
    commandDraft,
    composerOptions,
    effectiveModelId,
    effectiveThinkingOptionId,
    draftFeatures,
    draftFeatureValues,
    resolveFeatureValuesForSubmit,
    applyDraftAgentProfile,
    formState,
    setDraftFeatureValue,
    workingDir,
  ]);

  return {
    textSource,
    editText,
    replaceText,
    textReplacement,
    attachments,
    setAttachments,
    clear,
    isHydrated,
    attachmentFocusRequestId,
    composerState,
    isDefaultAgentProfileLoading,
  };
}

export const __private__ = {
  resolveDraftKey,
  resolveDefaultNewConversationSetup,
  resolveEffectiveComposerModelId,
  resolveEffectiveComposerThinkingOptionId,
  buildDraftCommandTarget,
  buildDraftAgentControls,
};
