/**
 * Fonction Netlify dédiée au serveur MCP Google Tasks (liste « GolFissa » uniquement, Streamable HTTP sans état).
 * URL publique : https://www.golfissa.com/mcp-tasks
 * Totalement séparée de netlify/functions/mcp.mts (MCP Marketing).
 */
import { handleTasksMcpRequest } from '../../server/services/tasksMcp.ts';

process.env.NODE_ENV ??= 'production';

export default async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  const origin = `${url.protocol}//${url.host}`;
  return handleTasksMcpRequest(req, origin);
};

export const config = {
  path: ['/mcp-tasks', '/mcp-tasks/*'],
  rateLimit: {
    windowSize: 60,
    windowLimit: 60,
    aggregateBy: ['ip', 'domain'] as const,
  },
};
