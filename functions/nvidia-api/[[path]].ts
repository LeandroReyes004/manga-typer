/**
 * Cloudflare Pages Function — Native CORS Proxy for NVIDIA NIM API
 * Route: /nvidia-api/* -> https://integrate.api.nvidia.com/*
 *
 * Preserves Authorization (`Bearer nvapi-...`), Content-Type, Accept, and JSON/multimodal bodies
 * while returning CORS-enabled responses so `*.pages.dev` works identically to local Vite dev.
 */

interface PagesContext {
  request: Request;
  params: {
    path?: string | string[];
  };
}

const NVIDIA_UPSTREAM_ORIGIN = 'https://integrate.api.nvidia.com';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
  'Access-Control-Max-Age': '86400',
};

export const onRequestOptions = async (): Promise<Response> => {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
};

export const onRequest = async (context: PagesContext): Promise<Response> => {
  const { request, params } = context;

  if (request.method === 'OPTIONS') {
    return onRequestOptions();
  }

  const incomingUrl = new URL(request.url);
  const rawPath = params.path;
  const subPath = Array.isArray(rawPath)
    ? rawPath.join('/')
    : typeof rawPath === 'string'
      ? rawPath.replace(/^\/+/, '')
      : '';

  if (!subPath) {
    return new Response(
      JSON.stringify({ error: 'Missing NVIDIA NIM endpoint path (expected /nvidia-api/v1/...)' }),
      {
        status: 400,
        headers: {
          'Content-Type': 'application/json',
          ...CORS_HEADERS,
        },
      },
    );
  }

  const targetUrl = `${NVIDIA_UPSTREAM_ORIGIN}/${subPath}${incomingUrl.search}`;

  // Forward only safe client headers (Authorization, Content-Type, Accept)
  const forwardHeaders = new Headers();
  const authHeader = request.headers.get('Authorization');
  if (authHeader) {
    forwardHeaders.set('Authorization', authHeader);
  }
  const contentType = request.headers.get('Content-Type');
  if (contentType) {
    forwardHeaders.set('Content-Type', contentType);
  }
  const accept = request.headers.get('Accept');
  if (accept) {
    forwardHeaders.set('Accept', accept);
  } else {
    forwardHeaders.set('Accept', 'application/json');
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

  try {
    const upstreamResponse = await fetch(targetUrl, {
      method: request.method,
      headers: forwardHeaders,
      body: hasBody ? request.body : undefined,
    });

    const responseHeaders = new Headers(upstreamResponse.headers);
    for (const [key, value] of Object.entries(CORS_HEADERS)) {
      responseHeaders.set(key, value);
    }

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Upstream proxy error';
    return new Response(
      JSON.stringify({
        error: {
          message: `Error al conectar con NVIDIA NIM desde Cloudflare Pages Function: ${message}`,
        },
      }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json',
          ...CORS_HEADERS,
        },
      },
    );
  }
};
