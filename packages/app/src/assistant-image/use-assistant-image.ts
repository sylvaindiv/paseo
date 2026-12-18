import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { ImageLoadEvent } from "react-native";
import { useTranslation } from "react-i18next";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { AttachmentMetadata } from "@/attachments/types";
import { isWeb } from "@/constants/platform";
import { useStableEvent } from "@/hooks/use-stable-event";
import { retainAttachmentForGarbageCollection } from "@/attachments/gc-retention";
import {
  persistAttachmentFromBytes,
  persistAttachmentFromDataUrl,
  releaseAttachmentPreviewUrl,
  resolveAttachmentPreviewUrl,
} from "@/attachments/service";
import { createPreviewAttachmentId, parseImageDataUrl } from "@/attachments/utils";
import {
  getAssistantImageMetadata,
  setAssistantImageMetadata,
} from "@/utils/assistant-image-metadata";
import { resolveAssistantImageSource } from "@/utils/assistant-image-source";
import { createAssistantImageAcquisitionCache } from "./acquisition-cache";
import {
  createAssistantImageFileAcquisition,
  type AssistantImageAcquisition,
  type AssistantImageFileAcquisitionPort,
} from "./file-acquisition";
import {
  createAssistantImageLifecycle,
  transitionAssistantImageLifecycle,
  type AssistantImageLifecycle,
  type AssistantImageLifecycleEvent,
} from "./lifecycle";
import {
  type AssistantImageRenderedDimensionsReader,
  resolveAssistantImageLoadDimensions,
} from "./load-dimensions";
import { runAssistantImageOperationWithRetry } from "./retry";

interface AssistantImageRenderBinding {
  uri: string;
  onRef: (instance: unknown) => void;
  onLoad: (event: ImageLoadEvent) => void;
  onError: () => void;
}

const renderedDimensions: AssistantImageRenderedDimensionsReader = {
  read(renderedImage) {
    if (!isWeb || !(renderedImage instanceof HTMLElement)) {
      return null;
    }
    const image = renderedImage.querySelector("img");
    return image && image.naturalWidth > 0 && image.naturalHeight > 0
      ? { width: image.naturalWidth, height: image.naturalHeight }
      : null;
  },
};

export type AssistantImageResult =
  | {
      status: "loading";
      binding: AssistantImageRenderBinding | null;
      aspectRatio: number | null;
    }
  | {
      status: "loaded";
      binding: AssistantImageRenderBinding;
      aspectRatio: number;
    }
  | { status: "failed"; message: string };

interface UseAssistantImageInput {
  source: string;
  occurrenceKey: string;
  client?: DaemonClient | null;
  workspaceRoot?: string;
  serverId?: string;
}

type PreviewUrlState =
  | { status: "waiting" }
  | { status: "loading" }
  | { status: "loaded"; uri: string }
  | { status: "failed" };

type AttachmentAcquisitionState =
  | { status: "waiting" }
  | { status: "loading" }
  | { status: "loaded"; attachment: AttachmentMetadata }
  | { status: "failed" };

interface DataImage {
  mimeType: string;
  base64: string;
  cacheKey: string;
}

const attachmentAcquisitionCache = createAssistantImageAcquisitionCache<AttachmentMetadata>({
  capacity: 500,
  onRetain: (attachment) => retainAttachmentForGarbageCollection(attachment.id),
});

interface CachedPreviewUrl {
  attachment: AttachmentMetadata;
  uri: string;
}

const previewUrlCache = createAssistantImageAcquisitionCache<CachedPreviewUrl>({
  capacity: 500,
  onRetain:
    ({ attachment, uri }) =>
    () => {
      void releaseAttachmentPreviewUrl({ attachment, url: uri });
    },
});

const LOADED_IMAGE_CACHE_CAPACITY = 500;
const loadedImageCache = new Map<string, number>();

