import type { LogEntryDetail, LogEntrySummary, SseSummary } from '@codex-proxy/contracts/logs';
export const BODY_TRUNCATE_BYTES = 256 * 1024; // 256 KB

export function truncateBodyBuffer(
  buffer: Buffer,
  maxBytes = BODY_TRUNCATE_BYTES
): {
  text: string;
  truncated: boolean;
} {
  if (buffer.byteLength <= maxBytes) {
    return { text: buffer.toString('utf8'), truncated: false };
  }
  return {
    text: buffer.subarray(0, maxBytes).toString('utf8'),
    truncated: true
  };
}

export function extractSseSummary(rawText: string, truncated: boolean): SseSummary {
  const lines = rawText.split(/\r?\n/);
  let eventCount = 0;
  let finalModel: string | null = null;
  let finalStatus: string | null = null;
  let errorPayload: string | null = null;

  for (const line of lines) {
    if (line.startsWith('event:')) {
      eventCount += 1;
      continue;
    }
    if (!line.startsWith('data:')) continue;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr || payloadStr === '[DONE]') {
      if (payloadStr === '[DONE]') {
        finalStatus = finalStatus ?? 'completed';
      }
      continue;
    }
    if (eventCount === 0) eventCount += 1;
    try {
      const parsed = JSON.parse(payloadStr) as Record<string, unknown>;
      const responseObj = parsed.response as Record<string, unknown> | undefined;
      if (typeof parsed.model === 'string') finalModel = parsed.model;
      if (typeof responseObj?.model === 'string') finalModel = responseObj.model;
      if (typeof responseObj?.status === 'string') finalStatus = responseObj.status;
      if (typeof parsed.status === 'string') finalStatus = parsed.status;
      if (parsed.type === 'error' || parsed.error) {
        errorPayload = JSON.stringify(parsed.error ?? parsed, null, 2);
      }
    } catch {
      // Ignore non-JSON SSE chunks
    }
  }

  const headText = rawText.slice(0, 2000);
  const tailText = rawText.length > 2000 ? rawText.slice(-2000) : '';

  return {
    eventCount,
    finalModel,
    finalStatus,
    errorPayload,
    headText,
    tailText,
    truncated
  };
}

export function toSummary(detail: LogEntryDetail): LogEntrySummary {
  return {
    id: detail.id,
    timestamp: detail.timestamp,
    method: detail.method,
    path: detail.path,
    upstreamUrl: detail.upstreamUrl,
    clientLabel: detail.clientLabel,
    ruleId: detail.ruleId,
    ruleName: detail.ruleName,
    targetProfileId: detail.targetProfileId,
    targetProfileName: detail.targetProfileName,
    isUnknownClient: detail.isUnknownClient,
    action: detail.action,
    status: detail.status,
    statusCode: detail.statusCode,
    ttfbMs: detail.ttfbMs,
    durationMs: detail.durationMs,
    requestId: detail.requestId,
    modelBefore: detail.modelBefore,
    modelAfter: detail.modelAfter,
    errorMessage: detail.errorMessage,
    originator: detail.originator,
    userAgent: detail.userAgent,
    bodyRecorded: detail.bodyRecorded,
    isSse: detail.isSse
  };
}
