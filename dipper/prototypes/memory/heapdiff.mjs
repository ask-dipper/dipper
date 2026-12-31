// node prototypes/memory/heapdiff.mjs <a.heapsnapshot> <b.heapsnapshot>: which kinds of object grew,
// and for the most grown, what keeps one of the newest alive.
import { readFileSync } from "node:fs";

function read(path) {
  const { snapshot, nodes, edges, strings } = JSON.parse(readFileSync(path, "utf8"));
  const { node_fields: fields, node_types: types, edge_fields: edgeFields, edge_types: edgeTypes } = snapshot.meta;
  const at = (name) => fields.indexOf(name);
  return { nodes, edges, strings, wide: fields.length, types: types[at("type")], type: at("type"), name: at("name"), id: at("id"), size: at("self_size"), count: at("edge_count"), edgeWide: edgeFields.length, edgeTypes: edgeTypes[0] };
}
const label = (s, i) => {
  const kind = s.types[s.nodes[i + s.type]];
  return /string|number|bigint/.test(kind) ? kind : `${kind} ${s.strings[s.nodes[i + s.name]].slice(0, 90).replaceAll(/\s+/g, " ")}`;
};
function sizes(s) {
  const by = new Map();
  for (let i = 0; i < s.nodes.length; i += s.wide) {
    const key = label(s, i);
    const sum = by.get(key) ?? { n: 0, bytes: 0 };
    sum.n += 1; sum.bytes += s.nodes[i + s.size];
    by.set(key, sum);
  }
  return by;
}
/** Each node's parent on a shortest path from the root, without weak references. */
function parents(s) {
  const n = s.nodes.length / s.wide;
  const first = new Uint32Array(n + 1);
  for (let i = 0; i < n; i += 1) first[i + 1] = first[i] + s.nodes[i * s.wide + s.count];
  const parent = new Int32Array(n).fill(-1);
  const via = new Int32Array(n);
  parent[0] = 0;
  const line = new Uint32Array(n); let end = 1;
  for (let head = 0; head < end; head += 1) {
    const from = line[head];
    for (let e = first[from]; e < first[from + 1]; e += 1) {
      const p = e * s.edgeWide;
      if (s.edgeTypes[s.edges[p]] === "weak") continue;
      const to = s.edges[p + 2] / s.wide;
      if (parent[to] === -1) { parent[to] = from; via[to] = p; line[end] = to; end += 1; }
    }
  }
  return { parent, via };
}
const edgeName = (s, p) => (/element|hidden/.test(s.edgeTypes[s.edges[p]]) ? `[${s.edges[p + 1]}]` : `.${s.strings[s.edges[p + 1]].slice(0, 60)}`);

const total = (by) => Math.round([...by.values()].reduce((sum, { bytes }) => sum + bytes, 0) / 104857.6) / 10;
const first = read(process.argv[2]);
const a = sizes(first);
let newest = 0;
for (let i = first.id; i < first.nodes.length; i += first.wide) newest = Math.max(newest, first.nodes[i]);
const s = read(process.argv[3]);
const b = sizes(s);
console.log(`heap snapshots: ${total(a)} MB -> ${total(b)} MB`);
const grown = [...b].map(([key, now]) => ({ key, n: now.n - (a.get(key)?.n ?? 0), kb: Math.round((now.bytes - (a.get(key)?.bytes ?? 0)) / 1024) })).sort((x, y) => y.kb - x.kb).slice(0, 20);
for (const { key, n, kb } of grown) console.log(`grew ${kb} KB, ${n} more: ${key}`);
const { parent, via } = parents(s);
for (const { key } of grown.slice(0, 5)) {
  const all = [];
  for (let i = 0; i < s.nodes.length; i += s.wide) if (s.nodes[i + s.id] > newest && parent[i / s.wide] !== -1 && label(s, i) === key) all.push(i / s.wide);
  // Paths that differ only in an index are one.
  const paths = new Map();
  for (let k = 0; k < all.length; k += Math.max(1, Math.floor(all.length / 400))) {
    const steps = [];
    for (let at = all[k]; at !== 0 && steps.length < 24; at = parent[at]) steps.push(`${label(s, parent[at] * s.wide).slice(0, 50)}${edgeName(s, via[at])}`);
    const path = steps.join(" <- ").replaceAll(/\[\d+\]/g, "[]");
    paths.set(path, (paths.get(path) ?? 0) + 1);
  }
  for (const [path, n] of [...paths].sort((x, y) => y[1] - x[1]).slice(0, 3)) console.log(`kept (${n} of a sample of ${Math.min(all.length, 400)}) ${key}: ${path}`);
}
