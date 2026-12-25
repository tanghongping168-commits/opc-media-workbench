export function authConfiguration(env: { BETTER_AUTH_URL?: string; BETTER_AUTH_SECRET?: string; NODE_ENV?: string; OPC_TRUSTED_PROXY?: string }) {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32 || /GENERATE_|CHANGE_ME|CHOOSE_|^test[-_]?secret$/i.test(secret)) {
    throw new Error("BETTER_AUTH_SECRET must be a unique random secret of at least 32 characters.");
  }
  let url: URL;
  try { url = new URL(env.BETTER_AUTH_URL!); }
  catch { throw new Error("BETTER_AUTH_URL must be an absolute HTTP/HTTPS URL."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash || (!local && url.protocol !== "https:")) {
    throw new Error("BETTER_AUTH_URL must be an origin, using HTTPS unless it is a loopback address.");
  }
  // Production mode is also used on localhost; choose Secure from the configured transport.
  return {
    baseURL: url.origin,
    secret,
    secureCookies: url.protocol === "https:",
    ipAddressHeaders: env.OPC_TRUSTED_PROXY === "1" ? ["x-opc-client-ip"] : [],
  };
}
