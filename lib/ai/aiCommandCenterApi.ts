import { supabase } from "../supabase";
import { BACKEND_URL } from "../backendUrl";
import type {
  AIConversationSummary,
  AIChatApiResponse,
  AIConversationDetailResponse,
  AIHealthResponse,
  AIUsageSummaryResponse,
  AITaskTier,
  InstitutionalResearchBriefSummary,
  MultiCompanyPeerResearchSummaryResponse,
  PortfolioResearchIntelligenceSummaryResponse,
  ResearchHistorySummaryResponse,
  ResearchIntelligenceScorecardSummary,
  UnifiedIntelligenceContextSummary,
  MarketUniverseQueryResponse,
  MarketUniverseStatsSummary,
  AutoPeerComparisonResponse,
  Top5DiscoveryScanResponse,
  Top5DiscoveryHistoryResponse,
  MarketCapCategorySummary,
} from "@/components/ai/command-center/types";

function getBackendUrl(): string {
  // Normalize accidental double-y typo if present in environment config
  return BACKEND_URL.replace(
    "https://trading-journeyy-backend.onrender.com",
    "https://trading-journey-backend.onrender.com"
  );
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (!accessToken) {
    throw new Error("Please sign in to access the AI Command Center.");
  }
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${accessToken}`,
  };
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body?.error) return body.error;
  } catch {
    // ignore JSON parse error
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function sendAiChat(params: {
  query: string;
  conversationId?: string | null;
  symbol?: string;
  tier?: AITaskTier;
}): Promise<AIChatApiResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(`${getBackendUrl()}/api/ai/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      query: params.query,
      ...(params.conversationId ? { conversationId: params.conversationId } : {}),
      ...(params.symbol ? { symbol: params.symbol } : {}),
      tier: params.tier ?? "balanced",
    }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "AI chat request failed"));
  }
  return res.json();
}

export async function buildAiContext(params: {
  symbol: string;
  requestedPeriod?: string;
  agents?: string[];
  tier?: AITaskTier;
}): Promise<{
  ok: boolean;
  context: UnifiedIntelligenceContextSummary;
  unifiedContext?: UnifiedIntelligenceContextSummary;
  researchScorecard?: ResearchIntelligenceScorecardSummary;
  researchBrief?: InstitutionalResearchBriefSummary;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`${getBackendUrl()}/api/ai/context`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      symbol: params.symbol,
      ...(params.requestedPeriod ? { requestedPeriod: params.requestedPeriod } : {}),
      ...(params.agents ? { agents: params.agents } : {}),
      tier: params.tier ?? "balanced",
    }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to build unified context"));
  }
  return res.json();
}

export async function listAiConversations(
  limit = 25,
  offset = 0
): Promise<{ conversations: AIConversationSummary[]; total: number }> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `${getBackendUrl()}/api/ai/conversations?limit=${limit}&offset=${offset}`,
    { method: "GET", headers }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to load conversations"));
  }
  return res.json();
}

export async function getAiConversation(
  conversationId: string,
  limit = 50,
  offset = 0
): Promise<AIConversationDetailResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `${getBackendUrl()}/api/ai/conversations/${encodeURIComponent(conversationId)}?limit=${limit}&offset=${offset}`,
    { method: "GET", headers }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to load conversation"));
  }
  return res.json();
}

export async function deleteAiConversation(conversationId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `${getBackendUrl()}/api/ai/conversations/${encodeURIComponent(conversationId)}`,
    { method: "DELETE", headers }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to delete conversation"));
  }
}

export async function getAiHealth(ping = false): Promise<AIHealthResponse> {
  const headers = await getAuthHeaders();
  const qs = ping ? "?ping=true" : "";
  const res = await fetch(`${getBackendUrl()}/api/ai/health${qs}`, {
    method: "GET",
    headers,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to load AI provider health"));
  }
  return res.json();
}

export async function getAiUsage(params?: {
  provider?: string;
  date?: string;
}): Promise<AIUsageSummaryResponse> {
  const headers = await getAuthHeaders();
  const search = new URLSearchParams();
  if (params?.provider) search.set("provider", params.provider);
  if (params?.date) search.set("date", params.date);
  const qs = search.toString() ? `?${search.toString()}` : "";
  const res = await fetch(`${getBackendUrl()}/api/ai/usage${qs}`, {
    method: "GET",
    headers,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to load AI usage metrics"));
  }
  return res.json();
}

export async function runAiPeerResearch(params: {
  targetSymbol: string;
  peerSymbols: string[];
  requestedPeriod?: string;
  tier?: AITaskTier;
}): Promise<MultiCompanyPeerResearchSummaryResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(`${getBackendUrl()}/api/ai/peer-research`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      targetSymbol: params.targetSymbol,
      peerSymbols: params.peerSymbols,
      ...(params.requestedPeriod ? { requestedPeriod: params.requestedPeriod } : {}),
      tier: params.tier ?? "balanced",
    }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to run multi-company peer research"));
  }
  return res.json();
}

