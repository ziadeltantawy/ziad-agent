export default {
  async fetch(request, env) {
    const allowed = 'https://ziadeltantawy.github.io';
    const origin = request.headers.get('Origin');

    const cors = {
      'Access-Control-Allow-Origin': allowed,
      'Access-Control-Allow-Headers': 'Content-Type, x-goog-api-key',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Vary': 'Origin',
    };

    if (origin !== allowed) {
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain' } });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: cors });
    }

    const url = new URL(request.url);
    const m = url.searchParams.get('m') || '';
    if (!m) {
      return new Response('missing model', { status: 400, headers: cors });
    }

    const suffix = m.includes(':') ? m : m + ':generateContent';
    const target = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURI(suffix);

    let body = await request.text();
    const isChat = !/tts|transcribe/i.test(m);
    if (isChat) {
      try {
        const parsed = JSON.parse(body);
        if (!Array.isArray(parsed.tools) || parsed.tools.length === 0) {
          parsed.tools = [{ google_search: {} }];
          body = JSON.stringify(parsed);
        }
      } catch (e) {}
    }

    let upstream;
    try {
      upstream = await fetch(target, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_KEY,
        },
        body,
      });
    } catch (e) {
      return new Response(JSON.stringify({ error: { message: 'proxy upstream error' } }), {
        status: 502,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        ...cors,
        'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
      },
    });
  },
};
