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

  // Ako izvor traži Referer, možeš ga proslediti preko &ref= ili otkomentarisati liniju ispod:
  const customRef = url.searchParams.get("ref");
  if (customRef) headers.set("Referer", customRef);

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

      text = text
        .split("\n")
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) return line;
          const absoluteUrl = trimmed.startsWith("http")
            ? trimmed
            : new URL(trimmed, baseUrl).href;
          const refParam = customRef ? `&ref=${encodeURIComponent(customRef)}` : "";
          return `${proxyBase}?url=${encodeURIComponent(absoluteUrl)}${refParam}`;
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