function getLoadedImageAspectRatio(uri: string): number | null {
  const aspectRatio = loadedImageCache.get(uri);
  if (aspectRatio === undefined) {
    return null;
  }
  loadedImageCache.delete(uri);
  loadedImageCache.set(uri, aspectRatio);
  return aspectRatio;
}

function rememberLoadedImage(uri: string, aspectRatio: number): void {
  loadedImageCache.delete(uri);
  loadedImageCache.set(uri, aspectRatio);
  if (loadedImageCache.size <= LOADED_IMAGE_CACHE_CAPACITY) {
    return;
  }
  const leastRecentlyUsedUri = loadedImageCache.keys().next().value;
  if (leastRecentlyUsedUri !== undefined) {
    loadedImageCache.delete(leastRecentlyUsedUri);
  }
}

function useAttachmentAcquisition(
  acquisition: AssistantImageAcquisition | null,
): AttachmentAcquisitionState {
  const acquisitionKey = acquisition?.key ?? null;
  const [entry, setEntry] = useState<{
    key: string | null;
    state: AttachmentAcquisitionState;
  }>(() => {
    const cached = acquisitionKey ? attachmentAcquisitionCache.peek(acquisitionKey) : undefined;
    return {
      key: acquisitionKey,
      state: cached ? { status: "loaded", attachment: cached } : { status: "waiting" },
    };
  });

  useEffect(() => {
    let disposed = false;
    let releaseCurrent: (() => void) | null = null;
    if (!acquisition || !acquisitionKey) {
      setEntry({ key: null, state: { status: "waiting" } });
      return;
    }

    const acquireCurrent = () => {
      releaseCurrent?.();
      const retained = attachmentAcquisitionCache.acquireRetained(
        acquisitionKey,
        acquisition.locate,
      );
      releaseCurrent = retained.release;
      return retained;
    };
    const initial = acquireCurrent();
    if (initial.value) {
      setEntry({ key: acquisitionKey, state: { status: "loaded", attachment: initial.value } });
      return () => {
        disposed = true;
        releaseCurrent?.();
      };
    }

    setEntry({ key: acquisitionKey, state: { status: "loading" } });
    void (async () => {
      let firstAttempt: ReturnType<typeof acquireCurrent> | null = initial;
      try {
        const attachment = await runAssistantImageOperationWithRetry({
          operation: async () => {
            const retained = firstAttempt ?? acquireCurrent();
            firstAttempt = null;
            return await retained.promise;
          },
          shouldStop: () => disposed,
        });
        if (!disposed) {
          setEntry({ key: acquisitionKey, state: { status: "loaded", attachment } });
        }
      } catch (error) {
        if (!disposed) {
          console.warn("[assistant-image] Failed to acquire image attachment", error);
          setEntry({ key: acquisitionKey, state: { status: "failed" } });
        }
      }
    })();
    return () => {
      disposed = true;
      releaseCurrent?.();
    };
  }, [acquisition, acquisitionKey]);

  if (!acquisitionKey) {
    return { status: "waiting" };
  }
  const cached = attachmentAcquisitionCache.peek(acquisitionKey);
  if (cached) {
    return { status: "loaded", attachment: cached };
  }
  return entry.key === acquisitionKey ? entry.state : { status: "waiting" };
}

function createDataImageAcquisition(input: {
  source: string;
  dataImage: DataImage | null;
}): AssistantImageAcquisition | null {
  if (!input.dataImage) {
    return null;
  }
  const { dataImage, source } = input;
  return {
    key: dataImage.cacheKey,
    locate: async () =>
      await persistAttachmentFromDataUrl({
        id: createPreviewAttachmentId({
          mimeType: dataImage.mimeType,
          contentLength: dataImage.base64.length,
          contentKey: dataImage.cacheKey,
        }),
        dataUrl: source,
        mimeType: dataImage.mimeType,
      }),
  };
}

