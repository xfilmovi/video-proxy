export default async (req: Request) => {
  const url = new URL(req.url);
  const target = url.searchParams.get("url");

  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, Content-Type",
      },
    });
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

  const headers = new Headers();
  const range = req.headers.get("Range");
  if (range) headers.set("Range", range);
  headers.set("User-Agent", req.headers.get("User-Agent") || "Mozilla/5.0");

  const customRef = url.searchParams.get("referer") || url.searchParams.get("ref");
  const customOrigin = url.searchParams.get("origin");

  if (customRef) headers.set("Referer", customRef);
  if (customOrigin) headers.set("Origin", customOrigin);

  try {
    const upstream = await fetch(parsedTarget.toString(), {
      method: req.method,
      headers,
      redirect: "follow",
    });

    const resHeaders = new Headers(upstream.headers);
    resHeaders.set("Access-Control-Allow-Origin", "*");
    resHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");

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
      if (customRef) extraParams += `&referer=${encodeURIComponent(customRef)}`;
      if (customOrigin) extraParams += `&origin=${encodeURIComponent(customOrigin)}`;

      const wrapUrl = (rawUrl: string) => {
        const absoluteUrl = rawUrl.startsWith("http")
          ? rawUrl
          : new URL(rawUrl, baseUrl).href;
        return `${proxyBase}?url=${encodeURIComponent(absoluteUrl)}${extraParams}`;
      };

      text = text
        .split("\n")
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;

          // Prepisuje URI="..." unutar #EXT-X-MEDIA i #EXT-X-KEY tagova (za titlove i ključeve)
          if (trimmed.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/g, (_match, uri) => {
              return `URI="${wrapUrl(uri)}"`;
            });
          }

          // Prepisuje obične linije sa linkovima (.m3u8 pod-plejliste i .ts segmenti)
          return wrapUrl(trimmed);
        })
        .join("\n");

      resHeaders.delete("Content-Length");
      return new Response(text, {
        status: upstream.status,
        headers: resHeaders,
      });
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