export async function getAiPortfolioResearch(params?: {
  refreshMissing?: boolean;
  tier?: AITaskTier;
}): Promise<PortfolioResearchIntelligenceSummaryResponse> {
  const headers = await getAuthHeaders();
  const search = new URLSearchParams();
  if (params?.refreshMissing) search.set("refreshMissing", "true");
  if (params?.tier) search.set("tier", params.tier);
  const qs = search.toString() ? `?${search.toString()}` : "";
  const res = await fetch(`${getBackendUrl()}/api/ai/portfolio-research${qs}`, {
    method: "GET",
    headers,
  });
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(res, "Failed to load portfolio research intelligence")
    );
  }
  return res.json();
}

export async function getAiResearchHistory(params?: {
  symbol?: string;
  limit?: number;
  offset?: number;
}): Promise<ResearchHistorySummaryResponse> {
  const headers = await getAuthHeaders();
  const search = new URLSearchParams();
  if (params?.symbol && params.symbol.trim()) {
    search.set("symbol", params.symbol.trim());
  }
  if (typeof params?.limit === "number") search.set("limit", String(params.limit));
  if (typeof params?.offset === "number") search.set("offset", String(params.offset));
  const qs = search.toString() ? `?${search.toString()}` : "";
  const res = await fetch(`${getBackendUrl()}/api/ai/research-history${qs}`, {
    method: "GET",
    headers,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to load research history"));
  }
  return res.json();
}

export async function getMarketUniverse(params?: {
  marketCap?: MarketCapCategorySummary | "ALL";
  sector?: string;
  industry?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<MarketUniverseQueryResponse> {
  const headers = await getAuthHeaders();
  const search = new URLSearchParams();
  if (params?.marketCap) search.set("marketCap", params.marketCap);
  if (params?.sector) search.set("sector", params.sector);
  if (params?.industry) search.set("industry", params.industry);
  if (params?.search) search.set("search", params.search);
  if (typeof params?.limit === "number") search.set("limit", String(params.limit));
  if (typeof params?.offset === "number") search.set("offset", String(params.offset));
  const qs = search.toString() ? `?${search.toString()}` : "";
  const res = await fetch(`${getBackendUrl()}/api/ai/market-universe${qs}`, {
    method: "GET",
    headers,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to load NSE/BSE market universe"));
  }
  return res.json();
}

export async function refreshMarketUniverse(): Promise<{
  ok: boolean;
  stats: MarketUniverseStatsSummary;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`${getBackendUrl()}/api/ai/market-universe/refresh`, {
    method: "POST",
    headers,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to refresh NSE/BSE market universe"));
  }
  return res.json();
}

export async function runAutoPeerResearch(params: {
  targetSymbol: string;
  manualPeerSymbols?: string[];
}): Promise<AutoPeerComparisonResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(`${getBackendUrl()}/api/ai/auto-peer-research`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to run automatic peer comparison"));
  }
  return res.json();
}

export async function runTop5Discovery(params?: {
  marketCap?: MarketCapCategorySummary | "ALL";
  sector?: string;
  industry?: string;
  riskProfile?: "CONSERVATIVE" | "BALANCED" | "AGGRESSIVE";
  minDataQuality?: "COMPLETE" | "PARTIAL" | "ANY";
  minLiquidityCr?: number;
  batchSize?: number;
  cursorOffset?: number;
}): Promise<Top5DiscoveryScanResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(`${getBackendUrl()}/api/ai/top5-discovery`, {
    method: "POST",
    headers,
    body: JSON.stringify(params ?? {}),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to run market-wide Top 5 discovery"));
  }
  return res.json();
}

export async function getTop5DiscoveryHistory(params?: {
  limit?: number;
  offset?: number;
}): Promise<Top5DiscoveryHistoryResponse> {
  const headers = await getAuthHeaders();
  const search = new URLSearchParams();
  if (typeof params?.limit === "number") search.set("limit", String(params.limit));
  if (typeof params?.offset === "number") search.set("offset", String(params.offset));
  const qs = search.toString() ? `?${search.toString()}` : "";
  const res = await fetch(`${getBackendUrl()}/api/ai/top5-discovery/history${qs}`, {
    method: "GET",
    headers,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Failed to load market-wide discovery history"));
  }
  return res.json();
}



