
export default async (req: Request): Promise<Response> => {
  const url = new URL(req.url);

  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers":
      "Range, Content-Type, Accept, Origin, Referer",
    "Access-Control-Expose-Headers":
      "Content-Length, Content-Range, Accept-Ranges, ETag",
  };

  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  if (!["GET", "HEAD"].includes(req.method)) {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: corsHeaders,
    });
  }

  const target = url.searchParams.get("url");

  if (!target) {
    return new Response("Nedostaje ?url= parametar", {
      status: 400,
      headers: corsHeaders,
    });
  }

  let parsedTarget: URL;

  try {
    parsedTarget = new URL(target);
  } catch {
    return new Response("Neispravan URL", {
      status: 400,
      headers: corsHeaders,
    });
  }

  if (!["http:", "https:"].includes(parsedTarget.protocol)) {
    return new Response("Dozvoljeni su samo HTTP/HTTPS URL-ovi", {
      status: 400,
      headers: corsHeaders,
    });
  }

  const host = parsedTarget.hostname.toLowerCase();

  let autoRef = `${parsedTarget.origin}/`;
  let autoOrigin = parsedTarget.origin;

  if (
    host.includes("rousav.tech") ||
    host.includes("vidbolt.xyz")
  ) {
    autoRef = "https://filmu.in";
    autoOrigin = "https://filmu.in";
  } else if (host.includes("hakunaymatata.com")) {
    autoRef = "";
    autoOrigin = "";
  }

  const customRef =
    url.searchParams.get("referer") ||
    url.searchParams.get("ref") ||
    autoRef;

  const customOrigin =
    url.searchParams.get("origin") ||
    autoOrigin;

  const headers = new Headers();

  headers.set(
    "User-Agent",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
  );

  headers.set("Accept", "*/*");

  const range = req.headers.get("Range");
  if (range) headers.set("Range", range);

  const accept = req.headers.get("Accept");
  if (accept) headers.set("Accept", accept);

  if (customRef) {
    headers.set("Referer", customRef);
  }

  if (customOrigin) {
    headers.set("Origin", customOrigin.replace(/\/+$/, ""));
  }

  try {
    const upstream = await fetch(parsedTarget.href, {
      method: req.method,
      headers,
      redirect: "follow",
    });

    const responseHeaders = new Headers(upstream.headers);

    // CORS
    for (const [key, value] of Object.entries(corsHeaders)) {
      responseHeaders.set(key, value);
    }

    // Uklanjanje zaglavlja koja ne treba prosleđivati
    responseHeaders.delete("Content-Security-Policy");
    responseHeaders.delete("X-Frame-Options");
    responseHeaders.delete("Connection");
    responseHeaders.delete("Transfer-Encoding");

    if (req.method === "HEAD") {
      return new Response(null, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    const contentType =
      upstream.headers.get("Content-Type") || "";

    const isHLS =
      parsedTarget.pathname.toLowerCase().endsWith(".m3u8") ||
      contentType.toLowerCase().includes("mpegurl");

    // HLS playlist obrada
    if (isHLS && upstream.ok) {
      let playlist = await upstream.text();

      const proxyBase = `${url.origin}/proxy`;

      const extraParams = new URLSearchParams();

      if (
        url.searchParams.has("referer") ||
        url.searchParams.has("ref")
      ) {
        extraParams.set("referer", customRef);
      }

      if (url.searchParams.has("origin")) {
        extraParams.set("origin", customOrigin);
      }

      const wrapUrl = (rawUrl: string): string => {
        let absoluteUrl: string;

        try {
          absoluteUrl = new URL(rawUrl, parsedTarget.href).href;
        } catch {
          return rawUrl;
        }

        const proxyUrl = new URL(proxyBase);

        proxyUrl.searchParams.set("url", absoluteUrl);

        for (const [key, value] of extraParams) {
          proxyUrl.searchParams.set(key, value);
        }

        return proxyUrl.href;
      };

      const lines = playlist.split(/\r?\n/);
      const output: string[] = [];

      for (const line of lines) {
        const trimmed = line.trim();

        if (!trimmed) {
          output.push(line);
          continue;
        }

        // URI atributi: KEY, MAP, MEDIA, SESSION-KEY itd.
        if (trimmed.startsWith("#")) {
          const rewritten = line.replace(
            /URI="([^"]+)"/g,
            (_match, uri) => `URI="${wrapUrl(uri)}"`
          );

          output.push(rewritten);
          continue;
        }

        // Video segmenti, pod-playliste i drugi URL-ovi
        output.push(wrapUrl(trimmed));
      }

      playlist = output.join("\n");

      responseHeaders.delete("Content-Length");
      responseHeaders.delete("Content-Encoding");

      responseHeaders.set(
        "Content-Type",
        "application/vnd.apple.mpegurl"
      );

      responseHeaders.set("Cache-Control", "no-store");

      return new Response(playlist, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    // MP4, TS, WEBM, MP3, AAC i svi ostali direktni URL-ovi
    // Prosleđujemo originalni odgovor bez menjanja sadržaja.

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    return new Response(
      "Proxy greška: " + (err as Error).message,
      {
        status: 502,
        headers: {
          ...corsHeaders,
          "Content-Type": "text/plain; charset=utf-8",
        },
      }
    );
  }
};

export const config = {
  path: "/proxy",
};
