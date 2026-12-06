// Both adapters round before the identity function sees the input; neither uses JSON.parse.
export const generated = "9007199254740993";
const identity = x => x;
export const printed = [
  identity(Number(generated)),
  identity(Number(BigInt(generated))),
].map(result => BigInt(result).toString());
