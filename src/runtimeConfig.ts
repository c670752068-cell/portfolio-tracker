import type { AiProvider } from './types';

interface RuntimeConfig {
  /** The self-hosted gateway origin. Leave blank for the GitHub Pages build. */
  apiBaseUrl?: string;
  deploymentLabel?: string;
}

declare global {
  interface Window {
    __PORTFOLIO_TRACKER_RUNTIME__?: RuntimeConfig;
  }
}

function runtimeApiBaseUrl(): string {
  const value = window.__PORTFOLIO_TRACKER_RUNTIME__?.apiBaseUrl?.trim();
  if (!value) return '';
  try {
    return new URL(value, window.location.origin).origin;
  } catch {
    return '';
  }
}

function apiUrl(path: string): string {
  const baseUrl = runtimeApiBaseUrl();
  return baseUrl ? new URL(path, `${baseUrl}/`).toString() : '';
}

export function getServerAiProxyUrl(provider: AiProvider): string {
  return apiUrl(`/api/${provider}/chat/completions`);
}

export function getServerQuoteProxyUrl(): string {
  return apiUrl('/api/quotes');
}

export function getServerPortfolioPositionsUrl(): string {
  return apiUrl('/api/portfolio/positions');
}

export function getServerQuantAnalysisUrl(): string {
  return apiUrl('/api/portfolio/quant-analysis');
}

export function getServerMaSlopeUrl(): string {
  return apiUrl('/api/portfolio/ma-slope');
}

export function getServerSectorRotationUrl(): string {
  return apiUrl('/api/portfolio/sector-rotation');
}

export function getServerChannelAlertsUrl(): string {
  return apiUrl('/api/portfolio/channel-alerts');
}

export function getServerAlertLogUrl(): string {
  return apiUrl('/api/portfolio/alert-log');
}

export function getServerAlertOutcomesUrl(): string {
  return apiUrl('/api/portfolio/alert-outcomes');
}

export function getServerDataSourcesUrl(): string {
  return apiUrl('/api/portfolio/data-sources');
}

export function getServerIndexQuotesUrl(): string {
  return apiUrl('/api/portfolio/index-quotes');
}

export function getServerPanicDropUrl(): string {
  return apiUrl('/api/portfolio/panic-drop');
}

export function getServerVolatilityUrl(): string {
  return apiUrl('/api/portfolio/volatility');
}

export function getServerTqqqGateUrl(): string {
  return apiUrl('/api/portfolio/tqqq-gate');
}

export function getServerPortfolioBetaUrl(): string {
  return apiUrl('/api/portfolio/beta');
}

export function getServerQqqSpyUrl(): string {
  return apiUrl('/api/portfolio/qqq-spy');
}

export function getServerShameWallUrl(): string {
  return apiUrl('/api/portfolio/shame-wall');
}

export function getServerNetWorthUrl(): string {
  return apiUrl('/api/portfolio/net-worth');
}

export function getServerFedWatchUrl(): string {
  return apiUrl('/api/portfolio/fed');
}

export function getServerFedHawkDoveUrl(): string {
  return apiUrl('/api/portfolio/fed-hawk-dove');
}

export function getServerDecisionLogUrl(): string {
  return apiUrl('/api/portfolio/decision-log');
}

export function getServerAlertRulesUrl(): string {
  return apiUrl('/api/portfolio/alert-rules');
}
export function getServerNotificationSettingsUrl(): string {
  return apiUrl('/api/notifications/settings');
}

export function getServerRefreshRequestUrl(): string {
  return apiUrl('/api/refresh-request');
}

export function hasServerGateway(): boolean {
  return Boolean(runtimeApiBaseUrl());
}

export function serverGatewayLabel(): string {
  return window.__PORTFOLIO_TRACKER_RUNTIME__?.deploymentLabel?.trim() || '服务器转发';
}
