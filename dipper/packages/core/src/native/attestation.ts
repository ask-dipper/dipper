// Checks who built a prebuilt library. The library runs inside the server, so a checksum beside
// the download proves nothing: whoever could replace one could replace both. GitHub signs, through
// Sigstore, which workflow of which repo and branch made which files.
import { bundleFromJSON, isBundleWithDsseEnvelope } from "@sigstore/bundle";
import type { getTrustedRoot } from "@sigstore/tuf";
import { toSignedEntity, toTrustMaterial, Verifier } from "@sigstore/verify";
import Type from "typebox";
import { Value } from "typebox/value";

/** The keys and certificates of Sigstore's own services. */
export type TrustedRoot = Awaited<ReturnType<typeof getTrustedRoot>>;

const ISSUER = "https://token.actions.githubusercontent.com";
const BUILDER = "https://github.com/ask-dipper/dipper/.github/workflows/native.yml@refs/heads/main";

const Statement = Type.Object({
  _type: Type.Literal("https://in-toto.io/Statement/v1"),
  predicateType: Type.Literal("https://slsa.dev/provenance/v1"),
  subject: Type.Array(
    Type.Object({ name: Type.String(), digest: Type.Object({ sha256: Type.String() }) }),
  ),
});

/**
 * Throws unless the native workflow on this repo's main branch made a file with this name and
 * this hash. The name holds the hash of the Rust sources, so an older genuine build can't pass
 * for a newer one.
 */
export function checkAttestation(
  attestation: unknown,
  file: { readonly name: string; readonly sha256: string },
  root: TrustedRoot,
): void {
  const bundle = bundleFromJSON(attestation);
  if (!isBundleWithDsseEnvelope(bundle)) {
    throw new Error("no statement");
  }
  // Compared here, because the library's own policy reads the identity as a regular expression.
  const { identity } = new Verifier(toTrustMaterial(root)).verify(toSignedEntity(bundle));
  if (identity?.extensions?.issuer !== ISSUER || identity.subjectAlternativeName !== BUILDER) {
    throw new Error(`built by ${identity?.subjectAlternativeName ?? "someone unknown"}`);
  }
  const { payload } = bundle.content.dsseEnvelope;
  const { subject } = Value.Parse(Statement, JSON.parse(payload.toString("utf8")));
  if (!subject.some(({ name, digest }) => name === file.name && digest.sha256 === file.sha256)) {
    throw new Error("names other files");
  }
}
