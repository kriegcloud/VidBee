import { languageList, normalizeLanguageCode } from "@vidbee/i18n/languages";
import { ASR_FAMILY_ORDER, ASR_TIERS } from "@vidbee/transcription/asr";
import { CONCURRENT_TRANSCRIPTION_CHOICES, clampMaxConcurrentTranscriptions } from "@vidbee/transcription/concurrency";
import * as A from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Option";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { displayGpuName, formatBytes, formatRam } from "./asr-model-shared";
import type { AsrTierId } from "@vidbee/transcription/asr";
import type { AsrModelPickerProps, AsrPickerPorts } from "./AsrSettings.props.js";
import type { AsrModelStatusView } from "./asr-model-shared";

/**
 * AI settings card: auto-transcribe toggle, concurrency, model status, then the model list.
 *
 * **Example** (Expose the model picker component)
 *
 * ```ts
 * import { AsrModelPicker } from "./AsrModelPicker.js"
 * export const ModelSettings = AsrModelPicker
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export const AsrModelPicker = ({
  activeTier,
  autoTranscribe,
  concurrency,
  onChangeConcurrency,
  onSelectTier,
  provider,
  onToggleAutoTranscribe,
  ports,
}: AsrModelPickerProps & { readonly ports: AsrPickerPorts }) => {
  const {
    AsrModelRow,
    Item,
    ItemActions,
    ItemContent,
    ItemDescription,
    ItemGroup,
    ItemSeparator,
    ItemTitle,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Switch,
    every,
    useRefresh,
    useModelActions,
  } = ports;
  const { t, i18n } = useTranslation();
  const autoId = useId();
  const concurrencyId = useId();
  const cloud = provider === "cloud";
  const showModels = !cloud;
  const [status, setStatus] = useState<AsrModelStatusView | null>(null);
  const [busyTiers, setBusyTiers] = useState(() => HashSet.empty<AsrTierId>());
  const downloadingCount = HashSet.size(busyTiers) + (status?.pendingTiers.length ?? 0);
  const refresh = useRefresh(setStatus);

  useEffect(() => {
    void refresh();
    return every(() => void refresh(), downloadingCount > 0 ? 400 : 1500);
  }, [downloadingCount, every, refresh]);

  /**
   * Mark a model as busy so its row can show a ring without blocking others.
   */
  const markBusy = (tier: AsrTierId, busy: boolean) => {
    setBusyTiers((previous) => (busy ? HashSet.add(previous, tier) : HashSet.remove(previous, tier)));
  };

  const { handleSelect, handleCancel, handleDelete } = useModelActions({
    status,
    onSelectTier,
    markBusy,
    refresh,
  });

  const recommendedIds = status?.recommended ?? [];
  const downloaded = useMemo(() => {
    const readyIds = HashSet.fromIterable(
      A.map(
        A.filter(status?.tiers ?? [], (tier) => tier.ready),
        (tier) => tier.id
      )
    );
    const readyOrder = A.filter(
      A.map(ASR_TIERS, (tier) => tier.id),
      (id) => HashSet.has(readyIds, id)
    );
    return HashSet.has(readyIds, activeTier)
      ? [activeTier, ...A.filter(readyOrder, (id) => id !== activeTier)]
      : readyOrder;
  }, [activeTier, status?.tiers]);

  const languageName =
    O.getOrUndefined(
      A.findFirst(languageList, (option) => option.value === normalizeLanguageCode(status?.language ?? i18n.language))
    )?.name ?? t("settings.asrLanguages.multi");
  const recommendations: AsrTierId[] = recommendedIds.length > 0 ? recommendedIds : ["minimal"];
  const firstDownload = status?.downloads[0];
  const machine = status?.machine;
  const downloadingFor = (tier: AsrTierId) =>
    O.getOrUndefined(A.findFirst(status?.downloads ?? [], (item) => item.tier === tier)) ?? null;
  const rowStatus = (tier: AsrTierId) => O.getOrUndefined(A.findFirst(status?.tiers ?? [], (item) => item.id === tier));
  const isBusy = (tier: AsrTierId) => HashSet.has(busyTiers, tier) || A.contains(status?.pendingTiers ?? [], tier);

  return (
    <>
      <ItemGroup>
        {onToggleAutoTranscribe == null ? null : (
          <>
            <Item variant="muted">
              <ItemContent>
                <ItemTitle id={`${autoId}-title`}>{t("settings.autoTranscribeAfterDownload")}</ItemTitle>
                <ItemDescription id={`${autoId}-description`}>
                  {t(
                    cloud
                      ? "settings.autoTranscribeAfterDownloadCloudDescription"
                      : "settings.autoTranscribeAfterDownloadDescription"
                  )}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch
                  aria-describedby={`${autoId}-description`}
                  aria-labelledby={`${autoId}-title`}
                  checked={autoTranscribe ?? true}
                  onToggle={onToggleAutoTranscribe}
                />
              </ItemActions>
            </Item>
            <ItemSeparator />
          </>
        )}
        {onChangeConcurrency == null ? null : (
          <>
            <Item variant="muted">
              <ItemContent>
                <ItemTitle id={`${concurrencyId}-title`}>{t("settings.maxConcurrentTranscriptions")}</ItemTitle>
                <ItemDescription id={`${concurrencyId}-description`}>
                  {t(
                    cloud
                      ? "settings.maxConcurrentTranscriptionsCloudDescription"
                      : "settings.maxConcurrentTranscriptionsDescription"
                  )}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Select
                  onValueChange={(value) => {
                    onChangeConcurrency(clampMaxConcurrentTranscriptions(Number(value)));
                  }}
                  value={clampMaxConcurrentTranscriptions(concurrency).toString()}
                >
                  <SelectTrigger
                    aria-describedby={`${concurrencyId}-description`}
                    aria-labelledby={`${concurrencyId}-title`}
                    className="w-20"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {A.map(CONCURRENT_TRANSCRIPTION_CHOICES, (num) => (
                      <SelectItem key={num} value={num.toString()}>
                        {num}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ItemActions>
            </Item>
            <ItemSeparator />
          </>
        )}
        {showModels ? (
          <Item variant="muted">
            <ItemContent>
              <ItemTitle>{t("settings.transcriptModelsTitle")}</ItemTitle>
              <ItemDescription>
                {status?.ready === true
                  ? t("settings.transcriptModelsReady", { size: formatBytes(status.bytes) })
                  : t("settings.transcriptModelsMissing")}
                {status != null && status.downloads.length > 1
                  ? ` ${t("settings.asrDownloadingMany", { count: status.downloads.length })}`
                  : firstDownload != null
                    ? ` ${t("settings.asrDownloading", {
                        received: formatBytes(firstDownload.received),
                        total:
                          firstDownload.total != null && firstDownload.total !== 0
                            ? formatBytes(firstDownload.total)
                            : "—",
                      })}`
                    : null}
              </ItemDescription>
            </ItemContent>
          </Item>
        ) : null}
      </ItemGroup>

      {showModels ? (
        <>
          {downloaded.length > 0 ? (
            <div className="space-y-2">
              <h3 className="px-1 font-medium text-muted-foreground text-sm">{t("settings.asrDownloaded")}</h3>
              <ItemGroup>
                {A.map(downloaded, (tier, index) => (
                  <AsrModelRow
                    activeTier={activeTier}
                    busy={isBusy(tier)}
                    downloading={downloadingFor(tier)}
                    key={`downloaded-${tier}`}
                    onCancel={(id) => void handleCancel(id)}
                    onDelete={(id) => void handleDelete(id)}
                    onSelect={(id) => void handleSelect(id)}
                    recommended={A.contains(recommendedIds, tier)}
                    showSeparator={index > 0}
                    status={rowStatus(tier)}
                    tier={tier}
                  />
                ))}
              </ItemGroup>
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="space-y-1 px-1">
              <h3 className="font-medium text-muted-foreground text-sm">{t("settings.asrRecommended")}</h3>
              {machine != null ? (
                <p className="text-muted-foreground text-xs leading-relaxed">
                  {t("settings.asrRecommendedFor", {
                    ram: formatRam(machine.ramBytes),
                    count: machine.cpuCount,
                    cores: machine.cpuCount,
                    language: languageName,
                    os: t(`settings.asrOs.${machine.os ?? "other"}`),
                    gpu: displayGpuName(machine.gpuName, machine.gpu, (kind) => t(`settings.asrGpu.${kind}`)),
                  })}
                </p>
              ) : null}
            </div>
            <ItemGroup>
              {A.map(recommendations, (tier, index) => (
                <AsrModelRow
                  activeTier={activeTier}
                  busy={isBusy(tier)}
                  downloading={downloadingFor(tier)}
                  key={`recommended-${tier}`}
                  onCancel={(id) => void handleCancel(id)}
                  onSelect={(id) => void handleSelect(id)}
                  recommended
                  showSeparator={index > 0}
                  status={rowStatus(tier)}
                  tier={tier}
                />
              ))}
            </ItemGroup>
          </div>

          <div className="space-y-3">
            <h3 className="px-1 font-medium text-muted-foreground text-sm">{t("settings.asrAllModels")}</h3>
            {A.map(ASR_FAMILY_ORDER, (family) => {
              const models = A.filter(ASR_TIERS, (tier) => tier.family === family);
              if (models.length === 0) {
                return null;
              }
              return (
                <div className="space-y-2" key={family}>
                  <p className="px-1 text-muted-foreground text-xs">{t(`settings.asrFamily.${family}`)}</p>
                  <ItemGroup>
                    {A.map(models, (tier, index) => (
                      <AsrModelRow
                        activeTier={activeTier}
                        busy={isBusy(tier.id)}
                        downloading={downloadingFor(tier.id)}
                        key={`all-${tier.id}`}
                        onCancel={(id) => void handleCancel(id)}
                        onSelect={(id) => void handleSelect(id)}
                        recommended={A.contains(recommendedIds, tier.id)}
                        showSeparator={index > 0}
                        status={rowStatus(tier.id)}
                        tier={tier.id}
                      />
                    ))}
                  </ItemGroup>
                </div>
              );
            })}
          </div>
        </>
      ) : null}
    </>
  );
};
