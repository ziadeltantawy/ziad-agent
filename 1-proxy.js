let groundBlockedUntil = 0;
const GROUND_TTL = 60 * 60 * 1000;
const TTS_MODEL = 'gemini-3.8-flash-tts';

export default {
  async fetch(request, env) {
    const allowed = 'https://ziadeltantawy.github.io';
    const origin = request.headers.get('Origin');

    const cors = {
      'Access-Control-Allow-Origin': allowed,
      'Access-Control-Allow-Headers': 'Content-Type, x-goog-api-key',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Expose-Headers': 'x-grounded, x-voice, x-chars',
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

    // ---------- voice route: text + voice in, audio bytes out ----------
    if (url.searchParams.get('tts') === '1') {
      let p = {};
      try {
        p = await request.json();
      } catch (e) {
        return new Response(JSON.stringify({ error: { message: 'bad json' } }), {
          status: 400,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }
      const text = String(p.text || '').slice(0, 2000).trim();
      if (!text) {
        return new Response(JSON.stringify({ error: { message: 'empty text' } }), {
          status: 400,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }
      const voice = String(p.voice || 'Leda').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'Leda';
      const lang = String(p.lang || 'عربي').slice(0, 40);
      const dialect = String(p.dialect || '').slice(0, 60);
      const style = String(p.style || 'طبيعي وودود').slice(0, 40);

      const prompt =
        'اقرأ النص ده بصوت ' + style + '، باللغة ' + lang +
        (dialect ? ' وبلهجة ' + dialect : '') +
        '، كأنك بتتكلم مع صاحبك، من غير أي كلام زيادة:\n' + text;

      const body = JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
        },
      });

      let up;
      try {
        up = await fetch(
          'https://generativelanguage.googleapis.com/v1beta/models/' + TTS_MODEL + ':generateContent',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
            body,
          }
        );
      } catch (e) {
        return new Response(JSON.stringify({ error: { message: 'tts upstream error' } }), {
          status: 502,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }

      const raw = await up.text();
      if (!up.ok) {
        return new Response(raw, {
          status: up.status,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }

      let data = {};
      try {
        data = JSON.parse(raw);
      } catch (e) {}
      const parts =
        (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
      const part = parts.find((x) => x && x.inlineData && x.inlineData.data);
      if (!part) {
        return new Response(JSON.stringify({ error: { message: 'no audio in response' } }), {
          status: 502,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }

      const bin = atob(part.inlineData.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

      return new Response(bytes, {
        status: 200,
        headers: {
          ...cors,
          'Content-Type': part.inlineData.mimeType || 'audio/wav',
          'x-voice': voice,
          'x-chars': String(text.length),
          'Cache-Control': 'no-store',
        },
      });
    }

    // ---------- existing passthrough ----------
    const m = url.searchParams.get('m') || '';
    if (!m) {
      return new Response('missing model', { status: 400, headers: cors });
    }

    const suffix = m.includes(':') ? m : m + ':generateContent';
    const target = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURI(suffix);

    const raw = await request.text();
    const isChat = !/tts|transcribe/i.test(m);
    const noTools = url.searchParams.get('tools') === '0';
    const canGround = isChat && !noTools && Date.now() > groundBlockedUntil;
    let grounded = false;
    let body = raw;
    if (canGround) {
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed.tools) || parsed.tools.length === 0) {
          parsed.tools = [{ google_search: {} }];
          body = JSON.stringify(parsed);
          grounded = true;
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

    let finalRes = upstream;
    let text = await upstream.text();
    if (grounded && upstream.status !== 200) {
      try {
        const retry = await fetch(target, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.GEMINI_KEY,
          },
          body: raw,
        });
        const retryText = await retry.text();
        if (retry.ok) {
          finalRes = retry;
          text = retryText;
          groundBlockedUntil = Date.now() + GROUND_TTL;
        }
      } catch (e) {}
    }
    return new Response(text, {
      status: finalRes.status,
      headers: {
        ...cors,
        'Content-Type': finalRes.headers.get('Content-Type') || 'application/json',
        'x-grounded': grounded ? '1' : '0',
      },
    });
  },
};
