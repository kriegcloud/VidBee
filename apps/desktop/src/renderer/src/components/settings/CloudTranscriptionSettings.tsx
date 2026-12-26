import * as A from "effect/Array";
import * as O from "effect/Option";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CloudCatalog } from "@shared/Transcript.model";
import type { AppSettings } from "@shared/types/Desktop.model";
import type { CloudTranscriptionPorts } from "./AsrSettings.props.js";

/**
 * Configure paid Cloud recognition alongside the free local transcription option.
 *
 * **Example** (Expose the Cloud settings component)
 *
 * ```ts
 * import { CloudTranscriptionSettings } from "./CloudTranscriptionSettings.js"
 * export const CloudSettings = CloudTranscriptionSettings
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function CloudTranscriptionSettings({
  settings,
  onChange,
  onOpenAccount,
  ports,
}: {
  settings: Pick<AppSettings, "transcriptionProvider" | "cloudTranscriptionModelId">;
  onChange: <K extends "transcriptionProvider" | "cloudTranscriptionModelId">(
    key: K,
    value: AppSettings[K]
  ) => void | Promise<boolean>;
  onOpenAccount: () => void;
  ports: CloudTranscriptionPorts;
}) {
  const {
    Button,
    Item,
    ItemActions,
    ItemContent,
    ItemDescription,
    ItemGroup,
    ItemTitle,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    readCatalog,
    useAccount,
    signIn,
    showError,
  } = ports;
  const { t, i18n } = useTranslation();
  const { user, credits, loading } = useAccount();
  const [catalog, setCatalog] = useState<CloudCatalog | null>(null);
  const [error, setError] = useState(false);
  const [loadCatalog, setLoadCatalog] = useState(() => readCatalog);
  useEffect(() => {
    let active = true;
    setCatalog(null);
    setError(false);
    if (user != null) {
      void loadCatalog()
        .then((value) => {
          if (active) {
            setCatalog(value);
          }
        })
        .catch(() => {
          if (active) {
            setError(true);
          }
        });
    }
    return () => {
      active = false;
    };
  }, [user, loadCatalog]);
  const model = O.getOrUndefined(
    A.findFirst(catalog?.models ?? [], (item) => item.id === settings.cloudTranscriptionModelId)
  );
  const catalogLoading = user != null && catalog == null && !error;
  const number = new Intl.NumberFormat(i18n.language);
  return (
    <ItemGroup>
      <Item variant="muted">
        <ItemContent>
          <ItemTitle>{t("settings.cloudTranscription.title")}</ItemTitle>
          <ItemDescription>{t("settings.cloudTranscription.description")}</ItemDescription>
          <ItemDescription>{t("settings.cloudTranscription.billing")}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <Select
            onValueChange={(value) => void onChange("transcriptionProvider", value === "cloud" ? "cloud" : "local")}
            value={settings.transcriptionProvider}
          >
            <SelectTrigger aria-label={t("settings.cloudTranscription.provider")} className="w-fit min-w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="local">{t("settings.cloudTranscription.local")}</SelectItem>
              <SelectItem value="cloud">{t("settings.cloudTranscription.cloud")}</SelectItem>
            </SelectContent>
          </Select>
        </ItemActions>
      </Item>
      {settings.transcriptionProvider === "cloud" ? (
        <Item variant="muted">
          <ItemContent>
            <ItemTitle>{model?.name ?? t("settings.cloudTranscription.cloud")}</ItemTitle>
            {model != null ? (
              <ItemDescription>
                {t("settings.cloudTranscription.price", {
                  count: model.creditsPerSecond * 60,
                  credits: number.format(model.creditsPerSecond * 60),
                })}
              </ItemDescription>
            ) : null}
            {user == null ? (
              <ItemDescription>{t("settings.cloudTranscription.signInDescription")}</ItemDescription>
            ) : null}
            {catalogLoading ? <ItemDescription role="status">{t("download.loading")}</ItemDescription> : null}
            {user != null && credits != null ? (
              <ItemDescription>
                {t("settings.cloudTranscription.balance", {
                  count: credits.remainingCredits,
                  credits: number.format(credits.remainingCredits),
                })}
              </ItemDescription>
            ) : null}
            <ItemDescription>{t("settings.cloudTranscription.automatic")}</ItemDescription>
            <ItemDescription>{t("settings.cloudTranscription.timing")}</ItemDescription>
            {error ? (
              <ItemDescription className="text-destructive" role="alert">
                {t("settings.cloudTranscription.unavailable")}
              </ItemDescription>
            ) : null}
            {catalog != null && model == null ? (
              <ItemDescription>{t("settings.cloudTranscription.modelUnavailable")}</ItemDescription>
            ) : null}
          </ItemContent>
          <ItemActions>
            {user != null ? null : (
              <Button
                disabled={loading}
                onClick={() => signIn(() => showError(t("settings.account.error")))}
                size="sm"
                variant="outline"
              >
                {t("settings.account.signIn")}
              </Button>
            )}
            {user != null ? (
              <Button onClick={onOpenAccount} size="sm" variant="outline">
                {t("settings.account.creditsTopUp")}
              </Button>
            ) : null}
            {catalog != null ? (
              <Select
                onValueChange={(value) => void onChange("cloudTranscriptionModelId", value)}
                value={settings.cloudTranscriptionModelId}
              >
                <SelectTrigger aria-label={t("settings.cloudTranscription.model")} className="w-fit min-w-48 max-w-72">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {A.map(catalog.models, (item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            {error ? (
              <Button onClick={() => setLoadCatalog(() => () => readCatalog())} size="sm" variant="outline">
                {t("transcript.retry")}
              </Button>
            ) : null}
          </ItemActions>
        </Item>
      ) : null}
    </ItemGroup>
  );
}
