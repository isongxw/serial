"use client";

import { createFileRoute } from "@tanstack/react-router";
import { AiSummarySettingsForm } from "~/components/settings/AiSummarySettingsForm";

export const Route = createFileRoute("/_app/ai-settings")({
  component: AiSettingsPage,
});

function AiSettingsPage() {
  return (
    <div className="mx-auto w-full max-w-2xl p-6">
      <h1 className="font-sans text-lg font-medium">AI 总结设置</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        配置用于生成播客 AI 总结文档的 OpenAI
        兼容模型接口。本地语音转写（faster-whisper）无需在此配置。
      </p>
      <div className="mt-6">
        <AiSummarySettingsForm />
      </div>
    </div>
  );
}