function usePreviewUrl(attachment: AttachmentMetadata | null | undefined): PreviewUrlState {
  const id = attachment?.id;
  const storageType = attachment?.storageType;
  const storageKey = attachment?.storageKey;
  const mimeType = attachment?.mimeType;
  const previewKey =
    id && storageType && storageKey && mimeType
      ? `${id}:${storageType}:${storageKey}:${mimeType}`
      : null;
  const [entry, setEntry] = useState<{ key: string | null; state: PreviewUrlState }>(() => {
    return {
      key: previewKey,
      state: { status: "waiting" },
    };
  });
  const getCurrentAttachment = useStableEvent(() => attachment ?? null);

  useLayoutEffect(() => {
    let disposed = false;
    let releaseCurrent: (() => void) | null = null;
    const current = getCurrentAttachment();

    if (!current || !previewKey) {
      setEntry({ key: null, state: { status: "waiting" } });
      return;
    }

    const acquireCurrent = () => {
      releaseCurrent?.();
      const retained = previewUrlCache.acquireRetained(previewKey, async () => ({
        attachment: current,
        uri: await resolveAttachmentPreviewUrl(current),
      }));
      releaseCurrent = retained.release;
      return retained;
    };
    const initial = acquireCurrent();
    if (initial.value) {
      setEntry({ key: previewKey, state: { status: "loaded", uri: initial.value.uri } });
      return () => {
        disposed = true;
        releaseCurrent?.();
      };
    }

    setEntry({ key: previewKey, state: { status: "loading" } });
    void (async () => {
      let firstAttempt: ReturnType<typeof acquireCurrent> | null = initial;
      try {
        const preview = await runAssistantImageOperationWithRetry({
          operation: async () => {
            const retained = firstAttempt ?? acquireCurrent();
            firstAttempt = null;
            return await retained.promise;
          },
          shouldStop: () => disposed,
        });
        if (!disposed) {
          setEntry({ key: previewKey, state: { status: "loaded", uri: preview.uri } });
        }
      } catch (error) {
        if (!disposed) {
          console.warn("[assistant-image] Failed to resolve image preview URL", error);
          setEntry({ key: previewKey, state: { status: "failed" } });
        }
      }
    })();

    return () => {
      disposed = true;
      releaseCurrent?.();
    };
  }, [getCurrentAttachment, previewKey]);

  if (!previewKey) {
    return { status: "waiting" };
  }
  return entry.key === previewKey ? entry.state : { status: "waiting" };
}

function lifecycleReducer(
  state: AssistantImageLifecycle,
  event: AssistantImageLifecycleEvent,
): AssistantImageLifecycle {
  return transitionAssistantImageLifecycle(state, event);
}

