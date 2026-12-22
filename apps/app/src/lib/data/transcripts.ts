"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { isTranscriptActive } from "~/lib/transcripts/types";
import { orpc } from "~/lib/orpc";

function transcriptQueryKey(feedItemId: string) {
  return orpc.transcript.get.queryKey({ input: { feedItemId } });
}

export function useTranscript(feedItemId: string, enabled = true) {
  return useQuery({
    ...orpc.transcript.get.queryOptions({ input: { feedItemId } }),
    enabled,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && isTranscriptActive(status) ? 2000 : false;
    },
  });
}

export function useStartTranscription(feedItemId: string) {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.transcript.start.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(transcriptQueryKey(feedItemId), data);
      },
      onError: (error) => {
        toast.error(error.message || "启动转写失败");
      },
    }),
  );
}

export function useGenerateSummary(feedItemId: string) {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.transcript.generateSummary.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(transcriptQueryKey(feedItemId), data);
      },
      onError: (error) => {
        toast.error(error.message || "生成 AI 总结失败");
      },
    }),
  );
}
