/**
 * Fonction Netlify dédiée au serveur MCP marketing GolFissa (lecture seule, Streamable HTTP sans état).
 * URL publique : https://www.golfissa.com/mcp
 */
import { handleMarketingMcpRequest } from '../../server/services/marketingMcp.ts';

process.env.NODE_ENV ??= 'production';

export default async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  const origin = `${url.protocol}//${url.host}`;
  return handleMarketingMcpRequest(req, origin);
};

export const config = {
  path: ['/mcp', '/mcp/*'],
  rateLimit: {
    windowSize: 60,
    windowLimit: 60,
    aggregateBy: ['ip', 'domain'] as const,
  },
};
