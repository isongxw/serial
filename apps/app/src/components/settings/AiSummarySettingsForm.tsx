"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  KeyRoundIcon,
  Loader2Icon,
  PlugZapIcon,
  SaveIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { useCanMutate } from "~/lib/data/offline-mutations";
import { orpc } from "~/lib/orpc";

type FormValues = {
  baseUrl: string;
  model: string;
  apiKey: string;
  clearApiKey: boolean;
};

export function AiSummarySettingsForm() {
  const queryClient = useQueryClient();
  const canMutate = useCanMutate();
  const { data, isLoading } = useQuery(orpc.aiSettings.get.queryOptions());
  const [draft, setDraft] = useState<FormValues | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const saveMutation = useMutation(orpc.aiSettings.save.mutationOptions());
  const clearMutation = useMutation(orpc.aiSettings.clear.mutationOptions());
  const testMutation = useMutation(orpc.aiSettings.test.mutationOptions());

  if (isLoading) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 rounded-lg border p-4 text-sm">
        <Loader2Icon className="size-4 animate-spin" /> 正在加载设置…
      </div>
    );
  }

  if (!data) {
    return (
      <div className="text-destructive rounded-lg border p-4 text-sm">
        无法加载 AI 总结设置，请刷新页面重试。
      </div>
    );
  }

  const values: FormValues = draft ?? {
    baseUrl: data.hasUserConfig ? data.baseUrl : (data.effectiveBaseUrl ?? ""),
    model: data.hasUserConfig ? data.model : (data.effectiveModel ?? ""),
    apiKey: "",
    clearApiKey: false,
  };

  const updateValues = (patch: Partial<FormValues>) => {
    setDraft({ ...values, ...patch });
    setTestResult(null);
  };

  const buildPayload = () => ({
    baseUrl: values.baseUrl.trim(),
    model: values.model.trim(),
    apiKey: values.apiKey.trim() || undefined,
    clearApiKey: values.clearApiKey || undefined,
  });

  const canSubmit =
    values.baseUrl.trim().length > 0 && values.model.trim().length > 0;
  const isSaving = saveMutation.isPending || clearMutation.isPending;

  const handleSave = () => {
    if (!canMutate || !canSubmit) return;
    saveMutation.mutate(buildPayload(), {
      onSuccess: (result) => {
        queryClient.setQueryData(orpc.aiSettings.get.queryKey(), result);
        setDraft(null);
        setTestResult(null);
        toast.success("AI 总结设置已保存");
      },
      onError: (error) => toast.error(error.message || "保存失败"),
    });
  };

  const handleTest = () => {
    if (!canMutate || !canSubmit) return;
    setTestResult(null);
    testMutation.mutate(buildPayload(), {
      onSuccess: (result) =>
        setTestResult({
          ok: true,
          message: `连接成功：${result.model}（${result.latencyMs} ms）`,
        }),
      onError: (error) =>
        setTestResult({
          ok: false,
          message: error.message || "连接测试失败",
        }),
    });
  };

  const handleClear = () => {
    if (!canMutate) return;
    clearMutation.mutate(undefined, {
      onSuccess: (result) => {
        queryClient.setQueryData(orpc.aiSettings.get.queryKey(), result);
        setDraft(null);
        setTestResult(null);
        toast.success("已清除账号设置中的自定义配置");
      },
      onError: (error) => toast.error(error.message || "清除失败"),
    });
  };

  const sourceLabel =
    data.source === "user"
      ? "账号设置（当前生效）"
      : data.source === "env"
        ? "环境变量默认配置（当前生效）"
        : "尚未配置";
  const effectiveSummary =
    data.source === "none"
      ? "—"
      : `${data.effectiveBaseUrl ?? ""} · ${data.effectiveModel ?? ""}`;
  const keySummary =
    data.source === "user"
      ? data.hasApiKey
        ? `已保存（尾号 ${data.apiKeyLast4 ?? "••••"}）`
        : "未设置（适用于无需 Key 的本地服务）"
      : data.source === "env"
        ? "由环境变量提供"
        : "未设置";

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-muted/40 space-y-1 rounded-lg border p-3 text-xs">
        <p className="text-muted-foreground">
          当前生效配置：
          <span className="text-foreground font-medium">{sourceLabel}</span>
        </p>
        <p className="text-muted-foreground">
          接口与模型：
          <span className="text-foreground">{effectiveSummary}</span>
        </p>
        <p className="text-muted-foreground">
          API Key：<span className="text-foreground">{keySummary}</span>
        </p>
      </div>

      <form
        className="grid gap-4 rounded-lg border p-4"
        onSubmit={(event) => {
          event.preventDefault();
          handleSave();
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="ai-summary-base-url">接口地址（Base URL）</Label>
          <Input
            id="ai-summary-base-url"
            type="url"
            inputMode="url"
            placeholder="https://api.openai.com/v1"
            value={values.baseUrl}
            onChange={(event) => updateValues({ baseUrl: event.target.value })}
            autoComplete="off"
            disabled={isSaving}
          />
          <p className="text-muted-foreground text-xs">
            OpenAI 兼容接口地址，例如 OpenAI、DeepSeek、通义千问、Ollama
            （http://localhost:11434/v1）等。
          </p>
        </div>

        <div className="grid gap-2">
          <Label htmlFor="ai-summary-model">模型名称</Label>
          <Input
            id="ai-summary-model"
            type="text"
            placeholder="gpt-4o-mini"
            value={values.model}
            onChange={(event) => updateValues({ model: event.target.value })}
            autoComplete="off"
            disabled={isSaving}
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="ai-summary-api-key">API Key</Label>
          <Input
            id="ai-summary-api-key"
            type="password"
            placeholder={
              data.hasApiKey
                ? `已保存（尾号 ${data.apiKeyLast4 ?? "••••"}），留空保持不变`
                : "sk-...（无需鉴权的本地服务可留空）"
            }
            value={values.apiKey}
            onChange={(event) =>
              updateValues({
                apiKey: event.target.value,
                clearApiKey: false,
              })
            }
            autoComplete="new-password"
            disabled={isSaving}
          />
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <KeyRoundIcon className="size-3.5 shrink-0" />
            {values.clearApiKey ? (
              <>
                <span className="text-destructive">
                  保存后将清除已保存的 API Key
                </span>
                <button
                  type="button"
                  className="underline"
                  onClick={() => updateValues({ clearApiKey: false })}
                >
                  撤销
                </button>
              </>
            ) : (
              <>
                <span>API Key 会加密存储，不会在页面回显。</span>
                {data.hasApiKey ? (
                  <button
                    type="button"
                    className="underline"
                    onClick={() =>
                      updateValues({ apiKey: "", clearApiKey: true })
                    }
                  >
                    清除已保存的 Key
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!canMutate || !canSubmit || isSaving}>
            {saveMutation.isPending ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <SaveIcon className="size-4" />
            )}
            保存设置
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleTest}
            disabled={
              !canMutate || !canSubmit || testMutation.isPending || isSaving
            }
          >
            {testMutation.isPending ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <PlugZapIcon className="size-4" />
            )}
            测试连接
          </Button>
          {data.hasUserConfig ? (
            <Button
              type="button"
              variant="outline"
              onClick={handleClear}
              disabled={!canMutate || isSaving}
            >
              {clearMutation.isPending ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <Trash2Icon className="size-4" />
              )}
              {data.envConfigured ? "清除并恢复环境变量配置" : "清除自定义配置"}
            </Button>
          ) : null}
        </div>

        {testResult ? (
          <p
            className={
              testResult.ok
                ? "text-sm text-emerald-600 dark:text-emerald-400"
                : "text-destructive text-sm"
            }
          >
            {testResult.ok ? (
              <CheckCircle2Icon className="mr-1 inline size-4" />
            ) : null}
            {testResult.message}
          </p>
        ) : null}

        <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">
          保存后立即生效，无需重启服务。设置只对当前账号生效；环境变量
          SUMMARY_API_BASE_URL / SUMMARY_API_KEY / SUMMARY_MODEL
          作为默认值，清除账号设置后自动回退。
          {!canMutate ? " 当前处于离线/只读状态，暂时无法修改设置。" : null}
        </p>
      </form>
    </div>
  );
}
