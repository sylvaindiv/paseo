import type { PluginProjectSettingsSectionProps } from "@getpaseo/plugin/client";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { withUnistyles } from "react-native-unistyles";
import { Alert } from "@/components/ui/alert";
import { useIsCompactFormFactor } from "@/constants/layout";
import type { Theme } from "@/styles/theme";
import { PluginInstallationProvider } from "../installation-provider";
import { resolvePluginPlatform } from "../platform";
import { useInstalledPlugins } from "../registry";
import { SurfaceErrorBoundary } from "../surface-error-boundary";
import { toPluginTheme } from "../theme";

function ProjectSettingsSections({
  serverId,
  serverName,
  projectId,
  theme,
}: Pick<PluginProjectSettingsSectionProps, "projectId" | "theme"> & {
  serverId: string;
  serverName: string;
}) {
  const { t } = useTranslation();
  const plugins = useInstalledPlugins();
  const compact = useIsCompactFormFactor();
  const host = useMemo(() => ({ id: serverId, label: serverName }), [serverId, serverName]);
  const layout = useMemo(() => ({ compact, platform: resolvePluginPlatform() }), [compact]);
  const renderError = useCallback(
    () => <Alert size="sm" variant="error" title={t("settings.plugins.screens.unavailable")} />,
    [t],
  );

  return plugins
    .filter((plugin) => plugin.serverId === serverId)
    .flatMap((plugin) =>
      plugin.projectSettingsSections.map(({ id, Component }) => (
        <SurfaceErrorBoundary
          key={`${serverId}:${projectId}:${plugin.id}:${id}`}
          installation={plugin}
          Surface={Component}
          renderError={renderError}
        >
          <PluginInstallationProvider plugin={plugin}>
            <Component projectId={projectId} theme={theme} host={host} layout={layout} />
          </PluginInstallationProvider>
        </SurfaceErrorBoundary>
      )),
    );
}

export const PluginProjectSettingsSections = withUnistyles(
  ProjectSettingsSections,
  (theme: Theme) => ({
    theme: toPluginTheme(theme),
  }),
);
