import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `AGENTS.md` is this repo's hand-authored, agent-neutral SSOT (see
  // `.flaitron/tasknote/README.md` §"AI-referenced docs"). Next 16's
  // `agentRules` otherwise appends its own delimited block to it on every
  // `next dev`, which both takes editorial control of a curated doc and
  // re-dirties the working tree at the start of every task (DEPLOY-002).
  agentRules: false,
  ...(process.env.NEXT_VERIFY_BUILD ? { distDir: ".next-verify" } : {}),
  // The Playwright webServer's own `next dev` (DEPLOY-008.3). Next 16 holds one
  // dev lock per `distDir`, so sharing `.next/` with `just dev` refused to start.
  ...(process.env.NEXT_E2E_BUILD ? { distDir: ".next-e2e" } : {}),
  // No page may frame the app (BI-092). A framing page could otherwise drive its
  // same-origin UI and API calls, which `lib/imagegenGuard.ts` treats as trusted.
  // `X-Frame-Options` is the legacy twin of `frame-ancestors`, kept for old
  // browsers, as in `landing/public/_headers`.
  headers() {
    return Promise.resolve([
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ]);
  },
};

export default nextConfig;
