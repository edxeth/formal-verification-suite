// The real Pele of the development dependencies, called as the tool calls it.
import * as pele from "pele";

type J = Record<string, any>;
export const realPele = async (text: string) => {
  const g = (pele.parse(text) as J).graph;
  return { svg: pele.render(text, {}).svg as string, graph: { nodes: g.nodes.map((n: J) => n.id), edges: g.edges.map((e: J) => ({ id: e.id, start: e.start, end: e.end })) } };
};
