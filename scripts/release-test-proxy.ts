import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { createServer, request as httpsRequest } from "node:https";
import { join } from "node:path";
import { Readable } from "node:stream";

const hopByHop = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"];

function forwardedHeaders(headers: IncomingHttpHeaders) {
  const excluded = new Set([...hopByHop, ...(headers.connection || "").toLowerCase().split(",").map(value => value.trim())]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !excluded.has(name)));
}

/** Test-only proxy. It listens on loopback and trusts only the fixture certificate. */
export async function startReleaseTestProxy(backendPort: number, directory: string) {
  const keyFile = join(directory, "proxy-key.pem"), certFile = join(directory, "proxy-cert.pem");
  try {
    execFileSync(process.env.OPC_TEST_OPENSSL || "openssl", [
      "req", "-x509", "-sha256", "-newkey", "rsa:2048", "-noenc", "-days", "1",
      "-subj", "/CN=opc-release-test", "-addext", "subjectAltName=IP:127.0.0.1",
      "-keyout", keyFile, "-out", certFile,
    ], { windowsHide: true, timeout: 15_000, stdio: "pipe" });
  } catch {
    throw new Error("HTTPS release testing requires OpenSSL. Set OPC_TEST_OPENSSL to the executable path.");
  }
  const certificate = readFileSync(certFile);
  const proxy = createServer({ key: readFileSync(keyFile), cert: certificate, minVersion: "TLSv1.2" }, (incoming, outgoing) => {
    const clientIp = incoming.socket.remoteAddress || "127.0.0.1";
    const host = `127.0.0.1:${incoming.socket.localPort}`;
    const headers = {
      ...forwardedHeaders(incoming.headers),
      host,
      "x-forwarded-host": host,
      "x-forwarded-proto": "https",
      "x-forwarded-for": clientIp,
      "x-opc-client-ip": clientIp,
    };
    const backend = httpRequest({ hostname: "127.0.0.1", port: backendPort, path: incoming.url, method: incoming.method, headers }, response => {
      outgoing.writeHead(response.statusCode ?? 502, forwardedHeaders(response.headers));
      response.on("error", error => outgoing.destroy(error));
      response.pipe(outgoing);
    });
    backend.setTimeout(15_000, () => backend.destroy());
    backend.on("error", () => {
      if (outgoing.headersSent) outgoing.destroy();
      else { outgoing.statusCode = 502; outgoing.end(); }
    });
    outgoing.on("close", () => { if (!outgoing.writableFinished) backend.destroy(); });
    incoming.pipe(backend);
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, "127.0.0.1", () => { proxy.off("error", reject); resolve(); });
  });
  const address = proxy.address();
  if (!address || typeof address === "string") throw new Error("Unable to determine the test proxy port.");
  const origin = new URL(`https://127.0.0.1:${address.port}`);

  const request = (input: string, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
    const url = new URL(input);
    if (url.origin !== origin.origin || url.username || url.password) throw new Error("The test client only accepts the isolated proxy origin.");
    if (init.body != null && typeof init.body !== "string") throw new Error("The test client only supports JSON request bodies.");
    const req = httpsRequest(url, { ca: certificate, method: init.method, headers: Object.fromEntries(new Headers(init.headers)), signal: init.signal ?? AbortSignal.timeout(15_000), agent: false }, response => {
      const headers = new Headers();
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        headers.append(response.rawHeaders[i], response.rawHeaders[i + 1]);
      }
      const status = response.statusCode ?? 502;
      const body = init.method === "HEAD" || [204, 205, 304].includes(status) ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>;
      if (!body) response.resume();
      resolve(new Response(body, { status, headers }));
    });
    req.once("error", reject);
    req.end(init.body ?? undefined);
  });

  return { origin: origin.origin, request, close: () => new Promise<void>(resolve => {
    proxy.close(() => resolve());
    proxy.closeAllConnections();
  }) };
}
