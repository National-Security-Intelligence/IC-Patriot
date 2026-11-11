import {
  generateKeyPairSync,
  randomBytes,
  createHash,
  sign,
} from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
export const b64 = (value) => Buffer.from(value).toString("base64url");
const digest = (value) => createHash("sha256").update(value).digest();
export function authenticator() {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    id = randomBytes(32);
  const jwk = pair.publicKey.export({ format: "jwk" });
  const cose = isoCBOR.encode(
    new Map([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x, "base64url")],
      [-3, Buffer.from(jwk.y, "base64url")],
    ]),
  );
  let userHandle,
    counter = 0;
  function data(flags, rp = "localhost") {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(counter);
    return Buffer.concat([digest(rp), Buffer.from([flags]), n]);
  }
  return {
    id: b64(id),
    register(
      options,
      { origin = "http://localhost:8787", rp = "localhost", flags = 0x45 } = {},
    ) {
      userHandle = options.user.id;
      const length = Buffer.alloc(2);
      length.writeUInt16BE(id.length);
      const authData = Buffer.concat([
        data(flags, rp),
        Buffer.alloc(16),
        length,
        id,
        Buffer.from(cose),
      ]);
      return {
        id: b64(id),
        rawId: b64(id),
        type: "public-key",
        clientExtensionResults: { credProps: { rk: true } },
        response: {
          clientDataJSON: b64(
            JSON.stringify({
              type: "webauthn.create",
              challenge: options.challenge,
              origin,
              crossOrigin: false,
            }),
          ),
          attestationObject: b64(
            isoCBOR.encode(
              new Map([
                ["fmt", "none"],
                ["attStmt", new Map()],
                ["authData", authData],
              ]),
            ),
          ),
          transports: ["internal"],
        },
      };
    },
    login(
      options,
      {
        origin = "http://localhost:8787",
        rp = "localhost",
        flags = 5,
        badSignature = false,
      } = {},
    ) {
      counter++;
      const client = Buffer.from(
        JSON.stringify({
          type: "webauthn.get",
          challenge: options.challenge,
          origin,
          crossOrigin: false,
        }),
      );
      const authData = data(flags, rp);
      const signature = sign(
        "sha256",
        Buffer.concat([authData, digest(client)]),
        pair.privateKey,
      );
      if (badSignature) signature[signature.length - 1] ^= 1;
      return {
        id: b64(id),
        rawId: b64(id),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64(client),
          authenticatorData: b64(authData),
          signature: b64(signature),
          userHandle,
        },
      };
    },
  };
}
