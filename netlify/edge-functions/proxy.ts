export default async (req: Request) => {
  const url = new URL(req.url);

  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, Content-Type, Accept",
      },
    });
  }

  let target = url.searchParams.get("url");
  const rawSearch = url.search;
  const urlParamIndex = rawSearch.indexOf("url=");
  if (urlParamIndex !== -1) {
    let extracted = rawSearch.slice(urlParamIndex + 4);
    extracted = extracted.split(/&(?:referer|ref|origin)=/)[0];
    try {
      target = extracted.includes("%3A%2F%2F") ? decodeURIComponent(extracted) : extracted;
    } catch {
      target = extracted;
    }
  }

  if (!target) {
    return new Response("Nedostaje ?url= parametar", { status: 400 });
  }

  let parsedTarget: URL;
  try {
    parsedTarget = new URL(target);
  } catch {
    return new Response("Neispravan URL", { status: 400 });
  }

  let autoRef = "";
  let autoOrigin = "";
  const host = parsedTarget.hostname.toLowerCase();

  if (host.includes("rousav.tech") || host.includes("vidbolt.xyz")) {
    autoRef = "https://filmu.in";
    autoOrigin = "https://filmu.in";
  } else if (host.includes("hakunaymatata.com")) {
    autoRef = "";
    autoOrigin = "";
  } else {
    autoRef = `${parsedTarget.origin}/`;
    autoOrigin = parsedTarget.origin;
  }

  const customRef = url.searchParams.get("referer") || url.searchParams.get("ref") || autoRef;
  const customOrigin = url.searchParams.get("origin") || autoOrigin;

  const headers = new Headers();
  const range = req.headers.get("Range");
  if (range) headers.set("Range", range);

  headers.set(
    "User-Agent",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
  );
  headers.set("Accept", "*/*");
  headers.set("Connection", "keep-alive");

  if (customRef) headers.set("Referer", customRef);
  if (customOrigin) headers.set("Origin", customOrigin.replace(/\/+$/, ""));

  try {
    const upstream = await fetch(parsedTarget.toString(), {
      method: req.method,
      headers,
      redirect: "follow",
    });

    if (!upstream.ok && upstream.status !== 206) {
      const errBody = await upstream.text();
      return new Response(
        `Izvor vratio grešku ${upstream.status} (${upstream.statusText})\nURL: ${parsedTarget.href}\nOdgovor: ${errBody.slice(0, 300)}`,
        {
          status: upstream.status,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Access-Control-Allow-Origin": "*",
          },
        }
      );
    }

    const resHeaders = new Headers(upstream.headers);
    resHeaders.set("Access-Control-Allow-Origin", "*");
    resHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
    resHeaders.delete("Content-Security-Policy");
    resHeaders.delete("X-Frame-Options");

    const contentType = resHeaders.get("Content-Type") || "";
    if (
      parsedTarget.pathname.endsWith(".m3u8") ||
      contentType.includes("mpegurl") ||
      contentType.includes("x-mpegURL")
    ) {
      let text = await upstream.text();
      const baseUrl = parsedTarget.href.substring(0, parsedTarget.href.lastIndexOf("/") + 1);
      const proxyBase = `${url.origin}/proxy`;

      let extraParams = "";
      if (url.searchParams.get("referer") || url.searchParams.get("ref")) {
        extraParams += `&referer=${encodeURIComponent(customRef)}`;
      }
      if (url.searchParams.get("origin")) {
        extraParams += `&origin=${encodeURIComponent(customOrigin)}`;
      }

      const wrapUrl = (rawUrl: string) => {
        const absoluteUrl = rawUrl.startsWith("http")
          ? rawUrl
          : new URL(rawUrl, baseUrl).href;
        return `${proxyBase}?url=${encodeURIComponent(absoluteUrl)}${extraParams}`;
      };

      const lines = text.split("\n");
      const filteredLines: string[] = [];

      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        // Izbacuje lažni tiles.m3u8 strim (thumbnail sličice) i njegov #EXT-X-STREAM-INF red iznad
        if (trimmed === "tiles.m3u8" || trimmed.endsWith("/tiles.m3u8")) {
          if (
            filteredLines.length > 0 &&
            filteredLines[filteredLines.length - 1].trim().startsWith("#EXT-X-STREAM-INF")
          ) {
            filteredLines.pop();
          }
          continue;
        }
        filteredLines.push(lines[i]);
      }

      text = filteredLines
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${wrapUrl(uri)}"`);
          }
          return wrapUrl(trimmed);
        })
        .join("\n");

      resHeaders.delete("Content-Length");
      resHeaders.set("Cache-Control", "no-store");
      return new Response(text, {
        status: upstream.status,
        headers: resHeaders,
      });
    }

    if (!resHeaders.has("Cache-Control")) {
      resHeaders.set("Cache-Control", "public, max-age=3600");
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
  } catch (err) {
    return new Response("Greška: " + (err as Error).message, { status: 502 });
  }
};

export const config = {
  path: "/proxy",
};
