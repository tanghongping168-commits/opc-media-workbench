import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { username } from "better-auth/plugins";
import { db } from "./db";
import { authConfiguration } from "./auth-configuration";
export function createAuth(bootstrap = false) {
  const { baseURL, secret, secureCookies, ipAddressHeaders } = authConfiguration(process.env);
  return betterAuth({
    appName: "OPC", baseURL, secret,
    database: prismaAdapter(db, { provider: "postgresql" }),
    plugins: [username()],
    emailAndPassword: { enabled: true, disableSignUp: !bootstrap, minPasswordLength: 12 },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    advanced: { useSecureCookies: secureCookies, ipAddress: { ipAddressHeaders } },
    rateLimit: { enabled: true, window: 60, max: 50, customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-in/username": { window: 60, max: 5 },
    } },
  });
}
export const auth = createAuth();