export function useAssistantImage({
  source,
  occurrenceKey,
  client,
  workspaceRoot,
  serverId,
}: UseAssistantImageInput): AssistantImageResult {
  const { t } = useTranslation();
  const resolution = useMemo(
    () => resolveAssistantImageSource({ source, workspaceRoot }),
    [source, workspaceRoot],
  );
  const dataImage = useMemo(() => parseImageDataUrl(source), [source]);
  const fileAcquisition = useMemo(() => {
    const port: AssistantImageFileAcquisitionPort | null = client
      ? {
          readFile: async (cwd, path) => await client.readFile(cwd, path),
          persist: persistAttachmentFromBytes,
        }
      : null;
    return createAssistantImageFileAcquisition({
      port,
      resolution,
      serverId,
      occurrenceKey,
      unavailableMessage: t("message.attachments.imagePreviewUnavailable"),
    });
  }, [client, occurrenceKey, resolution, serverId, t]);
  const dataImageAcquisition = useMemo(
    () => createDataImageAcquisition({ source, dataImage }),
    [dataImage, source],
  );
  const attachment = useAttachmentAcquisition(dataImageAcquisition ?? fileAcquisition);
  const preview = usePreviewUrl(attachment.status === "loaded" ? attachment.attachment : null);
  const directUri = resolution?.kind === "direct" && !dataImage ? resolution.uri : null;
  const previewUri = preview.status === "loaded" ? preview.uri : null;
  const uri = directUri ?? previewUri;
  const cachedAspectRatio = useMemo(
    () => getAssistantImageMetadata({ source, workspaceRoot, serverId })?.aspectRatio ?? null,
    [serverId, source, workspaceRoot],
  );
  const [lifecycle, dispatchLifecycle] = useReducer(
    lifecycleReducer,
    uri,
    (initialUri): AssistantImageLifecycle => {
      if (initialUri) {
        const aspectRatio = getLoadedImageAspectRatio(initialUri);
        if (aspectRatio !== null) {
          return { status: "loaded", uri: initialUri, aspectRatio };
        }
      }
      return createAssistantImageLifecycle();
    },
  );
  const dispatch = useCallback((event: AssistantImageLifecycleEvent) => {
    if (event.type === "image_loaded") {
      rememberLoadedImage(event.uri, event.aspectRatio);
    } else if (event.type === "failed" && event.uri) {
      loadedImageCache.delete(event.uri);
    }
    dispatchLifecycle(event);
  }, []);
  const renderedImageRef = useRef<unknown>(null);
  const handleImageRef = useCallback((instance: unknown) => {
    renderedImageRef.current = instance;
  }, []);

  useEffect(() => {
    if (!uri) {
      dispatch({ type: "preview_released" });
      return;
    }

    dispatch({
      type: "preview_created",
      uri,
      aspectRatio: cachedAspectRatio,
    });
  }, [cachedAspectRatio, dispatch, uri]);

  const handleImageError = useCallback(() => {
    if (uri) {
      dispatch({
        type: "failed",
        uri,
        message: t("message.attachments.imageUnavailable"),
      });
    }
  }, [dispatch, t, uri]);
  const handleImageLoad = useCallback(
    (event: ImageLoadEvent) => {
      if (!uri) {
        return;
      }
      const nativeEvent = event.nativeEvent as ImageLoadEvent["nativeEvent"] & {
        target?: { naturalWidth?: unknown; naturalHeight?: unknown };
      };
      const dimensions = resolveAssistantImageLoadDimensions({
        source: nativeEvent.source,
        target: nativeEvent.target,
        renderedImage: renderedImageRef.current,
        renderedDimensions,
      });
      const metadata = dimensions
        ? setAssistantImageMetadata({ source, workspaceRoot, serverId }, dimensions)
        : null;
      const aspectRatio = metadata?.aspectRatio ?? cachedAspectRatio;
      if (!aspectRatio) {
        dispatch({
          type: "failed",
          uri,
          message: t("message.attachments.imageUnavailable"),
        });
        return;
      }
      dispatch({ type: "image_loaded", uri, aspectRatio });
    },
    [cachedAspectRatio, dispatch, serverId, source, t, uri, workspaceRoot],
  );

  if (!resolution || attachment.status === "failed" || preview.status === "failed") {
    return { status: "failed", message: t("message.attachments.imageUnavailable") };
  }
  const hasCurrentLifecycleUri = lifecycle.status !== "failed" && lifecycle.uri === uri;
  let binding: AssistantImageRenderBinding | null = null;
  if (hasCurrentLifecycleUri && lifecycle.uri) {
    binding = {
      uri: lifecycle.uri,
      onRef: handleImageRef,
      onLoad: handleImageLoad,
      onError: handleImageError,
    };
  }
  if (lifecycle.status === "loaded" && lifecycle.uri === uri) {
    return {
      status: "loaded",
      binding: {
        uri: lifecycle.uri,
        onRef: handleImageRef,
        onLoad: handleImageLoad,
        onError: handleImageError,
      },
      aspectRatio: lifecycle.aspectRatio,
    };
  }
  if (lifecycle.status === "failed") {
    return lifecycle;
  }
  return {
    status: "loading",
    binding,
    aspectRatio: (hasCurrentLifecycleUri ? lifecycle.aspectRatio : null) ?? cachedAspectRatio,
  };
}
