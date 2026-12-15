import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { InteractiveFields } from "./fields";
import { artifactMessage, type ArtifactPalette } from "./artifact";
import { artifactDocument } from "./runtime/document";
import { useArtifactActive } from "./visibility";

export interface ArtifactCommand {
  session: string;
  command:
    | { type: "disabled"; disabled: boolean }
    | { type: "flush"; id: number }
    | { type: "viewport"; visible: boolean; availableWidth?: number }
    | { type: "theme"; colorScheme: "light" | "dark"; palette?: ArtifactPalette };
}
interface PendingFlush {
  promise: Promise<void>;
  id: number;
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
interface ArtifactOptions {
  html: string;
  name: string;
  post: (command: ArtifactCommand) => void;
  colorScheme: "light" | "dark";
  palette?: ArtifactPalette;
}
export function useArtifact({ html, name, post, colorScheme, palette }: ArtifactOptions) {
  const active = useArtifactActive();
  const activeRef = useRef(active);
  activeRef.current = active;
  const [mounted, setMounted] = useState(active);
  const mountedRef = useRef(active);
  const suspending = useRef(false);
  const fields = useContext(InteractiveFields);
  const { registerRuntime } = fields;
  const { t } = useTranslation();
  const visible = active && fields.proposalVisible !== false;
  const availableWidth = fields.artifactAvailableWidth;
  const latest = useRef({ fields, post, colorScheme, palette, visible, availableWidth });
  latest.current = { fields, post, colorScheme, palette, visible, availableWidth };
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [measuredHeight, setMeasuredHeight] = useState<number>();
  const [revision, setRevision] = useState(0);
  const [sessionId] = useState(() => crypto.randomUUID());
  const session = `${sessionId}:${revision}`;
  const currentSession = useRef(session);
  currentSession.current = session;
  const [initial] = useState(() => fields.state[name]);
  const source = useRef("");
  const sourceRevision = useRef(-1);
  const ready = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const failed = useRef(false);
  const pending = useRef<PendingFlush | null>(null);
  const nextId = useRef(0);
  if (sourceRevision.current !== revision) {
    sourceRevision.current = revision;
    const value = revision === 0 ? initial : fields.state[name];
    source.current = artifactDocument({
      session,
      html,
      initial: typeof value === "string" ? value : undefined,
      disabled: fields.disabled,
      colorScheme,
      palette,
    });
  }
  const fail = useCallback(() => {
    failed.current = true;
    setStatus("error");
    if (pending.current) {
      clearTimeout(pending.current.timer);
      pending.current.reject(new Error(t("interactive.renderError")));
      pending.current = null;
    }
  }, [t]);
  const receive = useCallback(
    (raw: unknown) => {
      const parsed = z.object({ session: z.literal(session), message: z.unknown() }).safeParse(raw);
      if (
        !parsed.success ||
        !alive.current ||
        !mountedRef.current ||
        failed.current ||
        currentSession.current !== session
      )
        return;
      try {
        const message = artifactMessage(parsed.data.message);
        if (message.type === "ready") {
          ready.current = true;
          setStatus("ready");
          latest.current.post({
            session,
            command: { type: "disabled", disabled: latest.current.fields.disabled },
          });
          latest.current.post({
            session,
            command: {
              type: "theme",
              colorScheme: latest.current.colorScheme,
              palette: latest.current.palette,
            },
          });
          latest.current.post({
            session,
            command: {
              type: "viewport",
              visible: latest.current.visible,
              availableWidth: latest.current.availableWidth,
            },
          });
          if (pending.current)
            latest.current.post({ session, command: { type: "flush", id: pending.current.id } });
        } else if (message.type === "width") {
          if (latest.current.visible && message.availableWidth === latest.current.availableWidth)
            latest.current.fields.reportArtifactWidth?.(name, session, message);
        } else if (message.type === "height") {
          if (latest.current.visible) setMeasuredHeight(message.pixels);
        } else if (message.type === "error") fail();
        else if (message.type === "state") latest.current.fields.change(name, message.value);
        else if (pending.current?.id === message.id) {
          clearTimeout(pending.current.timer);
          pending.current.resolve();
          pending.current = null;
        }
      } catch {
        fail();
      }
    },
    [session, name, fail],
  );
  useEffect(() => {
    latest.current.post({ session, command: { type: "disabled", disabled: fields.disabled } });
  }, [session, fields.disabled]);
  useEffect(() => {
    latest.current.post({ session, command: { type: "theme", colorScheme, palette } });
  }, [session, colorScheme, palette]);
  useEffect(() => {
    if (ready.current)
      latest.current.post({ session, command: { type: "viewport", visible, availableWidth } });
  }, [session, visible, availableWidth]);
  const flush = useCallback(() => {
    if (failed.current) return Promise.reject(new Error(t("interactive.renderError")));
    if (pending.current) return pending.current.promise;
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((done, rejectFlush) => {
      resolve = done;
      reject = rejectFlush;
    });
    const id = ++nextId.current;
    const timer = setTimeout(fail, 10000);
    pending.current = { id, resolve, reject, timer, promise };
    latest.current.post({ session, command: { type: "disabled", disabled: true } });
    if (ready.current) latest.current.post({ session, command: { type: "flush", id } });
    return promise;
  }, [session, fail, t]);
  useEffect(
    () => (mounted ? registerRuntime(flush) : undefined),
    [registerRuntime, flush, mounted],
  );
  useEffect(() => {
    if (!mounted) return;
    const timer = setTimeout(() => {
      if (!ready.current) fail();
    }, 10000);
    return () => {
      clearTimeout(timer);
      if (pending.current) {
        clearTimeout(pending.current.timer);
        pending.current.reject(new Error(t("interactive.renderError")));
        pending.current = null;
      }
    };
  }, [fail, revision, t, mounted]);
  const reload = useCallback(() => {
    ready.current = false;
    failed.current = false;
    setStatus("loading");
    setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    if (active) {
      if (!mountedRef.current) {
        mountedRef.current = true;
        reload();
        setMounted(true);
      }
      return;
    }
    if (!mountedRef.current || suspending.current) return;
    suspending.current = true;
    // Retain the shell until it acknowledges queued input; then release its worker.
    void flush()
      .catch(() => undefined)
      .finally(() => {
        suspending.current = false;
        if (!alive.current) return;
        if (activeRef.current) reload();
        else {
          mountedRef.current = false;
          setMounted(false);
        }
      });
  }, [active, flush, reload]);
  return {
    source: source.current,
    height: measuredHeight ?? 360,
    status,
    revision,
    receive,
    fail,
    reload,
    mounted,
  };
}
