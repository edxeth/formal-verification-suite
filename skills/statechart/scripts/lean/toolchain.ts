import { SUPPORTED_LEANS } from "./ir.ts";

export type PlatformKey = "darwin_aarch64" | "darwin_x86_64" | "linux_x86_64" | "linux_aarch64";

export type LeanRelease = {
  version: string;
  assets: Record<PlatformKey, { filename: string; sha256: string }>;
};

// The checksums are the sha256 digests GitHub lists for the release assets.
export const SUPPORTED_RELEASES: Readonly<Record<string, LeanRelease>> = {
  "v4.36.0": {
    version: "v4.36.0",
    assets: {
      darwin_aarch64: {
        filename: "lean-4.36.0-darwin_aarch64.zip",
        sha256: "35ea8a8eba3d014feb16414610454322f6aad7679f8f0d9f09fb63754bb16e39",
      },
      darwin_x86_64: {
        filename: "lean-4.36.0-darwin.zip",
        sha256: "39d519550cc574ff8814f5a7d3da9bcc8fd8e27c37ac79ef75a23b66b18fa5e2",
      },
      linux_x86_64: {
        filename: "lean-4.36.0-linux.zip",
        sha256: "92a996be487b48e1c2f2985be6b150490475c94d02f5a5e26665a9dab780902a",
      },
      linux_aarch64: {
        filename: "lean-4.36.0-linux_aarch64.zip",
        sha256: "3f738f79418929e215b69661c7cc34dba193ee1db648cb9b5020efbd9118bab6",
      },
    },
  },
  "v4.34.1": {
    version: "v4.34.1",
    assets: {
      darwin_aarch64: {
        filename: "lean-4.34.1-darwin_aarch64.zip",
        sha256: "9019fcd34e93fddf0ecf9d40d28f05a86ba563ac3b701a9c5116ce1c96379360",
      },
      darwin_x86_64: {
        filename: "lean-4.34.1-darwin.zip",
        sha256: "60b45c76003a4561fb66d7ec2003569006d255d2860179445e56d3e2a029090e",
      },
      linux_x86_64: {
        filename: "lean-4.34.1-linux.zip",
        sha256: "3013aba02bb8bf31b1cf8c9d956d60fb95bb1c10920dfe91abcaa59cb461ddac",
      },
      linux_aarch64: {
        filename: "lean-4.34.1-linux_aarch64.zip",
        sha256: "b4bcf1d79f1b5859c04625058d3707701d87a65815f7f0686a1f14df821954c5",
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
