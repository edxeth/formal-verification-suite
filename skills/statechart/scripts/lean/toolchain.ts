import { SUPPORTED_LEANS } from "./ir.ts";

export type PlatformKey = "darwin_aarch64" | "darwin_x86_64" | "linux_x86_64" | "linux_aarch64";

export type LeanRelease = {
  version: string;
  assets: Record<PlatformKey, { filename: string; sha256: string }>;
};

// The checksums are the sha256 digests GitHub lists for the release assets.
export const SUPPORTED_RELEASES: Readonly<Record<string, LeanRelease>> = {
  "v4.37.1": {
    version: "v4.37.1",
    assets: {
      darwin_aarch64: {
        filename: "lean-4.37.1-darwin_aarch64.zip",
        sha256: "9a8b6e4ada5a92736a48dbb841fe7ce8a87a716adaa1b55cf84734e6c73f409d",
      },
      darwin_x86_64: {
        filename: "lean-4.37.1-darwin.zip",
        sha256: "eca187bcedcdd372d6c675cda394c6005b36194c7bcc3e4ecd5799b308e7f156",
      },
      linux_x86_64: {
        filename: "lean-4.37.1-linux.zip",
        sha256: "989267d989e6fa830df3106dc5fccddc97abf63e3ad9e19e697f47df62e5094c",
      },
      linux_aarch64: {
        filename: "lean-4.37.1-linux_aarch64.zip",
        sha256: "8cb24d17a0aeab2d3d81b2113e31775e5130a5b0da61afd6f1f1675371ca2f21",
      },
    },
  },
};

export function parseLeanToolchain(raw: string): string {
  const line = raw
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0 && !entry.startsWith("#"));
  if (!line) throw new Error("lean-toolchain is empty.");
  const colon = line.lastIndexOf(":");
  const tag = colon === -1 ? line : line.slice(colon + 1);
  if (!tag) throw new Error(`Cannot read Lean version from lean-toolchain entry ${line}.`);
  return tag.startsWith("v") ? tag : `v${tag}`;
}

export function assertSupportedLean(version: string): string {
  if (!(version in SUPPORTED_RELEASES))
    throw new Error(
      `Unsupported Lean toolchain ${version}. statechart supports only ${SUPPORTED_LEANS.join(" and ")}.`,
    );
  return version;
}

export function platformKeyOf(input: { platform: string; arch: string }): PlatformKey | undefined {
  if (input.platform === "darwin" && input.arch === "arm64") return "darwin_aarch64";
  if (input.platform === "darwin" && input.arch === "x64") return "darwin_x86_64";
  if (input.platform === "linux" && input.arch === "x64") return "linux_x86_64";
  if (input.platform === "linux" && input.arch === "arm64") return "linux_aarch64";
  return undefined;
}

export function miseLeanTool(input: {
  version: string;
  platform: PlatformKey;
}): string | undefined {
  const release = SUPPORTED_RELEASES[input.version];
  if (!release) return undefined;
  const asset = release.assets[input.platform];
  const bare = input.version.replace(/^v/, "");
  const url = `https://github.com/leanprover/lean4/releases/download/${input.version}/${asset.filename}`;
  return `http:lean[url=${url},checksum=sha256:${asset.sha256}]@${bare}`;
}
