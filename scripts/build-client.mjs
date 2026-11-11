import { build } from "esbuild";
await build({
  entryPoints: ["@simplewebauthn/browser"],
  bundle: true,
  format: "esm",
  platform: "browser",
  minify: true,
  outfile: "app/public/vendor/passkeys.js",
});
