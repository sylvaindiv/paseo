import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import { getDesktopHost } from "@/desktop/host";

const cometImportErrorKeys = new Map<string, string>([
  ["COMET_BRIDGE_UNAVAILABLE", "settings.general.browserData.importUnavailable"],
  ["COMET_NO_PROFILES", "settings.general.browserData.noCometProfiles"],
  ["COMET_PROFILES_UNREADABLE", "settings.general.browserData.profilesUnreadable"],
  ["COMET_PROFILE_UNAVAILABLE", "settings.general.browserData.profileUnavailable"],
  ["COMET_READ_FAILED", "settings.general.browserData.connectionsUnreadable"],
  ["COMET_FORMAT_UNSUPPORTED", "settings.general.browserData.unsupportedFormat"],
  ["COMET_KEYCHAIN_UNAVAILABLE", "settings.general.browserData.keychainUnavailable"],
]);

export interface CometProfile {
  id: string;
  name: string;
}

export function useCometImport({ notify = false } = {}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [profiles, setProfiles] = useState<CometProfile[]>([]);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  const run = useCallback(
    async (profileId?: string): Promise<CometProfile[] | undefined> => {
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      setMessage("");
      setFailed(false);
      try {
        const bridge = getDesktopHost()?.browser;
        if (!bridge?.listCometProfiles || !bridge.importCometProfile) {
          throw new Error("COMET_BRIDGE_UNAVAILABLE");
        }
        const available = await bridge.listCometProfiles();
        setProfiles(available);
        if (!available.length) throw new Error("COMET_NO_PROFILES");
        const selected =
          available.find((profile) => profile.id === profileId) ??
          (available.length === 1 && !profileId ? available[0] : null);
        if (!selected) return available;

        const partial =
          (await bridge.importCometProfile({ profileId: selected.id })).status === "partial";
        const resultMessage = t(
          partial
            ? "settings.general.browserData.importPartial"
            : "settings.general.browserData.importComplete",
        );
        setMessage(resultMessage);
        setFailed(partial);
        if (notify) toast.show(resultMessage, { variant: partial ? "warning" : "success" });
      } catch (error) {
        const code =
          error instanceof Error
            ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")
            : "";
        const resultMessage = t(
          cometImportErrorKeys.get(code) ?? "settings.general.browserData.importFailed",
        );
        setMessage(resultMessage);
        setFailed(true);
        if (notify) toast.error(resultMessage);
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [notify, t, toast],
  );

  return { busy, failed, message, profiles, run };
}
