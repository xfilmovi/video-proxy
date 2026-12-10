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

  // Izvlači ?url= čak i ako korisnik nije uradio encodeURIComponent za parametre unutar video linka
  let target = url.searchParams.get("url");
  const rawSearch = url.search;
  const urlParamIndex = rawSearch.indexOf("url=");
  if (urlParamIndex !== -1) {
    let extracted = rawSearch.slice(urlParamIndex + 4);
    // Odseca naše proxy parametre (&referer=, &ref=, &origin=) ako su dodati na kraj
    extracted = extracted.split(/&(?:referer|ref|origin)=/)[0];
    try {
      // Ako je već kodiran, dekodira ga; ako nije, ostavlja ga kakav jeste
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

  const headers = new Headers();
  const range = req.headers.get("Range");
  if (range) headers.set("Range", range);

  headers.set(
    "User-Agent",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
  );
  headers.set("Accept", "*/*");

  const customRef = url.searchParams.get("referer") || url.searchParams.get("ref");
  const customOrigin = url.searchParams.get("origin");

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
    // Uklanja CSP ili X-Frame-Options ako ih izvor šalje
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
          if (trimmed.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${wrapUrl(uri)}"`);
          }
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
